import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

interface TimestampLike {
  _isTimestamp: true;
  _date: Date;
  toDate: () => Date;
  toMillis: () => number;
  valueOf: () => number;
  toJSON: () => string;
}

function makeTimestamp(date: Date): TimestampLike {
  const safeDate = Number.isFinite(date.getTime()) ? date : new Date();
  return {
    _isTimestamp: true,
    _date: safeDate,
    toDate: () => safeDate,
    toMillis: () => safeDate.getTime(),
    valueOf: () => safeDate.getTime(),
    toJSON: () => safeDate.toISOString(),
  };
}

function isTimestampLike(value: any): value is TimestampLike {
  return Boolean(value && typeof value === 'object' && value._isTimestamp === true && value._date instanceof Date);
}

function normalizeValue(value: any): any {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return makeTimestamp(new Date(value.getTime()));
  if (isTimestampLike(value)) return makeTimestamp(new Date(value._date.getTime()));
  if (typeof value === 'object' && typeof value.toDate === 'function' && !Array.isArray(value)) {
    try {
      const d = value.toDate();
      if (d instanceof Date && Number.isFinite(d.getTime())) {
        return makeTimestamp(new Date(d.getTime()));
      }
    } catch {
      // Fall through to plain object normalization
    }
  }
  if (Array.isArray(value)) return value.map(normalizeValue);
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = normalizeValue(v);
    }
    return out;
  }
  return value;
}

function serializeValue(value: any): any {
  if (value === null || value === undefined) return value;
  if (isTimestampLike(value)) return { __ppTs: value._date.toISOString() };
  if (value instanceof Date) return { __ppTs: value.toISOString() };
  if (Array.isArray(value)) return value.map(serializeValue);
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = serializeValue(v);
    }
    return out;
  }
  return value;
}

function deserializeValue(value: any): any {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(deserializeValue);
  if (typeof value === 'object') {
    if (typeof value.__ppTs === 'string' && Object.keys(value).length === 1) {
      return makeTimestamp(new Date(value.__ppTs));
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = deserializeValue(v);
    }
    return out;
  }
  return value;
}

function comparableValue(value: any): any {
  if (isTimestampLike(value)) return value._date.getTime();
  if (value instanceof Date) return value.getTime();
  return value;
}

function getField(obj: Record<string, any>, fieldPath: string): any {
  const parts = fieldPath.split('.');
  let cur: any = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function applyDotPathPatch(target: Record<string, any>, patch: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = { ...target };
  for (const [rawKey, rawVal] of Object.entries(patch)) {
    if (rawVal === undefined) continue;
    const normalizedVal = normalizeValue(rawVal);
    if (!rawKey.includes('.')) {
      out[rawKey] = normalizedVal;
      continue;
    }
    const parts = rawKey.split('.').filter(Boolean);
    if (parts.length === 0) continue;
    let cursor: Record<string, any> = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      const existing = cursor[key];
      const nextObj =
        existing && typeof existing === 'object' && !Array.isArray(existing) && !isTimestampLike(existing)
          ? { ...existing }
          : {};
      cursor[key] = nextObj;
      cursor = nextObj;
    }
    cursor[parts[parts.length - 1]] = normalizedVal;
  }
  return out;
}

interface FilterSpec {
  field: string;
  op: string;
  value: any;
}

interface OrderSpec {
  field: string;
  direction: 'asc' | 'desc';
}

function matchesFilter(docData: Record<string, any>, filter: FilterSpec): boolean {
  const actual = getField(docData, filter.field);
  const lhs = comparableValue(actual);
  const rhs = comparableValue(filter.value);

  switch (filter.op) {
    case '==':
      return lhs === rhs;
    case '!=':
      return lhs !== rhs;
    case '<':
      return lhs < rhs;
    case '<=':
      return lhs <= rhs;
    case '>':
      return lhs > rhs;
    case '>=':
      return lhs >= rhs;
    case 'array-contains':
      return Array.isArray(actual) && actual.includes(filter.value);
    case 'in':
      return Array.isArray(filter.value) && filter.value.includes(actual);
    default:
      return true;
  }
}

interface R2PersistConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  stateKey: string;
  backupPrefix: string;
}

function readEnvFirst(names: string[]): string {
  for (const name of names) {
    const val = process.env[name];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function resolveR2PersistConfig(): R2PersistConfig | null {
  const accountId = readEnvFirst(['CLOUDFLARE_R2_ACCOUNT_ID', 'R2_ACCOUNT_ID']);
  const accessKeyId = readEnvFirst(['CLOUDFLARE_R2_ACCESS_KEY_ID', 'R2_ACCESS_KEY_ID']);
  const secretAccessKey = readEnvFirst(['CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'R2_SECRET_ACCESS_KEY']);
  const bucket = readEnvFirst(['CLOUDFLARE_R2_BUCKET_NAME', 'R2_BUCKET_NAME']);
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return null;
  }
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    stateKey: readEnvFirst(['PARDAIS_R2_STATE_KEY']) || '_pardais_db/firestore-state-v1.json',
    backupPrefix: '_pardais_db/backups',
  };
}

function resolveLocalStateFile(): string {
  const explicit = readEnvFirst(['PARDAIS_LOCAL_STATE_FILE']);
  if (explicit) return explicit;
  return path.resolve(process.cwd(), '.pardais-data', 'firestore-state-v1.json');
}

const CRITICAL_TOP_COLLECTIONS = new Set([
  'ppUsers',
  'ppUserMedia',
  'ppWalletTransactions',
  'ppWalletIdempotency',
  'ppAppGiftLedger',
  'ppLevelHistory',
  'ppReels',
  'ppReelFollows',
  'ppDeletedReelKeys',
  'ppWithdrawRequests',
  'ppKycSubmissions',
  'ppDailyCheckins',
  'ppReferrals',
  'ppReferralProfiles',
  'ppReferralCodes',
  'ppPaymentOrders',
  'ppGiftCatalog',
  'ppGiftMedia',
  'ppStoreCatalog',
  'ppAgencies',
  'ppAds',
  'ppAdminConfig',
  'ppAdminAuditLogs',
  'ppUserControls',
  'ppBlockedDevices',
  'ppEmailCredentials',
  'ppPkStats',
  'ppPkMatches',
  'ppPkMatchHistory',
  'ppPkBoosterInventory',
  'ppPkBoosterEvents',
  'ppChats',
  'ppStories',
  'ppCoupleRequests',
  'ppAccountDeletionRequests',
  'ppTestCreditGrants',
  'hostModerators',
  'hostBlocks',
]);

function isCriticalCollectionPath(collectionPath: string): boolean {
  const top = String(collectionPath || '').split('/')[0];
  return CRITICAL_TOP_COLLECTIONS.has(top);
}

function generatePermanentPublicId(uid: string): string {
  const digest = createHash('sha256').update(`pardais-permanent-id:${uid}`).digest();
  const num = (digest.readUInt32BE(0) % 90000000) + 10000000;
  return `PP${num}`;
}

export interface DurableFallbackStatus {
  driver: 'r2_durable' | 'disk_durable' | 'memory_only';
  r2Configured: boolean;
  hydrated: boolean;
  hydrationStatus: 'pending' | 'loaded' | 'empty_confirmed' | 'error';
  revision: number;
  documentCount: number;
  collectionCount: number;
  lastSavedAt: string | null;
  lastError: string | null;
}

interface PersistedSnapshot {
  schemaVersion: number;
  revision: number;
  savedAtMs: number;
  collections: Record<string, Record<string, Record<string, any>>>;
}

function createDurableStore() {
  // Map of full collection path -> Map<docId, docData>
  const store = new Map<string, Map<string, Record<string, any>>>();

  let r2Client: S3Client | null = null;
  let r2Config: R2PersistConfig | null = null;
  let driver: DurableFallbackStatus['driver'] = 'memory_only';
  let hydrationStatus: DurableFallbackStatus['hydrationStatus'] = 'pending';
  let hydratePromise: Promise<void> | null = null;
  let revision = 0;
  let loadedDocCount = 0;
  let mutationSeq = 0;
  let flushedSeq = 0;
  let lastSavedAtMs = 0;
  let lastBackupHourKey = '';
  let lastError: string | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let flushInFlight: Promise<void> | null = null;

  function countDocs(): number {
    let total = 0;
    for (const col of store.values()) {
      total += col.size;
    }
    return total;
  }

  function initStorageBackend() {
    if (r2Config) return;
    r2Config = resolveR2PersistConfig();
    if (r2Config) {
      r2Client = new S3Client({
        region: 'auto',
        endpoint: `https://${r2Config.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: r2Config.accessKeyId,
          secretAccessKey: r2Config.secretAccessKey,
        },
      });
      driver = 'r2_durable';
    } else {
      driver = 'disk_durable';
    }
  }

  function applySnapshot(snapshot: PersistedSnapshot) {
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.collections) return;
    let restored = 0;
    for (const [colPath, docs] of Object.entries(snapshot.collections)) {
      if (!docs || typeof docs !== 'object') continue;
      let col = store.get(colPath);
      if (!col) {
        col = new Map<string, Record<string, any>>();
        store.set(colPath, col);
      }
      for (const [docId, rawData] of Object.entries(docs)) {
        if (!rawData || typeof rawData !== 'object') continue;
        col.set(docId, deserializeValue(rawData));
        restored += 1;
      }
    }
    revision = Math.max(revision, Number(snapshot.revision || 0));
    lastSavedAtMs = Math.max(lastSavedAtMs, Number(snapshot.savedAtMs || 0));
    loadedDocCount = Math.max(loadedDocCount, restored);
  }

  async function hydrateOnce(): Promise<void> {
    initStorageBackend();
    if (r2Client && r2Config) {
      try {
        const res = await r2Client.send(
          new GetObjectCommand({
            Bucket: r2Config.bucket,
            Key: r2Config.stateKey,
          }),
        );
        const rawText = await res.Body?.transformToString('utf8');
        if (rawText && rawText.trim()) {
          const parsed = JSON.parse(rawText) as PersistedSnapshot;
          applySnapshot(parsed);
          hydrationStatus = 'loaded';
          lastError = null;
          console.log(
            `[Pardais Durable Store] Hydrated ${countDocs()} docs across ${store.size} collections from Cloudflare R2 (rev ${revision}).`,
          );
          return;
        }
        hydrationStatus = 'empty_confirmed';
        lastError = null;
        return;
      } catch (err: any) {
        const errName = String(err?.name || '');
        const httpStatus = Number(err?.$metadata?.httpStatusCode || 0);
        if (errName === 'NoSuchKey' || httpStatus === 404) {
          hydrationStatus = 'empty_confirmed';
          lastError = null;
          console.log('[Pardais Durable Store] Initialized fresh Cloudflare R2 durable state (first run).');
          return;
        }
        hydrationStatus = 'error';
        lastError = err instanceof Error ? err.message : String(err);
        console.error('[Pardais Durable Store] Failed to hydrate from Cloudflare R2 (writes paused to prevent overwrite):', lastError);
        return;
      }
    }

    // Local disk fallback when R2 is not configured (e.g. local dev)
    const filePath = resolveLocalStateFile();
    try {
      const rawText = await readFile(filePath, 'utf8');
      if (rawText.trim()) {
        const parsed = JSON.parse(rawText) as PersistedSnapshot;
        applySnapshot(parsed);
        hydrationStatus = 'loaded';
        lastError = null;
        return;
      }
      hydrationStatus = 'empty_confirmed';
      lastError = null;
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        hydrationStatus = 'empty_confirmed';
        lastError = null;
        return;
      }
      hydrationStatus = 'error';
      lastError = err instanceof Error ? err.message : String(err);
      console.warn('[Pardais Durable Store] Disk hydration warning:', lastError);
    }
  }

  async function ensureHydrated(): Promise<void> {
    if (hydrationStatus === 'loaded' || hydrationStatus === 'empty_confirmed') return;
    if (!hydratePromise) {
      hydratePromise = hydrateOnce().finally(() => {
        // Allow retry on transient error if not hydrated
        if (hydrationStatus === 'error') {
          hydratePromise = null;
        }
      });
    }
    await hydratePromise;
  }

  function buildSnapshotPayload(): { payload: string; docCount: number } {
    const collections: Record<string, Record<string, Record<string, any>>> = {};
    let docCount = 0;
    for (const [colPath, colMap] of store.entries()) {
      if (colMap.size === 0) continue;
      const obj: Record<string, Record<string, any>> = {};
      for (const [docId, docData] of colMap.entries()) {
        obj[docId] = serializeValue(docData);
        docCount += 1;
      }
      collections[colPath] = obj;
    }
    const nextRevision = revision + 1;
    const nowMs = Date.now();
    const snapshot: PersistedSnapshot = {
      schemaVersion: 1,
      revision: nextRevision,
      savedAtMs: nowMs,
      collections,
    };
    return { payload: JSON.stringify(snapshot), docCount };
  }

  async function persistSnapshotNow(): Promise<void> {
    if (hydrationStatus !== 'loaded' && hydrationStatus !== 'empty_confirmed') {
      // Never overwrite cloud storage if initial hydration failed!
      return;
    }
    if (mutationSeq <= flushedSeq) return;

    const targetSeq = mutationSeq;
    const { payload, docCount } = buildSnapshotPayload();

    // Hard safety guard: never wipe a previously populated cloud snapshot with an empty state
    if (docCount === 0 && loadedDocCount > 0) {
      console.warn('[Pardais Durable Store] Blocked attempt to overwrite non-empty state with empty snapshot.');
      return;
    }

    initStorageBackend();
    if (r2Client && r2Config) {
      try {
        await r2Client.send(
          new PutObjectCommand({
            Bucket: r2Config.bucket,
            Key: r2Config.stateKey,
            Body: payload,
            ContentType: 'application/json; charset=utf-8',
            CacheControl: 'no-store',
          }),
        );
        revision += 1;
        lastSavedAtMs = Date.now();
        flushedSeq = Math.max(flushedSeq, targetSeq);
        loadedDocCount = Math.max(loadedDocCount, docCount);
        lastError = null;

        // Hourly rolling safety backup in R2
        if (docCount > 0) {
          const hourKey = new Date().toISOString().slice(0, 13); // YYYY-MM-DDTHH
          if (hourKey !== lastBackupHourKey) {
            lastBackupHourKey = hourKey;
            void r2Client
              .send(
                new PutObjectCommand({
                  Bucket: r2Config.bucket,
                  Key: `${r2Config.backupPrefix}/state-${hourKey}.json`,
                  Body: payload,
                  ContentType: 'application/json; charset=utf-8',
                  CacheControl: 'no-store',
                }),
              )
              .catch(() => undefined);
          }
        }
        return;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        console.error('[Pardais Durable Store] R2 snapshot save failed:', lastError);
        return;
      }
    }

    // Local disk atomic write fallback
    try {
      const filePath = resolveLocalStateFile();
      await mkdir(path.dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmpPath, payload, 'utf8');
      await rename(tmpPath, filePath);
      revision += 1;
      lastSavedAtMs = Date.now();
      flushedSeq = Math.max(flushedSeq, targetSeq);
      loadedDocCount = Math.max(loadedDocCount, docCount);
      lastError = null;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      console.warn('[Pardais Durable Store] Disk snapshot save warning:', lastError);
    }
  }

  async function flushNow(): Promise<void> {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (flushInFlight) {
      await flushInFlight;
      if (mutationSeq <= flushedSeq) return;
    }
    flushInFlight = (async () => {
      while (mutationSeq > flushedSeq) {
        const beforeSeq = mutationSeq;
        await persistSnapshotNow();
        // Break if persistence failed to advance flushedSeq to avoid an infinite tight loop
        if (flushedSeq < beforeSeq) break;
      }
    })().finally(() => {
      flushInFlight = null;
    });
    await flushInFlight;
  }

  function markDirty(collectionPath: string, deferFlush = false): Promise<void> {
    mutationSeq += 1;
    if (deferFlush) return Promise.resolve();
    if (isCriticalCollectionPath(collectionPath)) {
      return flushNow();
    }
    if (!debounceTimer) {
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void flushNow();
      }, 1000);
      debounceTimer.unref?.();
    }
    return Promise.resolve();
  }

  function getCollectionMap(collectionPath: string): Map<string, Record<string, any>> {
    let col = store.get(collectionPath);
    if (!col) {
      col = new Map<string, Record<string, any>>();
      store.set(collectionPath, col);
    }
    return col;
  }

  function makeDocRef(collectionPath: string, id: string) {
    const docPath = `${collectionPath}/${id}`;
    const ref: any = {
      id,
      path: docPath,
      _collectionPath: collectionPath,
      collection(subName: string) {
        return makeCollectionRef(`${docPath}/${subName}`);
      },
      async get() {
        await ensureHydrated();
        const col = store.get(collectionPath);
        const existing = col?.get(id);
        return {
          id,
          ref,
          exists: existing !== undefined,
          data: () => (existing !== undefined ? normalizeValue(existing) : undefined),
        };
      },
      async _setInternal(data: Record<string, any>, options?: { merge?: boolean }, deferFlush = false) {
        await ensureHydrated();
        const col = getCollectionMap(collectionPath);
        const normalized = normalizeValue(data);
        if (options?.merge) {
          const prev = col.get(id) || {};
          col.set(id, applyDotPathPatch(prev, normalized));
        } else {
          col.set(id, normalized);
        }
        await markDirty(collectionPath, deferFlush);
      },
      async set(data: Record<string, any>, options?: { merge?: boolean }) {
        return ref._setInternal(data, options, false);
      },
      async _createInternal(data: Record<string, any>, deferFlush = false) {
        await ensureHydrated();
        const col = getCollectionMap(collectionPath);
        if (col.has(id)) {
          throw new Error(`Document already exists: ${docPath}`);
        }
        col.set(id, normalizeValue(data));
        await markDirty(collectionPath, deferFlush);
      },
      async create(data: Record<string, any>) {
        return ref._createInternal(data, false);
      },
      async _updateInternal(data: Record<string, any>, deferFlush = false) {
        await ensureHydrated();
        const col = getCollectionMap(collectionPath);
        const prev = col.get(id) || {};
        col.set(id, applyDotPathPatch(prev, data));
        await markDirty(collectionPath, deferFlush);
      },
      async update(data: Record<string, any>) {
        return ref._updateInternal(data, false);
      },
      async _deleteInternal(deferFlush = false) {
        await ensureHydrated();
        const col = store.get(collectionPath);
        if (col?.delete(id)) {
          await markDirty(collectionPath, deferFlush);
        }
      },
      async delete() {
        return ref._deleteInternal(false);
      },
    };
    return ref;
  }

  function makeQuery(
    collectionPath: string,
    filters: FilterSpec[] = [],
    orders: OrderSpec[] = [],
    maxCount?: number,
  ) {
    const query: any = {
      where(field: string, op: string, value: any) {
        return makeQuery(collectionPath, [...filters, { field, op, value }], orders, maxCount);
      },
      orderBy(field: string, direction: 'asc' | 'desc' = 'asc') {
        return makeQuery(collectionPath, filters, [...orders, { field, direction }], maxCount);
      },
      limit(count: number) {
        return makeQuery(collectionPath, filters, orders, count);
      },
      async get() {
        await ensureHydrated();
        const col = store.get(collectionPath);
        let entries: Array<[string, Record<string, any>]> = col ? Array.from(col.entries()) : [];

        if (filters.length) {
          entries = entries.filter(([, data]) => filters.every((f) => matchesFilter(data, f)));
        }

        if (orders.length) {
          entries.sort(([, a], [, b]) => {
            for (const order of orders) {
              const va = comparableValue(getField(a, order.field));
              const vb = comparableValue(getField(b, order.field));
              if (va === vb) continue;
              if (va === undefined || va === null) return 1;
              if (vb === undefined || vb === null) return -1;
              const cmp = va < vb ? -1 : 1;
              return order.direction === 'desc' ? -cmp : cmp;
            }
            return 0;
          });
        }

        if (typeof maxCount === 'number' && maxCount >= 0) {
          entries = entries.slice(0, maxCount);
        }

        const docs = entries.map(([id, data]) => {
          const docRef = makeDocRef(collectionPath, id);
          return {
            id,
            ref: docRef,
            exists: true,
            data: () => normalizeValue(data),
          };
        });

        return {
          docs,
          empty: docs.length === 0,
          size: docs.length,
        };
      },
    };
    return query;
  }

  function makeCollectionRef(collectionPath: string) {
    const baseQuery = makeQuery(collectionPath);
    return {
      ...baseQuery,
      doc(id?: string) {
        const docId = id && String(id).trim() ? String(id) : randomUUID().replace(/-/g, '').slice(0, 20);
        return makeDocRef(collectionPath, docId);
      },
      async add(data: Record<string, any>) {
        const docId = randomUUID().replace(/-/g, '').slice(0, 20);
        const docRef = makeDocRef(collectionPath, docId);
        await docRef.set(data);
        return docRef;
      },
    };
  }

  const db: any = {
    collection(name: string) {
      return makeCollectionRef(name);
    },
    async getAll(...refs: any[]) {
      await ensureHydrated();
      return Promise.all(refs.map((ref) => ref.get()));
    },
    batch() {
      const ops: Array<{ col: string; run: () => Promise<void> }> = [];
      return {
        set(ref: any, data: Record<string, any>, options?: { merge?: boolean }) {
          ops.push({ col: String(ref?._collectionPath || ''), run: () => ref._setInternal(data, options, true) });
        },
        create(ref: any, data: Record<string, any>) {
          ops.push({ col: String(ref?._collectionPath || ''), run: () => ref._createInternal(data, true) });
        },
        update(ref: any, data: Record<string, any>) {
          ops.push({ col: String(ref?._collectionPath || ''), run: () => ref._updateInternal(data, true) });
        },
        delete(ref: any) {
          ops.push({ col: String(ref?._collectionPath || ''), run: () => ref._deleteInternal(true) });
        },
        async commit() {
          await ensureHydrated();
          for (const op of ops) await op.run();
          if (ops.length > 0) {
            const hasCritical = ops.some((o) => isCriticalCollectionPath(o.col));
            if (hasCritical) {
              await flushNow();
            } else {
              void markDirty('', false);
            }
          }
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      await ensureHydrated();
      const writes: Array<{ col: string; run: () => Promise<void> }> = [];
      const tx = {
        get: (ref: any) => ref.get(),
        set: (ref: any, data: Record<string, any>, options?: { merge?: boolean }) => {
          writes.push({ col: String(ref?._collectionPath || ''), run: () => ref._setInternal(data, options, true) });
        },
        create: (ref: any, data: Record<string, any>) => {
          writes.push({ col: String(ref?._collectionPath || ''), run: () => ref._createInternal(data, true) });
        },
        update: (ref: any, data: Record<string, any>) => {
          writes.push({ col: String(ref?._collectionPath || ''), run: () => ref._updateInternal(data, true) });
        },
        delete: (ref: any) => {
          writes.push({ col: String(ref?._collectionPath || ''), run: () => ref._deleteInternal(true) });
        },
      };
      const result = await fn(tx);
      for (const write of writes) await write.run();
      if (writes.length > 0) {
        const hasCritical = writes.some((w) => isCriticalCollectionPath(w.col));
        if (hasCritical) {
          await flushNow();
        } else {
          void markDirty('', false);
        }
      }
      return result;
    },
  };

  function getStatus(): DurableFallbackStatus {
    initStorageBackend();
    return {
      driver,
      r2Configured: Boolean(r2Config),
      hydrated: hydrationStatus === 'loaded' || hydrationStatus === 'empty_confirmed',
      hydrationStatus,
      revision,
      documentCount: countDocs(),
      collectionCount: store.size,
      lastSavedAt: lastSavedAtMs > 0 ? new Date(lastSavedAtMs).toISOString() : null,
      lastError,
    };
  }

  return {
    db,
    ensureHydrated,
    flushNow,
    getStatus,
  };
}

function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

let cachedFallback: {
  auth: any;
  db: any;
  isFallback: true;
  ensureHydrated: () => Promise<void>;
  flushNow: () => Promise<void>;
  getStatus: () => DurableFallbackStatus;
} | null = null;

export function getLocalFallbackServices() {
  if (cachedFallback) return cachedFallback;

  const store = createDurableStore();
  const { db } = store;
  const auth = {
    async verifyIdToken(token: string) {
      await store.ensureHydrated();
      const payload = decodeJwtPayload(token);
      if (!payload) {
        throw new Error('Invalid sign-in token.');
      }
      const uid = String(payload.user_id || payload.sub || '').trim();
      if (!uid) {
        throw new Error('Invalid sign-in token.');
      }
      const email = String(payload.email || '');
      const name = String(payload.name || (email ? email.split('@')[0] : 'Pardais Member'));
      const picture = String(payload.picture || '');

      const userRef = db.collection('ppUsers').doc(uid);
      const snap = await userRef.get();
      const now = new Date();
      if (!snap.exists) {
        await userRef.set({
          uid,
          publicId: generatePermanentPublicId(uid),
          email,
          displayName: name,
          photoURL: picture,
          username: 'pardais' + uid.slice(-6).toLowerCase(),
          accountStatus: 'active',
          coinBalance: 0,
          earningDiamonds: 0,
          totalQualifyingCoinsSpent: 0,
          totalCoinsGifted: 0,
          totalGiftsSent: 0,
          totalGiftsReceived: 0,
          level: 0,
          createdAt: now,
          lastLoginAt: now,
          lastActiveAt: now,
          updatedAt: now,
        });
      } else {
        // Returning user: NEVER overwrite coins, diamonds, level, photoURL, publicId, or createdAt!
        const existing = snap.data() || {};
        const patch: Record<string, any> = {};
        if (!existing.publicId) patch.publicId = String(existing.uniqueId || '').trim() || generatePermanentPublicId(uid);
        if (!existing.uid) patch.uid = uid;
        if (!existing.email && email) patch.email = email;
        if (Object.keys(patch).length > 0) {
          await userRef.set(patch, { merge: true });
        }
      }

      return { uid, email, name, picture };
    },
  };

  cachedFallback = {
    auth,
    db,
    isFallback: true,
    ensureHydrated: store.ensureHydrated,
    flushNow: store.flushNow,
    getStatus: store.getStatus,
  };
  return cachedFallback;
}

export async function flushDurableFallbackStore(): Promise<void> {
  if (!cachedFallback) return;
  await cachedFallback.flushNow();
}

export function getDurableFallbackStatus(): DurableFallbackStatus | null {
  if (!cachedFallback) return null;
  return cachedFallback.getStatus();
}

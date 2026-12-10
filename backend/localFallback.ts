import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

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
  environment: string;
}

function readEnvFirst(names: string[]): string {
  for (const name of names) {
    const val = process.env[name];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function isRailwayOrExplicitR2Runtime(): boolean {
  if (readEnvFirst(['PARDAIS_FORCE_LOCAL_DISK']) === 'true') return false;
  if (readEnvFirst(['PARDAIS_R2_STATE_KEY'])) return true;
  if (readEnvFirst(['PARDAIS_USE_R2_PERSISTENCE']) === 'true') return true;
  return Boolean(
    process.env.RAILWAY_PROJECT_ID ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.RAILWAY_PUBLIC_DOMAIN ||
      process.env.RAILWAY_SERVICE_ID ||
      process.env.NODE_ENV === 'production',
  );
}

function resolveR2PersistConfig(): R2PersistConfig | null {
  if (!isRailwayOrExplicitR2Runtime()) {
    return null;
  }
  const accountId = readEnvFirst(['CLOUDFLARE_R2_ACCOUNT_ID', 'R2_ACCOUNT_ID']);
  const accessKeyId = readEnvFirst(['CLOUDFLARE_R2_ACCESS_KEY_ID', 'R2_ACCESS_KEY_ID']);
  const secretAccessKey = readEnvFirst(['CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'R2_SECRET_ACCESS_KEY']);
  const bucket = readEnvFirst(['CLOUDFLARE_R2_BUCKET_NAME', 'R2_BUCKET_NAME']);
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return null;
  }
  const envName = readEnvFirst(['PARDAIS_ENV', 'RAILWAY_ENVIRONMENT']) || 'production';
  const explicitKey = readEnvFirst(['PARDAIS_R2_STATE_KEY']);
  // Keep production mapped to the exact live production state key so existing production data is preserved 100%
  const isStaging = envName.toLowerCase().includes('stag');
  const defaultStateKey = isStaging
    ? '_pardais_db/staging-firestore-state-v1.json'
    : '_pardais_db/firestore-state-v1.json';
  const defaultBackupPrefix = isStaging ? '_pardais_db/staging-backups' : '_pardais_db/backups';
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    stateKey: explicitKey || defaultStateKey,
    backupPrefix: defaultBackupPrefix,
    environment: envName,
  };
}

function resolveLocalStateFile(): string {
  const explicit = readEnvFirst(['PARDAIS_LOCAL_STATE_FILE']);
  if (explicit) return explicit;
  return path.resolve(process.cwd(), '.pardais-data', 'dev-state-v1.json');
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
  'ppReelSaves',
  'ppReelUserLikes',
  'ppDeletedReelKeys',
  'ppWithdrawRequests',
  'ppKycSubmissions',
  'ppDailyCheckins',
  'ppReferrals',
  'ppReferralProfiles',
  'ppReferralCodes',
  'ppPaymentOrders',
  'ppCoinPackages',
  'ppGooglePlayPurchases',
  'ppGiftCatalog',
  'ppGiftMedia',
  'ppEntryEffects',
  'ppEntryEffectMedia',
  'ppFunnySounds',
  'ppFunnySoundMedia',
  'ppStoreCatalog',
  'ppAgencies',
  'ppAgencyRequests',
  'ppAgencyTransactions',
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
  'ppUserNotifications',
  'ppMessageRequests',
  'ppChatMedia',
  'ppReports',
  'ppNotificationPrefs',
  'ppPushSubscriptions',
  'ppAppConfig',
  'ppHostBlocks',
]);

const HEARTBEAT_ONLY_KEYS = new Set(['lastActiveAt', 'lastSeenAt']);

function isCriticalCollectionPath(collectionPath: string): boolean {
  const top = String(collectionPath || '').split('/')[0];
  return CRITICAL_TOP_COLLECTIONS.has(top);
}

function isHeartbeatOnlyWrite(collectionPath: string, data: Record<string, any> | undefined, isPartial: boolean): boolean {
  if (!isPartial || !data || typeof data !== 'object') return false;
  if (collectionPath !== 'ppUsers' && collectionPath !== 'ppUserControls') return false;
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  return keys.length > 0 && keys.every((k) => HEARTBEAT_ONLY_KEYS.has(k));
}

function generatePermanentPublicId(uid: string): string {
  const digest = createHash('sha256').update(`pardais-permanent-id:${uid}`).digest();
  const num = (digest.readUInt32BE(0) % 90000000) + 10000000;
  return `PP${num}`;
}

function computeCollectionsChecksum(collections: Record<string, Record<string, Record<string, any>>>): string {
  return createHash('sha256').update(JSON.stringify(collections)).digest('hex');
}

export interface DurableFallbackStatus {
  driver: 'r2_durable' | 'disk_durable' | 'memory_only';
  environment: string;
  stateKey: string;
  r2Configured: boolean;
  hydrated: boolean;
  hydrationStatus: 'pending' | 'loaded' | 'empty_confirmed' | 'error';
  revision: number;
  documentCount: number;
  collectionCount: number;
  collectionCounts: Record<string, number>;
  lastSavedAt: string | null;
  lastVerifiedBackupAt: string | null;
  lastChecksumSha256: string | null;
  lastMergeConflictCount: number;
  lastError: string | null;
}

interface PersistedSnapshot {
  schemaVersion: number;
  revision: number;
  savedAtMs: number;
  environment?: string;
  docCount?: number;
  checksumSha256?: string;
  collections: Record<string, Record<string, Record<string, any>>>;
}

export interface BackupEntrySummary {
  key: string;
  sizeBytes: number;
  lastModified: string | null;
  verified?: boolean;
  revision?: number;
  docCount?: number;
  error?: string;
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
  let lastVerifiedBackupAtMs = 0;
  let lastBackupHourKey = '';
  let lastBackupDayKey = '';
  let lastKnownETag: string | null = null;
  let lastChecksumSha256: string | null = null;
  let lastMergeConflictCount = 0;
  let lastError: string | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let flushInFlight: Promise<void> | null = null;
  let txMutex: Promise<void> = Promise.resolve();

  // Tracks docs mutated/deleted since the last confirmed R2 sync so rolling-deploy merges never drop updates
  const dirtyDocKeys = new Set<string>();
  const deletedDocKeys = new Set<string>();

  function docCompositeKey(colPath: string, docId: string): string {
    return `${colPath}\u0000${docId}`;
  }

  function countDocs(): number {
    let total = 0;
    for (const col of store.values()) {
      total += col.size;
    }
    return total;
  }

  function getCollectionCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const [colPath, colMap] of store.entries()) {
      if (colMap.size === 0) continue;
      const top = colPath.split('/')[0];
      counts[top] = (counts[top] || 0) + colMap.size;
    }
    return counts;
  }

  function initStorageBackend() {
    if (r2Config || driver === 'disk_durable') return;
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

  function verifySnapshotIntegrity(snapshot: PersistedSnapshot): { ok: boolean; reason?: string } {
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.collections || typeof snapshot.collections !== 'object') {
      return { ok: false, reason: 'Snapshot missing collections object.' };
    }
    if (snapshot.checksumSha256) {
      const actual = computeCollectionsChecksum(snapshot.collections);
      if (actual !== snapshot.checksumSha256) {
        return { ok: false, reason: 'Snapshot SHA-256 checksum mismatch.' };
      }
    }
    return { ok: true };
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
    if (snapshot.checksumSha256) lastChecksumSha256 = snapshot.checksumSha256;
    loadedDocCount = Math.max(loadedDocCount, restored);
  }

  /**
   * Non-destructive merge used when a rolling Railway deploy causes an ETag conflict on R2.
   * Preserves all remote documents not locally deleted AND preserves all locally mutated documents,
   * while guaranteeing monotonic user progression fields (level, qualifying spend, createdAt, publicId) never regress.
   */
  function mergeRemoteSnapshotNonDestructively(remote: PersistedSnapshot) {
    if (!remote || typeof remote !== 'object' || !remote.collections) return;
    let remoteCount = 0;
    for (const [colPath, docs] of Object.entries(remote.collections)) {
      if (!docs || typeof docs !== 'object') continue;
      let col = store.get(colPath);
      if (!col) {
        col = new Map<string, Record<string, any>>();
        store.set(colPath, col);
      }
      for (const [docId, rawRemote] of Object.entries(docs)) {
        if (!rawRemote || typeof rawRemote !== 'object') continue;
        remoteCount += 1;
        const cKey = docCompositeKey(colPath, docId);
        if (deletedDocKeys.has(cKey)) continue;
        const remoteDoc = deserializeValue(rawRemote);
        if (!dirtyDocKeys.has(cKey) || !col.has(docId)) {
          col.set(docId, remoteDoc);
          continue;
        }
        // Both local and remote have this doc AND local mutated it: merge safely without losing monotonic history
        const localDoc = col.get(docId) || {};
        if (colPath === 'ppUsers') {
          const mergedUser: Record<string, any> = {
            ...remoteDoc,
            ...localDoc,
            uid: localDoc.uid || remoteDoc.uid || docId,
            publicId: remoteDoc.publicId || localDoc.publicId,
            createdAt: remoteDoc.createdAt || localDoc.createdAt,
            level: Math.max(Number(remoteDoc.level || 0), Number(localDoc.level || 0)),
            totalQualifyingCoinsSpent: Math.max(
              Number(remoteDoc.totalQualifyingCoinsSpent || 0),
              Number(localDoc.totalQualifyingCoinsSpent || 0),
            ),
            totalCoinsGifted: Math.max(
              Number(remoteDoc.totalCoinsGifted || 0),
              Number(localDoc.totalCoinsGifted || 0),
            ),
            totalGiftsSent: Math.max(Number(remoteDoc.totalGiftsSent || 0), Number(localDoc.totalGiftsSent || 0)),
            totalGiftsReceived: Math.max(
              Number(remoteDoc.totalGiftsReceived || 0),
              Number(localDoc.totalGiftsReceived || 0),
            ),
          };
          col.set(docId, mergedUser);
        }
      }
    }
    revision = Math.max(revision, Number(remote.revision || 0));
    loadedDocCount = Math.max(loadedDocCount, remoteCount, countDocs());
    lastMergeConflictCount += 1;
  }

  async function readSnapshotFromR2Key(key: string): Promise<{ snapshot: PersistedSnapshot | null; etag: string | null; notFound: boolean }> {
    if (!r2Client || !r2Config) return { snapshot: null, etag: null, notFound: true };
    try {
      const res = await r2Client.send(
        new GetObjectCommand({
          Bucket: r2Config.bucket,
          Key: key,
        }),
      );
      const rawText = await res.Body?.transformToString('utf8');
      if (!rawText || !rawText.trim()) {
        return { snapshot: null, etag: res.ETag || null, notFound: false };
      }
      const parsed = JSON.parse(rawText) as PersistedSnapshot;
      const check = verifySnapshotIntegrity(parsed);
      if (!check.ok) {
        throw new Error(`Integrity check failed for ${key}: ${check.reason}`);
      }
      return { snapshot: parsed, etag: res.ETag || null, notFound: false };
    } catch (err: any) {
      const errName = String(err?.name || '');
      const httpStatus = Number(err?.$metadata?.httpStatusCode || 0);
      if (errName === 'NoSuchKey' || httpStatus === 404) {
        return { snapshot: null, etag: null, notFound: true };
      }
      throw err;
    }
  }

  async function hydrateOnce(): Promise<void> {
    initStorageBackend();
    if (r2Client && r2Config) {
      let lastErr: unknown;
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          const primary = await readSnapshotFromR2Key(r2Config.stateKey);
          if (primary.snapshot) {
            applySnapshot(primary.snapshot);
            lastKnownETag = primary.etag;
            hydrationStatus = 'loaded';
            lastError = null;
            console.log(
              `[Pardais Durable Store] Hydrated ${countDocs()} docs across ${store.size} collections from Cloudflare R2 (${r2Config.stateKey}, rev ${revision}).`,
            );
            return;
          }
          if (primary.notFound) {
            // Before assuming empty, verify whether a verified backup exists in R2
            const backupKey = `${r2Config.backupPrefix}/latest-verified.json`;
            try {
              const backup = await readSnapshotFromR2Key(backupKey);
              if (backup.snapshot) {
                applySnapshot(backup.snapshot);
                hydrationStatus = 'loaded';
                lastError = null;
                console.warn(
                  `[Pardais Durable Store] Primary state missing — auto-recovered ${countDocs()} docs from verified backup (${backupKey}, rev ${revision}).`,
                );
                return;
              }
            } catch {
              // Backup also not present -> genuinely fresh environment
            }
            hydrationStatus = 'empty_confirmed';
            lastError = null;
            console.log(`[Pardais Durable Store] Initialized fresh Cloudflare R2 durable state (${r2Config.stateKey}).`);
            return;
          }
          hydrationStatus = 'empty_confirmed';
          lastError = null;
          return;
        } catch (err: any) {
          lastErr = err;
          // If primary snapshot was corrupted on attempt 1, immediately attempt verified backup recovery
          if (attempt === 1 && /Integrity check failed|Unexpected token|JSON/i.test(String(err?.message || ''))) {
            try {
              const backupKey = `${r2Config.backupPrefix}/latest-verified.json`;
              const backup = await readSnapshotFromR2Key(backupKey);
              if (backup.snapshot) {
                applySnapshot(backup.snapshot);
                hydrationStatus = 'loaded';
                lastError = `Auto-recovered from verified backup after primary parse error: ${String(err?.message || '')}`;
                console.error(`[Pardais Durable Store] ${lastError}`);
                return;
              }
            } catch {
              // Continue retry loop
            }
          }
          if (attempt < 4) {
            await new Promise((r) => setTimeout(r, attempt * 400));
          }
        }
      }
      hydrationStatus = 'error';
      lastError = lastErr instanceof Error ? lastErr.message : String(lastErr);
      console.error('[Pardais Durable Store] Failed to hydrate from Cloudflare R2 after 4 attempts (writes paused to prevent overwrite):', lastError);
      return;
    }

    // Local disk fallback when running outside Railway/production
    const filePath = resolveLocalStateFile();
    try {
      const rawText = await readFile(filePath, 'utf8');
      if (rawText.trim()) {
        const parsed = JSON.parse(rawText) as PersistedSnapshot;
        const check = verifySnapshotIntegrity(parsed);
        if (check.ok) {
          applySnapshot(parsed);
          hydrationStatus = 'loaded';
          lastError = null;
          return;
        }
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
        if (hydrationStatus === 'error') {
          hydratePromise = null;
        }
      });
    }
    await hydratePromise;
  }

  function buildSnapshotPayload(): { payload: string; docCount: number; checksumSha256: string; nextRevision: number } {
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
    const checksumSha256 = computeCollectionsChecksum(collections);
    const snapshot: PersistedSnapshot = {
      schemaVersion: 1,
      revision: nextRevision,
      savedAtMs: nowMs,
      environment: r2Config?.environment || 'development',
      docCount,
      checksumSha256,
      collections,
    };
    return { payload: JSON.stringify(snapshot), docCount, checksumSha256, nextRevision };
  }

  async function writeBackupIfDue(payload: string, docCount: number): Promise<void> {
    if (!r2Client || !r2Config || docCount <= 0) return;
    const nowMs = Date.now();
    const iso = new Date(nowMs).toISOString();
    const hourKey = iso.slice(0, 13); // YYYY-MM-DDTHH
    const dayKey = iso.slice(0, 10); // YYYY-MM-DD

    const uploads: Promise<any>[] = [];

    // Tier 1: Verified rolling latest backup (every 10 minutes)
    if (nowMs - lastVerifiedBackupAtMs >= 10 * 60 * 1000) {
      lastVerifiedBackupAtMs = nowMs;
      uploads.push(
        r2Client.send(
          new PutObjectCommand({
            Bucket: r2Config.bucket,
            Key: `${r2Config.backupPrefix}/latest-verified.json`,
            Body: payload,
            ContentType: 'application/json; charset=utf-8',
            CacheControl: 'no-store',
          }),
        ),
      );
    }

    // Tier 2: Hourly snapshot
    if (hourKey !== lastBackupHourKey) {
      lastBackupHourKey = hourKey;
      uploads.push(
        r2Client.send(
          new PutObjectCommand({
            Bucket: r2Config.bucket,
            Key: `${r2Config.backupPrefix}/state-${hourKey}.json`,
            Body: payload,
            ContentType: 'application/json; charset=utf-8',
            CacheControl: 'no-store',
          }),
        ),
      );
    }

    // Tier 3: Daily permanent snapshot
    if (dayKey !== lastBackupDayKey) {
      lastBackupDayKey = dayKey;
      uploads.push(
        r2Client.send(
          new PutObjectCommand({
            Bucket: r2Config.bucket,
            Key: `${r2Config.backupPrefix}/daily-${dayKey}.json`,
            Body: payload,
            ContentType: 'application/json; charset=utf-8',
            CacheControl: 'no-store',
          }),
        ),
      );
    }

    if (uploads.length > 0) {
      void Promise.allSettled(uploads);
    }
  }

  async function persistSnapshotNow(): Promise<void> {
    if (hydrationStatus !== 'loaded' && hydrationStatus !== 'empty_confirmed') {
      // Never overwrite cloud storage if initial hydration failed!
      return;
    }
    if (mutationSeq <= flushedSeq) return;

    const targetSeq = mutationSeq;

    initStorageBackend();
    if (r2Client && r2Config) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        const { payload, docCount, checksumSha256, nextRevision } = buildSnapshotPayload();

        // Hard safety guard: never wipe a previously populated cloud snapshot with an empty state
        if (docCount === 0 && loadedDocCount > 0) {
          console.warn('[Pardais Durable Store] Blocked attempt to overwrite non-empty state with empty snapshot.');
          return;
        }

        try {
          // Check remote ETag before writing to prevent rolling-deploy overwrites between overlapping Railway containers
          if (lastKnownETag) {
            try {
              const head = await r2Client.send(
                new HeadObjectCommand({
                  Bucket: r2Config.bucket,
                  Key: r2Config.stateKey,
                }),
              );
              const remoteETag = head.ETag || null;
              if (remoteETag && remoteETag !== lastKnownETag) {
                const remote = await readSnapshotFromR2Key(r2Config.stateKey);
                if (remote.snapshot) {
                  mergeRemoteSnapshotNonDestructively(remote.snapshot);
                  lastKnownETag = remote.etag;
                  console.log(
                    `[Pardais Durable Store] Merged newer rolling-deploy R2 revision (${remote.snapshot.revision}) before writing.`,
                  );
                  continue;
                }
              }
            } catch {
              // If HeadObject fails transiently, proceed with conditional PutObject below
            }
          }

          const putInput: any = {
            Bucket: r2Config.bucket,
            Key: r2Config.stateKey,
            Body: payload,
            ContentType: 'application/json; charset=utf-8',
            CacheControl: 'no-store',
          };
          if (lastKnownETag) {
            putInput.IfMatch = lastKnownETag;
          }

          let putRes: any;
          try {
            putRes = await r2Client.send(new PutObjectCommand(putInput));
          } catch (condErr: any) {
            const status = Number(condErr?.$metadata?.httpStatusCode || 0);
            const code = String(condErr?.name || condErr?.Code || '');
            if (status === 412 || /PreconditionFailed/i.test(code)) {
              const remote = await readSnapshotFromR2Key(r2Config.stateKey);
              if (remote.snapshot) {
                mergeRemoteSnapshotNonDestructively(remote.snapshot);
                lastKnownETag = remote.etag;
                console.log(
                  `[Pardais Durable Store] Resolved 412 ETag conflict by merging remote rev ${remote.snapshot.revision}.`,
                );
                continue;
              }
            }
            if (putInput.IfMatch && (status === 400 || status === 501 || /NotImplemented/i.test(code))) {
              delete putInput.IfMatch;
              putRes = await r2Client.send(new PutObjectCommand(putInput));
            } else {
              throw condErr;
            }
          }

          revision = nextRevision;
          lastSavedAtMs = Date.now();
          lastKnownETag = putRes?.ETag || lastKnownETag;
          lastChecksumSha256 = checksumSha256;
          flushedSeq = Math.max(flushedSeq, targetSeq);
          loadedDocCount = Math.max(loadedDocCount, docCount);
          dirtyDocKeys.clear();
          deletedDocKeys.clear();
          lastError = null;

          await writeBackupIfDue(payload, docCount);
          return;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          if (attempt === 3) {
            console.error('[Pardais Durable Store] R2 snapshot save failed:', lastError);
            return;
          }
          await new Promise((r) => setTimeout(r, attempt * 250));
        }
      }
      return;
    }

    // Local disk atomic write fallback (dev/test isolation)
    const { payload, docCount, checksumSha256, nextRevision } = buildSnapshotPayload();
    if (docCount === 0 && loadedDocCount > 0) {
      console.warn('[Pardais Durable Store] Blocked attempt to overwrite non-empty local disk state with empty snapshot.');
      return;
    }
    try {
      const filePath = resolveLocalStateFile();
      await mkdir(path.dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmpPath, payload, 'utf8');
      await rename(tmpPath, filePath);
      revision = nextRevision;
      lastSavedAtMs = Date.now();
      lastChecksumSha256 = checksumSha256;
      flushedSeq = Math.max(flushedSeq, targetSeq);
      loadedDocCount = Math.max(loadedDocCount, docCount);
      dirtyDocKeys.clear();
      deletedDocKeys.clear();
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
        if (flushedSeq < beforeSeq) break;
      }
    })().finally(() => {
      flushInFlight = null;
    });
    await flushInFlight;
  }

  function markDirty(
    collectionPath: string,
    docId: string,
    opts: { deferFlush?: boolean; deleted?: boolean; heartbeatOnly?: boolean } = {},
  ): Promise<void> {
    mutationSeq += 1;
    if (collectionPath && docId) {
      const cKey = docCompositeKey(collectionPath, docId);
      if (opts.deleted) {
        deletedDocKeys.add(cKey);
        dirtyDocKeys.delete(cKey);
      } else {
        dirtyDocKeys.add(cKey);
        deletedDocKeys.delete(cKey);
      }
    }
    if (opts.deferFlush) return Promise.resolve();
    if (isCriticalCollectionPath(collectionPath) && !opts.heartbeatOnly) {
      return flushNow();
    }
    const delayMs = opts.heartbeatOnly ? 5000 : 1200;
    if (!debounceTimer) {
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void flushNow();
      }, delayMs);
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
        const heartbeatOnly = isHeartbeatOnlyWrite(collectionPath, data, Boolean(options?.merge));
        if (options?.merge) {
          const prev = col.get(id) || {};
          col.set(id, applyDotPathPatch(prev, normalized));
        } else {
          col.set(id, normalized);
        }
        await markDirty(collectionPath, id, { deferFlush, heartbeatOnly });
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
        await markDirty(collectionPath, id, { deferFlush });
      },
      async create(data: Record<string, any>) {
        return ref._createInternal(data, false);
      },
      async _updateInternal(data: Record<string, any>, deferFlush = false) {
        await ensureHydrated();
        const col = getCollectionMap(collectionPath);
        const prev = col.get(id) || {};
        const heartbeatOnly = isHeartbeatOnlyWrite(collectionPath, data, true);
        col.set(id, applyDotPathPatch(prev, data));
        await markDirty(collectionPath, id, { deferFlush, heartbeatOnly });
      },
      async update(data: Record<string, any>) {
        return ref._updateInternal(data, false);
      },
      async _deleteInternal(deferFlush = false) {
        await ensureHydrated();
        const col = store.get(collectionPath);
        if (col?.delete(id)) {
          await markDirty(collectionPath, id, { deferFlush, deleted: true });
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

  function runWithTxMutex<T>(fn: () => Promise<T>): Promise<T> {
    const prev = txMutex;
    let release!: () => void;
    txMutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    return prev.then(async () => {
      try {
        return await fn();
      } finally {
        release();
      }
    });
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
      const ops: Array<{ col: string; heartbeatOnly?: boolean; run: () => Promise<void> }> = [];
      return {
        set(ref: any, data: Record<string, any>, options?: { merge?: boolean }) {
          const col = String(ref?._collectionPath || '');
          ops.push({
            col,
            heartbeatOnly: isHeartbeatOnlyWrite(col, data, Boolean(options?.merge)),
            run: () => ref._setInternal(data, options, true),
          });
        },
        create(ref: any, data: Record<string, any>) {
          ops.push({ col: String(ref?._collectionPath || ''), run: () => ref._createInternal(data, true) });
        },
        update(ref: any, data: Record<string, any>) {
          const col = String(ref?._collectionPath || '');
          ops.push({
            col,
            heartbeatOnly: isHeartbeatOnlyWrite(col, data, true),
            run: () => ref._updateInternal(data, true),
          });
        },
        delete(ref: any) {
          ops.push({ col: String(ref?._collectionPath || ''), run: () => ref._deleteInternal(true) });
        },
        async commit() {
          await ensureHydrated();
          for (const op of ops) await op.run();
          if (ops.length > 0) {
            const hasCritical = ops.some((o) => isCriticalCollectionPath(o.col) && !o.heartbeatOnly);
            if (hasCritical) {
              await flushNow();
            } else {
              void markDirty('', '', { heartbeatOnly: true });
            }
          }
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      await ensureHydrated();
      return runWithTxMutex(async () => {
        const writes: Array<{ col: string; heartbeatOnly?: boolean; run: () => Promise<void> }> = [];
        const tx = {
          get: (ref: any) => ref.get(),
          set: (ref: any, data: Record<string, any>, options?: { merge?: boolean }) => {
            const col = String(ref?._collectionPath || '');
            writes.push({
              col,
              heartbeatOnly: isHeartbeatOnlyWrite(col, data, Boolean(options?.merge)),
              run: () => ref._setInternal(data, options, true),
            });
          },
          create: (ref: any, data: Record<string, any>) => {
            writes.push({ col: String(ref?._collectionPath || ''), run: () => ref._createInternal(data, true) });
          },
          update: (ref: any, data: Record<string, any>) => {
            const col = String(ref?._collectionPath || '');
            writes.push({
              col,
              heartbeatOnly: isHeartbeatOnlyWrite(col, data, true),
              run: () => ref._updateInternal(data, true),
            });
          },
          delete: (ref: any) => {
            writes.push({ col: String(ref?._collectionPath || ''), run: () => ref._deleteInternal(true) });
          },
        };
        const result = await fn(tx);
        for (const write of writes) await write.run();
        if (writes.length > 0) {
          const hasCritical = writes.some((w) => isCriticalCollectionPath(w.col) && !w.heartbeatOnly);
          if (hasCritical) {
            await flushNow();
          } else {
            void markDirty('', '', { heartbeatOnly: true });
          }
        }
        return result;
      });
    },
  };

  async function createManualBackup(label = 'manual'): Promise<{
    ok: boolean;
    key: string;
    docCount: number;
    revision: number;
    checksumSha256: string;
    savedAt: string;
  }> {
    await ensureHydrated();
    await flushNow();
    initStorageBackend();
    const { payload, docCount, checksumSha256 } = buildSnapshotPayload();
    const safeLabel = String(label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'manual';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    if (r2Client && r2Config) {
      const key = `${r2Config.backupPrefix}/${safeLabel}-${stamp}.json`;
      await r2Client.send(
        new PutObjectCommand({
          Bucket: r2Config.bucket,
          Key: key,
          Body: payload,
          ContentType: 'application/json; charset=utf-8',
          CacheControl: 'no-store',
        }),
      );
      await r2Client.send(
        new PutObjectCommand({
          Bucket: r2Config.bucket,
          Key: `${r2Config.backupPrefix}/latest-verified.json`,
          Body: payload,
          ContentType: 'application/json; charset=utf-8',
          CacheControl: 'no-store',
        }),
      );
      lastVerifiedBackupAtMs = Date.now();
      return {
        ok: true,
        key,
        docCount,
        revision,
        checksumSha256,
        savedAt: new Date(lastVerifiedBackupAtMs).toISOString(),
      };
    }
    const localBackupPath = resolveLocalStateFile().replace(/\.json$/i, `.${safeLabel}-${stamp}.json`);
    await mkdir(path.dirname(localBackupPath), { recursive: true });
    await writeFile(localBackupPath, payload, 'utf8');
    lastVerifiedBackupAtMs = Date.now();
    return {
      ok: true,
      key: localBackupPath,
      docCount,
      revision,
      checksumSha256,
      savedAt: new Date(lastVerifiedBackupAtMs).toISOString(),
    };
  }

  async function listBackups(verifyLatest = false): Promise<BackupEntrySummary[]> {
    initStorageBackend();
    if (!r2Client || !r2Config) return [];
    const res = await r2Client.send(
      new ListObjectsV2Command({
        Bucket: r2Config.bucket,
        Prefix: `${r2Config.backupPrefix}/`,
        MaxKeys: 50,
      }),
    );
    const items: BackupEntrySummary[] = (res.Contents || [])
      .filter((o) => Boolean(o.Key))
      .map((o) => ({
        key: String(o.Key),
        sizeBytes: Number(o.Size || 0),
        lastModified: o.LastModified instanceof Date ? o.LastModified.toISOString() : null,
      }))
      .sort((a, b) => Date.parse(b.lastModified || '') - Date.parse(a.lastModified || ''));

    if (verifyLatest && items.length > 0) {
      const toCheck = items.slice(0, 3);
      await Promise.all(
        toCheck.map(async (entry) => {
          try {
            const loaded = await readSnapshotFromR2Key(entry.key);
            if (loaded.snapshot) {
              entry.verified = true;
              entry.revision = Number(loaded.snapshot.revision || 0);
              entry.docCount = Object.values(loaded.snapshot.collections || {}).reduce(
                (acc, col) => acc + Object.keys(col || {}).length,
                0,
              );
            } else {
              entry.verified = false;
              entry.error = 'Empty backup file.';
            }
          } catch (err) {
            entry.verified = false;
            entry.error = err instanceof Error ? err.message : String(err);
          }
        }),
      );
    }

    return items;
  }

  function getStatus(): DurableFallbackStatus {
    initStorageBackend();
    return {
      driver,
      environment: r2Config?.environment || 'development',
      stateKey: r2Config?.stateKey || resolveLocalStateFile(),
      r2Configured: Boolean(r2Config),
      hydrated: hydrationStatus === 'loaded' || hydrationStatus === 'empty_confirmed',
      hydrationStatus,
      revision,
      documentCount: countDocs(),
      collectionCount: store.size,
      collectionCounts: getCollectionCounts(),
      lastSavedAt: lastSavedAtMs > 0 ? new Date(lastSavedAtMs).toISOString() : null,
      lastVerifiedBackupAt: lastVerifiedBackupAtMs > 0 ? new Date(lastVerifiedBackupAtMs).toISOString() : null,
      lastChecksumSha256,
      lastMergeConflictCount,
      lastError,
    };
  }

  return {
    db,
    ensureHydrated,
    flushNow,
    createManualBackup,
    listBackups,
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
  createManualBackup: (label?: string) => Promise<{
    ok: boolean;
    key: string;
    docCount: number;
    revision: number;
    checksumSha256: string;
    savedAt: string;
  }>;
  listBackups: (verifyLatest?: boolean) => Promise<BackupEntrySummary[]>;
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
    createManualBackup: store.createManualBackup,
    listBackups: store.listBackups,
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

export async function createDurableManualBackup(label?: string) {
  const svc = getLocalFallbackServices();
  return svc.createManualBackup(label);
}

export async function listDurableBackups(verifyLatest = false): Promise<BackupEntrySummary[]> {
  const svc = getLocalFallbackServices();
  return svc.listBackups(verifyLatest);
}

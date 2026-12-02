import { randomUUID } from 'node:crypto';

interface TimestampLike {
  _isTimestamp: true;
  _date: Date;
  toDate: () => Date;
  toMillis: () => number;
  valueOf: () => number;
  toJSON: () => string;
}

function makeTimestamp(date: Date): TimestampLike {
  return {
    _isTimestamp: true,
    _date: date,
    toDate: () => date,
    toMillis: () => date.getTime(),
    valueOf: () => date.getTime(),
    toJSON: () => date.toISOString(),
  };
}

function isTimestampLike(value: any): value is TimestampLike {
  return Boolean(value && typeof value === 'object' && value._isTimestamp === true && value._date instanceof Date);
}

function normalizeValue(value: any): any {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return makeTimestamp(new Date(value.getTime()));
  if (isTimestampLike(value)) return makeTimestamp(new Date(value._date.getTime()));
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

function createInMemoryFirestore() {
  // Map of full collection path -> Map<docId, docData>
  const store = new Map<string, Map<string, Record<string, any>>>();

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
      collection(subName: string) {
        return makeCollectionRef(`${docPath}/${subName}`);
      },
      async get() {
        const col = store.get(collectionPath);
        const existing = col?.get(id);
        return {
          id,
          ref,
          exists: existing !== undefined,
          data: () => (existing !== undefined ? normalizeValue(existing) : undefined),
        };
      },
      async set(data: Record<string, any>, options?: { merge?: boolean }) {
        const col = getCollectionMap(collectionPath);
        const normalized = normalizeValue(data);
        if (options?.merge) {
          const prev = col.get(id) || {};
          col.set(id, { ...prev, ...normalized });
        } else {
          col.set(id, normalized);
        }
      },
      async create(data: Record<string, any>) {
        const col = getCollectionMap(collectionPath);
        if (col.has(id)) {
          throw new Error(`Document already exists: ${docPath}`);
        }
        col.set(id, normalizeValue(data));
      },
      async update(data: Record<string, any>) {
        const col = getCollectionMap(collectionPath);
        const prev = col.get(id) || {};
        col.set(id, { ...prev, ...normalizeValue(data) });
      },
      async delete() {
        const col = store.get(collectionPath);
        col?.delete(id);
      },
    };
    return ref;
  }

  function makeQuery(
    collectionPath: string,
    filters: FilterSpec[] = [],
    orders: OrderSpec[] = [],
    maxCount?: number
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
      return Promise.all(refs.map((ref) => ref.get()));
    },
    batch() {
      const ops: Array<() => Promise<void>> = [];
      return {
        set(ref: any, data: Record<string, any>, options?: { merge?: boolean }) {
          ops.push(() => ref.set(data, options));
        },
        create(ref: any, data: Record<string, any>) {
          ops.push(() => ref.create(data));
        },
        update(ref: any, data: Record<string, any>) {
          ops.push(() => ref.update(data));
        },
        delete(ref: any) {
          ops.push(() => ref.delete());
        },
        async commit() {
          for (const op of ops) await op();
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const writes: Array<() => Promise<void>> = [];
      const tx = {
        get: (ref: any) => ref.get(),
        set: (ref: any, data: Record<string, any>, options?: { merge?: boolean }) => {
          writes.push(() => ref.set(data, options));
        },
        create: (ref: any, data: Record<string, any>) => {
          writes.push(() => ref.create(data));
        },
        update: (ref: any, data: Record<string, any>) => {
          writes.push(() => ref.update(data));
        },
        delete: (ref: any) => {
          writes.push(() => ref.delete());
        },
      };
      const result = await fn(tx);
      for (const write of writes) await write();
      return result;
    },
  };

  return db;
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

let cachedFallback: { auth: any; db: any; isFallback: true } | null = null;

export function getLocalFallbackServices() {
  if (cachedFallback) return cachedFallback;

  const db = createInMemoryFirestore();
  const auth = {
    async verifyIdToken(token: string) {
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
      if (!snap.exists) {
        await userRef.set({
          uid,
          email,
          displayName: name,
          photoURL: picture,
          username: 'pardais' + uid.slice(-6).toLowerCase(),
          accountStatus: 'active',
          coinBalance: 0,
          earningDiamonds: 0,
          totalQualifyingCoinsSpent: 0,
          totalCoinsGifted: 0,
          level: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }

      return { uid, email, name, picture };
    },
  };

  cachedFallback = { auth, db, isFallback: true };
  return cachedFallback;
}

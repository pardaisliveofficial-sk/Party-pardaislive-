/**
 * Pardais Party – Complete Real Coin Agency & Host Agency Engine
 *
 * Non-destructive rules:
 * - Zero auto-seeding of fake/mock agencies.
 * - Full Coin Agency accounting (balance, add/deduct coins, suspend coins, freeze agency, ledger).
 * - Full Host Agency management (host roster, live time given, earnings, target setting,
 *   commission %, and admin force-remove / host release).
 * - User-to-Admin Agency Application & Host Release Request workflows.
 */

export const LEGACY_MOCK_AGENCY_IDS = new Set([
  'pp-ag1024',
  'pp-ag1025',
  'pp-ag1026',
  'pp-ag1027',
  'pp-ag1028',
]);

export type AgencyCategory = 'coin_agency' | 'host_agency';

export interface NormalizedAgency {
  id: string;
  code: string;
  name: string;
  initials: string;
  category: AgencyCategory;
  type: string;
  level: number;
  status: string;
  active: boolean;
  frozen: boolean;
  coinsSuspended: boolean;
  ownerUid: string;
  ownerName: string;
  ownerPermanentId: string;
  whatsapp: string;
  country: string;
  coinBalance: number;
  totalCoinsAdded: number;
  totalCoinsDeducted: number;
  totalCoinsSold: number;
  commissionPercent: number;
  monthlyTargetDiamonds: number;
  monthlyTargetHours: number;
  isLegacyMock: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

function toIsoSafe(val: any): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') {
    try {
      const d = val.toDate();
      return Number.isFinite(d.getTime()) ? d.toISOString() : null;
    } catch {
      return null;
    }
  }
  if (val instanceof Date && Number.isFinite(val.getTime())) return val.toISOString();
  return null;
}

export function inferAgencyCategory(raw: any): AgencyCategory {
  const cat = String(raw?.category || '').trim().toLowerCase();
  if (cat === 'host_agency' || cat === 'host') return 'host_agency';
  if (cat === 'coin_agency' || cat === 'coin') return 'coin_agency';
  const t = String(raw?.type || '').toLowerCase();
  return t.includes('host') ? 'host_agency' : 'coin_agency';
}

export function normalizeAgencyDoc(docId: string, raw: any): NormalizedAgency {
  const data = raw || {};
  const category = inferAgencyCategory(data);
  const code = String(data.code || data.id || docId).trim().toUpperCase();
  const name = String(data.name || 'Agency').trim().slice(0, 90);
  const initials =
    String(data.initials || '')
      .trim()
      .toUpperCase()
      .slice(0, 3) ||
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] || '')
      .join('')
      .toUpperCase() ||
    'AG';
  const frozen = Boolean(data.frozen || String(data.status || '').toUpperCase() === 'FROZEN');
  const coinsSuspended = Boolean(data.coinsSuspended);
  const rawStatus = String(data.status || 'ACTIVE').trim().toUpperCase();
  const status = frozen ? 'FROZEN' : rawStatus || 'ACTIVE';
  const active = !frozen && data.active !== false && status === 'ACTIVE';

  return {
    id: docId,
    code,
    name,
    initials,
    category,
    type: category === 'host_agency' ? 'Host Agency' : 'Coin Agency',
    level: Math.max(1, Math.min(10, Math.floor(Number(data.level || 1)))),
    status,
    active,
    frozen,
    coinsSuspended,
    ownerUid: String(data.ownerUid || '').trim(),
    ownerName: String(data.ownerName || '').trim(),
    ownerPermanentId: String(data.ownerPermanentId || '').trim(),
    whatsapp: String(data.whatsapp || '').trim(),
    country: String(data.country || '').trim(),
    coinBalance: Math.max(0, Math.floor(Number(data.coinBalance || 0))),
    totalCoinsAdded: Math.max(0, Math.floor(Number(data.totalCoinsAdded || 0))),
    totalCoinsDeducted: Math.max(0, Math.floor(Number(data.totalCoinsDeducted || 0))),
    totalCoinsSold: Math.max(0, Math.floor(Number(data.totalCoinsSold || 0))),
    commissionPercent: Math.max(0, Math.min(100, Number(data.commissionPercent ?? (category === 'host_agency' ? 15 : 5)))),
    monthlyTargetDiamonds: Math.max(0, Math.floor(Number(data.monthlyTargetDiamonds || 0))),
    monthlyTargetHours: Math.max(0, Number(data.monthlyTargetHours || 0)),
    isLegacyMock: LEGACY_MOCK_AGENCY_IDS.has(docId.toLowerCase()),
    createdAt: toIsoSafe(data.createdAt),
    updatedAt: toIsoSafe(data.updatedAt),
  };
}

/**
 * Fetches ONLY real stored agencies from `ppAgencies` (never re-seeds mock agencies).
 */
export async function listRealAgencies(db: any): Promise<NormalizedAgency[]> {
  const snap = await db.collection('ppAgencies').limit(200).get().catch(() => ({ docs: [] as any[] }));
  return snap.docs
    .map((d: any) => normalizeAgencyDoc(d.id, d.data()))
    .filter((ag: NormalizedAgency) => ag.status !== 'DELETED')
    .sort((a: NormalizedAgency, b: NormalizedAgency) => {
      const aTime = Date.parse(a.createdAt || '') || 0;
      const bTime = Date.parse(b.createdAt || '') || 0;
      return bTime - aTime || a.name.localeCompare(b.name);
    });
}

/**
 * Computes live broadcast/party duration minutes per host from ppLives and ppPartyRooms + stored user stats.
 */
export async function computeHostLiveMinutesMap(db: any): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const addMins = (uid: string, mins: number) => {
    if (!uid || !Number.isFinite(mins) || mins <= 0) return;
    map.set(uid, Math.round(((map.get(uid) || 0) + mins) * 10) / 10);
  };

  const [livesSnap, roomsSnap] = await Promise.all([
    db.collection('ppLives').limit(400).get().catch(() => ({ docs: [] as any[] })),
    db.collection('ppPartyRooms').limit(400).get().catch(() => ({ docs: [] as any[] })),
  ]);

  const nowMs = Date.now();
  for (const doc of livesSnap.docs) {
    const l = doc.data() || {};
    const uid = String(l.hostUid || l.ownerUid || '').trim();
    if (!uid) continue;
    if (Number(l.durationMinutes || 0) > 0) {
      addMins(uid, Number(l.durationMinutes));
      continue;
    }
    const startMs = l.createdAt?.toDate?.()?.getTime?.() || Date.parse(String(l.createdAt || '')) || 0;
    const endMs =
      l.endedAt?.toDate?.()?.getTime?.() ||
      Date.parse(String(l.endedAt || '')) ||
      (l.active === true || l.status === 'live' ? nowMs : l.updatedAt?.toDate?.()?.getTime?.() || 0);
    if (startMs > 0 && endMs > startMs) {
      const mins = Math.min(720, (endMs - startMs) / 60000);
      addMins(uid, mins);
    }
  }

  for (const doc of roomsSnap.docs) {
    const r = doc.data() || {};
    const uid = String(r.ownerUid || r.hostUid || '').trim();
    if (!uid) continue;
    const startMs = r.createdAt?.toDate?.()?.getTime?.() || Date.parse(String(r.createdAt || '')) || 0;
    const endMs =
      r.endedAt?.toDate?.()?.getTime?.() ||
      (r.active === true ? nowMs : r.updatedAt?.toDate?.()?.getTime?.() || 0);
    if (startMs > 0 && endMs > startMs) {
      const mins = Math.min(720, (endMs - startMs) / 60000);
      addMins(uid, mins);
    }
  }

  return map;
}

/**
 * Resolves a user document by UID, Permanent ID (publicId / permanentId), username, or email.
 */
export async function findUserByIdentifier(db: any, rawIdentifier: string): Promise<{ uid: string; data: any } | null> {
  const needle = String(rawIdentifier || '').trim();
  if (!needle) return null;

  // Direct UID match first
  const direct = await db.collection('ppUsers').doc(needle).get().catch(() => null);
  if (direct?.exists) {
    return { uid: direct.id, data: direct.data() || {} };
  }

  const lower = needle.toLowerCase();
  const upper = needle.toUpperCase();
  const snap = await db.collection('ppUsers').limit(500).get().catch(() => ({ docs: [] as any[] }));
  for (const d of snap.docs) {
    const u = d.data() || {};
    const candidates = [
      d.id,
      String(u.permanentId || ''),
      String(u.publicId || ''),
      String(u.uniqueId || ''),
      String(u.username || ''),
      String(u.email || ''),
    ].map((s) => s.trim());
    if (candidates.some((c) => c && (c.toLowerCase() === lower || c.toUpperCase() === upper))) {
      return { uid: d.id, data: u };
    }
  }
  return null;
}

export async function recordAgencyTransaction(
  db: any,
  entry: {
    agencyId: string;
    agencyCode: string;
    agencyName: string;
    category: AgencyCategory;
    type: string;
    coinDelta?: number;
    previousBalance?: number;
    newBalance?: number;
    note: string;
    actorEmail: string;
    targetUid?: string;
    targetName?: string;
  },
): Promise<void> {
  try {
    await db.collection('ppAgencyTransactions').add({
      agencyId: entry.agencyId,
      agencyCode: entry.agencyCode,
      agencyName: entry.agencyName,
      category: entry.category,
      type: entry.type,
      coinDelta: Number(entry.coinDelta || 0),
      previousBalance: Number(entry.previousBalance || 0),
      newBalance: Number(entry.newBalance || 0),
      note: String(entry.note || '').slice(0, 300),
      actorEmail: String(entry.actorEmail || ''),
      targetUid: String(entry.targetUid || ''),
      targetName: String(entry.targetName || ''),
      createdAt: new Date(),
    });
  } catch {
    // Non-fatal
  }
}

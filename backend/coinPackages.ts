/**
 * Pardais Party – Official Coin Package Catalog & Custom Coin Pricing Engine
 *
 * Official conversion rate:
 *   10,000 PKR = 100,000 Coins  (1 PKR = 10 Coins)
 *
 * Non-destructive Firestore collection: `ppCoinPackages`
 * - Seeds missing default packages without ever overwriting admin edits.
 * - Backward compatible with legacy SafePay package IDs (`pkg_5000`..`pkg_250000`).
 */

export const OFFICIAL_COINS_PER_PKR = 10;
export const CUSTOM_COIN_MIN = 500;
export const CUSTOM_COIN_MAX = 1_000_000;
export const CUSTOM_COIN_STEP = 500;

export interface CoinPackageRecord {
  productId: string;
  googlePlayProductId: string;
  name: string;
  coins: number;
  pricePkr: number;
  popular: boolean;
  badgeText: string;
  active: boolean;
  playStoreEnabled: boolean;
  websiteEnabled: boolean;
  displayOrder: number;
  updatedAt?: string | null;
  updatedBy?: string;
}

export const OFFICIAL_COIN_PACKAGES: readonly CoinPackageRecord[] = [
  {
    productId: 'coins_500',
    googlePlayProductId: 'coins_500',
    name: '500 Coins',
    coins: 500,
    pricePkr: 50,
    popular: false,
    badgeText: '',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 1,
  },
  {
    productId: 'coins_1000',
    googlePlayProductId: 'coins_1000',
    name: '1,000 Coins',
    coins: 1000,
    pricePkr: 100,
    popular: false,
    badgeText: '',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 2,
  },
  {
    productId: 'coins_2500',
    googlePlayProductId: 'coins_2500',
    name: '2,500 Coins',
    coins: 2500,
    pricePkr: 250,
    popular: false,
    badgeText: '',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 3,
  },
  {
    productId: 'coins_5000',
    googlePlayProductId: 'coins_5000',
    name: '5,000 Coins',
    coins: 5000,
    pricePkr: 500,
    popular: false,
    badgeText: '',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 4,
  },
  {
    productId: 'coins_10000',
    googlePlayProductId: 'coins_10000',
    name: '10,000 Coins',
    coins: 10000,
    pricePkr: 1000,
    popular: true,
    badgeText: 'POPULAR',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 5,
  },
  {
    productId: 'coins_25000',
    googlePlayProductId: 'coins_25000',
    name: '25,000 Coins',
    coins: 25000,
    pricePkr: 2500,
    popular: false,
    badgeText: '',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 6,
  },
  {
    productId: 'coins_50000',
    googlePlayProductId: 'coins_50000',
    name: '50,000 Coins',
    coins: 50000,
    pricePkr: 5000,
    popular: true,
    badgeText: 'MOST POPULAR',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 7,
  },
  {
    productId: 'coins_100000',
    googlePlayProductId: 'coins_100000',
    name: '100,000 Coins',
    coins: 100000,
    pricePkr: 10000,
    popular: false,
    badgeText: '',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 8,
  },
  {
    productId: 'coins_250000',
    googlePlayProductId: 'coins_250000',
    name: '250,000 Coins',
    coins: 250000,
    pricePkr: 25000,
    popular: false,
    badgeText: '',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 9,
  },
  {
    productId: 'coins_500000',
    googlePlayProductId: 'coins_500000',
    name: '500,000 Coins',
    coins: 500000,
    pricePkr: 50000,
    popular: false,
    badgeText: '',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 10,
  },
  {
    productId: 'coins_1000000',
    googlePlayProductId: 'coins_1000000',
    name: '1,000,000 Coins',
    coins: 1000000,
    pricePkr: 100000,
    popular: false,
    badgeText: 'VIP PACK',
    active: true,
    playStoreEnabled: true,
    websiteEnabled: true,
    displayOrder: 11,
  },
] as const;

export const LEGACY_PACKAGE_ID_ALIASES: Record<string, string> = {
  pkg_500: 'coins_500',
  pkg_1000: 'coins_1000',
  pkg_2500: 'coins_2500',
  pkg_5000: 'coins_5000',
  pkg_10000: 'coins_10000',
  pkg_25000: 'coins_25000',
  pkg_50000: 'coins_50000',
  pkg_100000: 'coins_100000',
  pkg_250000: 'coins_250000',
  pkg_500000: 'coins_500000',
  pkg_1000000: 'coins_1000000',
};

const DEFAULT_PACKAGE_MAP = new Map<string, CoinPackageRecord>(
  OFFICIAL_COIN_PACKAGES.map((pkg) => [pkg.productId, pkg]),
);

function toIsoSafe(val: any): string | null {
  if (!val) return null;
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return null;
    }
  }
  if (val instanceof Date && Number.isFinite(val.getTime())) return val.toISOString();
  return null;
}

export function sanitizeProductId(raw: unknown): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 48);
  if (!cleaned) return '';
  return LEGACY_PACKAGE_ID_ALIASES[cleaned] || cleaned;
}

export function normalizeCoinPackageDoc(id: string, raw: any): CoinPackageRecord {
  const productId = sanitizeProductId(raw?.productId || id) || id;
  const fallback = DEFAULT_PACKAGE_MAP.get(productId);
  const coins = Math.max(
    1,
    Math.floor(Number(raw?.coins ?? fallback?.coins ?? 500)),
  );
  const pricePkr = Math.max(
    1,
    Math.round(Number(raw?.pricePkr ?? fallback?.pricePkr ?? Math.max(1, Math.round(coins / OFFICIAL_COINS_PER_PKR)))),
  );
  const googlePlayProductId =
    sanitizeProductId(raw?.googlePlayProductId || fallback?.googlePlayProductId || productId) || productId;
  const popular = raw?.popular !== undefined ? Boolean(raw.popular) : Boolean(fallback?.popular);
  const badgeText =
    raw?.badgeText !== undefined
      ? String(raw.badgeText || '').trim().slice(0, 24)
      : popular
        ? fallback?.badgeText || 'POPULAR'
        : fallback?.badgeText || '';
  const displayOrder = Math.max(
    1,
    Math.floor(Number(raw?.displayOrder ?? fallback?.displayOrder ?? 99)),
  );
  return {
    productId,
    googlePlayProductId,
    name: String(raw?.name || `${coins.toLocaleString()} Coins`).trim().slice(0, 48),
    coins,
    pricePkr,
    popular,
    badgeText,
    active: raw?.active !== undefined ? Boolean(raw.active) : true,
    playStoreEnabled: raw?.playStoreEnabled !== undefined ? Boolean(raw.playStoreEnabled) : true,
    websiteEnabled: raw?.websiteEnabled !== undefined ? Boolean(raw.websiteEnabled) : true,
    displayOrder,
    updatedAt: toIsoSafe(raw?.updatedAt),
    updatedBy: String(raw?.updatedBy || ''),
  };
}

let seededOnce = false;

/**
 * Non-destructively ensures all 11 official coin packages exist in `ppCoinPackages`.
 * Existing admin-edited packages are NEVER overwritten.
 */
export async function ensureDefaultCoinPackagesSeeded(db: any, forceCheck = false): Promise<void> {
  if (seededOnce && !forceCheck) return;
  try {
    const existingSnap = await db.collection('ppCoinPackages').limit(100).get();
    const existingIds = new Set(existingSnap.docs.map((d: any) => d.id));
    const now = new Date();
    const writes: Promise<any>[] = [];
    for (const pkg of OFFICIAL_COIN_PACKAGES) {
      if (!existingIds.has(pkg.productId)) {
        writes.push(
          db.collection('ppCoinPackages').doc(pkg.productId).set({
            ...pkg,
            createdAt: now,
            updatedAt: now,
            updatedBy: 'system_seed',
          }),
        );
      }
    }
    if (writes.length > 0) {
      await Promise.all(writes);
    }
    seededOnce = true;
  } catch (err) {
    console.warn('[coinPackages] Seed check skipped:', err instanceof Error ? err.message : String(err));
  }
}

export async function getCoinPackagesCatalog(
  db: any,
  opts?: { includeInactive?: boolean; forceRefresh?: boolean },
): Promise<CoinPackageRecord[]> {
  await ensureDefaultCoinPackagesSeeded(db, Boolean(opts?.forceRefresh));
  try {
    const snap = await db.collection('ppCoinPackages').limit(100).get();
    const byId = new Map<string, CoinPackageRecord>();
    for (const def of OFFICIAL_COIN_PACKAGES) {
      byId.set(def.productId, { ...def });
    }
    for (const doc of snap.docs) {
      const normalized = normalizeCoinPackageDoc(doc.id, doc.data());
      byId.set(normalized.productId, normalized);
    }
    const all = Array.from(byId.values()).sort(
      (a, b) => a.displayOrder - b.displayOrder || a.coins - b.coins,
    );
    return opts?.includeInactive ? all : all.filter((p) => p.active);
  } catch {
    return OFFICIAL_COIN_PACKAGES.map((p) => ({ ...p }));
  }
}

export async function saveCoinPackageConfig(
  db: any,
  input: Partial<CoinPackageRecord> & { productId: string },
  adminEmail: string,
): Promise<CoinPackageRecord> {
  const productId = sanitizeProductId(input.productId);
  if (!productId || !/^[a-z][a-z0-9_]{2,47}$/.test(productId)) {
    throw new Error('Invalid product ID. Use letters, digits, and underscores (e.g. coins_500).');
  }
  const coins = Math.floor(Number(input.coins));
  if (!Number.isSafeInteger(coins) || coins < 100 || coins > 10_000_000) {
    throw new Error('Coins must be an integer between 100 and 10,000,000.');
  }
  const pricePkr = Math.round(Number(input.pricePkr));
  if (!Number.isSafeInteger(pricePkr) || pricePkr < 10 || pricePkr > 10_000_000) {
    throw new Error('Price PKR must be an integer between Rs. 10 and Rs. 10,000,000.');
  }

  const ref = db.collection('ppCoinPackages').doc(productId);
  const existingSnap = await ref.get();
  const existing = existingSnap.exists ? existingSnap.data() || {} : {};
  const fallback = DEFAULT_PACKAGE_MAP.get(productId);
  const now = new Date();
  const googlePlayProductId =
    sanitizeProductId(input.googlePlayProductId || existing.googlePlayProductId || fallback?.googlePlayProductId || productId) ||
    productId;
  const popular = input.popular !== undefined ? Boolean(input.popular) : Boolean(existing.popular ?? fallback?.popular ?? false);
  const badgeText =
    input.badgeText !== undefined
      ? String(input.badgeText || '').trim().slice(0, 24)
      : String(existing.badgeText ?? (popular ? 'POPULAR' : fallback?.badgeText ?? ''));

  const payload: Record<string, any> = {
    productId,
    googlePlayProductId,
    name: String(input.name || `${coins.toLocaleString()} Coins`).trim().slice(0, 48),
    coins,
    pricePkr,
    popular,
    badgeText,
    active: input.active !== undefined ? Boolean(input.active) : existing.active !== false,
    playStoreEnabled:
      input.playStoreEnabled !== undefined ? Boolean(input.playStoreEnabled) : existing.playStoreEnabled !== false,
    websiteEnabled:
      input.websiteEnabled !== undefined ? Boolean(input.websiteEnabled) : existing.websiteEnabled !== false,
    displayOrder: Math.max(
      1,
      Math.floor(Number(input.displayOrder ?? existing.displayOrder ?? fallback?.displayOrder ?? 50)),
    ),
    updatedAt: now,
    updatedBy: String(adminEmail || 'super_admin'),
  };
  if (!existingSnap.exists) {
    payload.createdAt = now;
  }

  await ref.set(payload, { merge: true });
  const saved = await ref.get();
  return normalizeCoinPackageDoc(productId, saved.data());
}

export async function resetDefaultCoinPackages(
  db: any,
  adminEmail: string,
): Promise<CoinPackageRecord[]> {
  const now = new Date();
  await Promise.all(
    OFFICIAL_COIN_PACKAGES.map((pkg) =>
      db.collection('ppCoinPackages').doc(pkg.productId).set(
        {
          ...pkg,
          updatedAt: now,
          updatedBy: String(adminEmail || 'super_admin'),
        },
        { merge: true },
      ),
    ),
  );
  return getCoinPackagesCatalog(db, { includeInactive: true, forceRefresh: true });
}

export function validateCustomCoinPurchase(rawCoins: unknown): {
  ok: true;
  productId: string;
  coins: number;
  pricePkr: number;
  label: string;
  isCustom: true;
} | {
  ok: false;
  error: string;
} {
  const coins = Number(rawCoins);
  if (!Number.isSafeInteger(coins)) {
    return { ok: false, error: 'Custom Coins must be a whole number.' };
  }
  if (coins < CUSTOM_COIN_MIN) {
    return {
      ok: false,
      error: `Minimum custom purchase is ${CUSTOM_COIN_MIN.toLocaleString()} Coins (Rs. ${(CUSTOM_COIN_MIN / OFFICIAL_COINS_PER_PKR).toLocaleString()}).`,
    };
  }
  if (coins > CUSTOM_COIN_MAX) {
    return {
      ok: false,
      error: `Maximum custom purchase is ${CUSTOM_COIN_MAX.toLocaleString()} Coins (Rs. ${(CUSTOM_COIN_MAX / OFFICIAL_COINS_PER_PKR).toLocaleString()}).`,
    };
  }
  if (coins % CUSTOM_COIN_STEP !== 0) {
    return {
      ok: false,
      error: `Custom Coins must be in increments of ${CUSTOM_COIN_STEP.toLocaleString()} Coins (10 Coins = Rs. 1).`,
    };
  }
  const pricePkr = coins / OFFICIAL_COINS_PER_PKR;
  return {
    ok: true,
    productId: `custom_${coins}`,
    coins,
    pricePkr,
    label: `${coins.toLocaleString()} Coins (Custom)`,
    isCustom: true,
  };
}

export async function resolveCoinPackageByProductId(
  db: any,
  rawProductId: unknown,
  opts?: { allowInactive?: boolean; requirePlayStore?: boolean; requireWebsite?: boolean },
): Promise<CoinPackageRecord | null> {
  const canonicalId = sanitizeProductId(rawProductId);
  if (!canonicalId) return null;
  const catalog = await getCoinPackagesCatalog(db, { includeInactive: true });
  const match = catalog.find(
    (pkg) => pkg.productId === canonicalId || pkg.googlePlayProductId === canonicalId,
  );
  if (!match) return null;
  if (!opts?.allowInactive && !match.active) return null;
  if (opts?.requirePlayStore && !match.playStoreEnabled) return null;
  if (opts?.requireWebsite && !match.websiteEnabled) return null;
  return match;
}

export async function resolveWebsiteCoinPurchase(
  db: any,
  input: { packageId?: unknown; productId?: unknown; customCoins?: unknown },
): Promise<
  | {
      ok: true;
      id: string;
      coins: number;
      pricePkr: number;
      label: string;
      isCustom: boolean;
    }
  | { ok: false; error: string }
> {
  const rawCustom = input.customCoins;
  const hasCustom = rawCustom !== undefined && rawCustom !== null && String(rawCustom).trim() !== '';
  if (hasCustom) {
    const custom = validateCustomCoinPurchase(rawCustom);
    if (!custom.ok) return custom;
    return {
      ok: true,
      id: custom.productId,
      coins: custom.coins,
      pricePkr: custom.pricePkr,
      label: custom.label,
      isCustom: true,
    };
  }

  const requestedId = input.productId ?? input.packageId;
  const pkg = await resolveCoinPackageByProductId(db, requestedId, { requireWebsite: true });
  if (!pkg) {
    return { ok: false, error: 'Selected coin package is not available. Please choose an active package.' };
  }
  return {
    ok: true,
    id: pkg.productId,
    coins: pkg.coins,
    pricePkr: pkg.pricePkr,
    label: pkg.name,
    isCustom: false,
  };
}

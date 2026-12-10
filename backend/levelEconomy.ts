import { randomUUID } from 'node:crypto';

export interface LevelRow {
  level: number;
  stepCoins: number;
  cumulativeCoins: number;
  totalCoins: number;
  pkrValue: number;
  tier: string;
}

export interface LevelBandSummary {
  label: string;
  startLevel: number;
  endLevel: number;
  coinsPerLevel: number;
  totalCoinsInBand: number;
  pkrValueOfBand: number;
}

export interface LevelMilestoneCheckpoint {
  level: number;
  cumulativeCoins: number;
  pkrValue: number;
}

export interface LevelEligibilityRules {
  calculateFromEligibleGiftingOnly: boolean;
  excludeWalletBalance: boolean;
  refundsQualify: boolean;
  chargebacksQualify: boolean;
  adminAddedCoinsQualify: boolean;
  testCoinsQualify: boolean;
}

export interface LevelConfigDocument {
  schemaVersion: number;
  maxLevel: number;
  coinsPerPkr: number;
  pkrPerCoin: number;
  pkrPer100kCoins: number;
  level100TotalCoins: number;
  level100PkrValue: number;
  version: number;
  updatedAt: string | null;
  updatedBy: string;
  eligibilityRules: LevelEligibilityRules;
  bands: LevelBandSummary[];
  milestones: LevelMilestoneCheckpoint[];
  levels: LevelRow[];
}

export interface LevelProgressResult {
  level: number;
  totalQualifyingCoinsSpent: number;
  currentLevelFloor: number;
  nextLevel: number | null;
  nextLevelCoinsRequired: number;
  coinsIntoCurrentLevel: number;
  coinsNeededForNextStep: number;
  coinsRemainingForNext: number;
  progressPct: number;
  coinsPerPkr: number;
  pkrPer100kCoins: number;
}

export const LEVEL_SCHEMA_VERSION = 2; // v2 = Official 0-100 chart (101 rows, Lv 0 = 0 Coins, Lv 100 = 100,000,000 Coins)
export const MAX_LEVEL = 100;
export const COINS_PER_PKR = 10; // 1,000 Coins = PKR 100 | 1 Coin = PKR 0.10 | 100,000 Coins = PKR 10,000
export const PKR_PER_COIN = 0.1;
export const PKR_PER_100K_COINS = 10000;

export const LEVEL_BAND_RANGES: ReadonlyArray<{ label: string; startLevel: number; endLevel: number }> = [
  { label: '1–10', startLevel: 1, endLevel: 10 },
  { label: '11–20', startLevel: 11, endLevel: 20 },
  { label: '21–30', startLevel: 21, endLevel: 30 },
  { label: '31–50', startLevel: 31, endLevel: 50 },
  { label: '51–70', startLevel: 51, endLevel: 70 },
  { label: '71–90', startLevel: 71, endLevel: 90 },
  { label: '91–100', startLevel: 91, endLevel: 100 },
];

export const MILESTONE_CHECKPOINT_LEVELS: readonly number[] = [10, 20, 30, 50, 70, 90, 100];

export const DEFAULT_ELIGIBILITY_RULES: LevelEligibilityRules = {
  calculateFromEligibleGiftingOnly: true,
  excludeWalletBalance: true,
  refundsQualify: false,
  chargebacksQualify: false,
  adminAddedCoinsQualify: false,
  testCoinsQualify: false,
};

export function sanitizeEligibilityRules(raw: any): LevelEligibilityRules {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    calculateFromEligibleGiftingOnly: true,
    excludeWalletBalance: true,
    refundsQualify: Boolean(src.refundsQualify === true),
    chargebacksQualify: Boolean(src.chargebacksQualify === true),
    adminAddedCoinsQualify: Boolean(src.adminAddedCoinsQualify === true),
    testCoinsQualify: Boolean(src.testCoinsQualify === true),
  };
}

export function buildLevelBands(rows: LevelRow[] = DEFAULT_LEVEL_ROWS): LevelBandSummary[] {
  const table = rows.length === 101 ? rows : DEFAULT_LEVEL_ROWS;
  return LEVEL_BAND_RANGES.map(({ label, startLevel, endLevel }) => {
    let totalCoinsInBand = 0;
    const count = Math.max(1, endLevel - startLevel + 1);
    for (let lv = startLevel; lv <= endLevel; lv++) {
      totalCoinsInBand += Math.max(0, Math.floor(Number(table[lv]?.stepCoins || 0)));
    }
    const coinsPerLevel = Math.round(totalCoinsInBand / count);
    const pkrValueOfBand = Math.round((totalCoinsInBand / COINS_PER_PKR) * 100) / 100;
    return {
      label,
      startLevel,
      endLevel,
      coinsPerLevel,
      totalCoinsInBand,
      pkrValueOfBand,
    };
  });
}

export function buildMilestoneCheckpoints(rows: LevelRow[] = DEFAULT_LEVEL_ROWS): LevelMilestoneCheckpoint[] {
  const table = rows.length === 101 ? rows : DEFAULT_LEVEL_ROWS;
  return MILESTONE_CHECKPOINT_LEVELS.map((lv) => {
    const row = table[lv] || DEFAULT_LEVEL_ROWS[lv];
    return {
      level: lv,
      cumulativeCoins: Math.max(0, Math.floor(Number(row?.cumulativeCoins || 0))),
      pkrValue: Number(row?.pkrValue ?? Math.round((Number(row?.cumulativeCoins || 0) / COINS_PER_PKR) * 100) / 100),
    };
  });
}

export function getTierNameForLevel(level: number): string {
  if (level <= 0) return 'Starter';
  if (level <= 10) return 'Bronze';
  if (level <= 20) return 'Silver';
  if (level <= 30) return 'Gold';
  if (level <= 40) return 'Platinum';
  if (level <= 50) return 'Diamond';
  if (level <= 60) return 'Ruby';
  if (level <= 70) return 'Sapphire';
  if (level <= 80) return 'Emerald';
  if (level <= 90) return 'Royal';
  return 'Mythic';
}

/**
 * Official Pardais Party 0–100 Level Coin Chart (101 rows: Level 0 through Level 100).
 * Rate: 1,000 Coins = PKR 100 (1 Coin = PKR 0.10 / 10 Coins = PKR 1) | Level 100 = 100,000,000 Coins = PKR 10,000,000 (1 Crore)
 *
 * - Level 0:       0 Coins (starting level for every new user)
 * - Levels 1–10:   60,000 Coins/level  -> Level 10  =    600,000 Coins (PKR 60,000)
 * - Levels 11–20: 140,000 Coins/level  -> Level 20  =  2,000,000 Coins (PKR 200,000)
 * - Levels 21–30: 400,000 Coins/level  -> Level 30  =  6,000,000 Coins (PKR 600,000)
 * - Levels 31–50: 700,000 Coins/level  -> Level 50  = 20,000,000 Coins (PKR 2,000,000)
 * - Levels 51–70: 1,200,000 Coins/lvl  -> Level 70  = 44,000,000 Coins (PKR 4,400,000)
 * - Levels 71–90: 1,600,000 Coins/lvl  -> Level 90  = 76,000,000 Coins (PKR 7,600,000)
 * - Levels 91–100: 2,400,000 Coins/lvl -> Level 100 = 100,000,000 Coins (PKR 10,000,000)
 */
export function getOfficialStepCoinsForLevel(level: number): number {
  if (level <= 0) return 0;
  if (level <= 10) return 60000;
  if (level <= 20) return 140000;
  if (level <= 30) return 400000;
  if (level <= 50) return 700000;
  if (level <= 70) return 1200000;
  if (level <= 90) return 1600000;
  return 2400000;
}

export function buildDefaultLevelRows(): LevelRow[] {
  let cumulative = 0;
  return Array.from({ length: 101 }, (_, level) => {
    const stepCoins = getOfficialStepCoinsForLevel(level);
    cumulative += stepCoins;
    const pkrValue = Math.round((cumulative / COINS_PER_PKR) * 100) / 100;
    return {
      level,
      stepCoins,
      cumulativeCoins: cumulative,
      totalCoins: cumulative,
      pkrValue,
      tier: getTierNameForLevel(level),
    };
  });
}

export const DEFAULT_LEVEL_ROWS: LevelRow[] = buildDefaultLevelRows();

/**
 * Resolves a user's authoritative current level (0–100).
 * Every new user and any legacy account with 0 qualifying coins spent (without explicit admin override)
 * starts cleanly at Level 0.
 */
export function resolveUserLevel(userData: Record<string, any> | null | undefined, fallbackLevel = 0): number {
  if (!userData || typeof userData !== 'object') {
    return Math.max(0, Math.min(100, Math.floor(Number(fallbackLevel || 0))));
  }
  const spent = Math.max(
    0,
    Math.floor(Number(userData.totalQualifyingCoinsSpent ?? userData.totalCoinsGifted ?? 0)),
  );
  const rawLevel = userData.level ?? userData.userLevel;
  const parsed =
    rawLevel !== undefined && rawLevel !== null && Number.isFinite(Number(rawLevel))
      ? Math.max(0, Math.min(100, Math.floor(Number(rawLevel))))
      : Math.max(0, Math.min(100, Math.floor(Number(fallbackLevel || 0))));

  if (spent <= 0 && parsed === 1 && !userData.adminLevelOverride) {
    return 0;
  }
  return parsed;
}

export function normalizeLevelRows(rawRows: any, schemaVersion?: number): LevelRow[] {
  // Automatically upgrade legacy v1 100-row (1..100) configs to the approved 0..100 (101-row) economy
  if (!Array.isArray(rawRows) || rawRows.length !== 101 || Number(schemaVersion || 0) < LEVEL_SCHEMA_VERSION) {
    return DEFAULT_LEVEL_ROWS;
  }
  const normalized: LevelRow[] = [];
  let runningTotal = 0;
  for (let level = 0; level <= 100; level++) {
    const item = rawRows[level] || {};
    const defaultRow = DEFAULT_LEVEL_ROWS[level];
    if (level === 0) {
      runningTotal = 0;
      normalized.push({
        level: 0,
        stepCoins: 0,
        cumulativeCoins: 0,
        totalCoins: 0,
        pkrValue: 0,
        tier: getTierNameForLevel(0),
      });
      continue;
    }
    const parsedStep = Math.floor(Number(item.stepCoins));
    const stepCoins = Number.isFinite(parsedStep) && parsedStep > 0 ? parsedStep : defaultRow.stepCoins;
    runningTotal += stepCoins;
    const pkrValue = Math.round((runningTotal / COINS_PER_PKR) * 100) / 100;
    normalized.push({
      level,
      stepCoins,
      cumulativeCoins: runningTotal,
      totalCoins: runningTotal,
      pkrValue,
      tier: getTierNameForLevel(level),
    });
  }
  return normalized;
}

export async function getLevelConfig(db: any): Promise<LevelConfigDocument> {
  try {
    const snap = await db.collection('ppAdminConfig').doc('levelConfig').get();
    if (snap.exists) {
      const data = snap.data() || {};
      const sv = Number(data.schemaVersion || 1);
      const levels = normalizeLevelRows(data.levels, sv);
      const maxRow = levels[100] || DEFAULT_LEVEL_ROWS[100];
      return {
        schemaVersion: LEVEL_SCHEMA_VERSION,
        maxLevel: MAX_LEVEL,
        coinsPerPkr: COINS_PER_PKR,
        pkrPerCoin: PKR_PER_COIN,
        pkrPer100kCoins: PKR_PER_100K_COINS,
        level100TotalCoins: maxRow.cumulativeCoins,
        level100PkrValue: maxRow.pkrValue,
        version: Math.max(1, Number(data.version || 1)),
        updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() || (typeof data.updatedAt === 'string' ? data.updatedAt : null),
        updatedBy: String(data.updatedBy || ''),
        eligibilityRules: sanitizeEligibilityRules(data.eligibilityRules),
        bands: buildLevelBands(levels),
        milestones: buildMilestoneCheckpoints(levels),
        levels,
      };
    }
  } catch {
    // Fall back safely to official 0-100 table
  }
  const defaultMaxRow = DEFAULT_LEVEL_ROWS[100];
  return {
    schemaVersion: LEVEL_SCHEMA_VERSION,
    maxLevel: MAX_LEVEL,
    coinsPerPkr: COINS_PER_PKR,
    pkrPerCoin: PKR_PER_COIN,
    pkrPer100kCoins: PKR_PER_100K_COINS,
    level100TotalCoins: defaultMaxRow.cumulativeCoins,
    level100PkrValue: defaultMaxRow.pkrValue,
    version: 1,
    updatedAt: null,
    updatedBy: 'system',
    eligibilityRules: { ...DEFAULT_ELIGIBILITY_RULES },
    bands: buildLevelBands(DEFAULT_LEVEL_ROWS),
    milestones: buildMilestoneCheckpoints(DEFAULT_LEVEL_ROWS),
    levels: DEFAULT_LEVEL_ROWS,
  };
}

export function validateAndSanitizeLevelRows(
  inputRows: any[],
): { ok: true; rows: LevelRow[] } | { ok: false; error: string } {
  if (!Array.isArray(inputRows) || inputRows.length !== 101) {
    return { ok: false, error: 'Level table must contain exactly 101 levels (Level 0 through Level 100).' };
  }
  const rows: LevelRow[] = [];
  let running = 0;
  for (let level = 0; level <= 100; level++) {
    const item = inputRows[level] || {};
    if (level === 0) {
      rows.push({
        level: 0,
        stepCoins: 0,
        cumulativeCoins: 0,
        totalCoins: 0,
        pkrValue: 0,
        tier: getTierNameForLevel(0),
      });
      continue;
    }
    const stepCoins = Math.floor(Number(item.stepCoins));
    if (!Number.isFinite(stepCoins) || stepCoins < 100 || stepCoins > 500000000) {
      return { ok: false, error: `Level ${level} step coins must be between 100 and 500,000,000.` };
    }
    running += stepCoins;
    const pkrValue = Math.round((running / COINS_PER_PKR) * 100) / 100;
    rows.push({
      level,
      stepCoins,
      cumulativeCoins: running,
      totalCoins: running,
      pkrValue,
      tier: getTierNameForLevel(level),
    });
  }
  return { ok: true, rows };
}

export function computeLevelProgress(
  totalQualifyingCoinsSpent: number,
  levels: LevelRow[] = DEFAULT_LEVEL_ROWS,
  existingLevel = 0,
): LevelProgressResult {
  const spent = Math.max(0, Math.floor(Number(totalQualifyingCoinsSpent || 0)));
  const table = levels.length === 101 ? levels : DEFAULT_LEVEL_ROWS;

  let calculatedLevel = 0;
  for (let i = 0; i < table.length; i++) {
    if (spent >= table[i].cumulativeCoins) {
      calculatedLevel = table[i].level;
    } else {
      break;
    }
  }

  // User levels must NEVER decrease
  const stored = Math.max(0, Math.min(100, Math.floor(Number(existingLevel || 0))));
  const level = Math.max(calculatedLevel, stored);
  const currentRow = table[level] || table[0];
  const nextRow = level < 100 ? table[level + 1] : null;

  if (!nextRow) {
    return {
      level: 100,
      totalQualifyingCoinsSpent: spent,
      currentLevelFloor: currentRow.cumulativeCoins,
      nextLevel: null,
      nextLevelCoinsRequired: currentRow.cumulativeCoins,
      coinsIntoCurrentLevel: 0,
      coinsNeededForNextStep: 0,
      coinsRemainingForNext: 0,
      progressPct: 100,
      coinsPerPkr: COINS_PER_PKR,
      pkrPer100kCoins: PKR_PER_100K_COINS,
    };
  }

  const floor = currentRow.cumulativeCoins;
  const target = nextRow.cumulativeCoins;
  const span = Math.max(1, target - floor);
  const into = Math.max(0, spent - floor);
  const remaining = Math.max(0, target - spent);
  const progressPct = Math.max(0, Math.min(99, Math.floor((into / span) * 100)));

  return {
    level,
    totalQualifyingCoinsSpent: spent,
    currentLevelFloor: floor,
    nextLevel: nextRow.level,
    nextLevelCoinsRequired: target,
    coinsIntoCurrentLevel: into,
    coinsNeededForNextStep: span,
    coinsRemainingForNext: remaining,
    progressPct,
    coinsPerPkr: COINS_PER_PKR,
    pkrPer100kCoins: PKR_PER_100K_COINS,
  };
}

export function applyQualifyingGiftSpendInTx(
  tx: any,
  db: any,
  params: {
    uid: string;
    displayName: string;
    photoURL: string;
    senderData: Record<string, any>;
    coinsSpent: number;
    roomType: 'party' | 'live';
    roomId: string;
    levelConfig: LevelConfigDocument;
    now: Date;
  },
) {
  const { uid, displayName, photoURL, senderData, coinsSpent, roomType, roomId, levelConfig, now } = params;
  const prevSpent = Math.max(
    0,
    Math.floor(Number(senderData.totalQualifyingCoinsSpent ?? senderData.totalCoinsGifted ?? 0)),
  );
  const nextSpent = prevSpent + Math.max(0, Math.floor(coinsSpent));
  const prevLevel = resolveUserLevel(senderData, 0);
  const progress = computeLevelProgress(nextSpent, levelConfig.levels, prevLevel);
  const leveledUp = progress.level > prevLevel;

  const senderLevelPatch: Record<string, any> = {
    totalQualifyingCoinsSpent: nextSpent,
    totalCoinsGifted: nextSpent,
    level: progress.level,
    nextLevelCoinsRequired: progress.nextLevelCoinsRequired,
    levelProgressPct: progress.progressPct,
  };

  let levelUpEvent: Record<string, any> | null = null;
  if (leveledUp) {
    const eventId = `lvl_${uid.slice(0, 8)}_${progress.level}_${randomUUID().slice(0, 6)}`;
    senderLevelPatch.lastLevelUpAt = now;
    levelUpEvent = {
      id: eventId,
      type: 'level_up',
      uid,
      displayName: displayName || 'Pardais Member',
      photoURL: photoURL || '',
      previousLevel: prevLevel,
      newLevel: progress.level,
      tier: getTierNameForLevel(progress.level),
      totalQualifyingCoinsSpent: nextSpent,
      roomType,
      roomId,
      message: `Congratulations! ${displayName || 'Pardais Member'} has reached Level ${progress.level}!`,
      personalMessage: `You have reached Level ${progress.level}!`,
      createdAt: now,
      createdAtMs: now.getTime(),
    };

    tx.set(db.collection('ppLevelHistory').doc(eventId), levelUpEvent);
    tx.set(db.collection('ppUsers').doc(uid).collection('levelHistory').doc(eventId), levelUpEvent);
    if (roomId) {
      const parentCol = roomType === 'party' ? 'ppPartyRooms' : 'ppLiveStreams';
      tx.set(db.collection(parentCol).doc(roomId).collection('roomEvents').doc(eventId), levelUpEvent);
    }
  }

  return {
    senderLevelPatch,
    leveledUp,
    previousLevel: prevLevel,
    newLevel: progress.level,
    levelProgress: progress,
    levelUpEvent: levelUpEvent ? { ...levelUpEvent, createdAt: now.toISOString() } : null,
  };
}

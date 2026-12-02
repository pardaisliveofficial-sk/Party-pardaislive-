import { randomUUID } from 'node:crypto';

export interface LevelRow {
  level: number;
  stepCoins: number;
  cumulativeCoins: number;
  pkrValue: number;
  tier: string;
}

export interface LevelConfigDocument {
  coinsPerPkr: number;
  pkrPer100kCoins: number;
  version: number;
  updatedAt: string | null;
  updatedBy: string;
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

export const COINS_PER_PKR = 10; // 100,000 Coins = PKR 10,000
export const PKR_PER_100K_COINS = 10000;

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

function interpolateSegment(count: number, startStep: number, endStep: number, roundTo: number): number[] {
  if (count <= 1) return [Math.max(roundTo, Math.round(startStep / roundTo) * roundTo)];
  return Array.from({ length: count }, (_, idx) => {
    const t = idx / (count - 1);
    const raw = startStep + (endStep - startStep) * Math.pow(t, 1.15);
    return Math.max(roundTo, Math.round(raw / roundTo) * roundTo);
  });
}

/**
 * Default 100-level progression table anchored to 100,000 Coins = PKR 10,000.
 * - Level 1: starting level (0 qualifying coins spent)
 * - Levels 2–10: easiest onboarding progression
 * - Levels 11–25: gradual growth
 * - Levels 26–50: moderate (first 50 levels realistically achievable)
 * - Levels 51–75: premium progression
 * - Levels 76–100: higher premium pinnacle
 */
export function buildDefaultLevelRows(): LevelRow[] {
  // Level 1 is the free starting level in the existing app data model.
  // Levels 2-10 together reach 600,000 Coins (PKR 60,000).
  // The remaining bands preserve the approved 100,000,000-Coin / PKR 1-Crore target.
  const steps: number[] = [
    0, // Level 1 starting level
    ...Array(6).fill(66_667), // Levels 2-7
    ...Array(3).fill(66_666), // Levels 8-10; Levels 1-10 total = 600,000
    ...Array(10).fill(140_000), // Levels 11-20; cumulative = 2,000,000
    ...Array(10).fill(400_000), // Levels 21-30; cumulative = 6,000,000
    ...Array(20).fill(700_000), // Levels 31-50; cumulative = 20,000,000
    ...Array(20).fill(1_200_000), // Levels 51-70; cumulative = 44,000,000
    ...Array(20).fill(1_600_000), // Levels 71-90; cumulative = 76,000,000
    ...Array(10).fill(2_400_000), // Levels 91-100; cumulative = 100,000,000
  ];

  let cumulative = 0;
  return steps.map((stepCoins, idx) => {
    const level = idx + 1;
    cumulative += stepCoins;
    return {
      level,
      stepCoins,
      cumulativeCoins: cumulative,
      pkrValue: Math.round((cumulative / COINS_PER_PKR) * 100) / 100,
      tier: getTierNameForLevel(level),
    };
  });
}

export const DEFAULT_LEVEL_ROWS: LevelRow[] = buildDefaultLevelRows();

export function normalizeLevelRows(rawRows: any): LevelRow[] {
  if (!Array.isArray(rawRows) || rawRows.length < 100) {
    return DEFAULT_LEVEL_ROWS;
  }
  const normalized: LevelRow[] = [];
  let runningTotal = 0;
  for (let i = 0; i < 100; i++) {
    const level = i + 1;
    const item = rawRows[i] || {};
    const defaultRow = DEFAULT_LEVEL_ROWS[i];
    if (level === 1) {
      runningTotal = 0;
      normalized.push({
        level: 1,
        stepCoins: 0,
        cumulativeCoins: 0,
        pkrValue: 0,
        tier: getTierNameForLevel(1),
      });
      continue;
    }
    const parsedStep = Math.floor(Number(item.stepCoins));
    const stepCoins = Number.isFinite(parsedStep) && parsedStep > 0 ? parsedStep : defaultRow.stepCoins;
    runningTotal += stepCoins;
    normalized.push({
      level,
      stepCoins,
      cumulativeCoins: runningTotal,
      pkrValue: Math.round((runningTotal / COINS_PER_PKR) * 100) / 100,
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
      return {
        coinsPerPkr: COINS_PER_PKR,
        pkrPer100kCoins: PKR_PER_100K_COINS,
        version: Math.max(1, Number(data.version || 1)),
        updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() || (typeof data.updatedAt === 'string' ? data.updatedAt : null),
        updatedBy: String(data.updatedBy || ''),
        levels: normalizeLevelRows(data.levels),
      };
    }
  } catch {
    // Fall back safely to default table
  }
  return {
    coinsPerPkr: COINS_PER_PKR,
    pkrPer100kCoins: PKR_PER_100K_COINS,
    version: 1,
    updatedAt: null,
    updatedBy: 'system',
    levels: DEFAULT_LEVEL_ROWS,
  };
}

export function validateAndSanitizeLevelRows(inputRows: any[]): { ok: true; rows: LevelRow[] } | { ok: false; error: string } {
  if (!Array.isArray(inputRows) || inputRows.length !== 100) {
    return { ok: false, error: 'Level table must contain exactly 100 levels (1 to 100).' };
  }
  const rows: LevelRow[] = [];
  let running = 0;
  for (let i = 0; i < 100; i++) {
    const level = i + 1;
    const item = inputRows[i] || {};
    if (level === 1) {
      rows.push({ level: 1, stepCoins: 0, cumulativeCoins: 0, pkrValue: 0, tier: getTierNameForLevel(1) });
      continue;
    }
    const stepCoins = Math.floor(Number(item.stepCoins));
    if (!Number.isFinite(stepCoins) || stepCoins < 100 || stepCoins > 500000000) {
      return { ok: false, error: `Level ${level} step coins must be between 100 and 500,000,000.` };
    }
    running += stepCoins;
    rows.push({
      level,
      stepCoins,
      cumulativeCoins: running,
      pkrValue: Math.round((running / COINS_PER_PKR) * 100) / 100,
      tier: getTierNameForLevel(level),
    });
  }
  return { ok: true, rows };
}

export function computeLevelProgress(
  totalQualifyingCoinsSpent: number,
  levels: LevelRow[] = DEFAULT_LEVEL_ROWS,
  existingLevel = 1,
): LevelProgressResult {
  const spent = Math.max(0, Math.floor(Number(totalQualifyingCoinsSpent || 0)));
  const table = levels.length === 100 ? levels : DEFAULT_LEVEL_ROWS;

  let calculatedLevel = 1;
  for (let i = 0; i < table.length; i++) {
    if (spent >= table[i].cumulativeCoins) {
      calculatedLevel = table[i].level;
    } else {
      break;
    }
  }

  // User levels must NEVER decrease
  const stored = Math.max(1, Math.min(100, Math.floor(Number(existingLevel || 1))));
  const level = Math.max(calculatedLevel, stored);
  const currentRow = table[level - 1] || table[0];
  const nextRow = level < 100 ? table[level] : null;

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
  const prevLevel = Math.max(1, Math.min(100, Math.floor(Number(senderData.level ?? senderData.userLevel ?? 1))));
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

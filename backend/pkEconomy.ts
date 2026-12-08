import type { Firestore } from 'firebase-admin/firestore';

export interface PkConfig {
  matchDurationSec: number;
  auto3xStartElapsedSec: number;
  auto3xDurationSec: number;
  auto3xMultiplier: number;
  doubleTapBasePoints: number;
  boosterDurationSec: number;
  boosterMultiplier: number;
  maxMultiplier: number;
  hostWinBoosterThresholdCoins: number;
  gifterMilestoneCoins: number;
  gloveAssetUrl: string;
  doubleTapConfigVersion?: number;
}

export const DEFAULT_PK_CONFIG: PkConfig = {
  matchDurationSec: 300, // 5 minutes
  auto3xStartElapsedSec: 120, // 3rd minute starts at 03:00 remaining (120s elapsed)
  auto3xDurationSec: 60, // 03:00 to 02:00 remaining (60 seconds)
  auto3xMultiplier: 3,
  doubleTapBasePoints: 1,
  boosterDurationSec: 30,
  boosterMultiplier: 3,
  maxMultiplier: 3, // No stacking: 3X + 3X remains 3X
  hostWinBoosterThresholdCoins: 10000, // Strictly > 10,000 base gift Coins
  gifterMilestoneCoins: 50000, // >= 50,000 actual gift Coins in a single match
  gloveAssetUrl: '',
  doubleTapConfigVersion: 2,
};

export type PkSide = 'left' | 'right';

export interface PkActiveBoosterState {
  active: boolean;
  type: 'host_win' | 'gifter_milestone';
  activatedByUid: string;
  activatedByName: string;
  startedAtMs: number;
  endsAtMs: number;
}

export interface SideMultiplierResolution {
  acceptingScore: boolean;
  auto3xActive: boolean;
  auto3xRemainingSec: number;
  boosterActive: boolean;
  boosterRemainingSec: number;
  effectiveMultiplier: number;
  sources: ('auto_3x' | 'host_win' | 'gifter_milestone')[];
}

export interface PkUserStats {
  currentStreak: number;
  highestStreak: number;
  totalWins: number;
  totalLosses: number;
  totalDraws: number;
  totalMatches: number;
}

export const DEFAULT_PK_STATS: PkUserStats = {
  currentStreak: 0,
  highestStreak: 0,
  totalWins: 0,
  totalLosses: 0,
  totalDraws: 0,
  totalMatches: 0,
};

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Math.floor(Number(raw));
  if (!Number.isSafeInteger(n) || n < min || n > max) return fallback;
  return n;
}

export function normalizePkConfig(raw: Record<string, unknown> | null | undefined): PkConfig {
  const matchDurationSec = clampInt(raw?.matchDurationSec, 60, 3600, DEFAULT_PK_CONFIG.matchDurationSec);
  const auto3xStartElapsedSec = clampInt(
    raw?.auto3xStartElapsedSec,
    0,
    Math.max(0, matchDurationSec - 10),
    DEFAULT_PK_CONFIG.auto3xStartElapsedSec
  );
  const auto3xDurationSec = clampInt(
    raw?.auto3xDurationSec,
    0,
    Math.max(0, matchDurationSec - auto3xStartElapsedSec),
    DEFAULT_PK_CONFIG.auto3xDurationSec
  );
  const auto3xMultiplier = clampInt(raw?.auto3xMultiplier, 1, 10, DEFAULT_PK_CONFIG.auto3xMultiplier);
  const rawDtVersion = Number(raw?.doubleTapConfigVersion || 0);
  // Migrate legacy v1 default (3 pts) to v2 default (1 pt) unless explicitly saved under v2+
  const rawDoubleTapPts = rawDtVersion < 2 && Number(raw?.doubleTapBasePoints) === 3 ? 1 : raw?.doubleTapBasePoints;
  const doubleTapBasePoints = clampInt(rawDoubleTapPts, 1, 100, DEFAULT_PK_CONFIG.doubleTapBasePoints);
  const boosterDurationSec = clampInt(raw?.boosterDurationSec, 5, 300, DEFAULT_PK_CONFIG.boosterDurationSec);
  const boosterMultiplier = clampInt(raw?.boosterMultiplier, 1, 10, DEFAULT_PK_CONFIG.boosterMultiplier);
  const maxMultiplier = clampInt(
    raw?.maxMultiplier,
    1,
    10,
    DEFAULT_PK_CONFIG.maxMultiplier
  );
  const hostWinBoosterThresholdCoins = clampInt(
    raw?.hostWinBoosterThresholdCoins,
    0,
    100_000_000,
    DEFAULT_PK_CONFIG.hostWinBoosterThresholdCoins
  );
  const gifterMilestoneCoins = clampInt(
    raw?.gifterMilestoneCoins,
    100,
    100_000_000,
    DEFAULT_PK_CONFIG.gifterMilestoneCoins
  );
  const rawAsset = String(raw?.gloveAssetUrl || '').trim().slice(0, 500);
  const gloveAssetUrl =
    rawAsset && /^https?:\/\//i.test(rawAsset) ? rawAsset : '';

  return {
    matchDurationSec,
    auto3xStartElapsedSec,
    auto3xDurationSec,
    auto3xMultiplier,
    doubleTapBasePoints,
    boosterDurationSec,
    boosterMultiplier,
    maxMultiplier,
    hostWinBoosterThresholdCoins,
    gifterMilestoneCoins,
    gloveAssetUrl,
    doubleTapConfigVersion: 2,
  };
}

export async function getPkConfig(db: Firestore): Promise<PkConfig> {
  try {
    const snap = await db.collection('ppAdminConfig').doc('pkConfig').get();
    if (!snap.exists) return { ...DEFAULT_PK_CONFIG };
    return normalizePkConfig(snap.data() as Record<string, unknown>);
  } catch {
    return { ...DEFAULT_PK_CONFIG };
  }
}

/**
 * Resolves the authoritative PK score multiplier for a given side at server timestamp `nowMs`.
 * Enforces NO STACKING: Auto 3X + Host Booster 3X + Gifter Booster 3X stays capped at `config.maxMultiplier` (3X).
 */
export function resolveSideMultiplier(params: {
  nowMs: number;
  pkStartedAtMs: number;
  pkEndsAtMs: number;
  status: string;
  side: PkSide;
  leftBooster?: PkActiveBoosterState | null;
  rightBooster?: PkActiveBoosterState | null;
  config?: PkConfig;
}): SideMultiplierResolution {
  const cfg = params.config || DEFAULT_PK_CONFIG;
  const nowMs = Math.floor(params.nowMs);
  const startMs = Math.floor(params.pkStartedAtMs || 0);
  const endMs = Math.floor(params.pkEndsAtMs || 0);

  if (params.status !== 'pk_active' || startMs <= 0 || endMs <= startMs || nowMs < startMs || nowMs >= endMs) {
    return {
      acceptingScore: false,
      auto3xActive: false,
      auto3xRemainingSec: 0,
      boosterActive: false,
      boosterRemainingSec: 0,
      effectiveMultiplier: 1,
      sources: [],
    };
  }

  const auto3xStartMs = startMs + cfg.auto3xStartElapsedSec * 1000;
  const auto3xEndMs = auto3xStartMs + cfg.auto3xDurationSec * 1000;
  const auto3xActive = cfg.auto3xDurationSec > 0 && nowMs >= auto3xStartMs && nowMs < auto3xEndMs;
  const auto3xRemainingSec = auto3xActive ? Math.max(0, Math.ceil((auto3xEndMs - nowMs) / 1000)) : 0;

  const sideBooster = params.side === 'left' ? params.leftBooster : params.rightBooster;
  const boosterEndMs = Math.floor(Number(sideBooster?.endsAtMs || 0));
  const boosterActive = Boolean(sideBooster?.active && boosterEndMs > nowMs);
  const boosterRemainingSec = boosterActive ? Math.max(0, Math.ceil((boosterEndMs - nowMs) / 1000)) : 0;

  const sources: ('auto_3x' | 'host_win' | 'gifter_milestone')[] = [];
  let rawMult = 1;
  if (auto3xActive) {
    sources.push('auto_3x');
    rawMult = Math.max(rawMult, cfg.auto3xMultiplier);
  }
  if (boosterActive && sideBooster) {
    sources.push(sideBooster.type);
    rawMult = Math.max(rawMult, cfg.boosterMultiplier);
  }

  // Strictly enforce cap (default 3X): never multiply 3X * 3X = 9X or 27X!
  const effectiveMultiplier = Math.min(cfg.maxMultiplier, rawMult);

  return {
    acceptingScore: true,
    auto3xActive,
    auto3xRemainingSec,
    boosterActive,
    boosterRemainingSec,
    effectiveMultiplier,
    sources,
  };
}

/**
 * Normal Double Tap: 1 base point per valid Double Tap event.
 * Multiplied score = baseScore * effectiveMultiplier.
 * Floating hearts visual counter is completely separate and never directly becomes PK score.
 */
export function calculateDoubleTapScore(
  validEventsCount: number,
  effectiveMultiplier: number,
  config: PkConfig = DEFAULT_PK_CONFIG
): { validEvents: number; baseScore: number; multipliedScore: number; bonus3xScore: number } {
  const validEvents = Math.floor(Number(validEventsCount));
  if (!Number.isSafeInteger(validEvents) || validEvents <= 0) {
    throw new Error('Double Tap event count must be a positive integer.');
  }
  const mult = Math.max(1, Math.min(config.maxMultiplier, Math.floor(Number(effectiveMultiplier || 1))));
  const baseScore = validEvents * config.doubleTapBasePoints;
  const multipliedScore = baseScore * mult;
  return {
    validEvents,
    baseScore,
    multipliedScore,
    bonus3xScore: multipliedScore - baseScore,
  };
}

/**
 * Gift PK Score: baseScore = original gift Coin value.
 * Multiplied score = actualCoins * effectiveMultiplier.
 * IMPORTANT: Wallet deduction, 60% Diamonds, and 40% commission are NEVER multiplied by this!
 */
export function calculatePkGiftScore(
  actualCoinsSpent: number,
  effectiveMultiplier: number,
  config: PkConfig = DEFAULT_PK_CONFIG
): { actualCoins: number; baseScore: number; multipliedScore: number; bonus3xScore: number } {
  const actualCoins = Math.floor(Number(actualCoinsSpent));
  if (!Number.isSafeInteger(actualCoins) || actualCoins <= 0) {
    throw new Error('Gift coins must be a positive integer.');
  }
  const mult = Math.max(1, Math.min(config.maxMultiplier, Math.floor(Number(effectiveMultiplier || 1))));
  const baseScore = actualCoins;
  const multipliedScore = baseScore * mult;
  return {
    actualCoins,
    baseScore,
    multipliedScore,
    bonus3xScore: multipliedScore - baseScore,
  };
}

/**
 * Host Win Booster eligibility:
 * 1. Completed PK match (`status === 'pk_ended'`) with a decisive winner (`left` or `right`, NOT draw/cancelled).
 * 2. Winning host's side strictly exceeded `hostWinBoosterThresholdCoins` (> 10,000 base gift Coins).
 *    Matches with <= 10,000 base gift Coins award NO booster.
 */
export function isHostWinBoosterEligible(params: {
  status: string;
  winnerSide: 'left' | 'right' | 'draw' | null | undefined;
  leftBaseGiftCoins: number;
  rightBaseGiftCoins: number;
  config?: PkConfig;
}): boolean {
  const cfg = params.config || DEFAULT_PK_CONFIG;
  if (params.status !== 'pk_ended') return false;
  if (params.winnerSide !== 'left' && params.winnerSide !== 'right') return false;
  const winningBaseGiftCoins =
    params.winnerSide === 'left'
      ? Math.max(0, Math.floor(Number(params.leftBaseGiftCoins || 0)))
      : Math.max(0, Math.floor(Number(params.rightBaseGiftCoins || 0)));
  return winningBaseGiftCoins > cfg.hostWinBoosterThresholdCoins;
}

/**
 * Gifter Milestone Booster eligibility:
 * Awarded once per PK match when a gifter's cumulative ACTUAL qualifying gift Coins
 * spent in that single match reaches >= 50,000 Coins.
 * Multiplied PK score, double taps, failed gifts, and admin credits are excluded.
 */
export function shouldAwardGifterMilestoneBooster(params: {
  previousActualGiftCoinsInMatch: number;
  addedActualGiftCoins: number;
  alreadyAwardedInMatch: boolean;
  config?: PkConfig;
}): { eligible: boolean; newCumulativeActualCoins: number } {
  const cfg = params.config || DEFAULT_PK_CONFIG;
  const prev = Math.max(0, Math.floor(Number(params.previousActualGiftCoinsInMatch || 0)));
  const added = Math.max(0, Math.floor(Number(params.addedActualGiftCoins || 0)));
  const nextTotal = prev + added;
  const eligible = !params.alreadyAwardedInMatch && nextTotal >= cfg.gifterMilestoneCoins;
  return {
    eligible,
    newCumulativeActualCoins: nextTotal,
  };
}

/**
 * Winning Streak state transition:
 * - win: currentStreak + 1, updates highestStreak, totalWins + 1
 * - loss: resets currentStreak to 0, preserves highestStreak, totalLosses + 1
 * - draw: neutral (does NOT increment streak, preserves currentStreak), totalDraws + 1
 * - cancelled: neutral (no change to streak or win/loss totals)
 */
export function computeNextPkStats(
  prevInput: Partial<PkUserStats> | null | undefined,
  outcome: 'win' | 'loss' | 'draw' | 'cancelled'
): PkUserStats {
  const prev: PkUserStats = {
    currentStreak: Math.max(0, Math.floor(Number(prevInput?.currentStreak || 0))),
    highestStreak: Math.max(0, Math.floor(Number(prevInput?.highestStreak || 0))),
    totalWins: Math.max(0, Math.floor(Number(prevInput?.totalWins || 0))),
    totalLosses: Math.max(0, Math.floor(Number(prevInput?.totalLosses || 0))),
    totalDraws: Math.max(0, Math.floor(Number(prevInput?.totalDraws || 0))),
    totalMatches: Math.max(0, Math.floor(Number(prevInput?.totalMatches || 0))),
  };

  if (outcome === 'cancelled') {
    return prev;
  }
  if (outcome === 'win') {
    const nextStreak = prev.currentStreak + 1;
    return {
      currentStreak: nextStreak,
      highestStreak: Math.max(prev.highestStreak, nextStreak),
      totalWins: prev.totalWins + 1,
      totalLosses: prev.totalLosses,
      totalDraws: prev.totalDraws,
      totalMatches: prev.totalMatches + 1,
    };
  }
  if (outcome === 'loss') {
    return {
      currentStreak: 0,
      highestStreak: prev.highestStreak,
      totalWins: prev.totalWins,
      totalLosses: prev.totalLosses + 1,
      totalDraws: prev.totalDraws,
      totalMatches: prev.totalMatches + 1,
    };
  }
  // draw
  return {
    currentStreak: prev.currentStreak,
    highestStreak: prev.highestStreak,
    totalWins: prev.totalWins,
    totalLosses: prev.totalLosses,
    totalDraws: prev.totalDraws + 1,
    totalMatches: prev.totalMatches + 1,
  };
}

/**
 * In-memory per-user sliding-window anti-abuse rate limiter for Double Tap scoring.
 * Caps valid Double Tap events to max 15 events per 5-second rolling window per user+match.
 */
const dtWindowMap = new Map<string, { ts: number; count: number }[]>();

export function checkAndRecordDoubleTapRateLimit(
  uid: string,
  sessionId: string,
  requestedEvents: number,
  nowMs: number = Date.now(),
  maxEventsPerWindow = 15,
  windowMs = 5000
): { acceptedEvents: number; rateLimited: boolean } {
  const clampedReq = Math.max(1, Math.min(5, Math.floor(Number(requestedEvents || 1))));
  const key = `${uid}:${sessionId}`;
  const cutoff = nowMs - windowMs;
  const entries = (dtWindowMap.get(key) || []).filter((e) => e.ts > cutoff);
  const used = entries.reduce((sum, e) => sum + e.count, 0);
  const remaining = Math.max(0, maxEventsPerWindow - used);
  if (remaining <= 0) {
    dtWindowMap.set(key, entries);
    return { acceptedEvents: 0, rateLimited: true };
  }
  const acceptedEvents = Math.min(clampedReq, remaining);
  entries.push({ ts: nowMs, count: acceptedEvents });
  dtWindowMap.set(key, entries);
  // Periodic memory hygiene
  if (dtWindowMap.size > 5000) {
    for (const [k, v] of dtWindowMap.entries()) {
      if (!v.some((e) => e.ts > cutoff)) dtWindowMap.delete(k);
    }
  }
  return { acceptedEvents, rateLimited: acceptedEvents < clampedReq };
}

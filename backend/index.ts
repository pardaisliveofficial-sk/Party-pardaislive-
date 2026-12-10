import { router, json, error, secrets, ws } from './httpRouter.ts';
import {
  getLocalFallbackServices,
  flushDurableFallbackStore,
  getDurableFallbackStatus,
  createDurableManualBackup,
  listDurableBackups,
} from './localFallback.ts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createHmac, randomUUID, createHash } from 'node:crypto';
import agoraToken from 'agora-token';
const { RtcTokenBuilder, RtcRole } = agoraToken;
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { createSuperAdminRoutes, enforceUserAccess, isSuperAdminEmail } from './superAdminRoutes.ts';
import { applyQualifyingGiftSpendInTx, computeLevelProgress, getLevelConfig, resolveUserLevel } from './levelEconomy.ts';
import {
  getCountryName,
  inferCountryFromTimezoneAndLocale,
  normalizeCountryCode,
  normalizeLanguageCode,
} from '../src/lib/localeCatalog.ts';
import {
  ALLOWED_GIFT_COMBOS,
  calculateMultiRecipientGift,
  calculateWithdrawalPkr,
  getWithdrawConfig,
  normalizeComboQuantity,
  sanitizeIdempotencyKey,
  validateWithdrawTransition,
} from './walletEconomy.ts';
import {
  DEFAULT_PK_CONFIG,
  DEFAULT_PK_STATS,
  type PkActiveBoosterState,
  type PkConfig,
  type PkSide,
  calculateDoubleTapScore,
  calculatePkGiftScore,
  checkAndRecordDoubleTapRateLimit,
  computeNextPkStats,
  getPkConfig,
  isHostWinBoosterEligible,
  normalizePkConfig,
  resolveSideMultiplier,
  shouldAwardGifterMilestoneBooster,
} from './pkEconomy.ts';
import {
  clampOpacity,
  clampVolume,
  detectAnimationType,
  ensureDefaultGiftsSeeded,
  normalizeGiftDoc,
  readGiftMedia,
  storeGiftMedia,
} from './giftCatalog.ts';
import {
  extractUserVipIdentity,
  readEntryEffectMedia,
  resolveEntryEffectForUser,
  storeEntryEffectMedia,
} from './entryEffectCatalog.ts';
import {
  ensureDefaultFunnySoundsSeeded,
  normalizeFunnySoundDoc,
  readFunnySoundAudio,
  storeFunnySoundAudio,
} from './funnySoundCatalog.ts';
import {
  CUSTOM_COIN_MAX,
  CUSTOM_COIN_MIN,
  CUSTOM_COIN_STEP,
  OFFICIAL_COINS_PER_PKR,
  getCoinPackagesCatalog,
  resolveCoinPackageByProductId,
  resolveWebsiteCoinPurchase,
} from './coinPackages.ts';
import {
  getGooglePlayBillingConfigStatus,
  hashPurchaseToken,
  verifyGooglePlayProductPurchase,
} from './googlePlayBilling.ts';
import {
  computeHostLiveMinutesMap,
  inferAgencyCategory,
  listRealAgencies,
} from './agencySystem.ts';
import {
  dispatchNotification,
  emitToUser,
  getOrCreateVapidKeys,
  getUserNotificationPreferences,
  isUserOnline,
  removePushSubscription,
  savePushSubscription,
  saveUserNotificationPreferences,
} from './realtimeHub.ts';
import {
  buildChatPreviewText,
  createChatMediaAndCallRoutes,
  readChatMedia,
  sanitizeRichChatPayload,
  storeChatMedia,
  type ChatMediaKind,
} from './chatMediaAndCalls.ts';
import {
  type EmailOtpPurpose,
  SESSION_TOKEN_PREFIX,
  buildSessionCookieHeader,
  checkLoginLockout,
  clearLoginFailures,
  createAndSendEmailOtp,
  createSignedSessionToken,
  emailDocKey,
  getResendHealthSummary,
  hashPassword,
  isValidEmail,
  normalizeEmail,
  parseSessionCookie,
  recordLoginFailure,
  validatePassword,
  verifyAndConsumeEmailOtp,
  verifyPassword,
  verifySignedSessionToken,
} from './emailAuth.ts';
import {
  SAFEPAY_COINS_PER_PKR,
  SAFEPAY_COIN_PACKAGES,
  SAFEPAY_CUSTOM_COIN_STEP,
  SAFEPAY_MAX_CUSTOM_COINS,
  SAFEPAY_MIN_CUSTOM_COINS,
  createSafepayCheckoutSession,
  fetchSafepayPaymentStatus,
  getSafepayConfig,
  isSafepayFailedState,
  isSafepayPaidState,
  resolveSafePublicOrigin,
  resolveSafepayCoinPurchase,
  verifySafepayWebhookSignature,
} from './safepay.ts';

function loadAppletConfig(): { projectId: string; databaseId: string } {
  try {
    const raw = readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw);
    const projectId = String(parsed?.projectId || '').trim();
    const databaseId = String(parsed?.firestoreDatabaseId || '').trim();
    return {
      projectId: projectId && projectId !== 'remixed-project-id' ? projectId : '',
      databaseId: databaseId && databaseId !== '(default)' ? databaseId : '',
    };
  } catch {
    return { projectId: '', databaseId: '' };
  }
}

const APPLET_CONFIG = loadAppletConfig();
const PRIMARY_PROJECT_ID = APPLET_CONFIG.projectId || 'gen-lang-client-0468444352';
const PRIMARY_DATABASE_ID = APPLET_CONFIG.databaseId || 'ai-studio-pardaistesting-3e1d8283-1bdc-4e3c-9325-17e09f68f6af';
function resolveDatabaseId(projectId: string): string {
  // Explicit Railway / server environment variable ALWAYS takes highest priority (supports "(default)" or named DB ID)
  const explicit = String(process.env.FIREBASE_DATABASE_ID || '').trim();
  if (explicit) return explicit;
  if (!projectId || projectId === PRIMARY_PROJECT_ID) {
    return PRIMARY_DATABASE_ID;
  }
  // External / user-owned Firebase projects normally use the "(default)" Firestore database
  return '(default)';
}
let adminApp: any;
let adminProjectId = '';
let adminResolvedDbId = '';
let adminInitAttempted = false;
let adminCredentialProjectId = '';
let adminInitFailedReason = '';
let fallbackWarned = false;
let r2ReelsRecoveryAttempted = false;
let r2ReelsRecoveryInFlight: Promise<{ scanned: number; recovered: number; skippedExisting: number }> | null = null;
let r2ReelsRecoveredCount = 0;
const ensuredUids = new Set<string>();
const lastHeartbeatWriteMap = new Map<string, number>();
const partyCommentRateMap = new Map<string, { lastAt: number; lastText: string }>();
const partyHeartRateMap = new Map<string, number>();

function generatePermanentPublicId(uid: string): string {
  const digest = createHash('sha256').update(`pardais-permanent-id:${uid}`).digest();
  const num = digest.readUInt32BE(0) % 90000000 + 10000000;
  return `PP${num}`;
}

function buildProfileMediaUrl(ctx: any, uid: string, kind: 'avatar' | 'cover', version: string): string {
  const safeVersion = encodeURIComponent(version || '1');
  const relPath = `/api/profile/media/${encodeURIComponent(uid)}/${kind}?v=${safeVersion}`;
  const explicitBase = String(process.env.PUBLIC_API_BASE_URL || '').trim().replace(/\/$/, '');
  if (explicitBase) {
    return `${explicitBase}${relPath}`;
  }
  const forwardedHost = String(ctx?.headers?.['x-forwarded-host'] || ctx?.headers?.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (forwardedHost === 'api.pardaisparty.soulverseapps.com') {
    return `https://api.pardaisparty.soulverseapps.com${relPath}`;
  }
  return relPath;
}

function resolveProfileMediaField(
  ctx: any,
  uid: string,
  kind: 'avatar' | 'cover',
  profileData: Record<string, any>,
  hasFirestoreMediaDoc?: boolean,
  mediaDocVersion?: string,
): { url: string; version: string; storage: string } {
  const urlField = kind === 'avatar' ? 'photoURL' : 'coverURL';
  const keyField = kind === 'avatar' ? 'photoKey' : 'coverKey';
  const verField = kind === 'avatar' ? 'photoVersion' : 'coverVersion';
  const storageField = kind === 'avatar' ? 'photoStorage' : 'coverStorage';

  const rawUrl = String(profileData[urlField] || '').trim();
  const rawKey = String(profileData[keyField] || '').trim();
  const rawVersion = String(mediaDocVersion || profileData[verField] || '').trim();
  const rawStorage = String(profileData[storageField] || '').trim();

  if (hasFirestoreMediaDoc || rawStorage === 'firestore') {
    const version = rawVersion || '1';
    return {
      url: buildProfileMediaUrl(ctx, uid, kind, version),
      version,
      storage: 'firestore',
    };
  }

  // Auto-heal legacy broken R2 public URLs by routing through our authenticated server media proxy
  if (rawKey && (!rawUrl || rawUrl.includes('r2.cloudflarestorage.com') || rawUrl.includes('.r2.dev/'))) {
    const version = rawVersion || 'r2';
    return {
      url: buildProfileMediaUrl(ctx, uid, kind, version),
      version,
      storage: 'r2-proxy',
    };
  }

  return {
    url: rawUrl,
    version: rawVersion,
    storage: rawStorage,
  };
}

function enrichPkSessionPayload(id: string, sd: Record<string, any>, nowMs: number = Date.now()) {
  const cfg: PkConfig = normalizePkConfig(sd.configSnapshot || DEFAULT_PK_CONFIG);
  const pkStartedAtMs = Number(sd.pkStartedAtMs || sd.pkStartedAt?.toMillis?.() || 0);
  const pkEndsAtMs = Number(sd.pkEndsAtMs || sd.pkEndsAt?.toMillis?.() || 0);
  const leftRes = resolveSideMultiplier({
    nowMs,
    pkStartedAtMs,
    pkEndsAtMs,
    status: String(sd.status || ''),
    side: 'left',
    leftBooster: (sd.leftBooster || null) as PkActiveBoosterState | null,
    rightBooster: (sd.rightBooster || null) as PkActiveBoosterState | null,
    config: cfg,
  });
  const rightRes = resolveSideMultiplier({
    nowMs,
    pkStartedAtMs,
    pkEndsAtMs,
    status: String(sd.status || ''),
    side: 'right',
    leftBooster: (sd.leftBooster || null) as PkActiveBoosterState | null,
    rightBooster: (sd.rightBooster || null) as PkActiveBoosterState | null,
    config: cfg,
  });
  const recentGifts = Array.isArray(sd.recentGifts)
    ? sd.recentGifts.filter((g: any) => g && g.id && nowMs - Number(g.createdAtMs || 0) < 60_000).slice(-12)
    : sd.latestGift && sd.latestGift.id && nowMs - Number(sd.latestGift.createdAtMs || 0) < 60_000
      ? [sd.latestGift]
      : [];
  return {
    id,
    ...sd,
    recentGifts,
    pkStartedAt: sd.pkStartedAt?.toDate?.()?.toISOString?.() || null,
    pkEndsAt: sd.pkEndsAt?.toDate?.()?.toISOString?.() || null,
    pkRequestedAt: sd.pkRequestedAt?.toDate?.()?.toISOString?.() || null,
    pkStartedAtMs,
    pkEndsAtMs,
    serverNowMs: nowMs,
    leftMultiplier: leftRes.effectiveMultiplier,
    rightMultiplier: rightRes.effectiveMultiplier,
    auto3xActive: leftRes.auto3xActive,
    auto3xRemainingSec: leftRes.auto3xRemainingSec,
    leftBoosterActive: leftRes.boosterActive,
    leftBoosterRemainingSec: leftRes.boosterRemainingSec,
    rightBoosterActive: rightRes.boosterActive,
    rightBoosterRemainingSec: rightRes.boosterRemainingSec,
    leftMutedRight: Boolean(sd.leftMutedRight),
    rightMutedLeft: Boolean(sd.rightMutedLeft),
    pkConfig: cfg,
  };
}

async function finalizePkMatchIfNeeded(db: FirebaseFirestore.Firestore, sessionId: string): Promise<Record<string, any> | null> {
  const sRef = db.collection('ppLivePkSessions').doc(sessionId);
  const now = new Date();
  const nowMs = now.getTime();
  return db.runTransaction(async (tx) => {
    const sSnap = await tx.get(sRef);
    if (!sSnap.exists) return null;
    const sd = sSnap.data() || {};
    const pkEndsAtMs = Number(sd.pkEndsAtMs || sd.pkEndsAt?.toMillis?.() || 0);
    if (sd.status !== 'pk_active' || sd.finalized || pkEndsAtMs <= 0 || nowMs < pkEndsAtMs) {
      return sd;
    }

    const leftUid = String(sd.leftUid || '');
    const rightUid = String(sd.rightUid || '');
    const matchId = String(sd.matchId || `pk_${sessionId}_${pkEndsAtMs}`);
    const leftScore = Math.max(0, Math.floor(Number(sd.leftScore || 0)));
    const rightScore = Math.max(0, Math.floor(Number(sd.rightScore || 0)));
    const leftGiftCoins = Math.max(0, Math.floor(Number(sd.leftGiftCoins ?? sd.leftScore ?? 0)));
    const rightGiftCoins = Math.max(0, Math.floor(Number(sd.rightGiftCoins ?? sd.rightScore ?? 0)));
    const cfg = normalizePkConfig(sd.configSnapshot || DEFAULT_PK_CONFIG);

    const winnerSide: 'left' | 'right' | 'draw' = leftScore > rightScore ? 'left' : rightScore > leftScore ? 'right' : 'draw';
    const winnerUid = winnerSide === 'left' ? leftUid : winnerSide === 'right' ? rightUid : null;
    const loserUid = winnerSide === 'left' ? rightUid : winnerSide === 'right' ? leftUid : null;

    const leftStatsRef = db.collection('ppPkStats').doc(leftUid);
    const rightStatsRef = db.collection('ppPkStats').doc(rightUid);
    const leftUserRef = db.collection('ppUsers').doc(leftUid);
    const rightUserRef = db.collection('ppUsers').doc(rightUid);
    const winnerInvRef = winnerUid ? db.collection('ppPkBoosterInventory').doc(winnerUid) : null;
    const matchRef = db.collection('ppPkMatches').doc(matchId);

    const [leftStatsSnap, rightStatsSnap, leftUserSnap, rightUserSnap, winnerInvSnap] = await Promise.all([
      leftUid ? tx.get(leftStatsRef) : Promise.resolve(null),
      rightUid ? tx.get(rightStatsRef) : Promise.resolve(null),
      leftUid ? tx.get(leftUserRef) : Promise.resolve(null),
      rightUid ? tx.get(rightUserRef) : Promise.resolve(null),
      winnerInvRef ? tx.get(winnerInvRef) : Promise.resolve(null),
    ]);

    const leftOutcome: 'win' | 'loss' | 'draw' = winnerSide === 'left' ? 'win' : winnerSide === 'right' ? 'loss' : 'draw';
    const rightOutcome: 'win' | 'loss' | 'draw' = winnerSide === 'right' ? 'win' : winnerSide === 'left' ? 'loss' : 'draw';

    const nextLeftStats = computeNextPkStats(leftStatsSnap?.exists ? leftStatsSnap.data() : DEFAULT_PK_STATS, leftOutcome);
    const nextRightStats = computeNextPkStats(rightStatsSnap?.exists ? rightStatsSnap.data() : DEFAULT_PK_STATS, rightOutcome);

    const hostWinBoosterAwarded = isHostWinBoosterEligible({
      status: 'pk_ended',
      winnerSide,
      leftBaseGiftCoins: leftGiftCoins,
      rightBaseGiftCoins: rightGiftCoins,
      config: cfg,
    });

    const leftName = String(sd.leftHost?.displayName || 'Host A');
    const rightName = String(sd.rightHost?.displayName || 'Host B');
    const leftPhoto = String(sd.leftHost?.photoURL || '');
    const rightPhoto = String(sd.rightHost?.photoURL || '');

    const sessionUpdate: Record<string, any> = {
      status: 'pk_ended',
      finalized: true,
      finalizedAt: now,
      winnerSide,
      winnerUid,
      loserUid,
      hostWinBoosterAwarded,
      leftStreakAfter: nextLeftStats.currentStreak,
      rightStreakAfter: nextRightStats.currentStreak,
      'leftHost.winStreak': nextLeftStats.currentStreak,
      'rightHost.winStreak': nextRightStats.currentStreak,
      updatedAt: now,
    };
    tx.update(sRef, sessionUpdate);

    tx.set(matchRef, {
      matchId,
      sessionId,
      status: 'pk_ended',
      finalized: true,
      finalizedAt: now,
      leftUid,
      rightUid,
      leftHost: { ...(sd.leftHost || {}), winStreak: nextLeftStats.currentStreak },
      rightHost: { ...(sd.rightHost || {}), winStreak: nextRightStats.currentStreak },
      leftScore,
      rightScore,
      leftBaseScore: Number(sd.leftBaseScore || 0),
      rightBaseScore: Number(sd.rightBaseScore || 0),
      leftGiftCoins,
      rightGiftCoins,
      leftGiftScore: Number(sd.leftGiftScore || 0),
      rightGiftScore: Number(sd.rightGiftScore || 0),
      leftDoubleTapEvents: Number(sd.leftDoubleTapEvents || 0),
      rightDoubleTapEvents: Number(sd.rightDoubleTapEvents || 0),
      leftDoubleTapScore: Number(sd.leftDoubleTapScore || 0),
      rightDoubleTapScore: Number(sd.rightDoubleTapScore || 0),
      leftFloatingHearts: Number(sd.leftFloatingHearts || 0),
      rightFloatingHearts: Number(sd.rightFloatingHearts || 0),
      leftBonus3xScore: Number(sd.leftBonus3xScore || 0),
      rightBonus3xScore: Number(sd.rightBonus3xScore || 0),
      winnerSide,
      winnerUid,
      loserUid,
      hostWinBoosterAwarded,
      leftStreakAfter: nextLeftStats.currentStreak,
      rightStreakAfter: nextRightStats.currentStreak,
      updatedAt: now,
    }, { merge: true });

    if (leftUid) {
      tx.set(leftStatsRef, {
        uid: leftUid,
        displayName: leftName,
        photoURL: leftPhoto,
        ...nextLeftStats,
        lastMatchId: matchId,
        lastOutcome: leftOutcome,
        updatedAt: now,
      }, { merge: true });
      if (leftUserSnap?.exists) {
        tx.update(leftUserRef, {
          pkCurrentStreak: nextLeftStats.currentStreak,
          pkHighestStreak: nextLeftStats.highestStreak,
          pkTotalWins: nextLeftStats.totalWins,
          pkTotalLosses: nextLeftStats.totalLosses,
          pkTotalDraws: nextLeftStats.totalDraws,
          pkTotalMatches: nextLeftStats.totalMatches,
          updatedAt: now,
        });
      }
      tx.set(db.collection('ppPkMatchHistory').doc(`${leftUid}_${matchId}`), {
        uid: leftUid,
        matchId,
        sessionId,
        side: 'left',
        opponentUid: rightUid,
        opponentName: rightName,
        opponentPhoto: rightPhoto,
        outcome: leftOutcome,
        myScore: leftScore,
        opponentScore: rightScore,
        myGiftCoins: leftGiftCoins,
        opponentGiftCoins: rightGiftCoins,
        hostWinBoosterAwarded: hostWinBoosterAwarded && winnerSide === 'left',
        streakAfter: nextLeftStats.currentStreak,
        createdAt: now,
        createdAtMs: nowMs,
      });
    }

    if (rightUid) {
      tx.set(rightStatsRef, {
        uid: rightUid,
        displayName: rightName,
        photoURL: rightPhoto,
        ...nextRightStats,
        lastMatchId: matchId,
        lastOutcome: rightOutcome,
        updatedAt: now,
      }, { merge: true });
      if (rightUserSnap?.exists) {
        tx.update(rightUserRef, {
          pkCurrentStreak: nextRightStats.currentStreak,
          pkHighestStreak: nextRightStats.highestStreak,
          pkTotalWins: nextRightStats.totalWins,
          pkTotalLosses: nextRightStats.totalLosses,
          pkTotalDraws: nextRightStats.totalDraws,
          pkTotalMatches: nextRightStats.totalMatches,
          updatedAt: now,
        });
      }
      tx.set(db.collection('ppPkMatchHistory').doc(`${rightUid}_${matchId}`), {
        uid: rightUid,
        matchId,
        sessionId,
        side: 'right',
        opponentUid: leftUid,
        opponentName: leftName,
        opponentPhoto: leftPhoto,
        outcome: rightOutcome,
        myScore: rightScore,
        opponentScore: leftScore,
        myGiftCoins: rightGiftCoins,
        opponentGiftCoins: leftGiftCoins,
        hostWinBoosterAwarded: hostWinBoosterAwarded && winnerSide === 'right',
        streakAfter: nextRightStats.currentStreak,
        createdAt: now,
        createdAtMs: nowMs,
      });
    }

    if (hostWinBoosterAwarded && winnerUid && winnerInvRef) {
      const prevInv = winnerInvSnap?.exists ? winnerInvSnap.data() || {} : {};
      const nextHostBoosters = Math.max(0, Math.floor(Number(prevInv.hostWinBoosters || 0))) + 1;
      const prevHist = Array.isArray(prevInv.history) ? prevInv.history : [];
      const winningCoins = winnerSide === 'left' ? leftGiftCoins : rightGiftCoins;
      const winnerName = winnerSide === 'left' ? leftName : rightName;
      const histEntry = {
        id: `hw_${matchId}`,
        boosterType: 'host_win',
        action: 'earned',
        matchId,
        sessionId,
        detail: `Won PK match with ${winningCoins.toLocaleString()} base gift Coins (> ${cfg.hostWinBoosterThresholdCoins.toLocaleString()})`,
        createdAtMs: nowMs,
      };
      tx.set(winnerInvRef, {
        uid: winnerUid,
        displayName: winnerName,
        hostWinBoosters: nextHostBoosters,
        gifterMilestoneBoosters: Math.max(0, Math.floor(Number(prevInv.gifterMilestoneBoosters || 0))),
        totalHostWinBoostersEarned: Math.max(0, Math.floor(Number(prevInv.totalHostWinBoostersEarned || 0))) + 1,
        history: [histEntry, ...prevHist].slice(0, 50),
        updatedAt: now,
      }, { merge: true });

      tx.set(db.collection('ppPkBoosterEvents').doc(), {
        uid: winnerUid,
        displayName: winnerName,
        boosterType: 'host_win',
        action: 'earned',
        matchId,
        sessionId,
        winningBaseGiftCoins: winningCoins,
        thresholdCoins: cfg.hostWinBoosterThresholdCoins,
        createdAt: now,
        createdAtMs: nowMs,
      });

      tx.set(db.collection('ppUserNotifications').doc(), {
        uid: winnerUid,
        type: 'pk_host_booster_earned',
        title: '3X Lightning Glove Booster Earned!',
        message: `You won your 1 vs 1 PK match with ${winningCoins.toLocaleString()} gift Coins and earned a 30-second 3X Host Win Booster.`,
        relatedId: matchId,
        read: false,
        createdAt: now,
      });
    }

    return {
      ...sd,
      ...sessionUpdate,
      leftHost: { ...(sd.leftHost || {}), winStreak: nextLeftStats.currentStreak },
      rightHost: { ...(sd.rightHost || {}), winStreak: nextRightStats.currentStreak },
    };
  });
}

async function cancelActivePkMatchIfNeeded(
  db: FirebaseFirestore.Firestore,
  sessionId: string,
  sd: Record<string, any>,
  reason: string
): Promise<void> {
  if (sd.status !== 'pk_active' || sd.finalized) return;
  const matchId = String(sd.matchId || '');
  if (!matchId) return;
  const now = new Date();
  const nowMs = now.getTime();
  await db.collection('ppPkMatches').doc(matchId).set({
    matchId,
    sessionId,
    status: 'cancelled',
    finalized: true,
    cancelReason: reason,
    winnerSide: null,
    winnerUid: null,
    hostWinBoosterAwarded: false,
    cancelledAt: now,
    updatedAt: now,
  }, { merge: true }).catch(() => undefined);

  // Cancelled matches are strictly neutral: no streak increment and no host win booster.
  const leftUid = String(sd.leftUid || '');
  const rightUid = String(sd.rightUid || '');
  const leftName = String(sd.leftHost?.displayName || 'Host A');
  const rightName = String(sd.rightHost?.displayName || 'Host B');
  if (leftUid) {
    await db.collection('ppPkMatchHistory').doc(`${leftUid}_${matchId}`).set({
      uid: leftUid,
      matchId,
      sessionId,
      side: 'left',
      opponentUid: rightUid,
      opponentName: rightName,
      outcome: 'cancelled',
      myScore: Number(sd.leftScore || 0),
      opponentScore: Number(sd.rightScore || 0),
      hostWinBoosterAwarded: false,
      streakAfter: Number(sd.leftHost?.winStreak || 0),
      cancelReason: reason,
      createdAt: now,
      createdAtMs: nowMs,
    }).catch(() => undefined);
  }
  if (rightUid) {
    await db.collection('ppPkMatchHistory').doc(`${rightUid}_${matchId}`).set({
      uid: rightUid,
      matchId,
      sessionId,
      side: 'right',
      opponentUid: leftUid,
      opponentName: leftName,
      outcome: 'cancelled',
      myScore: Number(sd.rightScore || 0),
      opponentScore: Number(sd.leftScore || 0),
      hostWinBoosterAwarded: false,
      streakAfter: Number(sd.rightHost?.winStreak || 0),
      cancelReason: reason,
      createdAt: now,
      createdAtMs: nowMs,
    }).catch(() => undefined);
  }
}

const SESSION_EMPTY_OR_HOST_LEFT_CLOSE_MS = 5000;
const SESSION_HEARTBEAT_STALE_MS = 14000;
const SESSION_INITIAL_GRACE_MS = 10000;
const SESSION_HEARTBEAT_WRITE_THROTTLE_MS = 3000;

function toEpochMs(val: any): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val?.toMillis === 'function') return Number(val.toMillis()) || 0;
  if (typeof val?.toDate === 'function') return Number(val.toDate().getTime()) || 0;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

async function endLiveStreamDoc(
  db: FirebaseFirestore.Firestore,
  liveId: string,
  live: Record<string, any>,
  reason = 'host_ended_live',
): Promise<void> {
  const now = new Date();
  if (live.cohostSessionId) {
    const sRef = db.collection('ppLivePkSessions').doc(String(live.cohostSessionId));
    const sSnap = await sRef.get().catch(() => null);
    if (sSnap?.exists) {
      const sd = sSnap.data() || {};
      await cancelActivePkMatchIfNeeded(db, sSnap.id, sd, reason).catch(() => undefined);
      await sRef.update({ status: 'ended', endedAt: now, updatedAt: now }).catch(() => undefined);
      const partnerLiveId = sd.leftLiveId === liveId ? sd.rightLiveId : sd.leftLiveId;
      if (partnerLiveId) {
        await db.collection('ppLiveStreams').doc(String(partnerLiveId)).update({
          cohostSessionId: null,
          cohostChannel: null,
          cohostRole: null,
          cohostPartnerLiveId: null,
          updatedAt: now,
        }).catch(() => undefined);
      }
    }
  }
  const [sentInv, recvInv] = await Promise.all([
    db.collection('ppLiveCohostInvites').where('fromLiveId', '==', liveId).limit(20).get().catch(() => ({ docs: [] as any[] })),
    db.collection('ppLiveCohostInvites').where('toLiveId', '==', liveId).limit(20).get().catch(() => ({ docs: [] as any[] })),
  ]);
  for (const d of [...sentInv.docs, ...recvInv.docs]) {
    if (d.data()?.status === 'pending') {
      await d.ref.update({ status: 'cancelled', updatedAt: now }).catch(() => undefined);
    }
  }
  await db.collection('ppLiveStreams').doc(liveId).update({
    status: 'ended',
    endedAt: now,
    cameraOn: false,
    viewers: 0,
    cohostSessionId: null,
    cohostChannel: null,
    cohostRole: null,
    cohostPartnerLiveId: null,
    music: null,
  }).catch(() => undefined);
}

/**
 * Ensures one user NEVER has duplicate active host cards (party or solo live)
 * and is immediately removed from any previous room/live when joining or starting another.
 */
async function cleanupUserOtherSessions(
  db: FirebaseFirestore.Firestore,
  uid: string,
  opts?: { keepRoomId?: string; keepLiveId?: string },
): Promise<void> {
  if (!uid) return;
  const now = new Date();
  const nowMs = now.getTime();
  const [roomsSnap, livesSnap] = await Promise.all([
    db.collection('ppPartyRooms').where('status', '==', 'active').limit(60).get().catch(() => ({ docs: [] as any[] })),
    db.collection('ppLiveStreams').where('status', '==', 'live').limit(60).get().catch(() => ({ docs: [] as any[] })),
  ]);

  const tasks: Promise<any>[] = [];

  for (const doc of roomsSnap.docs) {
    if (opts?.keepRoomId && doc.id === opts.keepRoomId) continue;
    const room = doc.data() || {};
    if (String(room.ownerUid || '') === uid) {
      tasks.push(
        doc.ref.update({
          status: 'ended',
          endedAt: now,
          hostPresent: false,
          hostLeftAtMs: nowMs,
          members: [],
          music: null,
        }).catch(() => undefined),
      );
    } else if (Array.isArray(room.members) && room.members.some((m: any) => String(m?.uid || '') === uid)) {
      const remaining = room.members.filter((m: any) => String(m?.uid || '') !== uid);
      const patch: Record<string, any> = { members: remaining };
      if (room.music?.controllerUid === uid) patch.music = null;
      if (remaining.length === 0) patch.emptySinceMs = Number(room.emptySinceMs || nowMs);
      tasks.push(doc.ref.update(patch).catch(() => undefined));
    }
  }

  for (const doc of livesSnap.docs) {
    if (opts?.keepLiveId && doc.id === opts.keepLiveId) continue;
    const live = doc.data() || {};
    if (String(live.ownerUid || '') === uid) {
      tasks.push(endLiveStreamDoc(db, doc.id, live, 'host_started_new_session'));
    } else {
      tasks.push(
        doc.ref.collection('viewers').doc(uid).get().then(async (vSnap: any) => {
          if (vSnap.exists) {
            await vSnap.ref.delete().catch(() => undefined);
            const remSnap = await doc.ref.collection('viewers').limit(80).get().catch(() => ({ docs: [] as any[] }));
            await doc.ref.update({ viewers: remSnap.docs.length }).catch(() => undefined);
          }
        }).catch(() => undefined),
      );
    }
  }

  if (tasks.length) {
    await Promise.all(tasks);
  }
}

/**
 * Reconciles Party Room host & viewer real-time heartbeats.
 * Auto-closes room 5 seconds after host leaves or room becomes empty.
 */
async function reconcilePartyRoomPresence(
  db: FirebaseFirestore.Firestore,
  docRef: FirebaseFirestore.DocumentReference,
  room: Record<string, any>,
  callerUid = '',
): Promise<{ ended: boolean; members: any[]; hostPresent: boolean }> {
  const now = new Date();
  const nowMs = now.getTime();
  const ownerUid = String(room.ownerUid || '');
  const createdAtMs = Number(room.createdAtMs || 0) || toEpochMs(room.createdAt) || nowMs;
  const pastInitialGrace = nowMs - createdAtMs >= SESSION_INITIAL_GRACE_MS;

  const rawMembers: any[] = Array.isArray(room.members) ? room.members : [];
  let hostLastSeenAtMs = Number(room.hostLastSeenAtMs || 0) || createdAtMs;
  let hostLeftAtMs = Number(room.hostLeftAtMs || 0);
  let emptySinceMs = Number(room.emptySinceMs || 0);
  let dirty = false;
  let heartbeatDirty = false;

  // Deduplicate members by uid and refresh caller's heartbeat timestamp
  const byUid = new Map<string, any>();
  for (const m of rawMembers) {
    const mUid = String(m?.uid || '');
    if (!mUid) continue;
    const prevLastSeen = Number(m.lastSeenAtMs || 0) || toEpochMs(m.joinedAt) || createdAtMs;
    const isCaller = Boolean(callerUid && mUid === callerUid);
    const nextLastSeen = isCaller ? nowMs : prevLastSeen;
    if (isCaller && nowMs - prevLastSeen >= SESSION_HEARTBEAT_WRITE_THROTTLE_MS) {
      heartbeatDirty = true;
    }
    byUid.set(mUid, { ...m, uid: mUid, lastSeenAtMs: nextLastSeen });
  }

  if (callerUid && callerUid === ownerUid) {
    if (nowMs - hostLastSeenAtMs >= SESSION_HEARTBEAT_WRITE_THROTTLE_MS || hostLeftAtMs > 0 || room.hostPresent === false) {
      heartbeatDirty = true;
    }
    hostLastSeenAtMs = nowMs;
    if (hostLeftAtMs > 0) {
      hostLeftAtMs = 0;
      dirty = true;
    }
    if (emptySinceMs > 0) {
      emptySinceMs = 0;
      dirty = true;
    }
    if (!byUid.has(ownerUid)) {
      byUid.set(ownerUid, {
        uid: ownerUid,
        agoraUid: makeUid(ownerUid),
        name: String(room.hostName || 'Host'),
        username: String(room.hostUsername || ''),
        publicId: String(room.hostPublicId || ''),
        photoURL: String(room.hostPhoto || ''),
        level: Number(room.hostLevel ?? 0),
        vipLabel: String(room.hostVip || ''),
        agencyBadge: String(room.hostAgency || ''),
        seat: null,
        isHost: true,
        isModerator: false,
        micOn: room.hostMicOn !== false,
        joinedAt: now,
        lastSeenAtMs: nowMs,
      });
      dirty = true;
    }
  }

  // Prune stale non-host viewers/guests whose heartbeat timed out
  const activeMembers: any[] = [];
  let hostInMembers = false;
  for (const m of byUid.values()) {
    const isHostMember = Boolean(m.isHost || m.uid === ownerUid);
    const mLastSeen = Number(m.lastSeenAtMs || 0) || createdAtMs;
    if (isHostMember) {
      if (mLastSeen > hostLastSeenAtMs) hostLastSeenAtMs = mLastSeen;
      const hostTimedOut = pastInitialGrace && nowMs - hostLastSeenAtMs > SESSION_HEARTBEAT_STALE_MS;
      if (hostTimedOut || hostLeftAtMs > 0) {
        dirty = true;
        if (!hostLeftAtMs) {
          hostLeftAtMs = hostLastSeenAtMs + SESSION_HEARTBEAT_STALE_MS;
        }
        continue; // Do not show departed/stuck host inside room!
      }
      hostInMembers = true;
      activeMembers.push({ ...m, isHost: true });
    } else {
      const memberTimedOut = nowMs - mLastSeen > SESSION_HEARTBEAT_STALE_MS;
      if (memberTimedOut) {
        dirty = true;
        continue;
      }
      activeMembers.push(m);
    }
  }

  // If host is not present after initial grace window, start 5-second auto-close timer
  if (!hostInMembers && pastInitialGrace && !hostLeftAtMs) {
    hostLeftAtMs = nowMs;
    dirty = true;
  }

  // Track empty room 5-second auto-close timer
  if (activeMembers.length === 0 && pastInitialGrace) {
    if (!emptySinceMs) {
      emptySinceMs = nowMs;
      dirty = true;
    }
  } else if (emptySinceMs > 0) {
    emptySinceMs = 0;
    dirty = true;
  }

  const hostExpired = hostLeftAtMs > 0 && nowMs - hostLeftAtMs >= SESSION_EMPTY_OR_HOST_LEFT_CLOSE_MS;
  const emptyExpired = emptySinceMs > 0 && nowMs - emptySinceMs >= SESSION_EMPTY_OR_HOST_LEFT_CLOSE_MS;

  if (hostExpired || emptyExpired) {
    await docRef.update({
      status: 'ended',
      endedAt: now,
      hostPresent: false,
      hostLeftAtMs: hostLeftAtMs || nowMs,
      members: [],
      music: null,
    }).catch(() => undefined);
    return { ended: true, members: [], hostPresent: false };
  }

  if (dirty || heartbeatDirty) {
    const patch: Record<string, any> = {
      members: activeMembers,
      hostLastSeenAtMs,
      hostPresent: hostInMembers,
      hostLeftAtMs: hostLeftAtMs || null,
      emptySinceMs: emptySinceMs || null,
    };
    if (room.music?.controllerUid && !activeMembers.some((m) => m.uid === room.music.controllerUid)) {
      patch.music = null;
    }
    await docRef.update(patch).catch(() => undefined);
  }

  return { ended: false, members: activeMembers, hostPresent: hostInMembers };
}

/**
 * Reconciles Solo Live / 1v1 PK host & viewer heartbeats.
 * Auto-closes stream 5 seconds after host leaves/disconnects and prunes departed viewers in real time.
 */
async function reconcileLiveStreamPresence(
  db: FirebaseFirestore.Firestore,
  docRef: FirebaseFirestore.DocumentReference,
  live: Record<string, any>,
  callerUid = '',
  preloadedViewerDocs?: any[],
): Promise<{ ended: boolean; activeViewerDocs: any[] }> {
  const now = new Date();
  const nowMs = now.getTime();
  const ownerUid = String(live.ownerUid || '');
  const startedAtMs = Number(live.startedAtMs || 0) || toEpochMs(live.startedAt) || nowMs;
  const pastInitialGrace = nowMs - startedAtMs >= SESSION_INITIAL_GRACE_MS;

  let hostLastSeenAtMs = Number(live.hostLastSeenAtMs || 0) || startedAtMs;
  let hostLeftAtMs = Number(live.hostLeftAtMs || 0);
  let docPatch: Record<string, any> | null = null;

  if (callerUid && callerUid === ownerUid) {
    if (nowMs - hostLastSeenAtMs >= SESSION_HEARTBEAT_WRITE_THROTTLE_MS || hostLeftAtMs > 0) {
      docPatch = { ...(docPatch || {}), hostLastSeenAtMs: nowMs, hostLeftAtMs: null };
    }
    hostLastSeenAtMs = nowMs;
    hostLeftAtMs = 0;
  } else if (pastInitialGrace && nowMs - hostLastSeenAtMs > SESSION_HEARTBEAT_STALE_MS && !hostLeftAtMs) {
    hostLeftAtMs = hostLastSeenAtMs + SESSION_HEARTBEAT_STALE_MS;
    docPatch = { ...(docPatch || {}), hostLeftAtMs };
  }

  if (hostLeftAtMs > 0 && nowMs - hostLeftAtMs >= SESSION_EMPTY_OR_HOST_LEFT_CLOSE_MS) {
    await endLiveStreamDoc(db, docRef.id, live, 'host_inactive_auto_close');
    return { ended: true, activeViewerDocs: [] };
  }

  const viewerDocs = preloadedViewerDocs ?? (
    await docRef.collection('viewers').limit(80).get().catch(() => ({ docs: [] as any[] }))
  ).docs;

  const activeViewerDocs: any[] = [];
  const staleDeletes: Promise<any>[] = [];

  for (const d of viewerDocs) {
    const vd = d.data() || {};
    const vUid = String(vd.uid || d.id);
    if (!vUid || vUid === ownerUid) {
      staleDeletes.push(d.ref.delete().catch(() => undefined));
      continue;
    }
    const vLastSeen = Number(vd.lastSeenAtMs || 0) || toEpochMs(vd.lastSeenAt) || toEpochMs(vd.joinedAt) || startedAtMs;
    if (callerUid && callerUid === vUid) {
      if (nowMs - vLastSeen >= SESSION_HEARTBEAT_WRITE_THROTTLE_MS) {
        staleDeletes.push(d.ref.set({ lastSeenAt: now, lastSeenAtMs: nowMs }, { merge: true }).catch(() => undefined));
      }
      activeViewerDocs.push(d);
    } else if (nowMs - vLastSeen > SESSION_HEARTBEAT_STALE_MS) {
      staleDeletes.push(d.ref.delete().catch(() => undefined));
    } else {
      activeViewerDocs.push(d);
    }
  }

  if (Number(live.viewers ?? -1) !== activeViewerDocs.length) {
    docPatch = { ...(docPatch || {}), viewers: activeViewerDocs.length };
  }
  if (docPatch) {
    staleDeletes.push(docRef.update(docPatch).catch(() => undefined));
  }
  if (staleDeletes.length) {
    await Promise.all(staleDeletes);
  }

  return { ended: false, activeViewerDocs };
}

async function syncUserProfileToActiveRooms(
  db: any,
  uid: string,
  patch: { displayName?: string; username?: string; photoURL?: string; level?: number },
): Promise<void> {
  try {
    const snap = await db.collection('ppPartyRooms').where('status', '==', 'active').limit(50).get();
    for (const doc of snap.docs) {
      const room = doc.data() || {};
      const members = Array.isArray(room.members) ? room.members : [];
      const isHost = String(room.ownerUid || '') === uid;
      const inMembers = members.some((m: any) => String(m?.uid || '') === uid);
      if (!isHost && !inMembers) continue;
      const updates: Record<string, any> = {};
      if (isHost) {
        if (patch.displayName) updates.hostName = patch.displayName;
        if (patch.username !== undefined) updates.hostUsername = patch.username;
        if (patch.photoURL !== undefined) updates.hostPhoto = patch.photoURL;
        if (typeof patch.level === 'number') updates.hostLevel = patch.level;
      }
      if (inMembers) {
        updates.members = members.map((m: any) => {
          if (String(m?.uid || '') !== uid) return m;
          return {
            ...m,
            ...(patch.displayName ? { name: patch.displayName } : {}),
            ...(patch.username !== undefined ? { username: patch.username } : {}),
            ...(patch.photoURL !== undefined ? { photoURL: patch.photoURL } : {}),
            ...(typeof patch.level === 'number' ? { level: patch.level } : {}),
          };
        });
      }
      if (Object.keys(updates).length) {
        await doc.ref.update(updates).catch(() => undefined);
      }
    }
  } catch {
    // Non-fatal background sync
  }
}

async function getHostModeratorUidSet(db: any, hostUid: string): Promise<Set<string>> {
  if (!hostUid) return new Set();
  try {
    const snap = await db.collection('hostModerators').doc(hostUid).collection('members').get();
    return new Set(snap.docs.map((d: any) => String(d.id)));
  } catch {
    return new Set();
  }
}

async function getActiveHostBlock(
  db: any,
  hostUid: string,
  targetUid: string,
): Promise<{ type: string; reason: string; expiresAt: string | null; expiresAtMs: number | null } | null> {
  if (!hostUid || !targetUid || hostUid === targetUid) return null;
  try {
    const ref = db.collection('hostBlocks').doc(hostUid).collection('users').doc(targetUid);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    const expiresAtMs = Number(data.expiresAtMs || data.expiresAt?.toDate?.()?.getTime?.() || 0);
    if (expiresAtMs > 0 && expiresAtMs <= Date.now()) {
      await ref.delete().catch(() => undefined);
      return null;
    }
    return {
      type: String(data.type || 'permanent_block'),
      reason: String(data.reason || ''),
      expiresAt: expiresAtMs > 0 ? new Date(expiresAtMs).toISOString() : null,
      expiresAtMs: expiresAtMs > 0 ? expiresAtMs : null,
    };
  } catch {
    return null;
  }
}

function formatHostBlockMessage(block: { type: string; expiresAtMs: number | null }): string {
  if (block.type === 'permanent_block' || !block.expiresAtMs) {
    return 'You have been permanently blocked from joining this host’s broadcasts.';
  }
  const remainingMs = Math.max(60000, block.expiresAtMs - Date.now());
  const totalMinutes = Math.ceil(remainingMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days >= 1) {
    return `You are temporarily restricted from joining this host’s broadcasts for ${days}d ${hours}h.`;
  }
  if (hours >= 1) {
    return `You are temporarily restricted from joining this host’s broadcasts for ${hours}h ${mins}m.`;
  }
  return `You are temporarily restricted from joining this host’s broadcasts for ${mins}m.`;
}

async function logPartyModerationAction(
  db: any,
  roomId: string,
  hostUid: string,
  entry: { action: string; actorUid: string; actorRole: string; targetUid: string; detail: string },
): Promise<void> {
  try {
    const payload = { ...entry, hostUid, roomId, createdAt: new Date() };
    if (roomId) {
      await db.collection('ppPartyRooms').doc(roomId).collection('moderationLogs').add(payload);
    }
  } catch {
    // Do not break user flow if audit log write transiently fails
  }
}

const APPLET_PROJECT_ID = APPLET_CONFIG.projectId;
const EXTRA_AUTH_PROJECT_IDS = new Set(
  String(process.env.FIREBASE_AUTH_PROJECT_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
);
if (APPLET_PROJECT_ID) {
  EXTRA_AUTH_PROJECT_IDS.add(APPLET_PROJECT_ID);
}
EXTRA_AUTH_PROJECT_IDS.add(PRIMARY_PROJECT_ID);

function parseServiceAccountJson(raw: string): Record<string, any> {
  let trimmed = raw.trim();
  // Strip accidental outer quotes if pasted as a quoted env string
  if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"') && !trimmed.startsWith('{"'))) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  let parsed: any;
  if (trimmed.startsWith('{')) {
    parsed = JSON.parse(trimmed);
  } else {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    parsed = JSON.parse(decoded);
  }
  if (typeof parsed === 'string') {
    parsed = JSON.parse(parsed);
  }
  if (parsed && typeof parsed.private_key === 'string') {
    parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
  }
  return parsed;
}

function getVerifierAuth(projectId: string) {
  const appName = `token-verifier-${projectId}`;
  const existing = getApps().find((a) => a.name === appName);
  const app = existing || initializeApp({ projectId }, appName);
  return getAuth(app);
}

function peekJwtAud(token: string): string {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return '';
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    return String(payload?.aud || '').trim();
  } catch {
    return '';
  }
}

function resolveFirebaseAdminCredentials(): Record<string, any> | null {
  const jsonEnvAliases = [
    'FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON',
    'FIREBASE_SERVICE_ACCOUNT_JSON',
    'FIREBASE_SERVICE_ACCOUNT',
    'GOOGLE_SERVICE_ACCOUNT_JSON',
    'FIREBASE_ADMIN_CREDENTIALS_JSON',
  ];
  for (const key of jsonEnvAliases) {
    const raw = process.env[key]?.trim();
    if (raw) {
      return parseServiceAccountJson(raw);
    }
  }
  const projectId = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = String(process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const rawPrivateKey = String(process.env.FIREBASE_PRIVATE_KEY || '').trim();
  if (projectId && clientEmail && rawPrivateKey) {
    return {
      project_id: projectId,
      client_email: clientEmail,
      private_key: rawPrivateKey.replace(/\\n/g, '\n'),
    };
  }
  return null;
}

async function probeFirestoreDb(appInstance: any, dbId: string): Promise<any> {
  const candidate = !dbId || dbId === '(default)' ? getFirestore(appInstance) : getFirestore(appInstance, dbId);
  await candidate.collection('ppAdminConfig').doc('_connection_probe').get();
  return candidate;
}

export async function recoverReelsFromR2(db: any): Promise<{ scanned: number; recovered: number; skippedExisting: number }> {
  if (r2ReelsRecoveryInFlight) {
    return r2ReelsRecoveryInFlight;
  }
  r2ReelsRecoveryInFlight = (async () => {
    try {
      const storage = await r2();
      const client = new S3Client({
        region: 'auto',
        endpoint: `https://${storage.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: storage.accessKeyId,
          secretAccessKey: storage.secretAccessKey,
        },
      });

      const [existingReelsSnap, deletedKeysSnap] = await Promise.all([
        db.collection('ppReels').limit(1000).get().catch(() => ({ docs: [] })),
        db.collection('ppDeletedReelKeys').limit(1000).get().catch(() => ({ docs: [] })),
      ]);

      const existingKeys = new Set<string>(
        (existingReelsSnap.docs || [])
          .map((d: any) => String(d.data()?.objectKey || '').trim())
          .filter(Boolean),
      );
      const deletedKeys = new Set<string>(
        (deletedKeysSnap.docs || [])
          .map((d: any) => String(d.data()?.objectKey || '').trim())
          .filter(Boolean),
      );

      let scanned = 0;
      let recovered = 0;
      let skippedExisting = 0;
      let continuationToken: string | undefined;
      const ownerProfileCache = new Map<string, Record<string, any>>();
      const batch = db.batch();
      let pendingWrites = 0;

      for (let page = 0; page < 10; page++) {
        const listRes = await client.send(
          new ListObjectsV2Command({
            Bucket: storage.bucket,
            Prefix: 'reels/',
            MaxKeys: 200,
            ContinuationToken: continuationToken,
          }),
        );
        const objects = listRes.Contents || [];
        for (const obj of objects) {
          const key = String(obj.Key || '').trim();
          if (!key) continue;
          scanned += 1;
          const match = /^reels\/([^/]+)\/[^/]+\.(mp4|webm|mov)$/i.exec(key);
          if (!match) continue;
          if (existingKeys.has(key) || deletedKeys.has(key)) {
            skippedExisting += 1;
            continue;
          }
          const ownerUid = match[1];
          if (!ownerProfileCache.has(ownerUid)) {
            const userSnap = await db.collection('ppUsers').doc(ownerUid).get().catch(() => null);
            ownerProfileCache.set(ownerUid, userSnap?.exists ? userSnap.data() || {} : {});
          }
          const ownerProfile = ownerProfileCache.get(ownerUid) || {};
          const docId = createHash('sha256').update(`r2-reel:${key}`).digest('hex').slice(0, 20);
          const createdAt = obj.LastModified instanceof Date ? obj.LastModified : new Date();
          const reelRef = db.collection('ppReels').doc(docId);
          batch.set(
            reelRef,
            {
              ownerUid,
              ownerName: String(ownerProfile.displayName || 'Pardais Member'),
              objectKey: key,
              videoUrl: `${storage.publicBase}/${key}`,
              caption: '',
              hashtags: [],
              privacy: 'Public',
              sound: 'Original Sound',
              soundSourceKey: '',
              status: 'published',
              createdAt,
              likesCount: 0,
              commentsCount: 0,
              recoveredFromR2: true,
            },
            { merge: true },
          );
          existingKeys.add(key);
          recovered += 1;
          pendingWrites += 1;
        }

        if (!listRes.IsTruncated || !listRes.NextContinuationToken) break;
        continuationToken = listRes.NextContinuationToken;
      }

      if (pendingWrites > 0) {
        await batch.commit();
        r2ReelsRecoveredCount += recovered;
        console.log(`[Pardais Party] Recovered ${recovered} existing reel video(s) from Cloudflare R2 storage.`);
      }

      return { scanned, recovered, skippedExisting };
    } catch (err) {
      console.warn('[Pardais Party] R2 reel recovery skipped:', err instanceof Error ? err.message : String(err));
      return { scanned: 0, recovered: 0, skippedExisting: 0 };
    } finally {
      r2ReelsRecoveryInFlight = null;
    }
  })();
  return r2ReelsRecoveryInFlight;
}

function triggerBackgroundR2ReelRecovery(db: any) {
  if (r2ReelsRecoveryAttempted) return;
  r2ReelsRecoveryAttempted = true;
  void recoverReelsFromR2(db);
}

async function services() {
  const explicitPersistenceMode = String(process.env.PARDAIS_PERSISTENCE_MODE || '').trim().toLowerCase();
  const fallback = getLocalFallbackServices();

  // Production Data Lock: When Cloudflare R2 durable persistent store is configured and already holds
  // live production records (e.g. _pardais_db/firestore-state-v1.json on Railway), stay pinned to R2
  // unless PARDAIS_PERSISTENCE_MODE=firestore is explicitly requested. This avoids probing a
  // non-existent Firestore database (5 NOT_FOUND / deprecated credentials warnings) and guarantees
  // existing production data is never bypassed across deployments.
  if (!adminInitAttempted && explicitPersistenceMode !== 'firestore') {
    await fallback.ensureHydrated();
    const r2Status = fallback.getStatus();
    if (r2Status.r2Configured && (r2Status.documentCount > 0 || r2Status.revision > 0 || explicitPersistenceMode === 'r2')) {
      adminInitAttempted = true;
      if (!fallbackWarned) {
        fallbackWarned = true;
        console.log(
          `[Pardais Party] Connected to Cloudflare R2 durable persistent store (${r2Status.documentCount} docs across ${r2Status.collectionCount} collections, rev ${r2Status.revision}).`,
        );
      }
      triggerBackgroundR2ReelRecovery(fallback.db);
      return {
        ...fallback,
        persistenceMode: 'r2_persistent_store' as const,
        projectId: PRIMARY_PROJECT_ID,
        databaseId: resolveDatabaseId(PRIMARY_PROJECT_ID),
      };
    }
  }

  if (!adminInitAttempted) {
    adminInitAttempted = true;
    try {
      const serviceAccount = resolveFirebaseAdminCredentials();
      if (serviceAccount) {
        const parsedProjectId = String(serviceAccount.project_id || '').trim();
        adminCredentialProjectId = parsedProjectId;
        const targetProjectId = parsedProjectId || PRIMARY_PROJECT_ID;
        const defaultApp = getApps().find((a) => a.name === '[DEFAULT]');
        const candidateApp =
          defaultApp || initializeApp({ credential: cert(serviceAccount), projectId: targetProjectId });
        const preferredDbId = resolveDatabaseId(targetProjectId);
        try {
          await probeFirestoreDb(candidateApp, preferredDbId);
          adminApp = candidateApp;
          adminProjectId = targetProjectId;
          adminResolvedDbId = preferredDbId;
          console.log(
            `[Pardais Party] Connected to live Cloud Firestore (project: ${adminProjectId}, db: ${adminResolvedDbId || '(default)'}).`,
          );
        } catch (probeErr: any) {
          const msg = String(probeErr?.message || '');
          const isNotFound = Number(probeErr?.code) === 5 || /NOT_FOUND/i.test(msg);
          if (isNotFound && preferredDbId && preferredDbId !== '(default)') {
            try {
              await probeFirestoreDb(candidateApp, '(default)');
              adminApp = candidateApp;
              adminProjectId = targetProjectId;
              adminResolvedDbId = '(default)';
              console.log(
                `[Pardais Party] Connected to live Cloud Firestore (project: ${adminProjectId}, db: (default)).`,
              );
            } catch (defaultErr) {
              adminInitFailedReason = defaultErr instanceof Error ? defaultErr.message : String(defaultErr);
            }
          } else {
            adminInitFailedReason = probeErr instanceof Error ? probeErr.message : String(probeErr);
          }
        }
      }
    } catch (initErr) {
      adminInitFailedReason = initErr instanceof Error ? initErr.message : String(initErr);
    }
  }

  if (adminApp) {
    const dbId = adminResolvedDbId || resolveDatabaseId(adminProjectId);
    const db =
      !dbId || dbId === '(default)'
        ? getFirestore(adminApp)
        : getFirestore(adminApp, dbId);
    triggerBackgroundR2ReelRecovery(db);
    return {
      auth: getAuth(adminApp),
      db,
      isFallback: false as const,
      persistenceMode: 'cloud_firestore' as const,
      projectId: adminProjectId,
      databaseId: dbId,
    };
  }

  await fallback.ensureHydrated();
  const status = fallback.getStatus();
  const persistenceMode = status.r2Configured ? ('r2_persistent_store' as const) : ('local_fallback' as const);
  if (!fallbackWarned) {
    fallbackWarned = true;
    if (status.r2Configured) {
      console.log(
        `[Pardais Party] Connected to Cloudflare R2 durable persistent store (${status.documentCount} docs across ${status.collectionCount} collections, rev ${status.revision}).`,
      );
    } else {
      const reasonText = adminInitFailedReason ? ` (${adminInitFailedReason})` : '';
      console.warn(
        `[Pardais Party] Cloud Firestore Admin SDK unavailable${reasonText} — using local disk/memory fallback store.`,
      );
    }
  }
  triggerBackgroundR2ReelRecovery(fallback.db);
  return {
    ...fallback,
    persistenceMode,
    projectId: PRIMARY_PROJECT_ID,
    databaseId: resolveDatabaseId(PRIMARY_PROJECT_ID),
  };
}

export async function isBackendInFallbackMode(): Promise<boolean> {
  const svc = await services();
  return Boolean(svc.isFallback);
}

export async function warmupPersistenceOnStartup(): Promise<void> {
  try {
    const svc = await services();
    await recoverReelsFromR2(svc.db);
  } catch (err) {
    console.warn('[Pardais Party] Persistence startup warmup warning:', err instanceof Error ? err.message : String(err));
  }
}

export async function flushPersistenceBeforeShutdown(): Promise<void> {
  try {
    await flushDurableFallbackStore();
  } catch (err) {
    console.warn('[Pardais Party] Persistence shutdown flush warning:', err instanceof Error ? err.message : String(err));
  }
}
async function notifyRoomSeatDesign(roomId: string, seatDesign: string) {
  try {
    const { db } = await services();
    const subscribers = await db.collection('ppPartyRooms').doc(roomId).collection('seatDesignSubscriptions').get();
    const connectionIds = subscribers.docs.map(doc => String(doc.data().connectionId || '')).filter(Boolean);
    if (connectionIds.length) await ws.send(connectionIds, { type: 'entity.update', entity_type: 'party_room_seat_design', entity_id: roomId, data: { seatDesign } });
  } catch (e) { console.warn('Party seat theme notification failed:', e); }
}
async function ensureVerifiedUserProfileDoc(db: any, decoded: any) {
  if (!decoded?.uid) return;
  const userRef = db.collection('ppUsers').doc(decoded.uid);
  if (!ensuredUids.has(decoded.uid)) {
    const userSnap = await userRef.get();
    const now = new Date();
    const permanentPublicId = generatePermanentPublicId(decoded.uid);
    if (!userSnap.exists) {
      await userRef.set({
        uid: decoded.uid,
        publicId: permanentPublicId,
        email: decoded.email || '',
        displayName: decoded.name || (decoded.email ? String(decoded.email).split('@')[0] : 'Pardais Member'),
        photoURL: decoded.picture || '',
        username: 'pardais' + String(decoded.uid).slice(-6).toLowerCase(),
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
      }, { merge: true });
    } else {
      // NEVER overwrite existing user records (coins, level, photoURL, publicId, createdAt).
      // Only backfill missing permanent publicId and touch lastActiveAt.
      const existing = userSnap.data() || {};
      const patch: Record<string, any> = { lastActiveAt: now };
      if (!existing.publicId) patch.publicId = String(existing.uniqueId || '').trim() || permanentPublicId;
      if (!existing.uid) patch.uid = decoded.uid;
      if (!existing.email && decoded.email) patch.email = decoded.email;
      await userRef.set(patch, { merge: true });
    }
    ensuredUids.add(decoded.uid);
    lastHeartbeatWriteMap.set(decoded.uid, now.getTime());
  } else {
    const lastBeat = lastHeartbeatWriteMap.get(decoded.uid) || 0;
    if (Date.now() - lastBeat > 60_000) {
      lastHeartbeatWriteMap.set(decoded.uid, Date.now());
      userRef.set({ lastActiveAt: new Date() }, { merge: true }).catch(() => undefined);
    }
  }
}

const uidAliasCache = new Map<string, string>();

function scoreUserRecordRichness(data: Record<string, any> | null | undefined): number {
  if (!data) return -1;
  const coins = Math.max(0, Number(data.coinBalance ?? data.coinsBalance ?? 0));
  const diamonds = Math.max(0, Number(data.earningDiamonds ?? data.diamondsBalance ?? 0));
  const spent = Math.max(0, Number(data.totalQualifyingCoinsSpent ?? data.totalCoinsGifted ?? 0));
  const level = Math.max(0, Number(data.level ?? 0));
  const gifts = Math.max(0, Number(data.totalGiftsSent ?? 0)) + Math.max(0, Number(data.totalGiftsReceived ?? 0));
  const vipBonus = data.vipLevel || data.vipLabel ? 50_000 : 0;
  const kycBonus = data.verifiedTag || data.kycStatus === 'approved' ? 50_000 : 0;
  const customPhotoBonus = data.photoStorage === 'firestore' || data.photoKey ? 10_000 : 0;
  return coins + diamonds * 2 + spent + level * 100_000 + gifts * 500 + vipBonus + kycBonus + customPhotoBonus;
}

function toTimestampMs(val: any): number {
  if (!val) return Number.MAX_SAFE_INTEGER;
  if (typeof val?.toDate === 'function') {
    const ms = val.toDate().getTime();
    return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
  }
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

async function findCanonicalUserDocByEmail(
  db: any,
  rawEmail: string
): Promise<{ uid: string; data: Record<string, any> } | null> {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmail(email)) return null;

  const candidates = new Map<string, Record<string, any>>();

  // 1) Fast indexed lookup by normalized email
  const exactSnap = await db.collection('ppUsers').where('email', '==', email).limit(10).get().catch(() => ({ docs: [] }));
  for (const d of exactSnap.docs || []) {
    if (d?.id) candidates.set(String(d.id), (d.data?.() || {}) as Record<string, any>);
  }

  // 2) Check ppEmailCredentials pointer (links email -> canonical UID)
  const credSnap = await db.collection('ppEmailCredentials').doc(emailDocKey(email)).get().catch(() => null);
  const credUid = String(credSnap?.data?.()?.uid || '').trim();
  if (credUid && !candidates.has(credUid)) {
    const uSnap = await db.collection('ppUsers').doc(credUid).get().catch(() => null);
    if (uSnap?.exists) {
      candidates.set(credUid, (uSnap.data?.() || {}) as Record<string, any>);
    }
  }

  // 3) Case-insensitive fallback scan if email was originally stored with uppercase characters (e.g. Ali@Gmail.com)
  if (candidates.size === 0) {
    const allUsersSnap = await db.collection('ppUsers').get().catch(() => ({ docs: [] }));
    for (const d of allUsersSnap.docs || []) {
      const data = (d?.data?.() || {}) as Record<string, any>;
      if (normalizeEmail(data.email) === email) {
        candidates.set(String(d.id), data);
      }
    }
  }

  if (candidates.size === 0) return null;

  // Pick the richest/oldest existing user doc so balances, levels, reels, and publicId are NEVER lost
  let bestUid = '';
  let bestData: Record<string, any> = {};
  let bestScore = -1;
  let bestCreated = Number.MAX_SAFE_INTEGER;

  for (const [uid, data] of candidates.entries()) {
    const score = scoreUserRecordRichness(data);
    const createdMs = toTimestampMs(data.createdAt);
    if (
      !bestUid ||
      score > bestScore ||
      (score === bestScore && createdMs < bestCreated)
    ) {
      bestUid = uid;
      bestData = data;
      bestScore = score;
      bestCreated = createdMs;
    }
  }

  return bestUid ? { uid: bestUid, data: bestData } : null;
}

async function resolveCanonicalUidForVerifiedEmail(
  db: any,
  incomingUid: string,
  rawEmail: string
): Promise<string> {
  const cleanIncoming = String(incomingUid || '').trim();
  const email = normalizeEmail(rawEmail);
  if (!cleanIncoming) return cleanIncoming;

  const cached = uidAliasCache.get(cleanIncoming);
  if (cached) return cached;

  // Check persisted alias table first
  const aliasSnap = await db.collection('ppUidAliases').doc(cleanIncoming).get().catch(() => null);
  const existingAliasTarget = String(aliasSnap?.data?.()?.canonicalUid || '').trim();
  if (existingAliasTarget) {
    uidAliasCache.set(cleanIncoming, existingAliasTarget);
    return existingAliasTarget;
  }

  if (!isValidEmail(email)) return cleanIncoming;

  const existingByEmail = await findCanonicalUserDocByEmail(db, email);
  if (!existingByEmail || existingByEmail.uid === cleanIncoming) {
    return cleanIncoming;
  }

  // Compare incoming UID doc (if any) vs existing email owner doc
  const incomingSnap = await db.collection('ppUsers').doc(cleanIncoming).get().catch(() => null);
  let canonicalUid = existingByEmail.uid;
  let secondaryUid = cleanIncoming;

  if (incomingSnap?.exists) {
    const incomingData = (incomingSnap.data?.() || {}) as Record<string, any>;
    const incomingScore = scoreUserRecordRichness(incomingData);
    const existingScore = scoreUserRecordRichness(existingByEmail.data);
    const incomingCreated = toTimestampMs(incomingData.createdAt);
    const existingCreated = toTimestampMs(existingByEmail.data?.createdAt);
    if (
      incomingScore > existingScore ||
      (incomingScore === existingScore && incomingCreated < existingCreated)
    ) {
      canonicalUid = cleanIncoming;
      secondaryUid = existingByEmail.uid;
    }
  }

  // Bind secondary UID -> canonical UID permanently (non-destructive; never deletes either doc)
  const now = new Date();
  await db
    .collection('ppUidAliases')
    .doc(secondaryUid)
    .set(
      {
        incomingUid: secondaryUid,
        canonicalUid,
        email,
        linkedAt: now,
      },
      { merge: true }
    )
    .catch(() => undefined);

  // Keep ppEmailCredentials aligned with canonicalUid if it exists
  const credRef = db.collection('ppEmailCredentials').doc(emailDocKey(email));
  const credSnap = await credRef.get().catch(() => null);
  if (credSnap?.exists && String(credSnap.data()?.uid || '') !== canonicalUid) {
    await credRef.set({ uid: canonicalUid, updatedAt: now }, { merge: true }).catch(() => undefined);
  }

  uidAliasCache.set(secondaryUid, canonicalUid);
  return secondaryUid === cleanIncoming ? canonicalUid : cleanIncoming;
}

async function verifyFirebaseJwtToken(svc: any, token: string): Promise<any> {
  const cleanToken = String(token || '').trim();
  let decoded: any;

  if (cleanToken.startsWith(SESSION_TOKEN_PREFIX)) {
    decoded = await verifySignedSessionToken(svc.db, cleanToken);
  } else if (!svc.isFallback) {
    const tokenAud = peekJwtAud(cleanToken);
    if (tokenAud && EXTRA_AUTH_PROJECT_IDS.has(tokenAud) && tokenAud !== svc.projectId) {
      decoded = await getVerifierAuth(tokenAud).verifyIdToken(cleanToken);
    } else {
      decoded = await svc.auth.verifyIdToken(cleanToken);
    }
  } else {
    // Even without a Firestore Admin service account, Firebase ID tokens can be verified
    // cryptographically against Google's public keys using only projectId (no IAM required).
    const tokenAud = peekJwtAud(cleanToken);
    const verifierProject = tokenAud && EXTRA_AUTH_PROJECT_IDS.has(tokenAud) ? tokenAud : PRIMARY_PROJECT_ID;
    try {
      decoded = await getVerifierAuth(verifierProject).verifyIdToken(cleanToken);
    } catch (err: any) {
      const msg = String(err?.message || '');
      // Only fall back to local JWT decode if outbound public-key fetch failed (offline dev); reject invalid/expired tokens.
      if (/network|ENOTFOUND|ETIMEDOUT|fetch failed|EAI_AGAIN/i.test(msg)) {
        decoded = await svc.auth.verifyIdToken(cleanToken);
      } else {
        throw err;
      }
    }
  }

  // Unify Google & Email/Password sign-ins under the exact same canonical UID when email is verified
  const email = normalizeEmail(decoded?.email);
  const signInProvider = String(decoded?.firebase?.sign_in_provider || decoded?.authProvider || '');
  const isVerifiedEmail =
    Boolean(decoded?.isPardaisSession) ||
    decoded?.email_verified === true ||
    signInProvider === 'google.com' ||
    signInProvider === 'password';

  if (decoded?.uid && isValidEmail(email) && isVerifiedEmail) {
    const canonicalUid = await resolveCanonicalUidForVerifiedEmail(svc.db, String(decoded.uid), email);
    if (canonicalUid && canonicalUid !== decoded.uid) {
      decoded = {
        ...decoded,
        authUid: decoded.uid,
        uid: canonicalUid,
        email,
      };
    } else if (decoded.email !== email) {
      decoded = { ...decoded, email };
    }
  }

  return decoded;
}

function assertCookieCsrfSafe(ctx: any): void {
  const method = String(ctx.event?.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  const xrw = String(ctx.event?.headers?.['x-requested-with'] || ctx.headers?.['x-requested-with'] || '').trim();
  if (xrw) return;
  const origin = String(ctx.event?.headers?.origin || ctx.headers?.origin || '').trim().replace(/\/$/, '');
  const host = String(
    ctx.event?.headers?.['x-forwarded-host'] ||
      ctx.event?.headers?.host ||
      ctx.headers?.['x-forwarded-host'] ||
      ctx.headers?.host ||
      ''
  ).trim();
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (
        originHost === host ||
        origin === 'https://pardaisparty.soulverseapps.com' ||
        origin === 'https://localhost' ||
        origin === 'capacitor://localhost'
      ) {
        return;
      }
    } catch {
      // fall through to reject
    }
  }
  throw new Error('Cross-site request blocked.');
}

async function verifiedUser(ctx) {
  const body = (ctx.body || {}) as { firebaseToken?: string };
  const header = ctx.event?.headers?.authorization || ctx.event?.headers?.Authorization || '';
  const bearerToken = String(header).replace(/^Bearer\s+/i, '').trim();
  const explicitToken = body.firebaseToken || bearerToken;
  const cookieToken = explicitToken ? '' : parseSessionCookie(ctx.event?.headers?.cookie || ctx.headers?.cookie);
  if (cookieToken) {
    assertCookieCsrfSafe(ctx);
  }
  const token = explicitToken || cookieToken;
  if (!token) throw new Error('Sign in is required.');
  const svc = await services();
  const decoded = await verifyFirebaseJwtToken(svc, token);
  await ensureVerifiedUserProfileDoc(svc.db, decoded);
  return decoded;
}

export async function verifyRealtimeAuthToken(token: string): Promise<{ uid: string } | null> {
  const clean = String(token || '').trim();
  if (!clean) return null;
  try {
    const svc = await services();
    const decoded = await verifyFirebaseJwtToken(svc, clean);
    return decoded?.uid ? { uid: String(decoded.uid) } : null;
  } catch {
    return null;
  }
}

async function notifyFollowersAboutBroadcast(
  db: any,
  ownerUid: string,
  hostName: string,
  hostPhoto: string,
  kind: 'live' | 'party',
  targetId: string,
  title: string,
) {
  try {
    const snap = await db.collection('ppReelFollows').where('followingUid', '==', ownerUid).limit(100).get();
    if (snap.empty) return;
    const followerUids = snap.docs
      .map((d: any) => String(d.data()?.followerUid || ''))
      .filter((u: string) => u && u !== ownerUid);
    await Promise.all(
      followerUids.map((followerUid: string) =>
        dispatchNotification(db, {
          uid: followerUid,
          category: 'liveAndParty',
          type: 'Live On',
          title: kind === 'live' ? `${hostName} is LIVE now!` : `${hostName} opened a Party Room!`,
          body: title ? `"${title}" — Tap to join now.` : 'Tap to watch and join right now.',
          actorUid: ownerUid,
          actorName: hostName,
          actorPhoto: hostPhoto,
          actionType: kind,
          actionTarget: targetId,
          relatedId: targetId,
        }),
      ),
    );
  } catch {
    // Non-blocking
  }
}
function makeUid(uid) { return createHash('sha256').update(uid).digest().readUInt32BE(0) || 1; }
function safeChannel(value) {
  const channel = String(value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 60);
  return channel.length >= 3 ? channel : 'pardais-' + randomUUID().slice(0, 12);
}
async function readFirstSecret(names: string[]): Promise<string> {
  for (const name of names) {
    try {
      const value = await secrets.readSecret(name);
      if (typeof value === 'string' && value.trim()) return value.trim();
    } catch {
      // Try the next supported Railway/environment variable alias.
    }
  }
  return '';
}
async function r2() {
  // Support both canonical CLOUDFLARE_R2_* names and the shorter R2_* names
  // already configured in Railway. Existing Railway values do not need renaming.
  const [accountId, accessKeyId, secretAccessKey, bucket, publicBase] = await Promise.all([
    readFirstSecret(['CLOUDFLARE_R2_ACCOUNT_ID', 'R2_ACCOUNT_ID']),
    readFirstSecret(['CLOUDFLARE_R2_ACCESS_KEY_ID', 'R2_ACCESS_KEY_ID']),
    readFirstSecret(['CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'R2_SECRET_ACCESS_KEY']),
    readFirstSecret(['CLOUDFLARE_R2_BUCKET_NAME', 'R2_BUCKET_NAME']),
    readFirstSecret(['CLOUDFLARE_R2_PUBLIC_BASE_URL', 'R2_PUBLIC_URL']),
  ]);
  const missing = [
    !accountId && 'CLOUDFLARE_R2_ACCOUNT_ID (or R2_ACCOUNT_ID)',
    !accessKeyId && 'CLOUDFLARE_R2_ACCESS_KEY_ID (or R2_ACCESS_KEY_ID)',
    !secretAccessKey && 'CLOUDFLARE_R2_SECRET_ACCESS_KEY (or R2_SECRET_ACCESS_KEY)',
    !bucket && 'CLOUDFLARE_R2_BUCKET_NAME (or R2_BUCKET_NAME)',
    !publicBase && 'CLOUDFLARE_R2_PUBLIC_BASE_URL (or R2_PUBLIC_URL)',
  ].filter(Boolean);
  if (missing.length) throw new Error('Missing required R2 server environment variable(s): ' + missing.join(', '));
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    publicBase: publicBase.replace(/\/$/, ''),
  };
}
export async function uploadReelViaServerProxy(params: {
  authorizationHeader: string;
  key: string;
  contentType: string;
  buffer: Buffer;
}) {
  const user = await verifiedUser({
    body: {},
    event: { headers: { authorization: params.authorizationHeader } },
  });
  const key = String(params.key || '').trim();
  const contentType = String(params.contentType || 'video/mp4').split(';')[0].trim().toLowerCase();
  if (!key || !key.startsWith(`reels/${user.uid}/`) || key.includes('..')) {
    throw new Error('Invalid reel upload key.');
  }
  if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(contentType)) {
    throw new Error('Choose an MP4, WebM or MOV video.');
  }
  if (!params.buffer || params.buffer.length < 1 || params.buffer.length > 100 * 1024 * 1024) {
    throw new Error('Video must be between 1 byte and 100 MB.');
  }
  const storage = await r2();
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${storage.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: storage.accessKeyId,
      secretAccessKey: storage.secretAccessKey,
    },
  });
  await client.send(
    new PutObjectCommand({
      Bucket: storage.bucket,
      Key: key,
      Body: params.buffer,
      ContentType: contentType,
      CacheControl: 'public, max-age=31536000, immutable',
    }),
  );
  return {
    uploaded: true,
    key,
    publicUrl: `${storage.publicBase}/${key}`,
    size: params.buffer.length,
    contentType,
  };
}
export async function uploadGiftMediaAsAdmin(params: {
  authorizationHeader: string;
  kind: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
}) {
  const user = await verifiedUser({
    body: {},
    event: { headers: { authorization: params.authorizationHeader } },
  });
  const { db } = await services();
  let isAdmin = isSuperAdminEmail(user.email);
  if (!isAdmin) {
    const uSnap = await db.collection('ppUsers').doc(user.uid).get();
    const uData = uSnap.exists ? uSnap.data() || {} : {};
    isAdmin = Boolean(uData.isSuperAdmin === true || String(uData.role || '').toLowerCase() === 'super_admin');
  }
  if (!isAdmin) {
    throw new Error('Super Admin access required.');
  }
  const kind = params.kind === 'thumbnail' ? 'thumbnail' : 'animation';
  return storeGiftMedia(db, {
    kind,
    contentType: params.contentType,
    fileName: params.fileName,
    buffer: params.buffer,
    uploadedByUid: user.uid,
    getR2: r2,
  });
}
export async function fetchGiftMediaByParam(mediaParam: string) {
  const { db } = await services();
  return readGiftMedia(db, mediaParam, r2);
}
export async function uploadEntryEffectMediaAsAdmin(params: {
  authorizationHeader: string;
  kind: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
}) {
  const user = await verifiedUser({
    body: {},
    event: { headers: { authorization: params.authorizationHeader } },
  });
  const { db } = await services();
  let isAdmin = isSuperAdminEmail(user.email);
  if (!isAdmin) {
    const uSnap = await db.collection('ppUsers').doc(user.uid).get();
    const uData = uSnap.exists ? uSnap.data() || {} : {};
    isAdmin = Boolean(uData.isSuperAdmin === true || String(uData.role || '').toLowerCase() === 'super_admin');
  }
  if (!isAdmin) {
    throw new Error('Super Admin access required.');
  }
  const kind = params.kind === 'thumbnail' ? 'thumbnail' : 'animation';
  return storeEntryEffectMedia(db, {
    kind,
    contentType: params.contentType,
    fileName: params.fileName,
    buffer: params.buffer,
    uploadedByUid: user.uid,
    getR2: r2,
  });
}
export async function fetchEntryEffectMediaByParam(mediaParam: string) {
  const { db } = await services();
  return readEntryEffectMedia(db, mediaParam, r2);
}
export async function uploadFunnySoundAudioAsAdmin(params: {
  authorizationHeader: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
}) {
  const user = await verifiedUser({
    body: {},
    event: { headers: { authorization: params.authorizationHeader } },
  });
  const { db } = await services();
  let isAdmin = isSuperAdminEmail(user.email);
  if (!isAdmin) {
    const uSnap = await db.collection('ppUsers').doc(user.uid).get();
    const uData = uSnap.exists ? uSnap.data() || {} : {};
    isAdmin = Boolean(uData.isSuperAdmin === true || String(uData.role || '').toLowerCase() === 'super_admin');
  }
  if (!isAdmin) {
    throw new Error('Super Admin access required.');
  }
  return storeFunnySoundAudio(db, {
    contentType: params.contentType,
    fileName: params.fileName,
    buffer: params.buffer,
    uploadedByUid: user.uid,
    getR2: r2,
  });
}
export async function fetchFunnySoundAudioByParam(mediaParam: string) {
  const { db } = await services();
  return readFunnySoundAudio(db, mediaParam, r2);
}
export async function uploadChatMediaViaServerProxy(params: {
  authorizationHeader: string;
  kind: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
}) {
  const user = await verifiedUser({
    body: {},
    event: { headers: { authorization: params.authorizationHeader } },
  });
  const kind = String(params.kind || '') as ChatMediaKind;
  if (!['image', 'voice', 'video'].includes(kind)) {
    throw new Error('Invalid chat media type.');
  }
  const { db } = await services();
  return storeChatMedia(db, {
    uid: user.uid,
    kind,
    contentType: params.contentType,
    fileName: params.fileName,
    buffer: params.buffer,
    getR2: r2,
  });
}
export async function fetchChatMediaById(mediaId: string) {
  const { db } = await services();
  return readChatMedia(db, mediaId, r2);
}
function hmac(key, value, encoding) {
  const digest = createHmac('sha256', key).update(value, 'utf8');
  return encoding === 'hex' ? digest.digest('hex') : digest.digest();
}
async function signedR2GetUrl(key: string) {
  const storage = await r2();
  const now = new Date();
  if (!Number.isFinite(now.getTime())) throw new Error('Server clock is invalid.');
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const host = storage.accountId + '.r2.cloudflarestorage.com';
  const canonicalUri = '/' + encodeURIComponent(storage.bucket) + '/' +
    key.split('/').map(segment => encodeURIComponent(segment)).join('/');
  const scope = dateStamp + '/auto/s3/aws4_request';
  const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, c =>
    '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
  const query = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', storage.accessKeyId + '/' + scope],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', '3600'],
    ['X-Amz-SignedHeaders', 'host'],
  ].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => encode(k) + '=' + encode(v)).join('&');
  const nl = String.fromCharCode(10);
  const canonicalRequest = ['GET', canonicalUri, query, 'host:' + host + nl, 'host', 'UNSIGNED-PAYLOAD'].join(nl);
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join(nl);
  const dateKey = hmac('AWS4' + storage.secretAccessKey, dateStamp);
  const regionKey = hmac(dateKey, 'auto');
  const serviceKey = hmac(regionKey, 's3');
  const signingKey = hmac(serviceKey, 'aws4_request');
  const signature = hmac(signingKey, stringToSign, 'hex');
  return 'https://' + host + canonicalUri + '?' + query + '&X-Amz-Signature=' + signature;
}

function createR2PostPolicy({ accountId, accessKeyId, secretAccessKey, bucket, key, contentType }) {
  const now = new Date();
  if (!Number.isFinite(now.getTime())) throw new Error('Server clock is invalid; cannot sign upload request.');
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credential = accessKeyId + '/' + dateStamp + '/auto/s3/aws4_request';
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  const fields: Record<string, string> = {
    key,
    'Content-Type': contentType,
    'x-amz-algorithm': 'AWS4-HMAC-SHA256',
    'x-amz-credential': credential,
    'x-amz-date': amzDate,
  };
  const policy = {
    expiration: expiresAt,
    conditions: [
      { bucket },
      { key },
      { 'Content-Type': contentType },
      { 'x-amz-algorithm': fields['x-amz-algorithm'] },
      { 'x-amz-credential': credential },
      { 'x-amz-date': amzDate },
      ['content-length-range', 1, 100 * 1024 * 1024],
    ],
  };
  const policyBase64 = Buffer.from(JSON.stringify(policy)).toString('base64');
  const dateKey = hmac('AWS4' + secretAccessKey, dateStamp);
  const regionKey = hmac(dateKey, 'auto');
  const serviceKey = hmac(regionKey, 's3');
  const signingKey = hmac(serviceKey, 'aws4_request');
  fields.policy = policyBase64;
  fields['x-amz-signature'] = hmac(signingKey, policyBase64, 'hex');
  return {
    uploadUrl: 'https://' + accountId + '.r2.cloudflarestorage.com/' + encodeURIComponent(bucket),
    fields,
  };
}
export async function agoraCredentials(channel, uid, role) {
  const cleanSecret = (raw: string) => raw.trim().replace(/^['"]+|['"]+$/g, '').trim();
  const [rawAppId, rawCertificate] = await Promise.all([
    readFirstSecret(['AGORA_APP_ID']),
    readFirstSecret(['AGORA_APP_CERTIFICATE']),
  ]);
  const appId = cleanSecret(rawAppId);
  const certificate = cleanSecret(rawCertificate);
  const ttl = 3600;
  const token =
    appId && certificate
      ? RtcTokenBuilder.buildTokenWithUid(
          appId,
          certificate,
          channel,
          uid,
          role === 'audience' ? RtcRole.SUBSCRIBER : RtcRole.PUBLISHER,
          ttl,
          ttl,
        )
      : null;
  return {
    appId,
    channel,
    uid,
    expiresIn: ttl,
    token: token || null,
  };
}
export const handler = router({
  'GET /api/_healthcheck': [async () => json({ message: 'Success' })],
  'GET /api/integrations/status': [async () => {
    const names = await secrets.listSecretNames();
    const groups = [
      [
        'FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON',
        'FIREBASE_SERVICE_ACCOUNT_JSON',
        'FIREBASE_SERVICE_ACCOUNT',
        'GOOGLE_SERVICE_ACCOUNT_JSON',
        'FIREBASE_ADMIN_CREDENTIALS_JSON',
        'FIREBASE_PRIVATE_KEY',
      ],
      ['CLOUDFLARE_R2_ACCOUNT_ID', 'R2_ACCOUNT_ID'],
      ['CLOUDFLARE_R2_ACCESS_KEY_ID', 'R2_ACCESS_KEY_ID'],
      ['CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'R2_SECRET_ACCESS_KEY'],
      ['CLOUDFLARE_R2_BUCKET_NAME', 'R2_BUCKET_NAME'],
      ['CLOUDFLARE_R2_PUBLIC_BASE_URL', 'R2_PUBLIC_URL'],
      ['AGORA_APP_ID'],
      ['AGORA_APP_CERTIFICATE'],
    ];
    const missing = groups.filter(group => !group.some(name => names.includes(name))).map(group => group[0]);
    const svc = await services().catch(() => null);
    const fallbackStatus = svc?.isFallback ? getDurableFallbackStatus() : null;
    const probe = await agoraCredentials('health-probe-channel', 10001, 'publisher');
    const hex32 = /^[0-9a-fA-F]{32}$/;
    const rawCert = (await readFirstSecret(['AGORA_APP_CERTIFICATE'])).replace(/^['"]+|['"]+$/g, '').trim();
    return json({
      configured: missing.length === 0,
      missing,
      persistence: {
        mode: svc?.persistenceMode || 'local_fallback',
        durable: Boolean(svc && (!svc.isFallback || fallbackStatus?.r2Configured)),
        projectId: svc?.projectId || PRIMARY_PROJECT_ID,
        databaseId: svc?.databaseId || PRIMARY_DATABASE_ID,
        credentialProjectId: adminCredentialProjectId || null,
        adminProbeError: adminInitFailedReason ? adminInitFailedReason.slice(0, 180) : null,
        recoveredReelsCount: r2ReelsRecoveredCount,
        fallback: fallbackStatus
          ? {
              driver: fallbackStatus.driver,
              environment: fallbackStatus.environment,
              hydrated: fallbackStatus.hydrated,
              revision: fallbackStatus.revision,
              documentCount: fallbackStatus.documentCount,
              collectionCounts: fallbackStatus.collectionCounts,
              lastSavedAt: fallbackStatus.lastSavedAt,
              lastVerifiedBackupAt: fallbackStatus.lastVerifiedBackupAt,
              lastMergeConflictCount: fallbackStatus.lastMergeConflictCount,
            }
          : null,
      },
      agora: {
        appIdValidHex32: hex32.test(probe.appId || ''),
        certValidHex32: hex32.test(rawCert),
        tokenGenerated: typeof probe.token === 'string' && probe.token.startsWith('007'),
        sameAppIdAndCert: Boolean(probe.appId && rawCert && probe.appId === rawCert),
      },
    });
  }],
  'POST /api/super-admin/recover-r2-reels': [async (ctx) => {
    try {
      const caller = await verifiedUser(ctx);
      if (!isSuperAdminEmail(caller.email)) {
        return error('Super Admin access required.', 403);
      }
      const { db } = await services();
      const result = await recoverReelsFromR2(db);
      return json({ ok: true, ...result });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not recover reels from R2.', 500);
    }
  }],
  'POST /api/super-admin/persistence/status': [async (ctx) => {
    try {
      const caller = await verifiedUser(ctx);
      if (!isSuperAdminEmail(caller.email)) {
        return error('Super Admin access required.', 403);
      }
      const svc = await services();
      const fallbackStatus = svc.isFallback ? getDurableFallbackStatus() : null;
      const verify = Boolean((ctx.body || {}).verifyBackups);
      const backups = svc.isFallback ? await listDurableBackups(verify).catch(() => []) : [];
      return json({
        ok: true,
        mode: svc.persistenceMode,
        durable: Boolean(!svc.isFallback || fallbackStatus?.r2Configured),
        projectId: svc.projectId,
        databaseId: svc.databaseId,
        credentialProjectId: adminCredentialProjectId || null,
        recoveredReelsCount: r2ReelsRecoveredCount,
        fallback: fallbackStatus,
        backups,
      });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not read persistence status.', 500);
    }
  }],
  'POST /api/super-admin/persistence/backup-now': [async (ctx) => {
    try {
      const caller = await verifiedUser(ctx);
      if (!isSuperAdminEmail(caller.email)) {
        return error('Super Admin access required.', 403);
      }
      const svc = await services();
      if (!svc.isFallback) {
        return json({
          ok: true,
          mode: 'cloud_firestore',
          message: 'Live Cloud Firestore is active; managed Google Cloud backups apply.',
        });
      }
      const label = String((ctx.body || {}).label || 'manual').trim().slice(0, 32) || 'manual';
      const result = await createDurableManualBackup(label);
      return json(result);
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not create backup snapshot.', 500);
    }
  }],
  'GET /api/levels/config': [async () => {
    try {
      const { db } = await services();
      const config = await getLevelConfig(db);
      return json(config);
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load level progression config.', 500);
    }
  }],
  'GET /api/auth/email/status': [async () => {
    return json(getResendHealthSummary());
  }],
  'GET /api/auth/session': [async (ctx) => {
    try {
      const header = String(ctx.event?.headers?.authorization || ctx.event?.headers?.Authorization || '');
      const bearer = header.replace(/^Bearer\s+/i, '').trim();
      const cookieToken = parseSessionCookie(ctx.event?.headers?.cookie || ctx.headers?.cookie);
      const token = bearer.startsWith(SESSION_TOKEN_PREFIX) ? bearer : cookieToken;
      if (!token || !token.startsWith(SESSION_TOKEN_PREFIX)) {
        return json({ authenticated: false });
      }
      const { db } = await services();
      const verified = await verifySignedSessionToken(db, token);
      const canonicalUid = await resolveCanonicalUidForVerifiedEmail(db, verified.uid, verified.email);
      try {
        await enforceUserAccess(db, { uid: canonicalUid, email: verified.email }, ctx);
      } catch (accessErr) {
        return error(
          accessErr instanceof Error ? accessErr.message : 'This account cannot sign in right now.',
          403
        );
      }
      const userSnap = await db.collection('ppUsers').doc(canonicalUid).get().catch(() => null);
      const userData = (userSnap?.data?.() || {}) as Record<string, any>;
      return json({
        authenticated: true,
        sessionToken: token,
        user: {
          uid: canonicalUid,
          email: verified.email,
          displayName: String(userData.displayName || verified.name || verified.email.split('@')[0]),
          photoURL: String(userData.photoURL || verified.picture || ''),
          authProvider: verified.authProvider,
        },
      });
    } catch {
      return json({ authenticated: false });
    }
  }],
  'POST /api/auth/logout': [async (ctx) => {
    try {
      assertCookieCsrfSafe(ctx);
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Cross-site request blocked.', 403);
    }
    return json(
      { ok: true, signedOut: true },
      200,
      { 'Set-Cookie': buildSessionCookieHeader(null) }
    );
  }],
  'POST /api/auth/email/send-otp': [async (ctx) => {
    try {
      const body = (ctx.body || {}) as {
        email?: string;
        purpose?: string;
        displayName?: string;
        firebaseToken?: string;
      };
      const rawPurpose = String(body.purpose || 'signup').trim();
      const purpose: EmailOtpPurpose =
        rawPurpose === 'forgot' || rawPurpose === 'change_password' ? rawPurpose : 'signup';

      const { auth, db, isFallback } = await services();
      let email = normalizeEmail(body.email);
      let displayName = String(body.displayName || '').trim().slice(0, 80);

      if (purpose === 'change_password') {
        const caller = await verifiedUser(ctx);
        email = normalizeEmail(caller.email);
        if (!isValidEmail(email)) {
          return error('No registered email address is associated with this account.', 400);
        }
        displayName = displayName || caller.name || 'Pardais Member';
      } else {
        if (!isValidEmail(email)) {
          return error('Please enter a valid email address.', 400);
        }
      }

      const credSnap = await db.collection('ppEmailCredentials').doc(emailDocKey(email)).get();
      let fbUser: any = null;
      if (!isFallback && typeof auth?.getUserByEmail === 'function') {
        fbUser = await auth.getUserByEmail(email).catch(() => null);
      }
      const existingUserByEmail = await findCanonicalUserDocByEmail(db, email);

      if (purpose === 'signup') {
        if (credSnap.exists) {
          return error('An account with this email already exists. Please log in or use Forgot / Recover Password.', 409);
        }
        const hasPasswordProvider = Boolean(
          fbUser?.providerData?.some((p: any) => p.providerId === 'password')
        );
        if (hasPasswordProvider) {
          return error('An account with this email already exists. Please log in or use Forgot / Recover Password.', 409);
        }
        if (fbUser || existingUserByEmail) {
          return error(
            'This email already has a Pardais Party account (Google Sign-In). Use "Forgot / Recover Password" to set an email password and access your exact same account, coins, level & data.',
            409
          );
        }
      }

      if (purpose === 'forgot') {
        if (!credSnap.exists && !fbUser && !existingUserByEmail) {
          return error('No Pardais Party account found for this email address. Please sign up first.', 404);
        }
        if (!displayName) {
          displayName = String(
            credSnap.data()?.displayName ||
              existingUserByEmail?.data?.displayName ||
              fbUser?.displayName ||
              ''
          );
        }
      }

      const result = await createAndSendEmailOtp(db, { email, purpose, displayName });
      return json({
        ...result,
        email,
        purpose,
        existingAccountFound: Boolean(credSnap.exists || fbUser || existingUserByEmail),
        message:
          result.provider === 'resend'
            ? `Verification code sent to ${email}. Check your inbox or spam folder.`
            : `Local preview mode: OTP generated for ${email}.`,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not send verification OTP.';
      const status = msg.includes('wait ') || msg.includes('Too many') ? 429 : msg.includes('not configured') ? 503 : 400;
      return error(msg, status);
    }
  }],
  'POST /api/auth/email/verify-signup': [async (ctx) => {
    try {
      const body = (ctx.body || {}) as {
        email?: string;
        otp?: string;
        password?: string;
        displayName?: string;
      };
      const email = normalizeEmail(body.email);
      const otp = String(body.otp || '').trim();
      const password = String(body.password || '');
      const displayName = String(body.displayName || '').trim().slice(0, 80);

      if (!isValidEmail(email)) return error('Please enter a valid email address.', 400);
      if (displayName.length < 2) return error('Please enter your full name (at least 2 characters).', 400);
      const pwdErr = validatePassword(password);
      if (pwdErr) return error(pwdErr, 400);

      const { auth, db, isFallback } = await services();
      const credRef = db.collection('ppEmailCredentials').doc(emailDocKey(email));
      const existingCred = await credRef.get();
      if (existingCred.exists) {
        return error('This email is already registered. Please log in instead.', 409);
      }

      await verifyAndConsumeEmailOtp(db, { email, purpose: 'signup', otp });

      const { hash: passwordHash, salt: passwordSalt } = await hashPassword(password);
      const now = new Date();
      let uid = '';
      let customToken = '';

      // Reuse any existing canonical account for this verified email (e.g., previously created via Google)
      const existingByEmail = await findCanonicalUserDocByEmail(db, email);

      if (!isFallback && typeof auth?.createUser === 'function') {
        let fbUser = await auth.getUserByEmail(email).catch(() => null);
        if (fbUser) {
          uid = fbUser.uid;
          await auth.updateUser(uid, {
            password,
            emailVerified: true,
            ...(fbUser.displayName ? {} : { displayName }),
          });
        } else {
          fbUser = await auth.createUser({
            ...(existingByEmail?.uid ? { uid: existingByEmail.uid } : {}),
            email,
            password,
            displayName,
            emailVerified: true,
          });
          uid = fbUser.uid;
        }
        uid = await resolveCanonicalUidForVerifiedEmail(db, uid, email);
        customToken = await auth.createCustomToken(uid);
      } else {
        uid = existingByEmail?.uid || `email_${emailDocKey(email).slice(0, 20)}`;
      }

      await credRef.set({
        uid,
        email,
        displayName: String(existingByEmail?.data?.displayName || displayName),
        passwordHash,
        passwordSalt,
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });

      // Initialize ppUsers/{uid} ONLY if it does not already exist (preserves existing data if linking Google account)
      const userRef = db.collection('ppUsers').doc(uid);
      const userSnap = await userRef.get();
      if (!userSnap.exists) {
        const publicId = generatePermanentPublicId(uid);
        await userRef.set({
          uid,
          publicId,
          email,
          displayName,
          username: 'pardais' + String(uid).slice(-6).toLowerCase(),
          photoURL: '',
          coverURL: '',
          bio: '',
          dateOfBirth: '',
          accountStatus: 'active',
          coinBalance: 0,
          earningDiamonds: 0,
          totalQualifyingCoinsSpent: 0,
          totalCoinsGifted: 0,
          totalGiftsSent: 0,
          totalGiftsReceived: 0,
          level: 0,
          vipLevel: '',
          vipLabel: '',
          verifiedTag: false,
          kycStatus: 'none',
          emailVerified: true,
          authProvider: 'email_otp',
          createdAt: now,
          lastLoginAt: now,
          lastActiveAt: now,
          updatedAt: now,
        });
      } else {
        await userRef.set({ emailVerified: true, lastLoginAt: now, updatedAt: now }, { merge: true });
      }

      const finalUserData = (userSnap.exists ? userSnap.data() : null) || {};
      const resolvedDisplayName = String(finalUserData.displayName || displayName);
      const sessionToken = await createSignedSessionToken(db, {
        uid,
        email,
        displayName: resolvedDisplayName,
        photoURL: String(finalUserData.photoURL || ''),
        provider: 'email_otp',
      });

      clearLoginFailures(email);
      void dispatchNotification(db, {
        uid,
        category: 'official',
        type: 'Official',
        title: 'Welcome to Pardais Party!',
        body: `Hi ${resolvedDisplayName}, your email is verified and your account is ready.`,
        actionType: 'profile',
        actionTarget: uid,
      });

      return json(
        {
          created: true,
          uid,
          email,
          displayName: resolvedDisplayName,
          photoURL: String(finalUserData.photoURL || ''),
          customToken,
          sessionToken,
          fallbackAuth: isFallback,
        },
        200,
        { 'Set-Cookie': buildSessionCookieHeader(sessionToken) }
      );
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not complete email sign-up.', 400);
    }
  }],
  'POST /api/auth/email/login': [async (ctx) => {
    try {
      const body = (ctx.body || {}) as { email?: string; password?: string };
      const email = normalizeEmail(body.email);
      const password = String(body.password || '');

      if (!isValidEmail(email)) return error('Please enter a valid email address.', 400);
      if (!password) return error('Please enter your password.', 400);

      const lock = checkLoginLockout(email);
      if (lock.locked) {
        const mins = Math.max(1, Math.ceil((lock.retryAfterSec || 60) / 60));
        return error(`Too many failed login attempts. Try again in ${mins} minute(s) or reset your password.`, 429);
      }

      const { auth, db, isFallback } = await services();
      const credRef = db.collection('ppEmailCredentials').doc(emailDocKey(email));
      const credSnap = await credRef.get();

      if (!credSnap.exists) {
        recordLoginFailure(email);
        // Helpful hint if user signed up via Google only (works in BOTH Cloud Firestore & R2 persistent store!)
        const existingUserByEmail = await findCanonicalUserDocByEmail(db, email);
        let fbUser: any = null;
        if (!existingUserByEmail && !isFallback && typeof auth?.getUserByEmail === 'function') {
          fbUser = await auth.getUserByEmail(email).catch(() => null);
        }
        if (existingUserByEmail || fbUser) {
          return error(
            'This email uses Google Sign-In and does not have an email password yet. Tap "Continue with Google" or use "Forgot / Recover Password" to set a password for your exact same account.',
            401
          );
        }
        return error('Invalid email or password.', 401);
      }

      const cred = credSnap.data() || {};
      const ok = await verifyPassword(password, String(cred.passwordHash || ''), String(cred.passwordSalt || ''));
      if (!ok) {
        recordLoginFailure(email);
        return error('Invalid email or password.', 401);
      }

      clearLoginFailures(email);
      let uid = String(cred.uid || '');
      let customToken = '';

      if (!isFallback && typeof auth?.createCustomToken === 'function') {
        let fbUser = uid ? await auth.getUser(uid).catch(() => null) : null;
        if (!fbUser) fbUser = await auth.getUserByEmail(email).catch(() => null);
        if (!fbUser) {
          fbUser = await auth.createUser({
            ...(uid ? { uid } : {}),
            email,
            password,
            displayName: String(cred.displayName || email.split('@')[0]),
            emailVerified: true,
          });
        }
        uid = fbUser.uid;
      }

      // Always resolve to the single canonical UID for this verified email (Google <-> Email unified!)
      uid = await resolveCanonicalUidForVerifiedEmail(db, uid, email);
      if (uid && uid !== cred.uid) {
        await credRef.set({ uid, updatedAt: new Date() }, { merge: true });
      }

      try {
        await enforceUserAccess(db, { uid, email }, ctx);
      } catch (accessErr) {
        return error(accessErr instanceof Error ? accessErr.message : 'This account cannot sign in right now.', 403);
      }

      if (!isFallback && typeof auth?.createCustomToken === 'function') {
        customToken = await auth.createCustomToken(uid).catch(() => '');
      }

      const userSnap = await db.collection('ppUsers').doc(uid).get().catch(() => null);
      const userData = (userSnap?.data?.() || {}) as Record<string, any>;
      const resolvedDisplayName = String(userData.displayName || cred.displayName || email.split('@')[0]);
      const resolvedPhotoURL = String(userData.photoURL || '');

      await db.collection('ppUsers').doc(uid).set(
        { lastLoginAt: new Date(), lastActiveAt: new Date() },
        { merge: true }
      );

      const sessionToken = await createSignedSessionToken(db, {
        uid,
        email,
        displayName: resolvedDisplayName,
        photoURL: resolvedPhotoURL,
        provider: 'email_password',
      });

      return json(
        {
          authenticated: true,
          uid,
          email,
          displayName: resolvedDisplayName,
          photoURL: resolvedPhotoURL,
          customToken,
          sessionToken,
          fallbackAuth: isFallback,
        },
        200,
        { 'Set-Cookie': buildSessionCookieHeader(sessionToken) }
      );
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not sign in with email and password.', 400);
    }
  }],
  'POST /api/auth/email/reset-password': [async (ctx) => {
    try {
      const body = (ctx.body || {}) as { email?: string; otp?: string; newPassword?: string };
      const email = normalizeEmail(body.email);
      const otp = String(body.otp || '').trim();
      const newPassword = String(body.newPassword || '');

      if (!isValidEmail(email)) return error('Please enter a valid email address.', 400);
      const pwdErr = validatePassword(newPassword);
      if (pwdErr) return error(pwdErr, 400);

      const { auth, db, isFallback } = await services();
      await verifyAndConsumeEmailOtp(db, { email, purpose: 'forgot', otp });

      const credRef = db.collection('ppEmailCredentials').doc(emailDocKey(email));
      const credSnap = await credRef.get();
      const existingByEmail = await findCanonicalUserDocByEmail(db, email);

      let uid = String(existingByEmail?.uid || credSnap.data()?.uid || '');
      let displayName = String(existingByEmail?.data?.displayName || credSnap.data()?.displayName || '');
      let photoURL = String(existingByEmail?.data?.photoURL || '');
      let customToken = '';

      if (!isFallback && typeof auth?.getUserByEmail === 'function') {
        const fbUser = await auth.getUserByEmail(email).catch(() => null);
        if (fbUser) {
          uid = uid || fbUser.uid;
          displayName = displayName || String(fbUser.displayName || '');
          photoURL = photoURL || String(fbUser.photoURL || '');
          await auth.updateUser(fbUser.uid, { password: newPassword, emailVerified: true });
          await auth.revokeRefreshTokens(fbUser.uid).catch(() => undefined);
          uid = await resolveCanonicalUidForVerifiedEmail(db, fbUser.uid, email);
          customToken = await auth.createCustomToken(uid).catch(() => '');
        } else if (uid) {
          const created = await auth.createUser({
            uid,
            email,
            password: newPassword,
            displayName: displayName || email.split('@')[0],
            emailVerified: true,
          });
          uid = await resolveCanonicalUidForVerifiedEmail(db, created.uid, email);
          customToken = await auth.createCustomToken(uid).catch(() => '');
        }
      }

      if (!uid) {
        return error('No account found for this email address.', 404);
      }

      // Ensure canonical resolution so recovered Google account NEVER forks a duplicate record
      uid = await resolveCanonicalUidForVerifiedEmail(db, uid, email);

      try {
        await enforceUserAccess(db, { uid, email }, ctx);
      } catch (accessErr) {
        return error(accessErr instanceof Error ? accessErr.message : 'This account cannot sign in right now.', 403);
      }

      const { hash: passwordHash, salt: passwordSalt } = await hashPassword(newPassword);
      const now = new Date();
      const finalDisplayName = displayName || email.split('@')[0];

      await credRef.set(
        {
          uid,
          email,
          displayName: finalDisplayName,
          passwordHash,
          passwordSalt,
          emailVerified: true,
          updatedAt: now,
        },
        { merge: true }
      );

      await db.collection('ppUsers').doc(uid).set(
        { email, emailVerified: true, lastLoginAt: now, lastActiveAt: now },
        { merge: true }
      );

      const sessionToken = await createSignedSessionToken(db, {
        uid,
        email,
        displayName: finalDisplayName,
        photoURL,
        provider: 'email_recovery',
      });

      clearLoginFailures(email);
      void dispatchNotification(db, {
        uid,
        category: 'official',
        type: 'Official',
        title: 'Account Recovered & Password Set',
        body: 'Your Pardais Party password was set via email OTP verification. You can now sign in with Email or Google to access the exact same account.',
        actionType: 'settings',
        actionTarget: 'Notifications',
      });

      return json(
        {
          reset: true,
          authenticated: true,
          uid,
          email,
          displayName: finalDisplayName,
          photoURL,
          customToken,
          sessionToken,
          message: 'Password set successfully! Signing you into your account…',
        },
        200,
        { 'Set-Cookie': buildSessionCookieHeader(sessionToken) }
      );
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not reset password.', 400);
    }
  }],
  'POST /api/auth/email/change-password': [async (ctx) => {
    try {
      const caller = await verifiedUser(ctx);
      const email = normalizeEmail(caller.email);
      if (!isValidEmail(email)) {
        return error('No email address is linked to your account.', 400);
      }
      const body = (ctx.body || {}) as { otp?: string; newPassword?: string };
      const otp = String(body.otp || '').trim();
      const newPassword = String(body.newPassword || '');
      const pwdErr = validatePassword(newPassword);
      if (pwdErr) return error(pwdErr, 400);

      const { auth, db, isFallback } = await services();
      await verifyAndConsumeEmailOtp(db, { email, purpose: 'change_password', otp });

      const { hash: passwordHash, salt: passwordSalt } = await hashPassword(newPassword);
      const now = new Date();

      if (!isFallback && typeof auth?.updateUser === 'function') {
        await auth.updateUser(caller.uid, { password: newPassword, emailVerified: true });
      }

      await db.collection('ppEmailCredentials').doc(emailDocKey(email)).set(
        {
          uid: caller.uid,
          email,
          displayName: caller.name || email.split('@')[0],
          passwordHash,
          passwordSalt,
          emailVerified: true,
          updatedAt: now,
        },
        { merge: true }
      );

      clearLoginFailures(email);
      void dispatchNotification(db, {
        uid: caller.uid,
        category: 'official',
        type: 'Official',
        title: 'Password Updated',
        body: 'Your account password was changed successfully.',
        actionType: 'settings',
        actionTarget: 'Notifications',
      });

      return json({
        updated: true,
        message: 'Your password has been updated successfully.',
      });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not update password.', 400);
    }
  }],
  'GET /api/public/runtime-config': [async () => {
    const svc = await services().catch(() => null);
    const activeProjectId = svc?.projectId || adminProjectId || PRIMARY_PROJECT_ID;
    const activeDatabaseId = svc?.databaseId || resolveDatabaseId(activeProjectId);
    const fallbackStatus = svc?.isFallback ? getDurableFallbackStatus() : null;
    return json({
      ok: true,
      projectId: activeProjectId,
      authProjectId: PRIMARY_PROJECT_ID,
      databaseId: activeDatabaseId,
      storageBucket: `${PRIMARY_PROJECT_ID}.firebasestorage.app`,
      oAuthClientId: '723931015485-qp013uftulftmkk56odo4em0166uk02b.apps.googleusercontent.com',
      androidPackageName: 'com.pardaisparty.app',
      firestoreMode: svc?.persistenceMode || 'local_fallback',
      durablePersistence: Boolean(svc && (!svc.isFallback || fallbackStatus?.r2Configured)),
    });
  }],
  'POST /api/auth/bootstrap': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const svc = await services();
      const { db } = svc;
      const body = (ctx.body || {}) as {
        clientTimezone?: string;
        clientLocale?: string;
        clientLanguage?: string;
        clientProfile?: {
          displayName?: string;
          username?: string;
          bio?: string;
          dateOfBirth?: string;
          photoURL?: string;
          coverURL?: string;
          countryCode?: string;
          language?: string;
        };
      };
      const cp = body.clientProfile && typeof body.clientProfile === 'object' ? body.clientProfile : null;
      const safeClientDisplayName = String(cp?.displayName || '').trim().slice(0, 120);
      const safeClientUsername = String(cp?.username || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 60);
      const safeClientBio = String(cp?.bio || '').trim().slice(0, 500);
      const safeClientDob = String(cp?.dateOfBirth || '').trim().slice(0, 32);
      const safeClientPhoto = String(cp?.photoURL || '').trim().slice(0, 2048);
      const safeClientCover = String(cp?.coverURL || '').trim().slice(0, 2048);
      const headers = (ctx.headers || {}) as Record<string, string | string[] | undefined>;
      const headerGeoCandidates = [
        headers['cf-ipcountry'],
        headers['x-vercel-ip-country'],
        headers['cloudfront-viewer-country'],
        headers['x-appengine-country'],
        headers['x-country-code'],
        headers['x-geo-country'],
      ];
      let detectedCountry = '';
      for (const rawHeader of headerGeoCandidates) {
        const val = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
        const code = normalizeCountryCode(val);
        if (code) {
          detectedCountry = code;
          break;
        }
      }
      if (!detectedCountry) {
        const acceptLangHeader = Array.isArray(headers['accept-language'])
          ? headers['accept-language'][0]
          : headers['accept-language'];
        const firstAcceptLocale = String(acceptLangHeader || '').split(',')[0]?.split(';')[0]?.trim() || '';
        detectedCountry = inferCountryFromTimezoneAndLocale(
          body.clientTimezone,
          body.clientLocale || firstAcceptLocale
        );
      }
      const safeClientCountry = normalizeCountryCode(cp?.countryCode);
      const safeClientLanguage = normalizeLanguageCode(body.clientLanguage || cp?.language || 'en');

      const userRef = db.collection('ppUsers').doc(user.uid);
      const permanentPublicId = generatePermanentPublicId(user.uid);
      const now = new Date();
      const levelConfig = await getLevelConfig(db);

      const profileData = await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        if (!snap.exists) {
          const initialCountry = safeClientCountry || detectedCountry;
          const initial = {
            uid: user.uid,
            publicId: permanentPublicId,
            email: user.email || '',
            displayName: safeClientDisplayName || user.name || (user.email ? String(user.email).split('@')[0] : 'Pardais Member'),
            username: safeClientUsername || 'pardais' + String(user.uid).slice(-6).toLowerCase(),
            photoURL: safeClientPhoto || user.picture || '',
            coverURL: safeClientCover || '',
            bio: safeClientBio || '',
            dateOfBirth: safeClientDob || '',
            countryCode: initialCountry,
            countryName: getCountryName(initialCountry),
            registeredCountryCode: detectedCountry || initialCountry,
            loginCountryCode: detectedCountry || initialCountry,
            countryAuto: !safeClientCountry,
            language: safeClientLanguage,
            accountStatus: 'active',
            coinBalance: 0,
            earningDiamonds: 0,
            totalQualifyingCoinsSpent: 0,
            totalCoinsGifted: 0,
            totalGiftsSent: 0,
            totalGiftsReceived: 0,
            level: 0,
            vipLevel: '',
            vipLabel: '',
            verifiedTag: false,
            kycStatus: 'none',
            createdAt: now,
            lastLoginAt: now,
            lastActiveAt: now,
            updatedAt: now,
          };
          tx.set(userRef, initial, { merge: true });
          return { ...initial, isNewUser: true };
        }
        // Returning user: NEVER overwrite coins, diamonds, level, photoURL, coverURL, displayName, publicId, or createdAt!
        const existing = snap.data() || {};
        const patch: Record<string, any> = {
          lastLoginAt: now,
          lastActiveAt: now,
        };
        if (!existing.publicId) patch.publicId = String(existing.uniqueId || '').trim() || permanentPublicId;
        if (!existing.uid) patch.uid = user.uid;
        if (!existing.email && user.email) patch.email = user.email;
        if (!existing.createdAt) patch.createdAt = now;
        if (!existing.bio && safeClientBio) patch.bio = safeClientBio;
        if (!existing.dateOfBirth && safeClientDob) patch.dateOfBirth = safeClientDob;
        if (!existing.coverURL && safeClientCover) patch.coverURL = safeClientCover;
        if ((!existing.photoURL || existing.photoURL === user.picture) && safeClientPhoto && !safeClientPhoto.startsWith('data:')) {
          patch.photoURL = safeClientPhoto;
        }
        const existingCountry = normalizeCountryCode(existing.countryCode);
        const existingRegisteredCountry = normalizeCountryCode(existing.registeredCountryCode);
        if (!existingRegisteredCountry && (existingCountry || detectedCountry)) {
          patch.registeredCountryCode = existingCountry || detectedCountry;
        }
        if (detectedCountry) {
          patch.loginCountryCode = detectedCountry;
          if (!existingCountry || existing.countryAuto === true) {
            patch.countryCode = detectedCountry;
            patch.countryName = getCountryName(detectedCountry);
          }
        } else if (existingCountry && !existing.countryName) {
          patch.countryName = getCountryName(existingCountry);
        }
        if (!existing.language && safeClientLanguage) {
          patch.language = safeClientLanguage;
        }
        tx.set(userRef, patch, { merge: true });
        return {
          ...existing,
          ...patch,
          isNewUser: false,
        };
      });

      const [avatarMediaSnap, coverMediaSnap] = await Promise.all([
        db.collection('ppUserMedia').doc(`${user.uid}_avatar`).get().catch(() => null),
        db.collection('ppUserMedia').doc(`${user.uid}_cover`).get().catch(() => null),
      ]);
      const avatarMedia = avatarMediaSnap?.exists ? avatarMediaSnap.data() || {} : null;
      const coverMedia = coverMediaSnap?.exists ? coverMediaSnap.data() || {} : null;
      const resolvedAvatar = resolveProfileMediaField(
        ctx,
        user.uid,
        'avatar',
        profileData,
        Boolean(avatarMedia?.dataUrl),
        String(avatarMedia?.version || ''),
      );
      const resolvedCover = resolveProfileMediaField(
        ctx,
        user.uid,
        'cover',
        profileData,
        Boolean(coverMedia?.dataUrl),
        String(coverMedia?.version || ''),
      );

      // Heal stored ppUsers URLs non-destructively if Firestore media exists or legacy R2 URL was saved
      const mediaHealPatch: Record<string, any> = {};
      if (resolvedAvatar.url && resolvedAvatar.url !== String(profileData.photoURL || '') && resolvedAvatar.storage) {
        mediaHealPatch.photoURL = resolvedAvatar.url;
        mediaHealPatch.photoVersion = resolvedAvatar.version;
        mediaHealPatch.photoStorage = resolvedAvatar.storage;
      }
      if (resolvedCover.url && resolvedCover.url !== String(profileData.coverURL || '') && resolvedCover.storage) {
        mediaHealPatch.coverURL = resolvedCover.url;
        mediaHealPatch.coverVersion = resolvedCover.version;
        mediaHealPatch.coverStorage = resolvedCover.storage;
      }
      if (Object.keys(mediaHealPatch).length) {
        void userRef.set(mediaHealPatch, { merge: true }).catch(() => undefined);
      }

      const qualifyingSpent = Math.max(
        0,
        Number(profileData.totalQualifyingCoinsSpent ?? profileData.totalCoinsGifted ?? 0),
      );
      const effectiveLevel = resolveUserLevel(profileData, 0);
      const levelProgress = computeLevelProgress(
        qualifyingSpent,
        levelConfig.levels,
        effectiveLevel,
      );

      const [followersSnap, followingSnap, userReelsSnap] = await Promise.all([
        db.collection('ppReelFollows').where('followingUid', '==', user.uid).limit(1000).get().catch(() => ({ docs: [] })),
        db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(1000).get().catch(() => ({ docs: [] })),
        db.collection('ppReels').where('ownerUid', '==', user.uid).limit(200).get().catch(() => ({ docs: [] })),
      ]);
      const followerUids = new Set((followersSnap.docs || []).map((doc: any) => String(doc.data()?.followerUid || '')).filter(Boolean));
      const followingUids = new Set((followingSnap.docs || []).map((doc: any) => String(doc.data()?.followingUid || '')).filter(Boolean));
      let friendsCount = 0;
      followingUids.forEach((fUid) => { if (followerUids.has(fUid)) friendsCount += 1; });
      const likesCount = (userReelsSnap.docs || []).reduce(
        (sum: number, doc: any) => sum + Math.max(0, Number(doc.data()?.likesCount || 0)),
        0,
      );

      return json({
        ok: true,
        isNewUser: Boolean(profileData.isNewUser),
        isSuperAdmin: isSuperAdminEmail(user.email),
        firestoreMode: svc.persistenceMode || 'local_fallback',
        databaseId: svc.databaseId || resolveDatabaseId(adminProjectId),
        publicId: String(profileData.publicId || profileData.uniqueId || permanentPublicId),
        profile: {
          uid: user.uid,
          publicId: String(profileData.publicId || profileData.uniqueId || permanentPublicId),
          email: String(profileData.email || user.email || ''),
          displayName: String(profileData.displayName || user.name || 'Pardais Member'),
          username: String(profileData.username || ''),
          photoURL: resolvedAvatar.url,
          photoKey: String(profileData.photoKey || ''),
          photoVersion: resolvedAvatar.version,
          photoStorage: resolvedAvatar.storage,
          coverURL: resolvedCover.url,
          coverKey: String(profileData.coverKey || ''),
          coverVersion: resolvedCover.version,
          coverStorage: resolvedCover.storage,
          bio: String(profileData.bio || ''),
          dateOfBirth: String(profileData.dateOfBirth || ''),
          countryCode: normalizeCountryCode(profileData.countryCode || profileData.loginCountryCode || profileData.registeredCountryCode),
          countryName: String(profileData.countryName || getCountryName(profileData.countryCode || profileData.loginCountryCode || profileData.registeredCountryCode)),
          registeredCountryCode: normalizeCountryCode(profileData.registeredCountryCode || profileData.countryCode),
          loginCountryCode: normalizeCountryCode(profileData.loginCountryCode || detectedCountry || profileData.countryCode),
          countryAuto: Boolean(profileData.countryAuto),
          language: normalizeLanguageCode(profileData.language || 'en'),
          accountStatus: String(profileData.accountStatus || 'active'),
          coinBalance: Math.max(0, Number(profileData.coinBalance ?? profileData.coinsBalance ?? 0)),
          earningDiamonds: Math.max(0, Number(profileData.earningDiamonds ?? profileData.diamondsBalance ?? 0)),
          totalQualifyingCoinsSpent: qualifyingSpent,
          level: levelProgress.level,
          followersCount: followerUids.size,
          followingCount: followingUids.size,
          friendsCount,
          likesCount,
          vipLevel: String(profileData.vipLevel || ''),
          vipLabel: String(profileData.vipLabel || profileData.vipLevel || ''),
          agencyName: String(profileData.agencyName || ''),
          verifiedTag: Boolean(profileData.verifiedTag || profileData.kycStatus === 'approved'),
          kycStatus: String(profileData.kycStatus || (profileData.verifiedTag ? 'approved' : 'none')),
          createdAt: profileData.createdAt?.toDate?.()?.toISOString?.() || (profileData.createdAt instanceof Date ? profileData.createdAt.toISOString() : null),
          lastLoginAt: now.toISOString(),
        },
        levelProgress,
      });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not bootstrap user profile.', 500);
    }
  }],
  'POST /api/user/heartbeat': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const now = new Date();
      lastHeartbeatWriteMap.set(user.uid, now.getTime());
      await db.collection('ppUsers').doc(user.uid).set({ lastActiveAt: now }, { merge: true });
      return json({ ok: true, lastActiveAt: now.toISOString() });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Heartbeat failed.', 500);
    }
  }],
  'POST /api/profile/update': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        displayName?: string;
        username?: string;
        photoURL?: string;
        photoKey?: string;
        photoVersion?: string;
        photoStorage?: string;
        coverURL?: string;
        coverKey?: string;
        coverVersion?: string;
        coverStorage?: string;
        bio?: string;
        dateOfBirth?: string;
        countryCode?: string;
        language?: string;
        clientTimezone?: string;
        clientLocale?: string;
      };
      const { db } = await services();
      const patch: Record<string, any> = { updatedAt: new Date(), lastActiveAt: new Date() };
      const syncPatch: { displayName?: string; username?: string; photoURL?: string } = {};

      if (typeof body.displayName === 'string') {
        const clean = body.displayName.trim().slice(0, 120);
        if (!clean) return error('Display name cannot be empty.', 400);
        patch.displayName = clean;
        syncPatch.displayName = clean;
      }
      if (typeof body.username === 'string') {
        const clean = body.username.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 60);
        if (!clean) return error('Username must contain letters or numbers.', 400);
        patch.username = clean;
        syncPatch.username = clean;
      }
      if (typeof body.photoURL === 'string') {
        const clean = body.photoURL.trim().slice(0, 2048);
        if (clean && !clean.startsWith('https://') && !clean.startsWith('http://') && !clean.startsWith('/')) {
          return error('Invalid profile photo URL.', 400);
        }
        patch.photoURL = clean;
        syncPatch.photoURL = clean;
      }
      if (typeof body.photoKey === 'string') {
        patch.photoKey = body.photoKey.trim().slice(0, 512);
      }
      if (typeof body.photoVersion === 'string') {
        patch.photoVersion = body.photoVersion.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      }
      if (typeof body.photoStorage === 'string') {
        patch.photoStorage = body.photoStorage.trim().slice(0, 32);
      }
      if (typeof body.coverURL === 'string') {
        const clean = body.coverURL.trim().slice(0, 2048);
        if (clean && !clean.startsWith('https://') && !clean.startsWith('http://') && !clean.startsWith('/')) {
          return error('Invalid cover image URL.', 400);
        }
        patch.coverURL = clean;
      }
      if (typeof body.coverKey === 'string') {
        patch.coverKey = body.coverKey.trim().slice(0, 512);
      }
      if (typeof body.coverVersion === 'string') {
        patch.coverVersion = body.coverVersion.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      }
      if (typeof body.coverStorage === 'string') {
        patch.coverStorage = body.coverStorage.trim().slice(0, 32);
      }
      if (typeof body.bio === 'string') {
        patch.bio = body.bio.trim().slice(0, 500);
      }
      if (typeof body.dateOfBirth === 'string') {
        patch.dateOfBirth = body.dateOfBirth.trim().slice(0, 32);
      }
      if (typeof body.countryCode === 'string') {
        const rawCountry = body.countryCode.trim().toUpperCase();
        if (rawCountry === 'AUTO') {
          const headers = (ctx.headers || {}) as Record<string, string | string[] | undefined>;
          let autoCode = '';
          for (const rawHeader of [
            headers['cf-ipcountry'],
            headers['x-vercel-ip-country'],
            headers['cloudfront-viewer-country'],
            headers['x-appengine-country'],
            headers['x-country-code'],
            headers['x-geo-country'],
          ]) {
            const val = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
            const code = normalizeCountryCode(val);
            if (code) {
              autoCode = code;
              break;
            }
          }
          if (!autoCode) {
            const acceptLang = Array.isArray(headers['accept-language'])
              ? headers['accept-language'][0]
              : headers['accept-language'];
            const firstLocale = String(acceptLang || '').split(',')[0]?.split(';')[0]?.trim() || '';
            autoCode = inferCountryFromTimezoneAndLocale(body.clientTimezone, body.clientLocale || firstLocale);
          }
          patch.countryAuto = true;
          if (autoCode) {
            patch.countryCode = autoCode;
            patch.countryName = getCountryName(autoCode);
            patch.loginCountryCode = autoCode;
          }
        } else if (rawCountry === '') {
          patch.countryCode = '';
          patch.countryName = '';
          patch.countryAuto = false;
        } else {
          const cleanCountry = normalizeCountryCode(rawCountry);
          if (!cleanCountry) return error('Invalid country code.', 400);
          patch.countryCode = cleanCountry;
          patch.countryName = getCountryName(cleanCountry);
          patch.countryAuto = false;
        }
      }
      if (typeof body.language === 'string') {
        patch.language = normalizeLanguageCode(body.language);
      }

      const userRef = db.collection('ppUsers').doc(user.uid);
      await userRef.set(patch, { merge: true });
      if (Object.keys(syncPatch).length) {
        await syncUserProfileToActiveRooms(db, user.uid, syncPatch);
      }
      const updated = (await userRef.get()).data() || {};
      const resolvedCountryCode = normalizeCountryCode(
        updated.countryCode || updated.loginCountryCode || updated.registeredCountryCode
      );
      return json({
        updated: true,
        profile: {
          uid: user.uid,
          publicId: String(updated.publicId || updated.uniqueId || generatePermanentPublicId(user.uid)),
          displayName: String(updated.displayName || ''),
          username: String(updated.username || ''),
          photoURL: String(updated.photoURL || ''),
          photoKey: String(updated.photoKey || ''),
          photoVersion: String(updated.photoVersion || ''),
          photoStorage: String(updated.photoStorage || ''),
          coverURL: String(updated.coverURL || ''),
          coverKey: String(updated.coverKey || ''),
          coverVersion: String(updated.coverVersion || ''),
          coverStorage: String(updated.coverStorage || ''),
          bio: String(updated.bio || ''),
          dateOfBirth: String(updated.dateOfBirth || ''),
          countryCode: resolvedCountryCode,
          countryName: String(updated.countryName || getCountryName(resolvedCountryCode)),
          registeredCountryCode: normalizeCountryCode(updated.registeredCountryCode || updated.countryCode),
          loginCountryCode: normalizeCountryCode(updated.loginCountryCode || updated.countryCode),
          countryAuto: Boolean(updated.countryAuto),
          language: normalizeLanguageCode(updated.language || 'en'),
        },
      });
    } catch (e) {
      console.error('Profile update failed:', e);
      return error(e instanceof Error ? e.message : 'Could not save profile changes.', 500);
    }
  }],
  'POST /api/profile/upload': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { kind?: string; contentType?: string; dataBase64?: string; version?: string };
      const kind = String(body.kind || '') as 'avatar' | 'cover';
      const contentType = String(body.contentType || '');
      const dataBase64 = String(body.dataBase64 || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
      if (!['avatar', 'cover'].includes(kind)) return error('Invalid profile image type.', 400);
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) return error('Use a JPG, PNG or WebP image.', 400);
      if (!dataBase64 || dataBase64.length > 740_000) return error('Image is too large for Firestore storage. Please pick a smaller photo.', 413);
      if (!/^[A-Za-z0-9+/=]+$/.test(dataBase64)) return error('Invalid image payload.', 400);
      const bytes = Buffer.from(dataBase64, 'base64');
      if (!bytes.length || bytes.length > 550 * 1024) return error('Compressed image must be 550 KB or smaller.', 413);

      const rawVersion = String(body.version || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      const version = rawVersion || `v${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
      const mediaId = `${user.uid}_${kind}`;
      const dataUrl = `data:${contentType};base64,${dataBase64}`;
      const publicUrl = buildProfileMediaUrl(ctx, user.uid, kind, version);

      // Persist permanently in Firestore (ppUserMedia + ppUsers) — zero Cloudflare R2 dependency
      const { db } = await services();
      const now = new Date();
      await db.collection('ppUserMedia').doc(mediaId).set({
        uid: user.uid,
        kind,
        contentType,
        dataUrl,
        version,
        byteLength: bytes.length,
        updatedAt: now,
      });

      if (kind === 'avatar') {
        await db.collection('ppUsers').doc(user.uid).set(
          {
            photoURL: publicUrl,
            photoKey: '',
            photoVersion: version,
            photoStorage: 'firestore',
            updatedAt: now,
          },
          { merge: true },
        );
        await syncUserProfileToActiveRooms(db, user.uid, { photoURL: publicUrl });
      } else {
        await db.collection('ppUsers').doc(user.uid).set(
          {
            coverURL: publicUrl,
            coverKey: '',
            coverVersion: version,
            coverStorage: 'firestore',
            updatedAt: now,
          },
          { merge: true },
        );
      }
      return json({
        uploaded: true,
        persisted: true,
        storage: 'firestore',
        key: mediaId,
        version,
        publicUrl,
      });
    } catch (e) {
      console.error('Profile image upload failed:', e);
      return error(e instanceof Error ? e.message : 'Could not save profile image.', 500);
    }
  }],
  'GET /api/profile/media/:uid/:kind': [async (ctx) => {
    try {
      const uid = String(ctx.params?.uid || '').trim();
      const kind = String(ctx.params?.kind || '').trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid) || !['avatar', 'cover'].includes(kind)) {
        return error('Invalid media path.', 400);
      }
      const { db } = await services();
      const mediaSnap = await db.collection('ppUserMedia').doc(`${uid}_${kind}`).get();
      if (mediaSnap.exists) {
        const media = mediaSnap.data() || {};
        const dataUrl = String(media.dataUrl || '');
        const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
        if (match) {
          const mime = match[1];
          const buffer = Buffer.from(match[2], 'base64');
          const hasVersion = Boolean(String(ctx.query?.v || '').trim());
          return {
            statusCode: 200,
            headers: {
              'Content-Type': mime,
              'Content-Length': String(buffer.length),
              'Cache-Control': hasVersion ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
              'Cross-Origin-Resource-Policy': 'cross-origin',
              'Access-Control-Allow-Origin': '*',
            },
            body: buffer,
            isJson: false,
          };
        }
      }

      // Legacy fallback: if user previously uploaded to private R2 before Firestore migration, stream via S3 creds
      const userSnap = await db.collection('ppUsers').doc(uid).get();
      const userData = userSnap.exists ? userSnap.data() || {} : {};
      const legacyKey = String(kind === 'avatar' ? userData.photoKey || '' : userData.coverKey || '').trim();
      if (legacyKey) {
        try {
          const storage = await r2();
          const client = new S3Client({
            region: 'auto',
            endpoint: 'https://' + storage.accountId + '.r2.cloudflarestorage.com',
            credentials: {
              accessKeyId: storage.accessKeyId,
              secretAccessKey: storage.secretAccessKey,
            },
            forcePathStyle: true,
          });
          const obj = await client.send(new GetObjectCommand({ Bucket: storage.bucket, Key: legacyKey }));
          if (obj.Body) {
            const chunks: Uint8Array[] = [];
            for await (const chunk of obj.Body as any) {
              chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
            }
            const buffer = Buffer.concat(chunks);
            return {
              statusCode: 200,
              headers: {
                'Content-Type': String(obj.ContentType || 'image/jpeg'),
                'Content-Length': String(buffer.length),
                'Cache-Control': 'public, max-age=86400',
                'Cross-Origin-Resource-Policy': 'cross-origin',
                'Access-Control-Allow-Origin': '*',
              },
              body: buffer,
              isJson: false,
            };
          }
        } catch {
          // Fall through to 404
        }
      }

      return error('Profile image not found.', 404);
    } catch (e) {
      console.error('Profile media fetch failed:', e);
      return error('Could not load profile image.', 500);
    }
  }],
  'POST /api/profile/upload-url': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { contentType?:string; size?:number; kind?:string };
      const contentType=String(body.contentType||'');
      const size=Number(body.size||0);
      const kind=String(body.kind||'');
      if(!['avatar','cover'].includes(kind))return error('Choose a profile photo or cover image.',400);
      if(!['image/jpeg','image/png','image/webp'].includes(contentType))return error('Use a JPG, PNG or WebP image.',400);
      if(!Number.isFinite(size)||size<1||size>8*1024*1024)return error('Profile images must be 8 MB or smaller.',400);
      const storage=await r2();
      if(!storage.publicBase)return error('R2 public domain is not configured. Set CLOUDFLARE_R2_PUBLIC_BASE_URL.',503);
      const ext=contentType==='image/jpeg'?'jpg':contentType==='image/png'?'png':'webp';
      const key='profiles/'+user.uid+'/'+kind+'/'+randomUUID()+'.'+ext;
      const now=new Date();
      const amzDate=now.toISOString().replace(/[-:]/g,'').replace(/\\.\\d{3}/,'');
      const dateStamp=amzDate.slice(0,8);
      const host=storage.accountId+'.r2.cloudflarestorage.com';
      const canonicalUri='/'+encodeURIComponent(storage.bucket)+'/'+key.split('/').map(segment=>encodeURIComponent(segment)).join('/');
      const scope=dateStamp+'/auto/s3/aws4_request';
      const encode=(value:string)=>encodeURIComponent(value).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
      const query=[['X-Amz-Algorithm','AWS4-HMAC-SHA256'],['X-Amz-Credential',storage.accessKeyId+'/'+scope],['X-Amz-Date',amzDate],['X-Amz-Expires','900'],['X-Amz-SignedHeaders','host']].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,v])=>encode(k)+'='+encode(v)).join('&');
      const nl=String.fromCharCode(10);
      const canonicalRequest=['PUT',canonicalUri,query,'host:'+host+nl,'host','UNSIGNED-PAYLOAD'].join(nl);
      const stringToSign=['AWS4-HMAC-SHA256',amzDate,scope,createHash('sha256').update(canonicalRequest).digest('hex')].join(nl);
      const dateKey=hmac('AWS4'+storage.secretAccessKey,dateStamp);
      const regionKey=hmac(dateKey,'auto');
      const serviceKey=hmac(regionKey,'s3');
      const signingKey=hmac(serviceKey,'aws4_request');
      const signature=hmac(signingKey,stringToSign,'hex');
      return json({uploadUrl:'https://'+host+canonicalUri+'?'+query+'&X-Amz-Signature='+signature,key,publicUrl:storage.publicBase+'/'+key,expiresIn:900});
    } catch(e){return error(e instanceof Error?e.message:'Could not prepare profile image upload.',500);}
  }],
  'POST /api/reels/upload-url': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { contentType?: string; size?: number };
      const contentType = String(body.contentType || '');
      const size = Number(body.size || 0);
      if (!['video/mp4','video/webm','video/quicktime'].includes(contentType)) return error('Choose an MP4, WebM or MOV video.', 400);
      if (!Number.isFinite(size) || size < 1 || size > 100 * 1024 * 1024) return error('Video must be 100 MB or smaller.', 400);
      const storage = await r2();
      const ext = contentType === 'video/webm' ? 'webm' : contentType === 'video/quicktime' ? 'mov' : 'mp4';
      const key = 'reels/' + user.uid + '/' + randomUUID() + '.' + ext;
      const now = new Date();
      if (!Number.isFinite(now.getTime())) throw new Error('Server clock is invalid.');
      const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
      const dateStamp = amzDate.slice(0, 8);
      const host = storage.accountId + '.r2.cloudflarestorage.com';
      const canonicalUri = '/' + encodeURIComponent(storage.bucket) + '/' + key.split('/').map(segment => encodeURIComponent(segment)).join('/');
      const scope = dateStamp + '/auto/s3/aws4_request';
      const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      const query = [['X-Amz-Algorithm','AWS4-HMAC-SHA256'],['X-Amz-Credential',storage.accessKeyId + '/' + scope],['X-Amz-Date',amzDate],['X-Amz-Expires','900'],['X-Amz-SignedHeaders','host']].sort((a,b) => a[0].localeCompare(b[0])).map(([k,v]) => encode(k) + '=' + encode(v)).join('&');
      const nl = String.fromCharCode(10);
      const canonicalRequest = ['PUT', canonicalUri, query, 'host:' + host + nl, 'host', 'UNSIGNED-PAYLOAD'].join(nl);
      const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join(nl);
      const dateKey = hmac('AWS4' + storage.secretAccessKey, dateStamp);
      const regionKey = hmac(dateKey, 'auto');
      const serviceKey = hmac(regionKey, 's3');
      const signingKey = hmac(serviceKey, 'aws4_request');
      const signature = hmac(signingKey, stringToSign, 'hex');
      const uploadUrl = 'https://' + host + canonicalUri + '?' + query + '&X-Amz-Signature=' + signature;
      return json({ uploadUrl, method: 'PUT', key, publicUrl: storage.publicBase + '/' + key, expiresIn: 900 });
    } catch (e) {
      console.error('Reel upload URL error:', e);
      return error(e instanceof Error ? e.message : 'Could not prepare reel upload.', 500);
    }
  }],
  'POST /api/reels/verify-upload': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { key?: string };
      if (!body.key || !body.key.startsWith('reels/' + user.uid + '/')) return error('Invalid reel upload.', 400);
      const storage = await r2();
      const now = new Date();
      if (!Number.isFinite(now.getTime())) throw new Error('Server clock is invalid.');
      const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
      const dateStamp = amzDate.slice(0, 8);
      const host = storage.accountId + '.r2.cloudflarestorage.com';
      const canonicalUri = '/' + encodeURIComponent(storage.bucket) + '/' +
        body.key.split('/').map(segment => encodeURIComponent(segment)).join('/');
      const payloadHash = createHash('sha256').update('').digest('hex');
      const canonicalHeaders =
        'host:' + host + '\n' +
        'x-amz-content-sha256:' + payloadHash + '\n' +
        'x-amz-date:' + amzDate + '\n';
      const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
      const canonicalRequest = [
        'HEAD', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash,
      ].join('\n');
      const scope = dateStamp + '/auto/s3/aws4_request';
      const stringToSign = [
        'AWS4-HMAC-SHA256', amzDate, scope,
        createHash('sha256').update(canonicalRequest).digest('hex'),
      ].join('\n');
      const dateKey = hmac('AWS4' + storage.secretAccessKey, dateStamp);
      const regionKey = hmac(dateKey, 'auto');
      const serviceKey = hmac(regionKey, 's3');
      const signingKey = hmac(serviceKey, 'aws4_request');
      const signature = hmac(signingKey, stringToSign, 'hex');
      const authorization = 'AWS4-HMAC-SHA256 Credential=' +
        storage.accessKeyId + '/' + scope +
        ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;
      const response = await fetch('https://' + host + canonicalUri, {
        method: 'HEAD',
        headers: {
          Authorization: authorization,
          'x-amz-content-sha256': payloadHash,
          'x-amz-date': amzDate,
        },
      });
      if (response.status === 404) return json({ uploaded: false });
      if (!response.ok) {
        const details = await response.text().catch(() => '');
        console.error('R2 direct HEAD verification failed:', response.status, details.slice(0, 500));
        return error('Cloudflare R2 rejected the verification request (' + response.status + '). Check the R2 API token and signature.', 502);
      }
      return json({
        uploaded: true,
        size: Number(response.headers.get('content-length') || 0),
        contentType: response.headers.get('content-type') || '',
      });
    } catch (e) {
      console.error('Reel upload verification error:', e);
      return error(e instanceof Error ? e.message : 'Could not verify reel upload.', 500);
    }
  }],
  'POST /api/reels/publish': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { key?: string; caption?: string; hashtags?: string[]; privacy?: string; sound?: string; publicUrl?: string; soundSourceReelId?: string };
      if (!body.key || !body.key.startsWith('reels/' + user.uid + '/')) return error('Invalid reel upload.', 400);
      const { db } = await services();
      let soundSourceKey = '';
      if (body.soundSourceReelId) { const source = await db.collection('ppReels').doc(body.soundSourceReelId).get(); if (!source.exists || source.data()?.status !== 'published' || source.data()?.privacy !== 'Public') return error('Selected sound is no longer available.', 404); soundSourceKey = String(source.data()?.objectKey || ''); if (!soundSourceKey.startsWith('reels/')) return error('Selected sound is invalid.', 400); }
      const ref = await db.collection('ppReels').add({
        ownerUid: user.uid, ownerName: user.name || user.email || 'Pardais Member',
        objectKey: body.key, videoUrl: body.publicUrl || '',
        caption: String(body.caption || '').slice(0, 220),
        hashtags: Array.isArray(body.hashtags) ? body.hashtags.slice(0, 12) : [],
        privacy: body.privacy === 'Private' ? 'Private' : 'Public',
        sound: String(body.sound || '').slice(0, 100), soundSourceKey,
        status: 'published', createdAt: new Date(), likesCount: 0, commentsCount: 0,
      });
      return json({ published: true, reelId: ref.id });
    } catch (e) {
      console.error('Reel publish error:', e);
      return error(e instanceof Error ? e.message : 'Could not publish reel.', 500);
    }
  }],
  'GET /api/reels/feed': [async () => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppReels').orderBy('createdAt', 'desc').limit(100).get();
      const publicDocs = snap.docs.filter(d => {
        const data = d.data();
        return data.status === 'published' && data.privacy === 'Public' && String(data.objectKey || '').startsWith('reels/');
      });
      const owners = Array.from(new Set(publicDocs.map(d => String(d.data().ownerUid || '')).filter(Boolean)));
      const profiles = await Promise.all(owners.map(uid => db.collection('ppUsers').doc(uid).get()));
      const profileByUid = new Map(profiles.map(p => [p.id, p.data() || {}]));
      const reels = await Promise.all(publicDocs.map(async d => {
        const data = d.data();
        const profile = (profileByUid.get(String(data.ownerUid || '')) || {}) as Record<string, string>;
        return {
          id: d.id,
          ownerUid: data.ownerUid || '',
          ownerName: profile.displayName || data.ownerName || 'Pardais Party member',
          ownerUsername: profile.username || '',
          ownerPhoto: profile.photoURL || '',
          ownerVip: profile.vipLabel || profile.vipLevel || data.ownerVip || '',
          videoUrl: await signedR2GetUrl(String(data.objectKey)),
          caption: data.caption || '',
          hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
          sound: data.sound || '',
          soundUrl: data.soundSourceKey ? await signedR2GetUrl(String(data.soundSourceKey)) : '',
          likesCount: Number(data.likesCount || 0),
          commentsCount: Number(data.commentsCount || 0),
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() || null,
        };
      }));
      return json({ reels });
    } catch (e) {
      console.error('Reel feed error:', e);
      return error(e instanceof Error ? e.message : 'Could not load reels.', 500);
    }
  }],
  'POST /api/reels/following-feed': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const follows = await db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(300).get();
      const followedUids = follows.docs.map(d => String(d.data().followingUid || '')).filter(Boolean);
      if (!followedUids.length) return json({ reels: [], followedUids: [] });
      const snap = await db.collection('ppReels').orderBy('createdAt', 'desc').limit(200).get();
      const followedSet = new Set(followedUids);
      const docs = snap.docs.filter(d => {
        const data = d.data();
        return followedSet.has(String(data.ownerUid || '')) && data.status === 'published' &&
          data.privacy === 'Public' && String(data.objectKey || '').startsWith('reels/');
      });
      const profiles = await Promise.all(followedUids.map(uid => db.collection('ppUsers').doc(uid).get()));
      const profileByUid = new Map(profiles.map(p => [p.id, p.data() || {}]));
      const reels = await Promise.all(docs.map(async d => {
        const data = d.data();
        const profile = (profileByUid.get(String(data.ownerUid || '')) || {}) as Record<string, string>;
        return {
          id: d.id,
          ownerUid: data.ownerUid || '',
          ownerName: profile.displayName || data.ownerName || 'Pardais Party member',
          ownerUsername: profile.username || '',
          ownerPhoto: profile.photoURL || '',
          ownerVip: profile.vipLabel || profile.vipLevel || data.ownerVip || '',
          videoUrl: await signedR2GetUrl(String(data.objectKey)),
          caption: data.caption || '',
          hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
          sound: data.sound || '',
          soundUrl: data.soundSourceKey ? await signedR2GetUrl(String(data.soundSourceKey)) : '',
          likesCount: Number(data.likesCount || 0),
          commentsCount: Number(data.commentsCount || 0),
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() || null,
        };
      }));
      return json({ reels, followedUids });
    } catch (e) {
      console.error('Following reel feed error:', e);
      return error(e instanceof Error ? e.message : 'Could not load followed creators.', 500);
    }
  }],
  'GET /api/reels/play/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppReels').doc(ctx.params.id).get();
      if (!snap.exists) return error('Reel not found.', 404);
      const reel = snap.data() || {};
      if (reel.status !== 'published' || reel.privacy !== 'Public') return error('This reel is not public.', 403);
      const key = String(reel.objectKey || '');
      if (!key.startsWith('reels/') || key.includes('..')) return error('Reel media path is invalid.', 404);
      const url = await signedR2GetUrl(key);
      return {
        statusCode: 302,
        headers: { Location: url, 'Cache-Control': 'private, no-store' },
        body: '',
      };
    } catch (e) {
      console.error('Reel playback redirect error:', e);
      return error(e instanceof Error ? e.message : 'Could not open reel video.', 500);
    }
  }],
  'GET /api/reels/item/:id': [async (ctx) => {
    try {
      const reelId = String(ctx.params.id || '').trim();
      if (!reelId) return error('Reel ID is required.', 400);
      const { db } = await services();
      const snap = await db.collection('ppReels').doc(reelId).get();
      if (!snap.exists) return error('Reel not found.', 404);
      const data = snap.data() || {};
      if (data.status !== 'published' || data.privacy !== 'Public' || !String(data.objectKey || '').startsWith('reels/')) {
        return error('This reel is not publicly available.', 403);
      }
      const ownerSnap = data.ownerUid ? await db.collection('ppUsers').doc(String(data.ownerUid)).get() : null;
      const profile = (ownerSnap?.data?.() || {}) as Record<string, string>;
      return json({
        reel: {
          id: snap.id,
          ownerUid: data.ownerUid || '',
          ownerName: profile.displayName || data.ownerName || 'Pardais Party member',
          ownerUsername: profile.username || '',
          ownerPhoto: profile.photoURL || '',
          ownerVip: profile.vipLabel || profile.vipLevel || data.ownerVip || '',
          videoUrl: await signedR2GetUrl(String(data.objectKey)),
          caption: data.caption || '',
          hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
          sound: data.sound || '',
          soundUrl: data.soundSourceKey ? await signedR2GetUrl(String(data.soundSourceKey)) : '',
          likesCount: Number(data.likesCount || 0),
          commentsCount: Number(data.commentsCount || 0),
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() || null,
        },
      });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load reel.', 500);
    }
  }],
  'POST /api/reels/state': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { reelIds?: string[] };
      const reelIds = Array.isArray(body.reelIds)
        ? body.reelIds.map(x => String(x || '').trim()).filter(Boolean).slice(0, 60)
        : [];
      const { db } = await services();
      const [savesSnap, followsSnap, userLikesSnap] = await Promise.all([
        db.collection('ppReelSaves').doc(user.uid).collection('items').limit(200).get().catch(() => ({ docs: [] })),
        db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(300).get().catch(() => ({ docs: [] })),
        db.collection('ppReelUserLikes').doc(user.uid).collection('items').limit(200).get().catch(() => ({ docs: [] })),
      ]);
      const savedIds = savesSnap.docs.map(d => d.id);
      const followedUids = followsSnap.docs.map(d => String(d.data().followingUid || '')).filter(Boolean);
      const likedSet = new Set<string>(userLikesSnap.docs.map(d => d.id));
      // Check historical likes stored under ppReels/{id}/likes/{uid} for requested feed items
      const unchecked = reelIds.filter(id => !likedSet.has(id)).slice(0, 35);
      if (unchecked.length) {
        const checks = await Promise.all(
          unchecked.map(id => db.collection('ppReels').doc(id).collection('likes').doc(user.uid).get().catch(() => null))
        );
        checks.forEach((s, idx) => {
          if (s && s.exists) likedSet.add(unchecked[idx]);
        });
      }
      return json({
        likedIds: Array.from(likedSet),
        savedIds,
        followedUids,
      });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load reel state.', 500);
    }
  }],
  'POST /api/reels/report': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { reelId?: string; reason?: string; details?: string };
      const reelId = String(body.reelId || '').trim();
      const reason = String(body.reason || 'Inappropriate content').trim().slice(0, 120);
      const details = String(body.details || '').trim().slice(0, 500);
      if (!reelId) return error('Reel ID is required.', 400);
      const { db } = await services();
      const reelSnap = await db.collection('ppReels').doc(reelId).get();
      if (!reelSnap.exists) return error('Reel not found.', 404);
      const reelData = reelSnap.data() || {};
      await db.collection('ppReports').add({
        type: 'reel',
        targetId: reelId,
        targetUid: String(reelData.ownerUid || ''),
        reporterUid: user.uid,
        reason,
        details,
        status: 'open',
        createdAt: new Date(),
      });
      return json({ reported: true });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not submit reel report.', 500);
    }
  }],
  'POST /api/reels/profile': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const [snap, savesSnap, userLikesSnap] = await Promise.all([
        db.collection('ppReels').where('ownerUid', '==', user.uid).limit(100).get(),
        db.collection('ppReelSaves').doc(user.uid).collection('items').limit(60).get().catch(() => ({ docs: [] })),
        db.collection('ppReelUserLikes').doc(user.uid).collection('items').limit(60).get().catch(() => ({ docs: [] })),
      ]);
      const ownReels = snap.docs
        .map(d => ({ id: d.id, data: d.data() }))
        .filter(item => item.data.status === 'published' && String(item.data.objectKey || '').startsWith('reels/'))
        .sort((a, b) => {
          const aTime = a.data.createdAt?.toDate?.()?.getTime?.() || 0;
          const bTime = b.data.createdAt?.toDate?.()?.getTime?.() || 0;
          return bTime - aTime;
        });

      const hydrateReelList = async (ids: string[]) => {
        const unique = Array.from(new Set(ids.filter(Boolean))).slice(0, 40);
        if (!unique.length) return [];
        const docSnaps = await Promise.all(unique.map(id => db.collection('ppReels').doc(id).get().catch(() => null)));
        const validDocs = docSnaps.filter((s): s is any => {
          if (!s || !s.exists) return false;
          const d = s.data() || {};
          return d.status === 'published' && (d.privacy === 'Public' || d.ownerUid === user.uid) && String(d.objectKey || '').startsWith('reels/');
        });
        return Promise.all(validDocs.map(async s => {
          const d = s.data() || {};
          return {
            id: s.id,
            ...d,
            videoUrl: await signedR2GetUrl(String(d.objectKey)),
            createdAt: d.createdAt?.toDate?.()?.toISOString?.() || null,
          };
        }));
      };

      const savedIds = savesSnap.docs.map(d => d.id);
      const likedIdSet = new Set<string>(userLikesSnap.docs.map(d => d.id));
      // Backward-compatible scan of recent published reels for historical likes prior to index
      if (likedIdSet.size < 20) {
        const recentSnap = await db.collection('ppReels').orderBy('createdAt', 'desc').limit(40).get().catch(() => ({ docs: [] }));
        const candidates = recentSnap.docs.map(d => d.id).filter(id => !likedIdSet.has(id));
        const likeChecks = await Promise.all(
          candidates.map(id => db.collection('ppReels').doc(id).collection('likes').doc(user.uid).get().catch(() => null))
        );
        likeChecks.forEach((s, idx) => {
          if (s && s.exists) likedIdSet.add(candidates[idx]);
        });
      }

      const [reels, likedReels, savedReels] = await Promise.all([
        Promise.all(ownReels.map(async item => ({
          id: item.id,
          ...item.data,
          videoUrl: await signedR2GetUrl(String(item.data.objectKey)),
          createdAt: item.data.createdAt?.toDate?.()?.toISOString?.() || null,
        }))),
        hydrateReelList(Array.from(likedIdSet)),
        hydrateReelList(savedIds),
      ]);
      return json({ reels, likedReels, savedReels });
    } catch (e) {
      console.error('Reel profile list error:', e);
      return error(e instanceof Error ? e.message : 'Could not load your profile videos.', 500);
    }
  }],
  'POST /api/reels/like': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { reelId?: string };
      if (!body.reelId) return error('Reel ID is required.', 400);
      const { db } = await services();
      const reelRef = db.collection('ppReels').doc(body.reelId);
      const likeRef = reelRef.collection('likes').doc(user.uid);
      const userLikeRef = db.collection('ppReelUserLikes').doc(user.uid).collection('items').doc(body.reelId);
      const result = await db.runTransaction(async tx => {
        const [reelSnap, likeSnap] = await Promise.all([tx.get(reelRef), tx.get(likeRef)]);
        if (!reelSnap.exists || reelSnap.data()?.status !== 'published') throw new Error('Reel not found.');
        const reelData = reelSnap.data() || {};
        if (likeSnap.exists) {
          tx.delete(likeRef);
          tx.delete(userLikeRef);
          tx.update(reelRef, { likesCount: Math.max(0, Number(reelData.likesCount || 0) - 1) });
          return { liked: false, likesCount: Math.max(0, Number(reelData.likesCount || 0) - 1), ownerUid: String(reelData.ownerUid || ''), caption: String(reelData.caption || '') };
        }
        tx.set(likeRef, { uid: user.uid, createdAt: new Date() });
        tx.set(userLikeRef, { reelId: body.reelId, likedAt: new Date() });
        tx.update(reelRef, { likesCount: Number(reelData.likesCount || 0) + 1 });
        return { liked: true, likesCount: Number(reelData.likesCount || 0) + 1, ownerUid: String(reelData.ownerUid || ''), caption: String(reelData.caption || '') };
      });
      if (result.liked && result.ownerUid && result.ownerUid !== user.uid) {
        const actorSnap = await db.collection('ppUsers').doc(user.uid).get().catch(() => null);
        const actorData = actorSnap?.data?.() || {};
        const actorName = String(actorData.displayName || user.name || 'Someone');
        void dispatchNotification(db, {
          uid: result.ownerUid,
          category: 'reels',
          type: 'Video Like',
          title: `${actorName} liked your video`,
          body: result.caption ? `"${result.caption.slice(0, 80)}"` : 'Your reel received a new like!',
          actorUid: user.uid,
          actorName,
          actorPhoto: String(actorData.photoURL || ''),
          actionType: 'reels',
          actionTarget: body.reelId,
          relatedId: body.reelId,
        });
      }
      return json({ liked: result.liked, likesCount: result.likesCount });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not update like.', 400);
    }
  }],
  'GET /api/reels/comments/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppReels').doc(ctx.params.id).collection('comments').orderBy('createdAt', 'asc').limit(100).get();
      return json({ comments: snap.docs.map(d => ({ id: d.id, ...d.data(), createdAt: d.data().createdAt?.toDate?.()?.toISOString?.() || null })) });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load comments.', 500);
    }
  }],
  'POST /api/reels/comment': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { reelId?: string; text?: string; replyTo?: string; mentions?: string[] };
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!body.reelId || !text) return error('A reel and comment are required.', 400);
      const { db } = await services();
      const reelRef = db.collection('ppReels').doc(body.reelId);
      const reelSnap = await reelRef.get();
      if (!reelSnap.exists || reelSnap.data()?.status !== 'published') return error('Reel not found.', 404);
      const actorSnap = await db.collection('ppUsers').doc(user.uid).get().catch(() => null);
      const actorData = actorSnap?.data?.() || {};
      const actorName = String(actorData.displayName || user.name || user.email || 'Pardais Party member');
      const commentRef = await reelRef.collection('comments').add({
        uid: user.uid,
        name: actorName,
        text,
        replyTo: String(body.replyTo || '').slice(0, 128),
        mentions: Array.isArray(body.mentions) ? body.mentions.slice(0, 10) : [],
        createdAt: new Date(),
      });
      await reelRef.update({ commentsCount: Number(reelSnap.data()?.commentsCount || 0) + 1 });
      const reelOwnerUid = String(reelSnap.data()?.ownerUid || '');
      if (reelOwnerUid && reelOwnerUid !== user.uid) {
        void dispatchNotification(db, {
          uid: reelOwnerUid,
          category: 'reels',
          type: 'Video Comment',
          title: `${actorName} commented on your video`,
          body: text.slice(0, 140),
          actorUid: user.uid,
          actorName,
          actorPhoto: String(actorData.photoURL || ''),
          actionType: 'reels',
          actionTarget: body.reelId,
          relatedId: commentRef.id,
        });
      }
      return json({ created: true, id: commentRef.id });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not post comment.', 500);
    }
  }],
  'POST /api/reels/follow': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { ownerUid?: string };
      if (!body.ownerUid || body.ownerUid === user.uid) return error('A valid creator is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppReelFollows').doc(user.uid + '_' + body.ownerUid);
      const reverseRef = db.collection('ppReelFollows').doc(body.ownerUid + '_' + user.uid);
      const [snap, reverseSnap] = await Promise.all([ref.get(), reverseRef.get()]);
      const followsMe = reverseSnap.exists;
      if (snap.exists) {
        await ref.delete();
        return json({ following: false, followsMe, isFriend: false, relationship: 'none' });
      }
      await ref.set({ followerUid: user.uid, followingUid: body.ownerUid, createdAt: new Date() });
      const isFriend = followsMe;
      const actorSnap = await db.collection('ppUsers').doc(user.uid).get().catch(() => null);
      const actorData = actorSnap?.data?.() || {};
      const actorName = String(actorData.displayName || user.name || 'Pardais Member');
      void dispatchNotification(db, {
        uid: body.ownerUid,
        category: 'followers',
        type: 'Follow',
        title: isFriend ? `You and ${actorName} are now Friends!` : `${actorName} started following you`,
        body: isFriend ? 'You follow each other — send a message or join a party together!' : 'Tap to visit their profile and follow back.',
        actorUid: user.uid,
        actorName,
        actorPhoto: String(actorData.photoURL || ''),
        actionType: 'profile',
        actionTarget: user.uid,
        relatedId: `${user.uid}_${body.ownerUid}`,
      });
      return json({
        following: true,
        followsMe,
        isFriend,
        relationship: isFriend ? 'friends' : 'following',
      });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not update follow.', 500);
    }
  }],
  'POST /api/reels/save': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { reelId?: string };
      if (!body.reelId) return error('Reel ID is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppReelSaves').doc(user.uid).collection('items').doc(body.reelId);
      const snap = await ref.get();
      if (snap.exists) {
        await ref.delete();
        return json({ saved: false });
      }
      await ref.set({ reelId: body.reelId, savedAt: new Date() });
      return json({ saved: true });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not save reel.', 500);
    }
  }],
  'POST /api/agora/token': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { channel?: string; role?: string };
      return json(await agoraCredentials(safeChannel(body.channel), makeUid(user.uid), body.role || 'publisher'));
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not create Agora token.', 500); }
  }],
  'POST /api/live/start': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { title?: string };
      const title = String(body.title || '').trim().slice(0, 100);
      if (!title) return error('Live title is required.', 400);
      const channel = safeChannel('pp-' + user.uid.slice(0, 10) + '-' + randomUUID().slice(0, 8));
      const uid = makeUid(user.uid);
      const [rtc, { db }] = await Promise.all([agoraCredentials(channel, uid, 'publisher'), services()]);
      await enforceUserAccess(db, user, ctx, 'live');
      // Guarantee single active broadcast card per host: close any prior stuck live or party room
      await cleanupUserOtherSessions(db, user.uid);
      const profileSnap = await db.collection('ppUsers').doc(user.uid).get();
      const profile = profileSnap.data() || {};
      const host = { uid: user.uid, displayName: profile.displayName || user.name || 'Pardais Member', username: profile.username || '', publicId: profile.publicId || profile.uniqueId || profile.username || '', photoURL: profile.photoURL || '', level: resolveUserLevel(profile, 0), vipLevel: profile.vipLevel || '', vipLabel: profile.vipLabel || '', cameraOn: true, micOn: true };
      const now = new Date();
      const nowMs = now.getTime();
      const liveRef = await db.collection('ppLiveStreams').add({
        ownerUid: user.uid,
        hostName: host.displayName,
        host,
        title,
        channel,
        agoraUid: uid,
        status: 'live',
        cameraOn: true,
        micOn: true,
        kickedUids: [],
        viewers: 0,
        startedAt: now,
        startedAtMs: nowMs,
        hostLastSeenAtMs: nowMs,
        hostLeftAtMs: null,
      });
      void notifyFollowersAboutBroadcast(db, user.uid, host.displayName, host.photoURL, 'live', liveRef.id, title);
      return json({ ...rtc, liveId: liveRef.id, host });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not start live.', 500); }
  }],
  'POST /api/live/join': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      if (!body.liveId) return error('Live session ID is required.', 400);
      const { db } = await services();
      const snap = await db.collection('ppLiveStreams').doc(body.liveId).get();
      if (!snap.exists || snap.data()?.status !== 'live') return error('This live broadcast has ended.', 404);
      const live = snap.data()!;
      const ownerUid = String(live.ownerUid);
      if (user.uid !== ownerUid) {
        const kickedUids: string[] = Array.isArray(live.kickedUids) ? live.kickedUids.map(String) : [];
        if (kickedUids.includes(user.uid)) {
          return error('You were removed from this live broadcast by the host.', 403);
        }
        const activeBlock = await getActiveHostBlock(db, ownerUid, user.uid);
        if (activeBlock) {
          return error(activeBlock.message || 'You are blocked from joining this host’s broadcasts.', 403);
        }
      }
      // Remove this user from any other room/live they were previously stuck in
      await cleanupUserOtherSessions(db, user.uid, { keepLiveId: body.liveId });
      const effectiveChannel = String(live.cohostChannel || live.channel);
      const rtc = await agoraCredentials(effectiveChannel, makeUid(user.uid), 'audience');
      const profileSnap = await db.collection('ppUsers').doc(ownerUid).get();
      const profile = profileSnap.data() || {};
      const host = { ...(live.host || {}), uid: ownerUid, displayName: profile.displayName || live.hostName || 'Pardais Member', username: profile.username || '', publicId: profile.publicId || profile.uniqueId || profile.username || '', photoURL: profile.photoURL || '', level: resolveUserLevel(profile, 0), vipLevel: profile.vipLevel || '', vipLabel: profile.vipLabel || '', cameraOn: live.cameraOn !== false, micOn: live.micOn !== false };
      const [viewerProfileSnap, appSettingsSnap] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        db.collection('ppAdminConfig').doc('appSettings').get().catch(() => null),
      ]);
      const viewerProfile = viewerProfileSnap.data() || {};
      const appCfg = appSettingsSnap?.exists ? appSettingsSnap.data() || {} : {};
      const viewerLevel = resolveUserLevel(viewerProfile, 0);
      const vipIdentity = extractUserVipIdentity(viewerProfile);
      const resolvedEntryEffect = await resolveEntryEffectForUser(db, viewerProfile, viewerLevel, {
        entryAnimationsEnabled: appCfg.entryAnimationsEnabled !== false,
      }).catch(() => null);
      const now = new Date();
      const nowMs = now.getTime();
      const joinEvent = {
        uid: user.uid,
        name: viewerProfile.displayName || user.name || 'Member',
        username: viewerProfile.username || '',
        publicId: viewerProfile.publicId || viewerProfile.uniqueId || viewerProfile.username || '',
        level: viewerLevel,
        vipLabel: vipIdentity.vipLabel || viewerProfile.vipLabel || viewerProfile.vipLevel || '',
        vipNumber: vipIdentity.vipNumber,
        isSvip: vipIdentity.isSvip,
        countryCode: String(viewerProfile.countryCode || '').trim().toUpperCase(),
        photoURL: viewerProfile.photoURL || '',
        vipEntryBannerEnabled: appCfg.vipEntryBannersEnabled !== false,
        entryEffect: resolvedEntryEffect,
        createdAt: now,
      };
      await Promise.all([
        snap.ref.collection('joinEvents').add(joinEvent),
        user.uid !== ownerUid
          ? snap.ref.collection('viewers').doc(user.uid).set(
              {
                uid: user.uid,
                name: joinEvent.name,
                username: joinEvent.username,
                publicId: joinEvent.publicId,
                level: joinEvent.level,
                vipLabel: joinEvent.vipLabel,
                photoURL: joinEvent.photoURL,
                joinedAt: now,
                lastSeenAt: now,
                lastSeenAtMs: nowMs,
              },
              { merge: true },
            )
          : snap.ref.update({ hostLastSeenAtMs: nowMs, hostLeftAtMs: null }).catch(() => undefined),
      ]);
      const [followSnap, presence] = await Promise.all([
        db.collection('ppReelFollows').doc(user.uid + '_' + ownerUid).get(),
        reconcileLiveStreamPresence(db, snap.ref, live, user.uid),
      ]);
      const realViewerCount = presence.activeViewerDocs.length;
      let cohostSession: any = null;
      if (live.cohostSessionId) {
        const sSnap = await db.collection('ppLivePkSessions').doc(String(live.cohostSessionId)).get();
        if (sSnap.exists && sSnap.data()?.status !== 'ended') {
          let sd: any = sSnap.data()!;
          const endsAtMs = Number(sd.pkEndsAtMs || sd.pkEndsAt?.toMillis?.() || 0);
          if (sd.status === 'pk_active' && !sd.finalized && endsAtMs > 0 && Date.now() >= endsAtMs) {
            const fin = await finalizePkMatchIfNeeded(db, sSnap.id).catch(() => null);
            if (fin) sd = fin;
          }
          cohostSession = enrichPkSessionPayload(sSnap.id, sd, Date.now());
        }
      }
      return json({
        ...rtc,
        liveId: body.liveId,
        host,
        cameraOn: live.cameraOn !== false,
        micOn: live.micOn !== false,
        viewers: realViewerCount,
        heartCount: Number(live.heartCount || 0),
        startedAt: live.startedAt?.toDate?.()?.toISOString?.() || null,
        following: followSnap.exists,
        effectiveChannel,
        cohostSession,
        music: live.music || null,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not join live.', 500); }
  }],
  'POST /api/live/leave': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; graceful?: boolean };
      if (!body.liveId) return json({ left: true });
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'live') return json({ left: true });
      const live = snap.data()!;
      if (String(live.ownerUid || '') === user.uid) {
        if (body.graceful) {
          // Host disconnected unexpectedly: auto-close after 5 seconds if they don't return
          await ref.update({ hostLeftAtMs: Date.now() }).catch(() => undefined);
        } else {
          await endLiveStreamDoc(db, body.liveId, live, 'host_ended_live');
        }
      } else {
        await ref.collection('viewers').doc(user.uid).delete().catch(() => undefined);
        const remSnap = await ref.collection('viewers').limit(80).get().catch(() => ({ docs: [] as any[] }));
        await ref.update({ viewers: remSnap.docs.length }).catch(() => undefined);
      }
      return json({ left: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not leave live.', 500); }
  }],
  'POST /api/live/rtc-switch': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      if (!body.liveId) return error('Live session ID is required.', 400);
      const { db } = await services();
      const snap = await db.collection('ppLiveStreams').doc(body.liveId).get();
      if (!snap.exists || snap.data()?.status !== 'live') return error('Live stream not found.', 404);
      const live = snap.data()!;
      const effectiveChannel = String(live.cohostChannel || live.channel);
      const isHost = String(live.ownerUid || '') === user.uid;
      const agoraUid = isHost ? Number(live.agoraUid || makeUid(user.uid)) : makeUid(user.uid);
      const rtc = await agoraCredentials(effectiveChannel, agoraUid, isHost ? 'publisher' : 'audience');
      return json({ ...rtc, effectiveChannel, cohostSessionId: live.cohostSessionId || null });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not switch live channel.', 500); }
  }],
  'POST /api/live/end': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      if (!body.liveId) return error('Live session ID is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.ownerUid !== user.uid) return error('Live stream not found.', 404);
      const live = snap.data()!;
      const now = new Date();
      if (live.cohostSessionId) {
        const sRef = db.collection('ppLivePkSessions').doc(String(live.cohostSessionId));
        const sSnap = await sRef.get();
        if (sSnap.exists) {
          const sd = sSnap.data()!;
          await cancelActivePkMatchIfNeeded(db, sSnap.id, sd, 'host_ended_live');
          await sRef.update({ status: 'ended', endedAt: now, updatedAt: now }).catch(() => undefined);
          const partnerLiveId = sd.leftLiveId === body.liveId ? sd.rightLiveId : sd.leftLiveId;
          if (partnerLiveId) {
            await db.collection('ppLiveStreams').doc(String(partnerLiveId)).update({
              cohostSessionId: null,
              cohostChannel: null,
              cohostRole: null,
              cohostPartnerLiveId: null,
              updatedAt: now,
            }).catch(() => undefined);
          }
        }
      }
      // Cancel any pending invites sent by or to this live
      const [sentInv, recvInv] = await Promise.all([
        db.collection('ppLiveCohostInvites').where('fromLiveId', '==', body.liveId).limit(20).get().catch(() => ({ docs: [] as any[] })),
        db.collection('ppLiveCohostInvites').where('toLiveId', '==', body.liveId).limit(20).get().catch(() => ({ docs: [] as any[] })),
      ]);
      for (const d of [...sentInv.docs, ...recvInv.docs]) {
        if (d.data()?.status === 'pending') {
          await d.ref.update({ status: 'cancelled', updatedAt: now }).catch(() => undefined);
        }
      }
      await ref.update({
        status: 'ended',
        endedAt: now,
        cameraOn: false,
        cohostSessionId: null,
        cohostChannel: null,
        cohostRole: null,
        cohostPartnerLiveId: null,
      });
      return json({ ended: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not end live.', 500); }
  }],
  'POST /api/live/camera': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; cameraOn?: boolean; micOn?: boolean };
      if (!body.liveId || (typeof body.cameraOn !== 'boolean' && typeof body.micOn !== 'boolean')) {
        return error('Live and camera or mic state are required.', 400);
      }
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.ownerUid !== user.uid || snap.data()?.status !== 'live') return error('Active host session not found.', 404);
      const live = snap.data()!;
      const now = new Date();
      const livePatch: Record<string, any> = { updatedAt: now };
      if (typeof body.cameraOn === 'boolean') livePatch.cameraOn = body.cameraOn;
      if (typeof body.micOn === 'boolean') livePatch.micOn = body.micOn;
      await ref.update(livePatch);
      if (live.cohostSessionId) {
        const sRef = db.collection('ppLivePkSessions').doc(String(live.cohostSessionId));
        const sSnap = await sRef.get();
        if (sSnap.exists && sSnap.data()?.status !== 'ended') {
          const sd = sSnap.data()!;
          const sidePrefix = sd.leftLiveId === body.liveId ? 'leftHost' : sd.rightLiveId === body.liveId ? 'rightHost' : '';
          if (sidePrefix) {
            const pkPatch: Record<string, any> = { updatedAt: now };
            if (typeof body.cameraOn === 'boolean') pkPatch[`${sidePrefix}.cameraOn`] = body.cameraOn;
            if (typeof body.micOn === 'boolean') pkPatch[`${sidePrefix}.micOn`] = body.micOn;
            await sRef.update(pkPatch).catch(() => undefined);
          }
        }
      }
      return json({
        cameraOn: typeof body.cameraOn === 'boolean' ? body.cameraOn : live.cameraOn !== false,
        micOn: typeof body.micOn === 'boolean' ? body.micOn : live.micOn !== false,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update media state.', 500); }
  }],
  'GET /api/live/status/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const liveId = ctx.params.id;
      const callerUid = String(ctx.query?.uid || '').trim();
      const snap = await db.collection('ppLiveStreams').doc(liveId).get();
      if (!snap.exists) return error('Live not found.', 404);
      const live = snap.data()!;
      const ownerUid = String(live.ownerUid || '');
      if (live.status !== 'live') {
        return json({
          status: live.status || 'ended',
          cameraOn: false,
          micOn: false,
          viewers: 0,
          viewersList: [],
          moderatorUids: [],
          kickedUids: [],
          callerBlocked: null,
          heartCount: Number(live.heartCount || 0),
          startedAt: live.startedAt?.toDate?.()?.toISOString?.() || null,
          effectiveChannel: '',
          ownChannel: String(live.channel || ''),
          cohostSessionId: null,
          cohostSession: null,
          incomingInvite: null,
          outgoingInvite: null,
          latestEntry: null,
          recentLevelUps: [],
          music: null,
        });
      }
      const [events, roomEventsSnap, recvInvSnap, sentInvSnap, viewersSnap, modUids, callerBlock] = await Promise.all([
        snap.ref.collection('joinEvents').orderBy('createdAt', 'desc').limit(1).get(),
        snap.ref.collection('roomEvents').orderBy('createdAtMs', 'desc').limit(16).get().catch(() => ({ docs: [] as any[] })),
        db.collection('ppLiveCohostInvites').where('toLiveId', '==', liveId).limit(15).get().catch(() => ({ docs: [] as any[] })),
        db.collection('ppLiveCohostInvites').where('fromLiveId', '==', liveId).limit(15).get().catch(() => ({ docs: [] as any[] })),
        snap.ref.collection('viewers').orderBy('joinedAt', 'desc').limit(80).get().catch(() => ({ docs: [] as any[] })),
        ownerUid ? getHostModeratorUidSet(db, ownerUid) : Promise.resolve(new Set<string>()),
        callerUid && ownerUid && callerUid !== ownerUid ? getActiveHostBlock(db, ownerUid, callerUid) : Promise.resolve(null),
      ]);

      // Real-time host/viewer presence reconciliation + 5-second auto-close if host departed
      const presence = await reconcileLiveStreamPresence(db, snap.ref, live, callerUid, viewersSnap.docs || []);
      if (presence.ended) {
        return json({
          status: 'ended',
          cameraOn: false,
          micOn: false,
          viewers: 0,
          viewersList: [],
          moderatorUids: Array.from(modUids),
          kickedUids: [],
          callerBlocked: null,
          heartCount: Number(live.heartCount || 0),
          startedAt: live.startedAt?.toDate?.()?.toISOString?.() || null,
          effectiveChannel: '',
          ownChannel: String(live.channel || ''),
          cohostSessionId: null,
          cohostSession: null,
          incomingInvite: null,
          outgoingInvite: null,
          latestEntry: null,
          recentLevelUps: [],
          music: null,
        });
      }

      const latestEntry = events.empty
        ? null
        : {
            id: events.docs[0].id,
            ...events.docs[0].data(),
            isModerator: modUids.has(String(events.docs[0].data()?.uid || '')),
          };
      const mappedRoomEvents = (roomEventsSnap.docs || []).map((d: any) => ({
        id: d.id,
        ...d.data(),
        createdAt: d.data().createdAt?.toDate?.()?.toISOString?.() || null,
      }));
      const recentLevelUps = mappedRoomEvents.filter((ev: any) => ev.type === 'level_up');
      const nowReactionCutoff = Date.now() - 14000;
      const recentReactions = mappedRoomEvents
        .filter((ev: any) => ev.type === 'reaction' && Number(ev.createdAtMs || 0) >= nowReactionCutoff)
        .slice(0, 10);

      const kickedUids = Array.isArray(live.kickedUids) ? live.kickedUids.map(String) : [];
      const viewersList = (presence.activeViewerDocs || [])
        .map((d: any) => {
          const vd = d.data() || {};
          const vUid = String(vd.uid || d.id);
          return {
            uid: vUid,
            name: String(vd.name || 'Member'),
            username: String(vd.username || ''),
            publicId: String(vd.publicId || ''),
            photoURL: String(vd.photoURL || ''),
            level: resolveUserLevel(vd, 0),
            vipLabel: String(vd.vipLabel || ''),
            isModerator: modUids.has(vUid),
          };
        })
        .filter((v: any) => v.uid && !kickedUids.includes(v.uid));

      let cohostSession: any = null;
      if (live.cohostSessionId) {
        const sRef = db.collection('ppLivePkSessions').doc(String(live.cohostSessionId));
        const sSnap = await sRef.get();
        if (sSnap.exists) {
          let sd: any = { ...sSnap.data() };
          if (sd.status !== 'ended') {
            const endsAtMs = Number(sd.pkEndsAtMs || sd.pkEndsAt?.toMillis?.() || 0);
            if (sd.status === 'pk_active' && !sd.finalized && endsAtMs > 0 && Date.now() >= endsAtMs) {
              const finalized = await finalizePkMatchIfNeeded(db, sSnap.id).catch(() => null);
              if (finalized) sd = finalized;
            }
            cohostSession = enrichPkSessionPayload(sSnap.id, sd, Date.now());
          }
        }
      }

      const nowMs = Date.now();
      const mapInvite = (d: any) => {
        const data = d.data() || {};
        const createdMs = data.createdAt?.toMillis?.() || Number(data.createdAtMs || 0);
        return {
          id: d.id,
          ...data,
          createdAtMs: createdMs,
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() || null,
        };
      };
      const incomingInvites = (recvInvSnap.docs || [])
        .map(mapInvite)
        .filter((inv: any) => inv.status === 'pending' && nowMs - inv.createdAtMs < 5 * 60 * 1000)
        .sort((a: any, b: any) => b.createdAtMs - a.createdAtMs);
      const outgoingInvites = (sentInvSnap.docs || [])
        .map(mapInvite)
        .filter((inv: any) => inv.status === 'pending' && nowMs - inv.createdAtMs < 5 * 60 * 1000)
        .sort((a: any, b: any) => b.createdAtMs - a.createdAtMs);

      const recentLiveGifts = Array.isArray(live.recentGifts)
        ? live.recentGifts.filter((g: any) => g && g.id && nowMs - Number(g.createdAtMs || 0) < 60_000).slice(-12)
        : [];

      return json({
        status: live.status,
        cameraOn: live.cameraOn !== false,
        micOn: live.micOn !== false,
        viewers: viewersList.length,
        viewersList,
        moderatorUids: Array.from(modUids),
        kickedUids,
        callerBlocked: callerBlock || null,
        heartCount: Number(live.heartCount || 0),
        startedAt: live.startedAt?.toDate?.()?.toISOString?.() || null,
        effectiveChannel: String(live.cohostChannel || live.channel || ''),
        ownChannel: String(live.channel || ''),
        cohostSessionId: live.cohostSessionId || null,
        cohostSession,
        incomingInvite: incomingInvites[0] || null,
        outgoingInvite: outgoingInvites[0] || null,
        latestEntry,
        recentLevelUps,
        recentReactions,
        recentGifts: recentLiveGifts,
        music: live.music || null,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load live status.', 500); }
  }],
  'POST /api/live/music': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        liveId?: string;
        action?: 'play' | 'pause' | 'stop';
        sourceType?: 'catalog' | 'local' | 'rtc';
        rtcPublished?: boolean;
        track?: {
          id?: string;
          title?: string;
          artist?: string;
          artwork?: string;
          previewUrl?: string;
          fullUrl?: string;
          durationMs?: number;
          isFullSong?: boolean;
        };
      };
      if (!body.liveId) return error('Live broadcast ID is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'live') return error('Live broadcast is not active.', 404);
      const live = snap.data()!;
      if (String(live.ownerUid || '') !== user.uid) {
        return error('Only the live host can control broadcast music.', 403);
      }
      if (body.action === 'stop') {
        await ref.update({ music: null, updatedAt: new Date() });
        return json({ music: null });
      }
      const prevMusic = live.music || null;
      const sourceType = body.sourceType === 'local' || body.sourceType === 'rtc' ? body.sourceType : 'catalog';
      const rawUrl = String(body.track?.fullUrl || body.track?.previewUrl || prevMusic?.fullUrl || prevMusic?.previewUrl || '').trim();
      if (sourceType === 'catalog' && !rawUrl.startsWith('https://')) {
        return error('Choose a valid full song track.', 400);
      }
      const nowMs = Date.now();
      const musicState = {
        id: String(body.track?.id || prevMusic?.id || randomUUID()),
        title: String(body.track?.title || prevMusic?.title || 'Live Music').slice(0, 120),
        artist: String(body.track?.artist || prevMusic?.artist || live.hostName || 'Host').slice(0, 100),
        artwork: String(body.track?.artwork || prevMusic?.artwork || '').slice(0, 400),
        previewUrl: sourceType === 'catalog' ? rawUrl.slice(0, 600) : '',
        fullUrl: sourceType === 'catalog' ? rawUrl.slice(0, 600) : '',
        durationMs: Math.max(0, Number(body.track?.durationMs ?? prevMusic?.durationMs ?? 0)),
        isFullSong: body.track?.isFullSong ?? prevMusic?.isFullSong ?? true,
        sourceType,
        rtcPublished: Boolean(body.rtcPublished),
        playing: body.action !== 'pause',
        version: Number(prevMusic?.version || 0) + 1,
        controllerUid: user.uid,
        controllerName: String(live.hostName || user.name || 'Host'),
        startedAt: nowMs,
        updatedAt: nowMs,
      };
      await ref.update({ music: musicState, updatedAt: new Date() });
      return json({ music: musicState });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update live music.', 500); }
  }],
  'POST /api/live/cohost/candidates': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      const myLiveId = String(body.liveId || '').trim();
      const { db } = await services();
      const [liveSnap, sentInvSnap] = await Promise.all([
        db.collection('ppLiveStreams').where('status', '==', 'live').limit(60).get(),
        myLiveId
          ? db.collection('ppLiveCohostInvites').where('fromLiveId', '==', myLiveId).limit(30).get().catch(() => ({ docs: [] as any[] }))
          : Promise.resolve({ docs: [] as any[] }),
      ]);
      const pendingByTarget = new Map<string, string>();
      const nowMs = Date.now();
      for (const d of sentInvSnap.docs || []) {
        const inv = d.data() || {};
        const createdMs = inv.createdAt?.toMillis?.() || Number(inv.createdAtMs || 0);
        if (inv.status === 'pending' && nowMs - createdMs < 5 * 60 * 1000 && inv.toLiveId) {
          pendingByTarget.set(String(inv.toLiveId), d.id);
        }
      }
      // Strictly SOLO live hosts only: exclude self and anyone already in a 1v1 co-host / PK session
      const rawSolo = liveSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) }))
        .filter((l) => l.status === 'live' && l.ownerUid !== user.uid && !l.cohostSessionId);
      const ownerUids = [...new Set(rawSolo.map((l) => String(l.ownerUid || '')).filter(Boolean))];
      const userMap = new Map<string, any>();
      if (ownerUids.length) {
        const uSnaps = await db.getAll(...ownerUids.map((uid) => db.collection('ppUsers').doc(uid)));
        uSnaps.forEach((s) => { if (s.exists) userMap.set(s.id, s.data() || {}); });
      }
      const candidates = rawSolo.map((l) => {
        const u = userMap.get(String(l.ownerUid || '')) || {};
        return {
          liveId: l.id,
          uid: String(l.ownerUid || ''),
          displayName: String(u.displayName || l.hostName || l.host?.displayName || 'Pardais Host'),
          photoURL: String(u.photoURL || l.host?.photoURL || ''),
          level: resolveUserLevel(u, Number(l.host?.level ?? 0)),
          vipLabel: String(u.vipLabel || l.host?.vipLabel || ''),
          publicId: String(u.publicId || u.uniqueId || u.username || l.host?.publicId || ''),
          title: String(l.title || 'Solo Live'),
          viewers: Number(l.viewers || 0),
          invited: pendingByTarget.has(l.id),
          inviteId: pendingByTarget.get(l.id) || null,
        };
      });
      return json({ candidates });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load solo live hosts.', 500); }
  }],
  'POST /api/live/cohost/invite': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; targetLiveId?: string };
      const fromLiveId = String(body.liveId || '').trim();
      const toLiveId = String(body.targetLiveId || '').trim();
      if (!fromLiveId || !toLiveId || fromLiveId === toLiveId) return error('Select a valid solo host to invite.', 400);
      const { db } = await services();
      const [fromSnap, toSnap] = await Promise.all([
        db.collection('ppLiveStreams').doc(fromLiveId).get(),
        db.collection('ppLiveStreams').doc(toLiveId).get(),
      ]);
      if (!fromSnap.exists || fromSnap.data()?.status !== 'live' || fromSnap.data()?.ownerUid !== user.uid) {
        return error('Your solo live must be active to send a 1v1 invite.', 400);
      }
      if (fromSnap.data()?.cohostSessionId) return error('You are already connected in a 1v1 session.', 400);
      if (!toSnap.exists || toSnap.data()?.status !== 'live') return error('Selected host is no longer live.', 404);
      if (toSnap.data()?.cohostSessionId) return error('Selected host is already in a 1v1 or PK match.', 400);

      const existingSnap = await db.collection('ppLiveCohostInvites').where('fromLiveId', '==', fromLiveId).limit(20).get();
      const nowMs = Date.now();
      const duplicate = existingSnap.docs.find((d) => {
        const inv = d.data() || {};
        const createdMs = inv.createdAt?.toMillis?.() || Number(inv.createdAtMs || 0);
        return inv.toLiveId === toLiveId && inv.status === 'pending' && nowMs - createdMs < 5 * 60 * 1000;
      });
      if (duplicate) {
        return json({ invite: { id: duplicate.id, ...duplicate.data() }, alreadySent: true });
      }

      const [fromUserSnap, toUserSnap] = await Promise.all([
        db.collection('ppUsers').doc(String(fromSnap.data()!.ownerUid)).get(),
        db.collection('ppUsers').doc(String(toSnap.data()!.ownerUid)).get(),
      ]);
      const fu = fromUserSnap.data() || {};
      const tu = toUserSnap.data() || {};
      const now = new Date();
      const inviteDoc = {
        fromLiveId,
        fromUid: String(fromSnap.data()!.ownerUid),
        fromHost: {
          uid: String(fromSnap.data()!.ownerUid),
          displayName: String(fu.displayName || fromSnap.data()!.hostName || 'Host'),
          photoURL: String(fu.photoURL || fromSnap.data()!.host?.photoURL || ''),
          level: resolveUserLevel(fu, Number(fromSnap.data()!.host?.level ?? 0)),
          publicId: String(fu.publicId || fu.uniqueId || fu.username || ''),
        },
        toLiveId,
        toUid: String(toSnap.data()!.ownerUid),
        toHost: {
          uid: String(toSnap.data()!.ownerUid),
          displayName: String(tu.displayName || toSnap.data()!.hostName || 'Host'),
          photoURL: String(tu.photoURL || toSnap.data()!.host?.photoURL || ''),
          level: resolveUserLevel(tu, Number(toSnap.data()!.host?.level ?? 0)),
          publicId: String(tu.publicId || tu.uniqueId || tu.username || ''),
        },
        status: 'pending',
        createdAt: now,
        createdAtMs: now.getTime(),
        updatedAt: now,
      };
      const invRef = await db.collection('ppLiveCohostInvites').add(inviteDoc);
      void dispatchNotification(db, {
        uid: inviteDoc.toUid,
        category: 'liveAndParty',
        type: 'Live On',
        title: `1v1 PK Invite from ${inviteDoc.fromHost.displayName}`,
        body: `${inviteDoc.fromHost.displayName} invited you to join a 1 vs 1 Live PK battle!`,
        actorUid: inviteDoc.fromUid,
        actorName: inviteDoc.fromHost.displayName,
        actorPhoto: inviteDoc.fromHost.photoURL,
        actionType: 'live',
        actionTarget: inviteDoc.fromLiveId,
        relatedId: invRef.id,
      });
      return json({ invite: { id: invRef.id, ...inviteDoc } });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send 1v1 invite.', 500); }
  }],
  'POST /api/live/cohost/cancel': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { inviteId?: string };
      if (!body.inviteId) return error('Invite ID is required.', 400);
      const { db } = await services();
      const invRef = db.collection('ppLiveCohostInvites').doc(body.inviteId);
      const snap = await invRef.get();
      if (!snap.exists || snap.data()?.fromUid !== user.uid) return error('Invite not found.', 404);
      await invRef.update({ status: 'cancelled', updatedAt: new Date() });
      return json({ cancelled: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not cancel invite.', 500); }
  }],
  'POST /api/live/cohost/respond': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { inviteId?: string; decision?: 'accept' | 'decline' };
      const inviteId = String(body.inviteId || '').trim();
      const decision = body.decision === 'accept' ? 'accept' : 'decline';
      if (!inviteId) return error('Invite ID is required.', 400);
      const { db } = await services();
      const invRef = db.collection('ppLiveCohostInvites').doc(inviteId);
      const invSnap = await invRef.get();
      if (!invSnap.exists) return error('Invite not found.', 404);
      const inv = invSnap.data()!;
      if (inv.toUid !== user.uid) return error('Only the invited host can respond.', 403);
      if (inv.status !== 'pending') return error('This invite is no longer active.', 400);
      const now = new Date();
      if (decision === 'decline') {
        await invRef.update({ status: 'declined', updatedAt: now });
        return json({ status: 'declined' });
      }

      const fromLiveRef = db.collection('ppLiveStreams').doc(String(inv.fromLiveId));
      const toLiveRef = db.collection('ppLiveStreams').doc(String(inv.toLiveId));
      const [fromUserSnap, toUserSnap, fromStatsSnap, toStatsSnap, pkCfg] = await Promise.all([
        db.collection('ppUsers').doc(String(inv.fromUid)).get(),
        db.collection('ppUsers').doc(String(inv.toUid)).get(),
        db.collection('ppPkStats').doc(String(inv.fromUid)).get(),
        db.collection('ppPkStats').doc(String(inv.toUid)).get(),
        getPkConfig(db),
      ]);
      const fu = fromUserSnap.data() || {};
      const tu = toUserSnap.data() || {};
      const fStats = fromStatsSnap.exists ? fromStatsSnap.data() || {} : {};
      const tStats = toStatsSnap.exists ? toStatsSnap.data() || {} : {};

      const sessionResult = await db.runTransaction(async (tx) => {
        const [fSnap, tSnap, freshInv] = await Promise.all([tx.get(fromLiveRef), tx.get(toLiveRef), tx.get(invRef)]);
        if (!freshInv.exists || freshInv.data()?.status !== 'pending') throw new Error('Invite expired or cancelled.');
        if (!fSnap.exists || fSnap.data()?.status !== 'live') throw new Error('Inviting host is no longer live.');
        if (!tSnap.exists || tSnap.data()?.status !== 'live') throw new Error('Your live must be active to join 1v1.');
        const fLive = fSnap.data()!;
        const tLive = tSnap.data()!;
        if (fLive.cohostSessionId) throw new Error('Inviting host is already in a 1v1 session.');
        if (tLive.cohostSessionId) throw new Error('You are already in a 1v1 session.');

        const sharedChannel = String(fLive.channel);
        const leftAgoraUid = Number(fLive.agoraUid || makeUid(String(fLive.ownerUid)));
        const rightAgoraUid = Number(tLive.agoraUid || makeUid(String(tLive.ownerUid)));
        const sessionRef = db.collection('ppLivePkSessions').doc();
        const sessionDoc = {
          channel: sharedChannel,
          status: 'cohost',
          matchId: null,
          leftLiveId: fSnap.id,
          leftUid: String(fLive.ownerUid),
          leftAgoraUid,
          leftHost: {
            uid: String(fLive.ownerUid),
            displayName: String(fu.displayName || fLive.hostName || fLive.host?.displayName || 'Host A'),
            photoURL: String(fu.photoURL || fLive.host?.photoURL || ''),
            level: resolveUserLevel(fu, Number(fLive.host?.level ?? 0)),
            publicId: String(fu.publicId || fu.uniqueId || fu.username || ''),
            cameraOn: fLive.cameraOn !== false,
            micOn: fLive.micOn !== false,
            winStreak: Number(fStats.currentStreak ?? fu.pkCurrentStreak ?? 0),
          },
          rightLiveId: tSnap.id,
          rightUid: String(tLive.ownerUid),
          rightAgoraUid,
          rightHost: {
            uid: String(tLive.ownerUid),
            displayName: String(tu.displayName || tLive.hostName || tLive.host?.displayName || 'Host B'),
            photoURL: String(tu.photoURL || tLive.host?.photoURL || ''),
            level: resolveUserLevel(tu, Number(tLive.host?.level ?? 0)),
            publicId: String(tu.publicId || tu.uniqueId || tu.username || ''),
            cameraOn: tLive.cameraOn !== false,
            micOn: tLive.micOn !== false,
            winStreak: Number(tStats.currentStreak ?? tu.pkCurrentStreak ?? 0),
          },
          pkRequestedByUid: null,
          pkRequestedByName: null,
          pkRequestedAt: null,
          pkStartedAt: null,
          pkStartedAtMs: 0,
          pkEndsAt: null,
          pkEndsAtMs: 0,
          pkDurationSec: pkCfg.matchDurationSec,
          configSnapshot: pkCfg,
          leftScore: 0,
          rightScore: 0,
          leftBaseScore: 0,
          rightBaseScore: 0,
          leftGiftCoins: 0,
          rightGiftCoins: 0,
          leftGiftScore: 0,
          rightGiftScore: 0,
          leftDoubleTapEvents: 0,
          rightDoubleTapEvents: 0,
          leftDoubleTapScore: 0,
          rightDoubleTapScore: 0,
          leftFloatingHearts: 0,
          rightFloatingHearts: 0,
          leftBonus3xScore: 0,
          rightBonus3xScore: 0,
          leftBooster: null,
          rightBooster: null,
          leftTopGifters: [],
          rightTopGifters: [],
          gifterMatchCoins: {},
          gifterMilestoneAwardedUids: [],
          latestGift: null,
          winnerSide: null,
          finalized: false,
          hostWinBoosterAwarded: false,
          leftMutedRight: false,
          rightMutedLeft: false,
          createdAt: now,
          updatedAt: now,
        };
        tx.set(sessionRef, sessionDoc);
        tx.update(fromLiveRef, {
          cohostSessionId: sessionRef.id,
          cohostChannel: sharedChannel,
          cohostRole: 'left',
          cohostPartnerLiveId: tSnap.id,
          updatedAt: now,
        });
        tx.update(toLiveRef, {
          cohostSessionId: sessionRef.id,
          cohostChannel: sharedChannel,
          cohostRole: 'right',
          cohostPartnerLiveId: fSnap.id,
          updatedAt: now,
        });
        tx.update(invRef, { status: 'accepted', sessionId: sessionRef.id, updatedAt: now });
        return { sessionId: sessionRef.id, session: { id: sessionRef.id, ...sessionDoc }, sharedChannel, rightAgoraUid };
      });

      const rtc = await agoraCredentials(sessionResult.sharedChannel, sessionResult.rightAgoraUid, 'publisher');
      return json({ status: 'accepted', session: sessionResult.session, rtc });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not respond to invite.', 400); }
  }],
  'POST /api/live/cohost/leave': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      if (!body.liveId) return error('Live ID is required.', 400);
      const { db } = await services();
      const liveRef = db.collection('ppLiveStreams').doc(body.liveId);
      const liveSnap = await liveRef.get();
      if (!liveSnap.exists || liveSnap.data()?.ownerUid !== user.uid) return error('Live not found.', 404);
      const live = liveSnap.data()!;
      const now = new Date();
      if (live.cohostSessionId) {
        const sRef = db.collection('ppLivePkSessions').doc(String(live.cohostSessionId));
        const sSnap = await sRef.get();
        if (sSnap.exists) {
          const sd = sSnap.data()!;
          await cancelActivePkMatchIfNeeded(db, sSnap.id, sd, 'host_left_cohost');
          await sRef.update({ status: 'ended', endedAt: now, updatedAt: now }).catch(() => undefined);
          const ids = [sd.leftLiveId, sd.rightLiveId].filter(Boolean);
          for (const id of ids) {
            await db.collection('ppLiveStreams').doc(String(id)).update({
              cohostSessionId: null,
              cohostChannel: null,
              cohostRole: null,
              cohostPartnerLiveId: null,
              updatedAt: now,
            }).catch(() => undefined);
          }
        }
      } else {
        await liveRef.update({ cohostSessionId: null, cohostChannel: null, cohostRole: null, cohostPartnerLiveId: null, updatedAt: now }).catch(() => undefined);
      }
      const ownChannel = String(live.channel);
      const rtc = await agoraCredentials(ownChannel, Number(live.agoraUid || makeUid(user.uid)), 'publisher');
      return json({ left: true, rtc, ownChannel });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not leave 1v1 session.', 500); }
  }],
  'POST /api/live/pk/request': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      if (!body.liveId) return error('Live ID is required.', 400);
      const { db } = await services();
      const liveSnap = await db.collection('ppLiveStreams').doc(body.liveId).get();
      if (!liveSnap.exists || liveSnap.data()?.ownerUid !== user.uid || liveSnap.data()?.status !== 'live') {
        return error('Active host session not found.', 404);
      }
      const sessionId = String(liveSnap.data()?.cohostSessionId || '');
      if (!sessionId) return error('Connect with another host in 1 vs 1 before starting PK.', 400);
      const sRef = db.collection('ppLivePkSessions').doc(sessionId);
      const sSnap = await sRef.get();
      if (!sSnap.exists || sSnap.data()?.status === 'ended') return error('1 vs 1 session is no longer active.', 404);
      const sd = sSnap.data()!;
      if (sd.leftUid !== user.uid && sd.rightUid !== user.uid) return error('Only 1 vs 1 hosts can request PK.', 403);
      if (sd.status === 'pk_active') return error('A 1 vs 1 PK match is already live.', 400);
      const requesterName = sd.leftUid === user.uid ? sd.leftHost?.displayName : sd.rightHost?.displayName;
      const now = new Date();
      await sRef.update({
        status: 'pk_pending',
        pkRequestedByUid: user.uid,
        pkRequestedByName: String(requesterName || user.name || 'Host'),
        pkRequestedAt: now,
        winnerSide: null,
        updatedAt: now,
      });
      const updated = (await sRef.get()).data()!;
      return json({
        session: {
          id: sRef.id,
          ...updated,
          pkStartedAt: updated.pkStartedAt?.toDate?.()?.toISOString?.() || null,
          pkEndsAt: updated.pkEndsAt?.toDate?.()?.toISOString?.() || null,
          pkRequestedAt: updated.pkRequestedAt?.toDate?.()?.toISOString?.() || null,
          serverNowMs: Date.now(),
        },
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send PK request.', 500); }
  }],
  'POST /api/live/pk/respond': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { sessionId?: string; decision?: 'accept' | 'decline' | 'cancel' };
      const sessionId = String(body.sessionId || '').trim();
      const decision = body.decision;
      if (!sessionId || !decision) return error('Session and decision are required.', 400);
      const { db } = await services();
      const sRef = db.collection('ppLivePkSessions').doc(sessionId);
      const sSnap = await sRef.get();
      if (!sSnap.exists || sSnap.data()?.status === 'ended') return error('1 vs 1 session not found.', 404);
      const sd = sSnap.data()!;
      if (sd.leftUid !== user.uid && sd.rightUid !== user.uid) return error('Unauthorized host.', 403);
      const now = new Date();
      if (decision === 'cancel') {
        if (sd.pkRequestedByUid && sd.pkRequestedByUid !== user.uid) return error('Only the requester can cancel.', 403);
        await sRef.update({ status: 'cohost', pkRequestedByUid: null, pkRequestedByName: null, pkRequestedAt: null, updatedAt: now });
      } else if (decision === 'decline') {
        if (sd.pkRequestedByUid === user.uid) return error('Use cancel to withdraw your own request.', 400);
        await sRef.update({ status: 'cohost', pkRequestedByUid: null, pkRequestedByName: null, pkRequestedAt: null, updatedAt: now });
      } else if (decision === 'accept') {
        if (sd.status !== 'pk_pending') return error('No pending PK request to accept.', 400);
        if (sd.pkRequestedByUid === user.uid) return error('Waiting for your opponent to accept.', 400);
        const pkCfg = await getPkConfig(db);
        const [leftStatsSnap, rightStatsSnap] = await Promise.all([
          db.collection('ppPkStats').doc(String(sd.leftUid || '')).get(),
          db.collection('ppPkStats').doc(String(sd.rightUid || '')).get(),
        ]);
        const leftStreak = Number(leftStatsSnap.exists ? leftStatsSnap.data()?.currentStreak || 0 : 0);
        const rightStreak = Number(rightStatsSnap.exists ? rightStatsSnap.data()?.currentStreak || 0 : 0);
        const durationSec = pkCfg.matchDurationSec;
        const pkStartedAtMs = now.getTime();
        const pkEndsAtMs = pkStartedAtMs + durationSec * 1000;
        const matchId = `pk_${randomUUID().replace(/-/g, '').slice(0, 14)}`;

        const matchStartFields = {
          matchId,
          status: 'pk_active',
          pkStartedAt: now,
          pkStartedAtMs,
          pkEndsAt: new Date(pkEndsAtMs),
          pkEndsAtMs,
          pkDurationSec: durationSec,
          configSnapshot: pkCfg,
          leftScore: 0,
          rightScore: 0,
          leftBaseScore: 0,
          rightBaseScore: 0,
          leftGiftCoins: 0,
          rightGiftCoins: 0,
          leftGiftScore: 0,
          rightGiftScore: 0,
          leftDoubleTapEvents: 0,
          rightDoubleTapEvents: 0,
          leftDoubleTapScore: 0,
          rightDoubleTapScore: 0,
          leftFloatingHearts: 0,
          rightFloatingHearts: 0,
          leftBonus3xScore: 0,
          rightBonus3xScore: 0,
          leftBooster: null,
          rightBooster: null,
          leftTopGifters: [],
          rightTopGifters: [],
          gifterMatchCoins: {},
          gifterMilestoneAwardedUids: [],
          latestGift: null,
          winnerSide: null,
          winnerUid: null,
          loserUid: null,
          finalized: false,
          hostWinBoosterAwarded: false,
          'leftHost.winStreak': leftStreak,
          'rightHost.winStreak': rightStreak,
          updatedAt: now,
        };
        await sRef.update(matchStartFields);
        await db.collection('ppPkMatches').doc(matchId).set({
          matchId,
          sessionId: sRef.id,
          channel: sd.channel || '',
          leftLiveId: sd.leftLiveId || '',
          rightLiveId: sd.rightLiveId || '',
          leftUid: String(sd.leftUid || ''),
          rightUid: String(sd.rightUid || ''),
          leftHost: { ...(sd.leftHost || {}), winStreak: leftStreak },
          rightHost: { ...(sd.rightHost || {}), winStreak: rightStreak },
          status: 'pk_active',
          pkStartedAt: now,
          pkStartedAtMs,
          pkEndsAt: new Date(pkEndsAtMs),
          pkEndsAtMs,
          pkDurationSec: durationSec,
          configSnapshot: pkCfg,
          leftScore: 0,
          rightScore: 0,
          leftBaseScore: 0,
          rightBaseScore: 0,
          leftGiftCoins: 0,
          rightGiftCoins: 0,
          leftGiftScore: 0,
          rightGiftScore: 0,
          leftDoubleTapEvents: 0,
          rightDoubleTapEvents: 0,
          leftDoubleTapScore: 0,
          rightDoubleTapScore: 0,
          leftFloatingHearts: 0,
          rightFloatingHearts: 0,
          leftBonus3xScore: 0,
          rightBonus3xScore: 0,
          leftBooster: null,
          rightBooster: null,
          gifterMatchCoins: {},
          gifterMilestoneAwardedUids: [],
          winnerSide: null,
          winnerUid: null,
          finalized: false,
          hostWinBoosterAwarded: false,
          createdAt: now,
          createdAtMs: pkStartedAtMs,
          updatedAt: now,
        });
      }
      const updated = (await sRef.get()).data()!;
      return json({ session: enrichPkSessionPayload(sRef.id, updated, Date.now()) });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update PK request.', 400); }
  }],
  'POST /api/live/pk/end': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { sessionId?: string };
      if (!body.sessionId) return error('Session ID is required.', 400);
      const { db } = await services();
      const sRef = db.collection('ppLivePkSessions').doc(body.sessionId);
      const sSnap = await sRef.get();
      if (!sSnap.exists) return error('Session not found.', 404);
      const sd = sSnap.data()!;
      if (sd.leftUid !== user.uid && sd.rightUid !== user.uid) return error('Unauthorized host.', 403);
      if (sd.status === 'pk_active' && !sd.finalized) {
        await cancelActivePkMatchIfNeeded(db, sRef.id, sd, 'host_ended_pk_early');
      }
      await sRef.update({
        status: 'cohost',
        pkRequestedByUid: null,
        pkRequestedByName: null,
        pkRequestedAt: null,
        leftBooster: null,
        rightBooster: null,
        updatedAt: new Date(),
      });
      return json({ returnedToCohost: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not reset PK state.', 500); }
  }],
  'POST /api/live/pk/mute-opponent': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { sessionId?: string; muted?: boolean };
      const sessionId = String(body.sessionId || '').trim();
      if (!sessionId || typeof body.muted !== 'boolean') {
        return error('PK session ID and mute state are required.', 400);
      }
      const { db } = await services();
      const sRef = db.collection('ppLivePkSessions').doc(sessionId);
      const sSnap = await sRef.get();
      if (!sSnap.exists || sSnap.data()?.status === 'ended') {
        return error('1 vs 1 session not found.', 404);
      }
      const sd = sSnap.data()!;
      const isLeft = String(sd.leftUid || '') === user.uid;
      const isRight = String(sd.rightUid || '') === user.uid;
      if (!isLeft && !isRight) {
        return error('Only 1 vs 1 hosts can mute their opponent.', 403);
      }
      const field = isLeft ? 'leftMutedRight' : 'rightMutedLeft';
      const now = new Date();
      await sRef.update({ [field]: body.muted, updatedAt: now });
      const nextData = { ...sd, [field]: body.muted };
      return json({
        muted: body.muted,
        field,
        session: enrichPkSessionPayload(sRef.id, nextData, Date.now()),
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update opponent mute.', 500); }
  }],
  'POST /api/live/pk/double-tap': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        sessionId?: string;
        side?: PkSide;
        eventsCount?: number;
        heartsAdded?: number;
        idempotencyKey?: string;
      };
      const sessionId = String(body.sessionId || '').trim();
      const side: PkSide | null = body.side === 'left' ? 'left' : body.side === 'right' ? 'right' : null;
      if (!sessionId || !side) return error('PK session and target side (left or right) are required.', 400);

      const requestedEvents = Math.max(1, Math.min(5, Math.floor(Number(body.eventsCount ?? 1))));
      const heartsAdded = Math.max(requestedEvents, Math.min(50000, Math.floor(Number(body.heartsAdded ?? requestedEvents))));
      const idempotencyKey = sanitizeIdempotencyKey(body.idempotencyKey);
      const now = new Date();
      const nowMs = now.getTime();

      const rate = checkAndRecordDoubleTapRateLimit(user.uid, sessionId, requestedEvents, nowMs);
      if (rate.acceptedEvents <= 0) {
        return json({
          accepted: false,
          rateLimited: true,
          validEvents: 0,
          baseScoreAdded: 0,
          scoreAdded: 0,
          effectiveMultiplier: 1,
        });
      }

      const { db } = await services();
      const sRef = db.collection('ppLivePkSessions').doc(sessionId);
      const idempRef = idempotencyKey ? db.collection('ppWalletIdempotency').doc(`pk_dt_${user.uid}_${idempotencyKey}`) : null;

      const outcome = await db.runTransaction(async (tx) => {
        if (idempRef) {
          const prev = await tx.get(idempRef);
          if (prev.exists) return prev.data()!.response;
        }
        const sSnap = await tx.get(sRef);
        if (!sSnap.exists) throw new Error('PK session not found.');
        const sd = sSnap.data()!;
        const cfg = normalizePkConfig(sd.configSnapshot || DEFAULT_PK_CONFIG);
        const pkStartedAtMs = Number(sd.pkStartedAtMs || sd.pkStartedAt?.toMillis?.() || 0);
        const pkEndsAtMs = Number(sd.pkEndsAtMs || sd.pkEndsAt?.toMillis?.() || 0);
        const multRes = resolveSideMultiplier({
          nowMs,
          pkStartedAtMs,
          pkEndsAtMs,
          status: String(sd.status || ''),
          side,
          leftBooster: (sd.leftBooster || null) as PkActiveBoosterState | null,
          rightBooster: (sd.rightBooster || null) as PkActiveBoosterState | null,
          config: cfg,
        });
        if (!multRes.acceptingScore) {
          throw new Error('PK match is not accepting Double Tap scores right now.');
        }

        const dtCalc = calculateDoubleTapScore(rate.acceptedEvents, multRes.effectiveMultiplier, cfg);
        const scoreKey = side === 'left' ? 'leftScore' : 'rightScore';
        const baseScoreKey = side === 'left' ? 'leftBaseScore' : 'rightBaseScore';
        const dtEventsKey = side === 'left' ? 'leftDoubleTapEvents' : 'rightDoubleTapEvents';
        const dtScoreKey = side === 'left' ? 'leftDoubleTapScore' : 'rightDoubleTapScore';
        const heartsKey = side === 'left' ? 'leftFloatingHearts' : 'rightFloatingHearts';
        const bonus3xKey = side === 'left' ? 'leftBonus3xScore' : 'rightBonus3xScore';

        const nextSideScore = Math.max(0, Math.floor(Number(sd[scoreKey] || 0))) + dtCalc.multipliedScore;
        const nextBaseScore = Math.max(0, Math.floor(Number(sd[baseScoreKey] || 0))) + dtCalc.baseScore;
        const nextDtEvents = Math.max(0, Math.floor(Number(sd[dtEventsKey] || 0))) + dtCalc.validEvents;
        const nextDtScore = Math.max(0, Math.floor(Number(sd[dtScoreKey] || 0))) + dtCalc.multipliedScore;
        const nextHearts = Math.max(0, Math.floor(Number(sd[heartsKey] || 0))) + heartsAdded;
        const nextBonus3x = Math.max(0, Math.floor(Number(sd[bonus3xKey] || 0))) + dtCalc.bonus3xScore;

        const patch: Record<string, any> = {
          [scoreKey]: nextSideScore,
          [baseScoreKey]: nextBaseScore,
          [dtEventsKey]: nextDtEvents,
          [dtScoreKey]: nextDtScore,
          [heartsKey]: nextHearts,
          [bonus3xKey]: nextBonus3x,
          updatedAt: now,
        };
        tx.update(sRef, patch);

        const matchId = String(sd.matchId || '');
        if (matchId) {
          const matchRef = db.collection('ppPkMatches').doc(matchId);
          tx.set(matchRef, patch, { merge: true });
          tx.set(matchRef.collection('scoreEvents').doc(), {
            type: 'double_tap',
            uid: user.uid,
            side,
            validEvents: dtCalc.validEvents,
            floatingHeartsAdded: heartsAdded,
            baseScore: dtCalc.baseScore,
            effectiveMultiplier: multRes.effectiveMultiplier,
            multiplierSources: multRes.sources,
            multipliedScore: dtCalc.multipliedScore,
            bonus3xScore: dtCalc.bonus3xScore,
            actualCoinsSpent: 0,
            createdAt: now,
            createdAtMs: nowMs,
          });
        }

        const resp = {
          accepted: true,
          rateLimited: rate.rateLimited,
          side,
          validEvents: dtCalc.validEvents,
          heartsAdded,
          baseScoreAdded: dtCalc.baseScore,
          scoreAdded: dtCalc.multipliedScore,
          bonus3xScore: dtCalc.bonus3xScore,
          effectiveMultiplier: multRes.effectiveMultiplier,
          leftScore: side === 'left' ? nextSideScore : Number(sd.leftScore || 0),
          rightScore: side === 'right' ? nextSideScore : Number(sd.rightScore || 0),
          leftFloatingHearts: side === 'left' ? nextHearts : Number(sd.leftFloatingHearts || 0),
          rightFloatingHearts: side === 'right' ? nextHearts : Number(sd.rightFloatingHearts || 0),
        };
        if (idempRef) {
          tx.set(idempRef, { uid: user.uid, createdAt: now, response: resp });
        }
        return resp;
      });

      return json(outcome);
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not record Double Tap score.', 400); }
  }],
  'POST /api/live/pk/boosters/inventory': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const [invSnap, statsSnap, historySnap, cfg] = await Promise.all([
        db.collection('ppPkBoosterInventory').doc(user.uid).get(),
        db.collection('ppPkStats').doc(user.uid).get(),
        db.collection('ppPkMatchHistory').where('uid', '==', user.uid).limit(30).get().catch(() => ({ docs: [] as any[] })),
        getPkConfig(db),
      ]);
      const inv = invSnap.exists ? invSnap.data() || {} : {};
      const statsData = statsSnap.exists ? statsSnap.data() || {} : DEFAULT_PK_STATS;
      const matchHistory = (historySnap.docs || [])
        .map((d: any) => {
          const h = d.data() || {};
          return {
            id: d.id,
            ...h,
            createdAt: h.createdAt?.toDate?.()?.toISOString?.() || null,
            createdAtMs: Number(h.createdAtMs || h.createdAt?.toMillis?.() || 0),
          };
        })
        .sort((a: any, b: any) => b.createdAtMs - a.createdAtMs)
        .slice(0, 20);

      return json({
        hostWinBoosters: Math.max(0, Math.floor(Number(inv.hostWinBoosters || 0))),
        gifterMilestoneBoosters: Math.max(0, Math.floor(Number(inv.gifterMilestoneBoosters || 0))),
        totalHostWinBoostersEarned: Math.max(0, Math.floor(Number(inv.totalHostWinBoostersEarned || 0))),
        totalGifterBoostersEarned: Math.max(0, Math.floor(Number(inv.totalGifterBoostersEarned || 0))),
        history: Array.isArray(inv.history) ? inv.history.slice(0, 30) : [],
        stats: {
          currentStreak: Math.max(0, Math.floor(Number(statsData.currentStreak || 0))),
          highestStreak: Math.max(0, Math.floor(Number(statsData.highestStreak || 0))),
          totalWins: Math.max(0, Math.floor(Number(statsData.totalWins || 0))),
          totalLosses: Math.max(0, Math.floor(Number(statsData.totalLosses || 0))),
          totalDraws: Math.max(0, Math.floor(Number(statsData.totalDraws || 0))),
          totalMatches: Math.max(0, Math.floor(Number(statsData.totalMatches || 0))),
        },
        matchHistory,
        config: cfg,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load PK boosters.', 500); }
  }],
  'POST /api/live/pk/boosters/activate': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        sessionId?: string;
        boosterType?: 'host_win' | 'gifter_milestone';
        targetSide?: PkSide;
        idempotencyKey?: string;
      };
      const sessionId = String(body.sessionId || '').trim();
      const boosterType = body.boosterType === 'host_win' ? 'host_win' : body.boosterType === 'gifter_milestone' ? 'gifter_milestone' : null;
      const targetSide: PkSide | null = body.targetSide === 'left' ? 'left' : body.targetSide === 'right' ? 'right' : null;
      if (!sessionId || !boosterType || !targetSide) {
        return error('Session ID, booster type, and target side are required.', 400);
      }
      const idempotencyKey = sanitizeIdempotencyKey(body.idempotencyKey);
      const { db } = await services();
      const sRef = db.collection('ppLivePkSessions').doc(sessionId);
      const invRef = db.collection('ppPkBoosterInventory').doc(user.uid);
      const userRef = db.collection('ppUsers').doc(user.uid);
      const idempRef = idempotencyKey ? db.collection('ppWalletIdempotency').doc(`pk_boost_${user.uid}_${idempotencyKey}`) : null;
      const now = new Date();
      const nowMs = now.getTime();

      const result = await db.runTransaction(async (tx) => {
        if (idempRef) {
          const prev = await tx.get(idempRef);
          if (prev.exists) return prev.data()!.response;
        }
        const [sSnap, invSnap, userSnap] = await Promise.all([tx.get(sRef), tx.get(invRef), tx.get(userRef)]);
        if (!sSnap.exists) throw new Error('PK session not found.');
        const sd = sSnap.data()!;
        const pkEndsAtMs = Number(sd.pkEndsAtMs || sd.pkEndsAt?.toMillis?.() || 0);
        if (sd.status !== 'pk_active' || sd.finalized || pkEndsAtMs <= nowMs) {
          throw new Error('Boosters can only be activated during an active 1 vs 1 PK match.');
        }

        if (boosterType === 'host_win') {
          const isLeftHost = String(sd.leftUid || '') === user.uid && targetSide === 'left';
          const isRightHost = String(sd.rightUid || '') === user.uid && targetSide === 'right';
          if (!isLeftHost && !isRightHost) {
            throw new Error('Host Win Boosters can only be activated by the competing host on their own side.');
          }
        }

        const inv = invSnap.exists ? invSnap.data() || {} : {};
        const hostCount = Math.max(0, Math.floor(Number(inv.hostWinBoosters || 0)));
        const gifterCount = Math.max(0, Math.floor(Number(inv.gifterMilestoneBoosters || 0)));
        if (boosterType === 'host_win' && hostCount < 1) {
          throw new Error('You have no Host Win Boosters available.');
        }
        if (boosterType === 'gifter_milestone' && gifterCount < 1) {
          throw new Error('You have no Gifter Milestone Boosters available.');
        }

        const cfg = normalizePkConfig(sd.configSnapshot || DEFAULT_PK_CONFIG);
        const endsAtMs = Math.min(pkEndsAtMs, nowMs + cfg.boosterDurationSec * 1000);
        const activatorName = String(userSnap.exists ? userSnap.data()?.displayName || user.name || 'Member' : user.name || 'Member');
        const targetHostName = targetSide === 'left' ? String(sd.leftHost?.displayName || 'Host A') : String(sd.rightHost?.displayName || 'Host B');
        const boosterState: PkActiveBoosterState = {
          active: true,
          type: boosterType,
          activatedByUid: user.uid,
          activatedByName: activatorName,
          startedAtMs: nowMs,
          endsAtMs,
        };

        const boosterKey = targetSide === 'left' ? 'leftBooster' : 'rightBooster';
        tx.update(sRef, { [boosterKey]: boosterState, updatedAt: now });

        const matchId = String(sd.matchId || '');
        if (matchId) {
          const matchRef = db.collection('ppPkMatches').doc(matchId);
          tx.set(matchRef, { [boosterKey]: boosterState, updatedAt: now }, { merge: true });
        }

        const nextHostCount = boosterType === 'host_win' ? hostCount - 1 : hostCount;
        const nextGifterCount = boosterType === 'gifter_milestone' ? gifterCount - 1 : gifterCount;
        const prevHist = Array.isArray(inv.history) ? inv.history : [];
        const histEntry = {
          id: `act_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
          boosterType,
          action: 'activated',
          matchId,
          sessionId,
          targetSide,
          targetHostName,
          durationSec: cfg.boosterDurationSec,
          detail: `Activated ${cfg.boosterDurationSec}s 3X Lightning Glove Booster for ${targetHostName}`,
          createdAtMs: nowMs,
        };

        tx.set(invRef, {
          uid: user.uid,
          displayName: activatorName,
          hostWinBoosters: nextHostCount,
          gifterMilestoneBoosters: nextGifterCount,
          history: [histEntry, ...prevHist].slice(0, 50),
          updatedAt: now,
        }, { merge: true });

        tx.set(db.collection('ppPkBoosterEvents').doc(), {
          uid: user.uid,
          displayName: activatorName,
          boosterType,
          action: 'activated',
          matchId,
          sessionId,
          targetSide,
          targetHostName,
          durationSec: cfg.boosterDurationSec,
          endsAtMs,
          createdAt: now,
          createdAtMs: nowMs,
        });

        const nextSession = { ...sd, [boosterKey]: boosterState };
        const resp = {
          activated: true,
          boosterType,
          targetSide,
          targetHostName,
          endsAtMs,
          durationSec: cfg.boosterDurationSec,
          session: enrichPkSessionPayload(sessionId, nextSession, nowMs),
          inventory: {
            hostWinBoosters: nextHostCount,
            gifterMilestoneBoosters: nextGifterCount,
          },
        };
        if (idempRef) {
          tx.set(idempRef, { uid: user.uid, createdAt: now, response: resp });
        }
        return resp;
      });

      return json(result);
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not activate PK booster.', 400); }
  }],
  'POST /api/live/pk/mvp': [async (ctx) => {
    try {
      await verifiedUser(ctx);
      const { db } = await services();
      const cutoffMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const snap = await db.collection('ppAppGiftLedger').orderBy('createdAt', 'desc').limit(300).get();
      const totals = new Map<string, { uid: string; name: string; totalCoins: number }>();
      for (const d of snap.docs) {
        const g = d.data() || {};
        const ts = g.createdAt?.toMillis?.() || 0;
        if (ts > 0 && ts < cutoffMs) continue;
        const uid = String(g.senderUid || '');
        if (!uid) continue;
        const coins = Math.max(0, Math.floor(Number(g.totalCoins ?? g.coins ?? 0)));
        const prev = totals.get(uid) || { uid, name: String(g.senderName || 'Member'), totalCoins: 0 };
        prev.totalCoins += coins;
        totals.set(uid, prev);
      }
      const top3 = [...totals.values()].sort((a, b) => b.totalCoins - a.totalCoins).slice(0, 3);
      const userMap = new Map<string, any>();
      if (top3.length) {
        const uSnaps = await db.getAll(...top3.map((x) => db.collection('ppUsers').doc(x.uid)));
        uSnaps.forEach((s) => { if (s.exists) userMap.set(s.id, s.data() || {}); });
      }
      const mvps = top3.map((x, idx) => {
        const u = userMap.get(x.uid) || {};
        return {
          rank: idx + 1,
          uid: x.uid,
          name: String(u.displayName || x.name || 'Member'),
          photoURL: String(u.photoURL || ''),
          level: resolveUserLevel(u, 0),
          totalCoins: x.totalCoins,
        };
      });
      return json({ mvps });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load PK MVP leaderboard.', 500); }
  }],
  'POST /api/live/heart': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      if (!body.liveId) return error('Live session ID is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId);
      const heartCount = await db.runTransaction(async tx => {
        const snap = await tx.get(ref);
        if (!snap.exists || snap.data()?.status !== 'live') throw new Error('This live has ended.');
        const next = Number(snap.data()?.heartCount || 0) + 1;
        tx.update(ref, { heartCount: next, lastHeartAt: new Date(), lastHeartBy: user.uid });
        return next;
      });
      return json({ sent: true, heartCount });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send heart.', 400); }
  }],
  'POST /api/live/reaction': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        liveId?: string;
        reactionType?: 'emoji' | 'sound';
        emoji?: string;
        emojiId?: string;
        emojiLabel?: string;
        emojiAnim?: string;
        soundId?: string;
      };
      const liveId = String(body.liveId || '').trim();
      const reactionType = body.reactionType === 'sound' ? 'sound' : 'emoji';
      if (!liveId) return error('Live session ID is required.', 400);
      const { db } = await services();
      const liveRef = db.collection('ppLiveStreams').doc(liveId);
      const [liveSnap, userSnap] = await Promise.all([
        liveRef.get(),
        db.collection('ppUsers').doc(user.uid).get(),
      ]);
      if (!liveSnap.exists || liveSnap.data()?.status !== 'live') {
        return error('This live broadcast is no longer active.', 404);
      }
      const live = liveSnap.data() || {};
      const profile = userSnap.data() || {};
      const now = new Date();
      const nowMs = now.getTime();

      let payload: Record<string, any> = {
        type: 'reaction',
        reactionType,
        uid: user.uid,
        name: String(profile.displayName || user.name || 'Member'),
        photoURL: String(profile.photoURL || ''),
        isHost: String(live.hostUid || live.ownerUid || '') === user.uid,
        createdAt: now,
        createdAtMs: nowMs,
      };

      if (reactionType === 'sound') {
        await ensureDefaultFunnySoundsSeeded(db);
        const soundId = String(body.soundId || '').trim();
        const soundSnap = soundId ? await db.collection('ppFunnySounds').doc(soundId).get() : null;
        if (!soundSnap?.exists) return error('Funny sound not found.', 404);
        const sound = normalizeFunnySoundDoc(soundSnap.id, soundSnap.data());
        if (!sound.active) return error('This sound is disabled.', 400);
        payload = {
          ...payload,
          soundId: sound.id,
          soundName: sound.name,
          emoji: sound.emoji,
          audioUrl: sound.audioUrl,
          synthPreset: sound.synthPreset,
          volume: sound.volume,
        };
      } else {
        const emoji = String(body.emoji || '😂').trim().slice(0, 12);
        payload = {
          ...payload,
          emoji,
          emojiId: String(body.emojiId || 'laugh').trim().slice(0, 32),
          emojiLabel: String(body.emojiLabel || '').trim().slice(0, 32),
          emojiAnim: String(body.emojiAnim || 'bounce').trim().slice(0, 24),
        };
      }

      const eventId = `rx_${nowMs}_${randomUUID().slice(0, 6)}`;
      const writes: Array<Promise<any>> = [
        liveRef.collection('roomEvents').doc(eventId).set(payload),
      ];
      // Mirror to opponent live stream during 1v1 PK / Co-Host so both hosts & all viewers share emojis & funny sounds!
      if (live.cohostSessionId) {
        const pkSnap = await db.collection('ppLivePkSessions').doc(String(live.cohostSessionId)).get().catch(() => null);
        const pk = pkSnap?.exists ? pkSnap.data() || {} : null;
        if (pk && pk.status !== 'ended') {
          const partnerLiveId =
            String(pk.leftLiveId || '') === liveId
              ? String(pk.rightLiveId || '')
              : String(pk.leftLiveId || '');
          if (partnerLiveId && partnerLiveId !== liveId) {
            writes.push(
              db.collection('ppLiveStreams').doc(partnerLiveId).collection('roomEvents').doc(eventId).set(payload).catch(() => undefined),
            );
          }
        }
      }
      await Promise.all(writes);
      return json({ ok: true, reaction: { id: eventId, ...payload, createdAt: now.toISOString() } });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not send live reaction.', 400);
    }
  }],
  'POST /api/live/comment': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; text?: string; replyTo?: { id?: string; name?: string; text?: string } | null };
      const text = String(body.text || '').trim().slice(0, 500);
      if (!body.liveId || !text) return error('Live and comment are required.', 400);
      const { db } = await services();
      const liveRef = db.collection('ppLiveStreams').doc(body.liveId);
      const live = await liveRef.get();
      if (!live.exists || live.data()?.status !== 'live') return error('This live has ended.', 404);
      const ownerUid = String(live.data()?.ownerUid || '');
      const [profileSnap, modUids] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        ownerUid ? getHostModeratorUidSet(db, ownerUid) : Promise.resolve(new Set<string>()),
      ]);
      const profile = profileSnap.data() || {};
      const vipLabel = String(profile.vipLabel || profile.vipLevel || '').trim();
      const ref = await liveRef.collection('comments').add({
        uid: user.uid,
        name: profile.displayName || user.name || 'Member',
        photoURL: profile.photoURL || '',
        level: resolveUserLevel(profile, 0),
        vipLabel,
        username: String(profile.username || ''),
        publicId: String(profile.publicId || ''),
        isHost: Boolean(ownerUid && ownerUid === user.uid),
        isModerator: Boolean(modUids.has(user.uid)),
        edited: false,
        text,
        replyTo: body.replyTo || null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return json({ created: true, id: ref.id });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send comment.', 500); }
  }],
  'POST /api/live/comment/update': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; commentId?: string; text?: string };
      const text = String(body.text || '').trim().slice(0, 500);
      if (!body.liveId || !body.commentId || !text) return error('Comment and text are required.', 400);
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId).collection('comments').doc(body.commentId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.uid !== user.uid) return error('You can only edit your own comment.', 403);
      await ref.update({ text, edited: true, updatedAt: new Date() });
      return json({ updated: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update comment.', 500); }
  }],
  'POST /api/live/comment/delete': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; commentId?: string };
      if (!body.liveId || !body.commentId) return error('Comment is required.', 400);
      const { db } = await services();
      const liveRef = db.collection('ppLiveStreams').doc(body.liveId);
      const [liveSnap, snap] = await Promise.all([
        liveRef.get(),
        liveRef.collection('comments').doc(body.commentId).get(),
      ]);
      if (!snap.exists) return error('Comment not found.', 404);
      const ownerUid = String(liveSnap.data()?.ownerUid || '');
      const modUids = ownerUid ? await getHostModeratorUidSet(db, ownerUid) : new Set<string>();
      const canDelete =
        snap.data()?.uid === user.uid ||
        (ownerUid && ownerUid === user.uid) ||
        modUids.has(user.uid);
      if (!canDelete) return error('You can only delete your own comment.', 403);
      await snap.ref.delete();
      return json({ deleted: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not delete comment.', 500); }
  }],
  'POST /api/live/moderate': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        liveId?: string;
        targetUid?: string;
        action?: 'kick_broadcast' | 'ban_24h' | 'ban_15d' | 'permanent_block';
      };
      if (!body.liveId || !body.targetUid || !body.action) {
        return error('Live ID, target user, and action are required.', 400);
      }
      const { db } = await services();
      const liveRef = db.collection('ppLiveStreams').doc(body.liveId);
      const liveSnap = await liveRef.get();
      if (!liveSnap.exists) return error('Live broadcast not found.', 404);
      const live = liveSnap.data()!;
      const ownerUid = String(live.ownerUid || '');
      if (body.targetUid === ownerUid) return error('Cannot moderate the host.', 400);
      const modUids = await getHostModeratorUidSet(db, ownerUid);
      const isHostActor = ownerUid === user.uid;
      const isModActor = modUids.has(user.uid);
      if (!isHostActor && !isModActor) return error('Host or moderator permission required.', 403);
      if (isModActor && !isHostActor && modUids.has(body.targetUid)) {
        return error('Moderators cannot moderate another moderator.', 403);
      }
      const kickedUids: string[] = Array.isArray(live.kickedUids) ? live.kickedUids.map(String) : [];
      if (!kickedUids.includes(body.targetUid)) kickedUids.push(body.targetUid);
      await Promise.all([
        liveRef.update({ kickedUids, updatedAt: new Date() }),
        liveRef.collection('viewers').doc(body.targetUid).delete().catch(() => undefined),
      ]);
      const now = new Date();
      if (body.action === 'ban_24h' || body.action === 'ban_15d' || body.action === 'permanent_block') {
        const durationMs =
          body.action === 'ban_24h'
            ? 24 * 60 * 60 * 1000
            : body.action === 'ban_15d'
              ? 15 * 24 * 60 * 60 * 1000
              : null;
        const expiresAt = durationMs ? new Date(now.getTime() + durationMs) : null;
        const targetSnap = await db.collection('ppUsers').doc(body.targetUid).get();
        const targetData = targetSnap.data() || {};
        await db.collection('ppHostBlocks').doc(`${ownerUid}_${body.targetUid}`).set(
          {
            hostUid: ownerUid,
            targetUid: body.targetUid,
            targetName: targetData.displayName || 'Member',
            targetPhotoURL: targetData.photoURL || '',
            targetPublicId: targetData.publicId || targetData.username || '',
            type: body.action,
            blockedByUid: user.uid,
            createdAt: now,
            expiresAt,
            active: true,
          },
          { merge: true },
        );
      }
      const label =
        body.action === 'kick_broadcast'
          ? 'User kicked from this live broadcast.'
          : body.action === 'ban_24h'
            ? 'User banned for 24 hours.'
            : body.action === 'ban_15d'
              ? 'User banned for 15 days.'
              : 'User permanently blocked from your broadcasts.';
      return json({ ok: true, message: label });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not apply moderation action.', 500); }
  }],
  'POST /api/live/report': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; targetUid?: string; reason?: string };
      if (!body.targetUid) return error('Target user is required.', 400);
      const { db } = await services();
      await db.collection('ppReports').add({
        reporterUid: user.uid,
        targetUid: body.targetUid,
        liveId: body.liveId || '',
        source: 'live_broadcast',
        reason: String(body.reason || 'Inappropriate behavior').slice(0, 200),
        status: 'open',
        createdAt: new Date(),
      });
      return json({ reported: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not submit report.', 500); }
  }],
  'GET /api/live/comments/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const liveRef = db.collection('ppLiveStreams').doc(ctx.params.id);
      const snap = await liveRef.get();
      if (!snap.exists) return error('Live not found.', 404);
      const comments = await liveRef.collection('comments').orderBy('createdAt', 'asc').limit(100).get();
      return json({ comments: comments.docs.map(d => ({ id: d.id, ...d.data() })) });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load live comments.', 500); }
  }],
  'POST /api/live/follow': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { ownerUid?: string };
      if (!body.ownerUid || body.ownerUid === user.uid) return error('A valid host is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppReelFollows').doc(user.uid + '_' + body.ownerUid);
      const snap = await ref.get();
      if (snap.exists) { await ref.delete(); return json({ following: false }); }
      await ref.set({ followerUid: user.uid, followingUid: body.ownerUid, createdAt: new Date() });
      return json({ following: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not follow host.', 500); }
  }],
  'POST /api/live/gift': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        liveId?: string;
        giftName?: string;
        giftId?: string;
        quantity?: number;
        idempotencyKey?: string;
        targetHostUid?: string;
      };
      const giftName = String(body.giftName || '').trim().slice(0, 40);
      const giftId = String(body.giftId || '').trim().slice(0, 80);
      const idempotencyKey = sanitizeIdempotencyKey(body.idempotencyKey);
      if (!body.liveId || (!giftName && !giftId)) return error('Choose a gift.', 400);
      let quantity: number;
      try {
        quantity = normalizeComboQuantity(body.quantity ?? 1);
      } catch (qErr) {
        return error(qErr instanceof Error ? qErr.message : 'Invalid combo quantity.', 400);
      }
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');
      const liveRef = db.collection('ppLiveStreams').doc(body.liveId);
      const senderRef = db.collection('ppUsers').doc(user.uid);
      const levelConfig = await getLevelConfig(db);
      const defaultPrices: Record<string, number> = {
        Rose: 100,
        Heart: 250,
        Butterfly: 500,
        Fireworks: 600,
        Diamond: 1000,
        Crown: 5000,
      };
      let unitCoins = 0;
      let resolvedName = giftName || 'Gift';
      let resolvedGiftId = giftId;
      let imageUrl = '';
      let animationUrl = '';
      let animationType: 'webm' | 'svga' = 'webm';
      let giftOpacity = 0.9;
      let giftVolume = 1;
      if (giftId) {
        const gSnap = await db.collection('ppGiftCatalog').doc(giftId).get();
        if (!gSnap.exists || gSnap.data()?.active === false) {
          return error('This gift is not available.', 400);
        }
        const gData = gSnap.data() || {};
        unitCoins = Math.floor(Number(gData.coins ?? gData.coinValue ?? 0));
        resolvedName = String(gData.name || resolvedName);
        imageUrl = String(gData.imageUrl || gData.pngUrl || '');
        animationUrl = String(gData.animationUrl || gData.webmUrl || '');
        animationType = detectAnimationType(animationUrl, gData.animationType);
        giftOpacity = clampOpacity(gData.opacity, 0.9);
        giftVolume = clampVolume(gData.volume, 1);
      } else {
        const byNameSnap = await db.collection('ppGiftCatalog').where('name', '==', giftName).limit(1).get();
        if (!byNameSnap.empty && byNameSnap.docs[0].data()?.active !== false) {
          const gDoc = byNameSnap.docs[0];
          const gData = gDoc.data() || {};
          resolvedGiftId = gDoc.id;
          unitCoins = Math.floor(Number(gData.coins ?? gData.coinValue ?? 0));
          resolvedName = String(gData.name || resolvedName);
          imageUrl = String(gData.imageUrl || gData.pngUrl || '');
          animationUrl = String(gData.animationUrl || gData.webmUrl || '');
          animationType = detectAnimationType(animationUrl, gData.animationType);
          giftOpacity = clampOpacity(gData.opacity, 0.9);
          giftVolume = clampVolume(gData.volume, 1);
        } else if (defaultPrices[giftName]) {
          unitCoins = defaultPrices[giftName];
          resolvedGiftId = `live-${giftName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        }
      }
      if (!Number.isSafeInteger(unitCoins) || unitCoins <= 0) {
        return error('Selected gift is invalid or unavailable.', 400);
      }

      const calc = calculateMultiRecipientGift(unitCoins, quantity, 1);
      const idempRef = idempotencyKey ? db.collection('ppWalletIdempotency').doc(`live_gift_${user.uid}_${idempotencyKey}`) : null;
      const result = await db.runTransaction(async (tx) => {
        if (idempRef) {
          const prevIdemp = await tx.get(idempRef);
          if (prevIdemp.exists) return prevIdemp.data()!.response;
        }
        const [liveSnap, senderSnap] = await Promise.all([tx.get(liveRef), tx.get(senderRef)]);
        if (!liveSnap.exists || liveSnap.data()?.status !== 'live') throw new Error('This live has ended.');
        if (!senderSnap.exists) throw new Error('Account profile not found.');
        const liveData = liveSnap.data()!;
        const pkSessionId = String(liveData.cohostSessionId || '');
        const pkSessionRef = pkSessionId ? db.collection('ppLivePkSessions').doc(pkSessionId) : null;
        const pkSessionSnap = pkSessionRef ? await tx.get(pkSessionRef) : null;
        const pkSession = pkSessionSnap && pkSessionSnap.exists && pkSessionSnap.data()?.status !== 'ended' ? pkSessionSnap.data()! : null;

        let hostUid = String(liveData.ownerUid || '');
        if (pkSession && body.targetHostUid) {
          const requestedTarget = String(body.targetHostUid);
          if (requestedTarget === String(pkSession.leftUid) || requestedTarget === String(pkSession.rightUid)) {
            hostUid = requestedTarget;
          }
        }
        if (!hostUid) throw new Error('Live host account is unavailable.');
        if (hostUid === user.uid) throw new Error('You cannot send a gift to yourself.');
        const sender = senderSnap.data() || {};
        const balance = Math.max(0, Math.floor(Number(sender.coinBalance ?? sender.coinsBalance ?? sender.walletCoins ?? 0)));
        if (balance < calc.totalCoins) {
          throw new Error(`Insufficient Gifting Wallet balance. Required: ${calc.totalCoins.toLocaleString()} Coins, available: ${balance.toLocaleString()} Coins.`);
        }
        const newBalance = balance - calc.totalCoins;
        const hostRef = db.collection('ppUsers').doc(hostUid);
        const senderBoosterInvRef = pkSession && pkSession.status === 'pk_active'
          ? db.collection('ppPkBoosterInventory').doc(user.uid)
          : null;
        const [hostSnap, senderBoosterInvSnap] = await Promise.all([
          tx.get(hostRef),
          senderBoosterInvRef ? tx.get(senderBoosterInvRef) : Promise.resolve(null),
        ]);
        const now = new Date();
        const senderName = String(sender.displayName || user.name || 'Member');
        const senderPhoto = String(sender.photoURL || user.picture || '');
        const hostData = hostSnap.exists ? hostSnap.data() || {} : {};
        const hostPrevDiamonds = Math.max(0, Math.floor(Number(hostData.earningDiamonds ?? hostData.diamondsBalance ?? 0)));
        const hostNewDiamonds = hostPrevDiamonds + calc.totalRecipientDiamonds;
        const hostName = String(hostData.displayName || liveData.hostName || 'Host');

        const levelOutcome = applyQualifyingGiftSpendInTx(tx, db, {
          uid: user.uid,
          displayName: senderName,
          photoURL: senderPhoto,
          senderData: sender,
          coinsSpent: calc.totalCoins,
          roomType: 'live',
          roomId: body.liveId!,
          levelConfig,
          now,
        });

        tx.update(senderRef, {
          coinBalance: newBalance,
          totalGiftsSent: Math.max(0, Math.floor(Number(sender.totalGiftsSent || 0))) + calc.comboQuantity,
          ...levelOutcome.senderLevelPatch,
          updatedAt: now,
        });
        if (hostSnap.exists) {
          tx.update(hostRef, {
            earningDiamonds: hostNewDiamonds,
            totalGiftsReceived: Math.max(0, Math.floor(Number(hostData.totalGiftsReceived || 0))) + calc.comboQuantity,
            updatedAt: now,
          });
        } else {
          tx.set(hostRef, {
            uid: hostUid,
            publicId: generatePermanentPublicId(hostUid),
            displayName: hostName,
            accountStatus: 'active',
            coinBalance: 0,
            earningDiamonds: hostNewDiamonds,
            totalQualifyingCoinsSpent: 0,
            totalCoinsGifted: 0,
            totalGiftsSent: 0,
            totalGiftsReceived: calc.comboQuantity,
            level: 0,
            createdAt: now,
            updatedAt: now,
          }, { merge: true });
        }

        const ledgerRef = db.collection('ppAppGiftLedger').doc();
        const giftEventRef = liveRef.collection('gifts').doc();
        tx.set(giftEventRef, {
          senderUid: user.uid,
          senderName,
          senderPhoto,
          senderLevel: levelOutcome.newLevel,
          recipientUid: hostUid,
          recipientName: hostName,
          giftId: resolvedGiftId,
          giftName: resolvedName,
          unitCoins: calc.unitCoins,
          comboQuantity: calc.comboQuantity,
          coins: calc.totalCoins,
          totalCoins: calc.totalCoins,
          recipientDiamonds: calc.totalRecipientDiamonds,
          hostDiamonds: calc.totalRecipientDiamonds,
          platformCommission: calc.totalPlatformCommission,
          appCoins: calc.totalPlatformCommission,
          imageUrl,
          animationUrl,
          animationType,
          opacity: giftOpacity,
          volume: giftVolume,
          ledgerId: ledgerRef.id,
          createdAt: now,
        });

        // Update live 1v1 PK scores, 3X multipliers, top gifters & 50,000-Coin Gifter Milestone Booster atomically.
        // Financial wallet split (60% recipient Diamonds / 40% platform commission) is strictly unaffected by PK multipliers.
        let pkMultiplierApplied = 1;
        let pkScoreAdded = 0;
        let gifterBoosterAwarded = false;
        let gifterMatchActualCoins = 0;
        let gifterMilestoneTarget = DEFAULT_PK_CONFIG.gifterMilestoneCoins;

        if (pkSession && pkSessionRef) {
          const targetSide: PkSide = hostUid === String(pkSession.leftUid) ? 'left' : 'right';
          const pkCfg = normalizePkConfig(pkSession.configSnapshot || DEFAULT_PK_CONFIG);
          gifterMilestoneTarget = pkCfg.gifterMilestoneCoins;
          const pkStartedAtMs = Number(pkSession.pkStartedAtMs || pkSession.pkStartedAt?.toMillis?.() || 0);
          const pkEndsAtMs = Number(pkSession.pkEndsAtMs || pkSession.pkEndsAt?.toMillis?.() || 0);
          const nowMs = now.getTime();
          const multRes = resolveSideMultiplier({
            nowMs,
            pkStartedAtMs,
            pkEndsAtMs,
            status: String(pkSession.status || ''),
            side: targetSide,
            leftBooster: (pkSession.leftBooster || null) as PkActiveBoosterState | null,
            rightBooster: (pkSession.rightBooster || null) as PkActiveBoosterState | null,
            config: pkCfg,
          });

          const latestGift: Record<string, any> = {
            id: giftEventRef.id,
            giftId: resolvedGiftId,
            senderUid: user.uid,
            senderName,
            senderPhoto,
            recipientUid: hostUid,
            giftName: resolvedName,
            comboQuantity: calc.comboQuantity,
            totalCoins: calc.totalCoins,
            targetSide,
            targetHostName: hostName,
            imageUrl,
            animationUrl,
            animationType,
            opacity: giftOpacity,
            volume: giftVolume,
            effectiveMultiplier: multRes.acceptingScore ? multRes.effectiveMultiplier : 1,
            pkScoreAdded: multRes.acceptingScore ? calc.totalCoins * multRes.effectiveMultiplier : 0,
            createdAtMs: nowMs,
          };
          const prevPkRecentGifts: any[] = Array.isArray(pkSession.recentGifts)
            ? pkSession.recentGifts.filter((g: any) => g && g.id && nowMs - Number(g.createdAtMs || 0) < 60_000)
            : [];
          const nextPkRecentGifts = [...prevPkRecentGifts, latestGift].slice(-12);

          if (multRes.acceptingScore) {
            pkMultiplierApplied = multRes.effectiveMultiplier;
            const pkGiftCalc = calculatePkGiftScore(calc.totalCoins, multRes.effectiveMultiplier, pkCfg);
            pkScoreAdded = pkGiftCalc.multipliedScore;

            const listKey = targetSide === 'left' ? 'leftTopGifters' : 'rightTopGifters';
            const scoreKey = targetSide === 'left' ? 'leftScore' : 'rightScore';
            const baseScoreKey = targetSide === 'left' ? 'leftBaseScore' : 'rightBaseScore';
            const giftCoinsKey = targetSide === 'left' ? 'leftGiftCoins' : 'rightGiftCoins';
            const giftScoreKey = targetSide === 'left' ? 'leftGiftScore' : 'rightGiftScore';
            const bonus3xKey = targetSide === 'left' ? 'leftBonus3xScore' : 'rightBonus3xScore';

            const prevList: any[] = Array.isArray(pkSession[listKey]) ? [...pkSession[listKey]] : [];
            const idx = prevList.findIndex((g: any) => g.uid === user.uid);
            if (idx >= 0) {
              prevList[idx] = { ...prevList[idx], name: senderName, photoURL: senderPhoto, coins: Number(prevList[idx].coins || 0) + calc.totalCoins };
            } else {
              prevList.push({ uid: user.uid, name: senderName, photoURL: senderPhoto, coins: calc.totalCoins });
            }
            prevList.sort((a, b) => Number(b.coins || 0) - Number(a.coins || 0));

            const gifterCoinsMap: Record<string, number> = { ...(pkSession.gifterMatchCoins || {}) };
            const prevGifterActualCoins = Math.max(0, Math.floor(Number(gifterCoinsMap[user.uid] || 0)));
            const awardedUids: string[] = Array.isArray(pkSession.gifterMilestoneAwardedUids)
              ? [...pkSession.gifterMilestoneAwardedUids]
              : [];
            const milestoneCheck = shouldAwardGifterMilestoneBooster({
              previousActualGiftCoinsInMatch: prevGifterActualCoins,
              addedActualGiftCoins: calc.totalCoins,
              alreadyAwardedInMatch: awardedUids.includes(user.uid),
              config: pkCfg,
            });
            gifterMatchActualCoins = milestoneCheck.newCumulativeActualCoins;
            gifterCoinsMap[user.uid] = gifterMatchActualCoins;

            if (milestoneCheck.eligible && senderBoosterInvRef) {
              gifterBoosterAwarded = true;
              awardedUids.push(user.uid);
              const prevInv = senderBoosterInvSnap?.exists ? senderBoosterInvSnap.data() || {} : {};
              const nextGifterCount = Math.max(0, Math.floor(Number(prevInv.gifterMilestoneBoosters || 0))) + 1;
              const prevHist = Array.isArray(prevInv.history) ? prevInv.history : [];
              const matchId = String(pkSession.matchId || '');
              const histEntry = {
                id: `gm_${matchId || pkSessionId}_${user.uid}`,
                boosterType: 'gifter_milestone',
                action: 'earned',
                matchId,
                sessionId: pkSessionId,
                detail: `Spent ${gifterMatchActualCoins.toLocaleString()} actual gift Coins in a single PK match (>= ${pkCfg.gifterMilestoneCoins.toLocaleString()})`,
                createdAtMs: nowMs,
              };
              tx.set(senderBoosterInvRef, {
                uid: user.uid,
                displayName: senderName,
                hostWinBoosters: Math.max(0, Math.floor(Number(prevInv.hostWinBoosters || 0))),
                gifterMilestoneBoosters: nextGifterCount,
                totalGifterBoostersEarned: Math.max(0, Math.floor(Number(prevInv.totalGifterBoostersEarned || 0))) + 1,
                history: [histEntry, ...prevHist].slice(0, 50),
                updatedAt: now,
              }, { merge: true });

              tx.set(db.collection('ppPkBoosterEvents').doc(), {
                uid: user.uid,
                displayName: senderName,
                boosterType: 'gifter_milestone',
                action: 'earned',
                matchId,
                sessionId: pkSessionId,
                cumulativeActualCoins: gifterMatchActualCoins,
                milestoneCoins: pkCfg.gifterMilestoneCoins,
                createdAt: now,
                createdAtMs: nowMs,
              });

              tx.set(db.collection('ppUserNotifications').doc(), {
                uid: user.uid,
                type: 'pk_gifter_booster_earned',
                title: '3X Gifter Milestone Booster Unlocked!',
                message: `You gifted ${gifterMatchActualCoins.toLocaleString()} Coins in a PK battle and unlocked a 30-second 3X Lightning Glove Booster in your Gift Drawer!`,
                relatedId: matchId || pkSessionId,
                read: false,
                createdAt: now,
              });
            }

            const pkPatch: Record<string, any> = {
              [scoreKey]: Math.max(0, Math.floor(Number(pkSession[scoreKey] || 0))) + pkGiftCalc.multipliedScore,
              [baseScoreKey]: Math.max(0, Math.floor(Number(pkSession[baseScoreKey] || 0))) + pkGiftCalc.baseScore,
              [giftCoinsKey]: Math.max(0, Math.floor(Number(pkSession[giftCoinsKey] || 0))) + pkGiftCalc.actualCoins,
              [giftScoreKey]: Math.max(0, Math.floor(Number(pkSession[giftScoreKey] || 0))) + pkGiftCalc.multipliedScore,
              [bonus3xKey]: Math.max(0, Math.floor(Number(pkSession[bonus3xKey] || 0))) + pkGiftCalc.bonus3xScore,
              [listKey]: prevList.slice(0, 10),
              gifterMatchCoins: gifterCoinsMap,
              gifterMilestoneAwardedUids: awardedUids,
              latestGift,
              recentGifts: nextPkRecentGifts,
              updatedAt: now,
            };
            tx.update(pkSessionRef, pkPatch);

            const matchId = String(pkSession.matchId || '');
            if (matchId) {
              const matchRef = db.collection('ppPkMatches').doc(matchId);
              tx.set(matchRef, pkPatch, { merge: true });
              tx.set(matchRef.collection('scoreEvents').doc(), {
                type: 'gift',
                uid: user.uid,
                senderName,
                recipientUid: hostUid,
                side: targetSide,
                giftId: resolvedGiftId,
                giftName: resolvedName,
                comboQuantity: calc.comboQuantity,
                actualCoinsSpent: calc.totalCoins,
                baseScore: pkGiftCalc.baseScore,
                effectiveMultiplier: multRes.effectiveMultiplier,
                multiplierSources: multRes.sources,
                multipliedScore: pkGiftCalc.multipliedScore,
                bonus3xScore: pkGiftCalc.bonus3xScore,
                recipientDiamonds: calc.totalRecipientDiamonds,
                platformCommission: calc.totalPlatformCommission,
                ledgerId: ledgerRef.id,
                createdAt: now,
                createdAtMs: nowMs,
              });
            }
          } else {
            tx.update(pkSessionRef, { latestGift, recentGifts: nextPkRecentGifts, updatedAt: now });
          }
        } else {
          // Solo live gift broadcast so both host and all solo viewers see the gift animation
          const nowMs = now.getTime();
          const soloGiftEvent: Record<string, any> = {
            id: giftEventRef.id,
            giftId: resolvedGiftId,
            senderUid: user.uid,
            senderName,
            senderPhoto,
            recipientUid: hostUid,
            giftName: resolvedName,
            comboQuantity: calc.comboQuantity,
            totalCoins: calc.totalCoins,
            targetHostName: hostName,
            imageUrl,
            animationUrl,
            animationType,
            opacity: giftOpacity,
            volume: giftVolume,
            createdAtMs: nowMs,
          };
          const prevSoloRecent: any[] = Array.isArray(liveData.recentGifts)
            ? liveData.recentGifts.filter((g: any) => g && g.id && nowMs - Number(g.createdAtMs || 0) < 60_000)
            : [];
          tx.update(liveRef, {
            latestGift: soloGiftEvent,
            recentGifts: [...prevSoloRecent, soloGiftEvent].slice(-12),
            updatedAt: now,
          });
        }

        const senderTxRef = db.collection('ppWalletTransactions').doc();
        tx.set(senderTxRef, {
          transactionId: senderTxRef.id,
          uid: user.uid,
          walletType: 'gifting',
          type: calc.comboQuantity > 1 ? 'combo_gift_sent' : 'gift_sent',
          amount: calc.totalCoins,
          coinDelta: -calc.totalCoins,
          diamondDelta: 0,
          previousBalance: balance,
          newBalance,
          status: 'completed',
          qualifyingSpend: true,
          giftId: resolvedGiftId,
          giftName: resolvedName,
          unitCoins: calc.unitCoins,
          comboQuantity: calc.comboQuantity,
          recipientCount: 1,
          recipientUid: hostUid,
          liveId: body.liveId,
          relatedId: ledgerRef.id,
          description: `Sent ${resolvedName} x${calc.comboQuantity} to ${hostName} (-${calc.totalCoins.toLocaleString()} Coins)`,
          note: `Sent ${resolvedName} x${calc.comboQuantity} to ${hostName}`,
          createdAt: now,
        });
        const hostTxRef = db.collection('ppWalletTransactions').doc();
        tx.set(hostTxRef, {
          transactionId: hostTxRef.id,
          uid: hostUid,
          walletType: 'earning',
          type: 'gift_received',
          amount: calc.totalRecipientDiamonds,
          coinDelta: 0,
          diamondDelta: calc.totalRecipientDiamonds,
          previousBalance: hostPrevDiamonds,
          newBalance: hostNewDiamonds,
          status: 'completed',
          giftId: resolvedGiftId,
          giftName: resolvedName,
          unitCoins: calc.unitCoins,
          comboQuantity: calc.comboQuantity,
          recipientCount: 1,
          senderUid: user.uid,
          liveId: body.liveId,
          relatedId: ledgerRef.id,
          description: `Received ${resolvedName} x${calc.comboQuantity} from ${senderName} (+${calc.totalRecipientDiamonds.toLocaleString()} Diamonds, 60% share)`,
          note: `Received ${resolvedName} x${calc.comboQuantity} from ${senderName}`,
          createdAt: now,
        });
        tx.set(ledgerRef, {
          transactionId: ledgerRef.id,
          roomType: 'live',
          liveId: body.liveId,
          pkSessionId: pkSessionId || null,
          senderUid: user.uid,
          senderName,
          recipientUid: hostUid,
          recipientUids: [hostUid],
          recipients: [{ uid: hostUid, name: hostName, diamonds: calc.totalRecipientDiamonds, coins: calc.totalCoins }],
          giftId: resolvedGiftId,
          giftName: resolvedName,
          unitCoins: calc.unitCoins,
          comboQuantity: calc.comboQuantity,
          recipientCount: 1,
          isCombo: calc.comboQuantity > 1,
          isMultiRecipient: false,
          coins: calc.totalCoins,
          totalCoins: calc.totalCoins,
          recipientDiamonds: calc.totalRecipientDiamonds,
          hostDiamonds: calc.totalRecipientDiamonds,
          platformCommission: calc.totalPlatformCommission,
          appCoins: calc.totalPlatformCommission,
          createdAt: now,
        });
        const responsePayload = {
          id: giftEventRef.id,
          transactionId: ledgerRef.id,
          recipientUid: hostUid,
          recipientName: hostName,
          coinBalance: newBalance,
          unitCoins: calc.unitCoins,
          comboQuantity: calc.comboQuantity,
          totalCoins: calc.totalCoins,
          recipientDiamonds: calc.totalRecipientDiamonds,
          hostDiamonds: calc.totalRecipientDiamonds,
          platformCommission: calc.totalPlatformCommission,
          appCoins: calc.totalPlatformCommission,
          leveledUp: levelOutcome.leveledUp,
          previousLevel: levelOutcome.previousLevel,
          newLevel: levelOutcome.newLevel,
          levelProgress: levelOutcome.levelProgress,
          levelUpEvent: levelOutcome.levelUpEvent,
          pkMultiplier: pkMultiplierApplied,
          pkScoreAdded,
          gifterBoosterAwarded,
          gifterMatchActualCoins,
          gifterMilestoneTarget,
        };
        if (idempRef) {
          tx.set(idempRef, { uid: user.uid, createdAt: now, response: responsePayload });
        }
        return responsePayload;
      });
      if (result?.recipientUid && result.recipientUid !== user.uid) {
        void dispatchNotification(db, {
          uid: String(result.recipientUid),
          category: 'gifts',
          type: 'Gift Received',
          title: `You received a gift in Live!`,
          body: `${user.name || 'A supporter'} sent ${Number(result.comboQuantity || 1)}× ${String(body.giftName || 'Gift')} (+${Number(result.recipientDiamonds || 0).toLocaleString()} Diamonds)`,
          actorUid: user.uid,
          actorName: String(user.name || 'Member'),
          actionType: 'wallet',
          relatedId: String(result.transactionId || result.id || ''),
        });
      }
      if (result?.leveledUp && result?.newLevel) {
        void dispatchNotification(db, {
          uid: user.uid,
          category: 'walletAndLevel',
          type: 'Official',
          title: `Level Up! You reached Level ${result.newLevel}`,
          body: `Congratulations! Your qualifying gift spend unlocked Level ${result.newLevel}.`,
          actionType: 'profile',
          actionTarget: user.uid,
          relatedId: `lvl_${result.newLevel}`,
        });
      }
      return json({ sent: true, ...result });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send gift.', 400); }
  }],
  'GET /api/live/active': [async () => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppLiveStreams').where('status', '==', 'live').orderBy('startedAt', 'desc').limit(50).get();
      const reconciled = await Promise.all(
        snap.docs.map(async (d) => {
          const data = d.data() as Record<string, any>;
          const presence = await reconcileLiveStreamPresence(db, d.ref, data);
          if (presence.ended) return null;
          return {
            doc: d,
            data,
            viewerCount: presence.activeViewerDocs.length,
          };
        }),
      );
      // Strictly one active card per host (expire any older duplicate live docs)
      const seenOwners = new Set<string>();
      const rawLives: any[] = [];
      for (const item of reconciled) {
        if (!item) continue;
        const oUid = String(item.data.ownerUid || '');
        if (oUid && seenOwners.has(oUid)) {
          void endLiveStreamDoc(db, item.doc.id, item.data, 'deduplicate_live_card');
          continue;
        }
        if (oUid) seenOwners.add(oUid);
        rawLives.push({
          id: item.doc.id,
          ...item.data,
          viewers: item.viewerCount,
          viewerCount: item.viewerCount,
          startedAt: item.data.startedAt?.toDate?.()?.toISOString?.() || null,
        });
      }
      const ownerUids = [...new Set(rawLives.map((l: any) => String(l.ownerUid || '')).filter(Boolean))];
      const userMap = new Map<string, any>();
      if (ownerUids.length) {
        const userSnaps = await db.getAll(...ownerUids.map(uid => db.collection('ppUsers').doc(uid)));
        userSnaps.forEach(s => { if (s.exists) userMap.set(s.id, s.data() || {}); });
      }
      const lives = rawLives.map((l: any) => {
        const u = userMap.get(String(l.ownerUid || '')) || {};
        return {
          ...l,
          hostName: u.displayName || l.hostName || 'Pardais Member',
          hostPhoto: l.hostPhoto || u.photoURL || '',
          coverUrl: l.coverUrl || u.coverURL || '',
          hostLevel: resolveUserLevel(u, Number(l.hostLevel ?? 0)),
          hostVip: u.vipLabel || '',
          viewerCount: Math.max(0, Number(l.viewerCount ?? 0)),
        };
      });
      return json({ lives });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load live streams.', 500); }
  }],
  'GET /api/party/rooms': [async () => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppPartyRooms').where('status', '==', 'active').orderBy('createdAt', 'desc').limit(50).get();
      const reconciled = await Promise.all(
        snap.docs.map(async (d) => {
          const data = d.data() as Record<string, any>;
          const presence = await reconcilePartyRoomPresence(db, d.ref, data);
          if (presence.ended) return null;
          return { doc: d, data: { ...data, members: presence.members, hostPresent: presence.hostPresent } };
        }),
      );
      // Strictly one active party room card per host (expire any older duplicate rooms)
      const seenOwners = new Set<string>();
      const rawRooms: any[] = [];
      for (const item of reconciled) {
        if (!item) continue;
        const oUid = String(item.data.ownerUid || '');
        if (oUid && seenOwners.has(oUid)) {
          void item.doc.ref.update({ status: 'ended', endedAt: new Date(), hostPresent: false, members: [], music: null }).catch(() => undefined);
          continue;
        }
        if (oUid) seenOwners.add(oUid);
        rawRooms.push({ id: item.doc.id, ...item.data });
      }
      const uidSet = new Set<string>();
      rawRooms.forEach((r: any) => {
        if (r.ownerUid) uidSet.add(String(r.ownerUid));
        if (Array.isArray(r.members)) {
          // Prioritize host + all seated guests so their avatars are always freshly enriched
          const seatedFirst = r.members.filter((m: any) => m?.seat !== null && m?.seat !== undefined && Number(m.seat) > 0);
          seatedFirst.forEach((m: any) => { if (m?.uid) uidSet.add(String(m.uid)); });
          r.members.slice(0, 12).forEach((m: any) => {
            if (m?.uid) uidSet.add(String(m.uid));
          });
        }
      });
      const userMap = new Map<string, any>();
      const uidList = [...uidSet].slice(0, 120);
      if (uidList.length) {
        const userSnaps = await db.getAll(...uidList.map(uid => db.collection('ppUsers').doc(uid)));
        userSnaps.forEach(s => { if (s.exists) userMap.set(s.id, s.data() || {}); });
      }
      const rooms = rawRooms.map((r: any) => {
        const hostProfile = userMap.get(String(r.ownerUid || '')) || {};
        const rawMembers = Array.isArray(r.members) ? r.members : [];
        const enrichedMembers = rawMembers.map((m: any) => {
          const mp = userMap.get(String(m?.uid || '')) || {};
          const seatNum = m?.seat !== null && m?.seat !== undefined && Number(m.seat) > 0 ? Number(m.seat) : null;
          return {
            uid: String(m?.uid || ''),
            name: String(mp.displayName || m?.name || 'Member'),
            photoURL: String(mp.photoURL || m?.photoURL || ''),
            level: resolveUserLevel(mp, Number(m?.level ?? 0)),
            seat: seatNum,
            isHost: Boolean(m?.isHost || String(m?.uid || '') === String(r.ownerUid || '')),
          };
        });
        const seatedMembers = enrichedMembers
          .filter((m: any) => !m.isHost && m.seat !== null && m.seat > 0)
          .sort((a: any, b: any) => Number(a.seat || 0) - Number(b.seat || 0));
        const viewerCount = enrichedMembers.length;
        return {
          ...r,
          hostName: String(hostProfile.displayName || r.hostName || 'Pardais Host'),
          hostPhoto: String(hostProfile.photoURL || r.hostPhoto || ''),
          hostLevel: resolveUserLevel(hostProfile, Number(r.hostLevel ?? 0)),
          hostVip: String(hostProfile.vipLabel || r.hostVip || ''),
          hostVerified: Boolean(hostProfile.verifiedTag || hostProfile.kycStatus === 'approved'),
          coverUrl: String(r.coverUrl || hostProfile.coverURL || ''),
          region: String(r.region || 'Pakistan'),
          hostGiftCoins: Number(r.hostGiftCoins || 0),
          viewerCount,
          seatedCount: seatedMembers.length,
          seatedMembers,
          members: enrichedMembers,
          createdAt: r.createdAt?.toDate?.()?.toISOString?.() || r.createdAt || null,
        };
      });
      return json({ rooms });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load party rooms.', 500); }
  }],
  'GET /api/party/leaderboard': [async (ctx) => {
    try {
      const { db } = await services();
      const rawCategory = String(ctx.query?.category || 'Top Hosts').toLowerCase();
      const category = rawCategory.includes('agenc')
        ? 'agencies'
        : rawCategory.includes('pk')
          ? 'pk'
          : rawCategory.includes('gift')
            ? 'gifters'
            : 'hosts';
      const period = String(ctx.query?.period || 'Overall');
      const isOverall = period === 'Overall' || period === 'All-time';
      const now = Date.now();
      const periodMs: Record<string, number> = {
        Daily: 24 * 60 * 60 * 1000,
        Weekly: 7 * 24 * 60 * 60 * 1000,
        Monthly: 30 * 24 * 60 * 60 * 1000,
      };
      const cutoff = periodMs[period] ? new Date(now - periodMs[period]) : null;

      if (category === 'agencies') {
        const [agSnap, usersSnap] = await Promise.all([
          db.collection('ppAgencies').limit(100).get().catch(() => ({ docs: [] })),
          db.collection('ppUsers').limit(300).get().catch(() => ({ docs: [] })),
        ]);
        const hostsByAgency = new Map<string, { hosts: number; diamonds: number }>();
        usersSnap.docs.forEach((doc: any) => {
          const u = doc.data() || {};
          const code = String(u.agencyCode || u.agencyName || '').trim().toUpperCase();
          if (!code) return;
          const prev = hostsByAgency.get(code) || { hosts: 0, diamonds: 0 };
          prev.hosts += 1;
          prev.diamonds += Math.max(0, Number(u.earningDiamonds ?? u.diamondsBalance ?? 0));
          hostsByAgency.set(code, prev);
        });
        const leaders = agSnap.docs
          .map((d: any) => ({ docId: d.id, ...(d.data() || {}) }))
          .filter((a: any) => a.active !== false && String(a.status || 'ACTIVE') !== 'DELETED')
          .map((a: any) => {
            const code = String(a.code || a.id || a.docId).toUpperCase();
            const stats = hostsByAgency.get(code) || hostsByAgency.get(String(a.name || '').toUpperCase()) || { hosts: 0, diamonds: 0 };
            const score = stats.diamonds > 0 ? stats.diamonds : Math.max(0, Number(a.totalVolume || stats.hosts * 1000 || 0));
            return {
              uid: String(a.docId || code),
              id: code,
              name: String(a.name || 'Official Agency'),
              username: String(a.type || 'Official Agency'),
              photoURL: '',
              avatar: String(a.initials || 'AG').slice(0, 3).toUpperCase(),
              level: Math.max(1, stats.hosts),
              vipLabel: `${String(a.type || 'Agency')} · ${stats.hosts} Hosts`,
              verifiedTag: true,
              score: Math.round(score),
              unit: 'Diamonds',
              liveRoom: null,
            };
          })
          .sort((a: any, b: any) => b.score - a.score || b.level - a.level || a.name.localeCompare(b.name))
          .slice(0, 50)
          .map((item: any, idx: number) => ({ ...item, rank: idx + 1 }));
        return json({ category: 'Top Agencies', period, leaders });
      }

      if (category === 'pk') {
        const [usersSnap, roomsSnap] = await Promise.all([
          db.collection('ppUsers').limit(200).get(),
          db.collection('ppPartyRooms').where('status', '==', 'active').limit(50).get(),
        ]);
        const activeHostRoomByUid = new Map<string, any>();
        roomsSnap.docs.forEach(doc => {
          const r = doc.data() || {};
          if (r.ownerUid) activeHostRoomByUid.set(String(r.ownerUid), { roomId: doc.id, title: r.title || 'Party Room', seats: Number(r.seats || 8) });
        });
        const pkScoreByUid = new Map<string, { wins: number; streak: number; score: number }>();
        if (cutoff) {
          try {
            const pkSnap = await db.collection('ppLivePkSessions').where('updatedAt', '>=', cutoff).limit(200).get();
            pkSnap.docs.forEach((doc: any) => {
              const s = doc.data() || {};
              if (s.status !== 'pk_ended' && s.status !== 'ended') return;
              const winnerUid = s.winnerSide === 'left' ? String(s.leftHost?.uid || '') : s.winnerSide === 'right' ? String(s.rightHost?.uid || '') : '';
              if (!winnerUid) return;
              const cur = pkScoreByUid.get(winnerUid) || { wins: 0, streak: 0, score: 0 };
              cur.wins += 1;
              cur.score += Math.max(1, Number(s.winnerSide === 'left' ? s.leftScore : s.rightScore) || 1);
              pkScoreByUid.set(winnerUid, cur);
            });
          } catch {
            // Fallback gracefully if no PK index
          }
        }
        const leaders = usersSnap.docs
          .map(doc => {
            const u = doc.data() || {};
            const st = (u.pkStats && typeof u.pkStats === 'object') ? u.pkStats : {};
            const periodEntry = pkScoreByUid.get(doc.id);
            const wins = cutoff ? Number(periodEntry?.wins || 0) : Number(st.totalWins || 0);
            const bestStreak = Number(st.highestStreak || 0);
            const name = String(u.displayName || u.name || 'Pardais Member');
            const initials = name.trim().split(/\s+/).slice(0, 2).map((p: string) => p[0] || '').join('').toUpperCase() || 'P';
            return {
              uid: doc.id,
              id: String(u.publicId || doc.id.slice(0, 8).toUpperCase()),
              name,
              username: String(u.username || ''),
              photoURL: String(u.photoURL || ''),
              avatar: initials,
              level: resolveUserLevel(u, 0),
              vipLabel: bestStreak > 0 ? `🔥 ${bestStreak} Best Streak` : String(u.vipLabel || 'PK Contender'),
              verifiedTag: Boolean(u.verifiedTag || u.kycStatus === 'approved'),
              score: wins,
              unit: wins === 1 ? 'PK Win' : 'PK Wins',
              liveRoom: activeHostRoomByUid.get(doc.id) || null,
            };
          })
          .filter(item => item.score > 0 || isOverall)
          .sort((a, b) => b.score - a.score || b.level - a.level || a.name.localeCompare(b.name))
          .slice(0, 50)
          .map((item, idx) => ({ ...item, rank: idx + 1 }));
        return json({ category: 'PK Rankings', period, leaders });
      }

      const scoreByUid = new Map<string, number>();
      try {
        let ledgerQuery: any = db.collection('ppAppGiftLedger');
        if (cutoff) ledgerQuery = ledgerQuery.where('createdAt', '>=', cutoff);
        const ledgerSnap = await ledgerQuery.orderBy('createdAt', 'desc').limit(500).get();
        ledgerSnap.docs.forEach((doc: any) => {
          const d = doc.data() || {};
          const uid = String(category === 'gifters' ? d.senderUid || '' : d.recipientUid || '');
          if (!uid) return;
          const amount = category === 'gifters' ? Number(d.coins || 0) : Number(d.hostDiamonds || Math.floor(Number(d.coins || 0) * 0.6) || 0);
          scoreByUid.set(uid, (scoreByUid.get(uid) || 0) + Math.max(0, amount));
        });
      } catch {
        // Fallback when composite index or ledger is empty
      }

      const [roomsSnap, usersSnap] = await Promise.all([
        db.collection('ppPartyRooms').where('status', '==', 'active').limit(50).get(),
        db.collection('ppUsers').limit(80).get(),
      ]);

      // Include live active room gift totals for hosts (current session activity)
      if (category === 'hosts') {
        roomsSnap.docs.forEach(doc => {
          const r = doc.data() || {};
          const uid = String(r.ownerUid || '');
          if (!uid) return;
          const roomCreatedMs = r.createdAt?.toDate?.()?.getTime?.() || now;
          if (cutoff && roomCreatedMs < cutoff.getTime()) return;
          const roomDiamonds = Math.floor(Number(r.hostGiftCoins || 0) * 0.6);
          if (roomDiamonds > (scoreByUid.get(uid) || 0)) {
            scoreByUid.set(uid, roomDiamonds);
          }
        });
      }

      const userMap = new Map<string, any>();
      usersSnap.docs.forEach(doc => {
        const u = doc.data() || {};
        userMap.set(doc.id, u);
        // Only backfill with all-time lifetime balances when viewing Overall/All-time rankings
        if (isOverall && !scoreByUid.has(doc.id)) {
          const fallbackScore = category === 'hosts'
            ? Number(u.earningDiamonds ?? u.diamondsBalance ?? 0)
            : Number(u.totalQualifyingCoinsSpent ?? u.totalCoinsGifted ?? u.giftedCoins ?? 0);
          if (fallbackScore > 0 || scoreByUid.size < 25) {
            scoreByUid.set(doc.id, fallbackScore);
          }
        }
      });

      const missingUids = [...scoreByUid.keys()].filter(uid => !userMap.has(uid)).slice(0, 60);
      if (missingUids.length) {
        const extraSnaps = await db.getAll(...missingUids.map(uid => db.collection('ppUsers').doc(uid)));
        extraSnaps.forEach(s => { if (s.exists) userMap.set(s.id, s.data() || {}); });
      }

      const activeHostRoomByUid = new Map<string, any>();
      roomsSnap.docs.forEach(doc => {
        const r = doc.data() || {};
        if (r.ownerUid) activeHostRoomByUid.set(String(r.ownerUid), { roomId: doc.id, title: r.title || 'Party Room', seats: Number(r.seats || 8) });
      });

      const leaders = [...scoreByUid.entries()]
        .filter(([, score]) => isOverall || score > 0)
        .map(([uid, score]) => {
          const u = userMap.get(uid) || {};
          const name = String(u.displayName || u.name || 'Pardais Member');
          const initials = name.trim().split(/\s+/).slice(0, 2).map((p: string) => p[0] || '').join('').toUpperCase() || 'P';
          const liveRoom = activeHostRoomByUid.get(uid) || null;
          return {
            uid,
            id: String(u.publicId || uid.slice(0, 8).toUpperCase()),
            name,
            username: String(u.username || ''),
            photoURL: String(u.photoURL || ''),
            avatar: initials,
            level: resolveUserLevel(u, 0),
            vipLabel: String(u.vipLabel || 'Member'),
            verifiedTag: Boolean(u.verifiedTag || u.kycStatus === 'approved'),
            score: Math.max(0, Math.round(score)),
            unit: category === 'gifters' ? 'Coins' : 'Diamonds',
            liveRoom,
          };
        })
        .sort((a, b) => b.score - a.score || b.level - a.level || a.name.localeCompare(b.name))
        .slice(0, 50)
        .map((item, idx) => ({ ...item, rank: idx + 1 }));

      return json({ category: category === 'gifters' ? 'Top Gifters' : 'Top Hosts', period, leaders });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load leaderboard.', 500); }
  }],
  'POST /api/party/room/create': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { title?: string; description?: string; privacy?: string; seats?: number; coverUrl?: string; region?: string };
      const title = String(body.title || '').trim().slice(0, 80);
      const description = String(body.description || '').trim().slice(0, 500);
      if (title.length < 3) return error('Room name must contain at least 3 characters.', 400);
      const seats = [4,8,12,16].includes(Number(body.seats)) ? Number(body.seats) : 8;
      const region = body.region === 'Global' ? 'Global' : 'Pakistan';
      const rawCover = typeof body.coverUrl === 'string' ? body.coverUrl.trim() : '';
      const validCover = (rawCover.startsWith('data:image/') || rawCover.startsWith('https://') || rawCover.startsWith('/')) && rawCover.length <= 480000 ? rawCover : '';
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'party');
      // Guarantee single active room per host: expire any previous stuck party room or solo live
      await cleanupUserOtherSessions(db, user.uid);
      const hostProfile = (await db.collection('ppUsers').doc(user.uid).get()).data() || {};
      const hostName = String(hostProfile.displayName || user.name || user.email?.split('@')[0] || 'Member');
      const hostUsername = String(hostProfile.username || '');
      const hostPublicId = String(hostProfile.publicId || hostProfile.uniqueId || user.uid.slice(0, 8).toUpperCase());
      const hostPhoto = String(hostProfile.photoURL || user.picture || '');
      const hostLevel = resolveUserLevel(hostProfile, 0);
      const hostVip = String(hostProfile.vipLabel || hostProfile.vipLevel || '');
      const hostAgency = String(hostProfile.agencyName || hostProfile.agencyBadge || '');
      const coverUrl = validCover || String(hostProfile.coverURL || '');
      const channel = safeChannel('party-' + user.uid.slice(0, 10) + '-' + randomUUID().slice(0, 8));
      const hostAgoraUid = makeUid(user.uid);
      const now = new Date();
      const nowMs = now.getTime();
      const ref = await db.collection('ppPartyRooms').add({
        ownerUid: user.uid,
        hostName,
        hostUsername,
        hostPublicId,
        hostPhoto,
        hostLevel,
        hostVip,
        hostAgency,
        hostMicOn: true,
        hostPresent: true,
        hostLastSeenAtMs: nowMs,
        hostLeftAtMs: null,
        emptySinceMs: null,
        coverUrl,
        region,
        title,
        description,
        privacy: body.privacy === 'Private' ? 'Private' : 'Public',
        seats,
        seatDesign: 'sun',
        roomTheme: 'midnight',
        roomBackground: 'moonlight',
        seatStyle: 'crystal',
        channel,
        status: 'active',
        hostGiftCoins: 0,
        heartCount: 0,
        kickedUids: [],
        latestNotice: null,
        music: null,
        members: [{
          uid: user.uid,
          agoraUid: hostAgoraUid,
          name: hostName,
          username: hostUsername,
          publicId: hostPublicId,
          photoURL: hostPhoto,
          level: hostLevel,
          vipLabel: hostVip,
          agencyBadge: hostAgency,
          seat: null,
          isHost: true,
          isModerator: false,
          micOn: true,
          joinedAt: now,
          lastSeenAtMs: nowMs,
        }],
        seatMembers: [],
        commentsCount: 0,
        createdAt: now,
        createdAtMs: nowMs,
      });
      void notifyFollowersAboutBroadcast(db, user.uid, hostName, hostPhoto, 'party', ref.id, title);
      return json({ roomId: ref.id, title, description, seats, coverUrl, region });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not create party room.', 500); }
  }],
  'POST /api/party/room/join': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string };
      if (!body.roomId) return error('Choose a party room first.', 400);
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'party');
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('This party room is no longer active.', 404);
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      const isHost = ownerUid === user.uid;

      // Server-side enforcement: Kick from current broadcast & Host Timed/Permanent Blocks
      if (!isHost) {
        const kickedUids = Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : [];
        if (kickedUids.includes(user.uid)) {
          return error('You were removed from this broadcast and cannot rejoin until the host starts a new room.', 403);
        }
        const activeBlock = await getActiveHostBlock(db, ownerUid, user.uid);
        if (activeBlock) {
          return error(formatHostBlockMessage(activeBlock), 403);
        }
      }

      // Immediately remove this user from any other room/live they were stuck in
      await cleanupUserOtherSessions(db, user.uid, { keepRoomId: body.roomId });

      const uid = makeUid(user.uid);
      const now = new Date();
      const nowMs = now.getTime();
      const members = Array.isArray(room.members) ? room.members : [];
      const [profileSnap, hostProfileSnap, modUids] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        db.collection('ppUsers').doc(ownerUid).get(),
        getHostModeratorUidSet(db, ownerUid),
      ]);
      const profile = profileSnap.data() || {};
      const hostProfile = hostProfileSnap.data() || {};
      const myName = String(profile.displayName || user.name || user.email?.split('@')[0] || 'Member');
      const myUsername = String(profile.username || '');
      const myPublicId = String(profile.publicId || profile.uniqueId || user.uid.slice(0, 8).toUpperCase());
      const myPhoto = String(profile.photoURL || user.picture || '');
      const myLevel = resolveUserLevel(profile, 0);
      const vipIdentity = extractUserVipIdentity(profile);
      const myVip = String(vipIdentity.vipLabel || profile.vipLabel || profile.vipLevel || '');
      const myAgency = String(profile.agencyName || profile.agencyBadge || '');
      const isModerator = !isHost && modUids.has(user.uid);
      const existingMember = members.find((m: any) => m.uid === user.uid);
      const normalized = members.filter((m: any) => m.uid !== user.uid);
      if (!isHost && !existingMember) {
        const appSettingsSnap = await db.collection('ppAdminConfig').doc('appSettings').get().catch(() => null);
        const appCfg = appSettingsSnap?.exists ? appSettingsSnap.data() || {} : {};
        const resolvedEntryEffect = await resolveEntryEffectForUser(db, profile, myLevel, {
          entryAnimationsEnabled: appCfg.entryAnimationsEnabled !== false,
        }).catch(() => null);
        const event = {
          uid: user.uid,
          name: myName,
          username: myUsername,
          publicId: myPublicId,
          level: myLevel,
          vipLabel: myVip,
          vipNumber: vipIdentity.vipNumber,
          isSvip: vipIdentity.isSvip,
          countryCode: String(profile.countryCode || '').trim().toUpperCase(),
          agencyBadge: myAgency,
          isModerator,
          photoURL: myPhoto,
          vipEntryBannerEnabled: appCfg.vipEntryBannersEnabled !== false,
          entryEffect: resolvedEntryEffect,
          joinedAt: now,
        };
        await ref.collection('joinEvents').add(event);
      }
      const nextMembers = [
        ...normalized.map((m: any) => ({ ...m, isModerator: !m.isHost && modUids.has(String(m.uid)) })),
        {
          uid: user.uid,
          agoraUid: uid,
          name: myName,
          username: myUsername,
          publicId: myPublicId,
          photoURL: myPhoto,
          level: myLevel,
          vipLabel: myVip,
          agencyBadge: myAgency,
          seat: existingMember?.seat ?? null,
          isHost,
          isModerator,
          micOn: isHost ? (room.hostMicOn !== false) : (existingMember?.micOn ?? false),
          giftCoins: Number(existingMember?.giftCoins || 0),
          joinedAt: now,
          lastSeenAtMs: nowMs,
        },
      ];
      const hostData = {
        uid: ownerUid,
        agoraUid: makeUid(ownerUid),
        name: String(hostProfile.displayName || (isHost ? myName : '') || room.hostName || 'Host'),
        username: String(hostProfile.username || room.hostUsername || ''),
        publicId: String(hostProfile.publicId || hostProfile.uniqueId || room.hostPublicId || ownerUid.slice(0, 8).toUpperCase()),
        level: resolveUserLevel(hostProfile, Number(room.hostLevel ?? 0)),
        vipLabel: String(hostProfile.vipLabel || hostProfile.vipLevel || room.hostVip || ''),
        agencyBadge: String(hostProfile.agencyName || hostProfile.agencyBadge || room.hostAgency || ''),
        photoURL: String(hostProfile.photoURL || (isHost ? myPhoto : '') || room.hostPhoto || ''),
        giftCoins: Number(room.hostGiftCoins || 0),
        micOn: room.hostMicOn !== false,
      };
      const updatePayload: Record<string, any> = { members: nextMembers, emptySinceMs: null };
      if (isHost) {
        updatePayload.hostPresent = true;
        updatePayload.hostLastSeenAtMs = nowMs;
        updatePayload.hostLeftAtMs = null;
        updatePayload.hostName = hostData.name;
        updatePayload.hostUsername = hostData.username;
        updatePayload.hostPublicId = hostData.publicId;
        updatePayload.hostPhoto = hostData.photoURL;
        updatePayload.hostLevel = hostData.level;
        updatePayload.hostVip = hostData.vipLabel;
        updatePayload.hostAgency = hostData.agencyBadge;
      }
      await ref.update(updatePayload);
      const rtc = await agoraCredentials(room.channel, uid, 'publisher');
      return json({
        ...rtc,
        profile: {
          uid: user.uid,
          agoraUid: uid,
          name: myName,
          username: myUsername,
          publicId: myPublicId,
          level: myLevel,
          vipLabel: myVip,
          agencyBadge: myAgency,
          isModerator,
          photoURL: myPhoto,
        },
        host: hostData,
        coverUrl: String(room.coverUrl || ''),
        roomTitle: String(room.title || ''),
        viewerCount: nextMembers.length,
        heartCount: Number(room.heartCount || 0),
        music: room.music || null,
        mySeat: existingMember?.seat ?? null,
        members: nextMembers.filter((m: any) => !m.isHost),
        moderatorUids: [...modUids],
        latestNotice: room.latestNotice || null,
        seatDesign: room.seatDesign || 'sun',
        roomTheme: room.roomTheme || 'midnight',
        roomBackground: room.roomBackground || 'moonlight',
        seatStyle: room.seatStyle || 'crystal',
        seats: Number(room.seats || 8),
        room: {
          id: ref.id,
          title: room.title,
          description: room.description,
          coverUrl: String(room.coverUrl || ''),
          hostName: hostData.name,
          seats: room.seats,
          members: nextMembers.length,
          seatDesign: room.seatDesign || 'sun',
          roomTheme: room.roomTheme || 'midnight',
          roomBackground: room.roomBackground || 'moonlight',
          seatStyle: room.seatStyle || 'crystal',
        },
        isHost,
        isModerator,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not join party room.', 500); }
  }],
  'GET /api/party/room/state/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(ctx.params.id);
      const snap = await ref.get();
      if (!snap.exists) return json({ status: 'ended', ended: true, roomTitle: '' });
      if (snap.data()?.status !== 'active') {
        return json({
          status: 'ended',
          ended: true,
          roomTitle: String(snap.data()?.title || 'Party Room'),
        });
      }
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      const callerUid = String(ctx.query?.uid || '').trim();

      // Reconcile host/member heartbeats & enforce 5-second auto-close if host left or room is empty
      const presence = await reconcilePartyRoomPresence(db, ref, room, callerUid);
      if (presence.ended) {
        return json({
          status: 'ended',
          ended: true,
          roomTitle: String(room.title || 'Party Room'),
        });
      }

      const [events, gifts, hostSnap, modUids, callerBlock, roomEventsSnap] = await Promise.all([
        ref.collection('joinEvents').orderBy('joinedAt', 'desc').limit(1).get(),
        ref.collection('gifts').orderBy('createdAt', 'desc').limit(12).get(),
        db.collection('ppUsers').doc(ownerUid).get(),
        getHostModeratorUidSet(db, ownerUid),
        callerUid && callerUid !== ownerUid ? getActiveHostBlock(db, ownerUid, callerUid) : Promise.resolve(null),
        ref.collection('roomEvents').orderBy('createdAtMs', 'desc').limit(14).get().catch(() => ({ docs: [] as any[] })),
      ]);
      const latestEntry = events.empty
        ? null
        : {
            id: events.docs[0].id,
            ...events.docs[0].data(),
            isModerator: modUids.has(String(events.docs[0].data()?.uid || '')),
          };
      const latestGifts = gifts.docs.map(d => ({ id:d.id, ...d.data(), createdAt:d.data().createdAt?.toDate?.()?.toISOString?.() || null }));
      const mappedPartyRoomEvents = (roomEventsSnap.docs || []).map((d: any) => ({
        id: d.id,
        ...d.data(),
        createdAt: d.data().createdAt?.toDate?.()?.toISOString?.() || null,
      }));
      const recentLevelUps = mappedPartyRoomEvents.filter((ev: any) => ev.type === 'level_up');
      const partyReactionCutoff = Date.now() - 14000;
      const recentReactions = mappedPartyRoomEvents
        .filter((ev: any) => ev.type === 'reaction' && Number(ev.createdAtMs || 0) >= partyReactionCutoff)
        .slice(0, 12);
      const hostProfile = hostSnap.data() || {};
      const members = presence.members;
      const hostMember = members.find((m: any) => m.isHost || m.uid === ownerUid);
      const kickedUids = Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : [];

      // Keep seated/active member avatars and levels fresh from persistent ppUsers
      const nonHostMembers = members.filter((m: any) => !m.isHost && m.uid !== ownerUid);
      const memberProfileMap = new Map<string, any>();
      const memberUidsToFetch = nonHostMembers.map((m: any) => String(m.uid || '')).filter(Boolean).slice(0, 30);
      if (memberUidsToFetch.length) {
        const snaps = await db.getAll(...memberUidsToFetch.map((u: string) => db.collection('ppUsers').doc(u)));
        snaps.forEach((s: any) => { if (s.exists) memberProfileMap.set(s.id, s.data() || {}); });
      }
      const enrichedMembers = nonHostMembers.map((m: any) => {
        const mp = memberProfileMap.get(String(m.uid || '')) || {};
        return {
          ...m,
          name: String(mp.displayName || m.name || 'Member'),
          photoURL: String(mp.photoURL || m.photoURL || ''),
          level: resolveUserLevel(mp, Number(m.level ?? 0)),
          vipLabel: String(mp.vipLabel || mp.vipLevel || m.vipLabel || ''),
          isModerator: modUids.has(String(m.uid)),
        };
      });
      return json({
        members: enrichedMembers,
        viewerCount: members.length,
        hostPresent: presence.hostPresent,
        heartCount: Number(room.heartCount || 0),
        roomTitle: String(room.title || ''),
        coverUrl: String(room.coverUrl || ''),
        music: room.music || null,
        latestEntry,
        latestGifts,
        recentLevelUps,
        recentReactions,
        latestNotice: room.latestNotice || null,
        moderatorUids: [...modUids],
        kickedUids,
        callerBlocked: callerBlock
          ? { type: callerBlock.type, message: formatHostBlockMessage(callerBlock), expiresAt: callerBlock.expiresAt }
          : null,
        seatDesign: room.seatDesign || 'sun',
        roomTheme: room.roomTheme || 'midnight',
        roomBackground: room.roomBackground || 'moonlight',
        seatStyle: room.seatStyle || 'crystal',
        seats: Number(room.seats || 8),
        host: {
          uid: ownerUid,
          agoraUid: hostMember?.agoraUid || makeUid(ownerUid),
          name: String(hostProfile.displayName || hostMember?.name || room.hostName || 'Host'),
          username: String(hostProfile.username || hostMember?.username || room.hostUsername || ''),
          publicId: String(hostProfile.publicId || hostProfile.uniqueId || hostMember?.publicId || room.hostPublicId || ownerUid.slice(0, 8).toUpperCase()),
          level: resolveUserLevel(hostProfile, Number(hostMember?.level ?? room.hostLevel ?? 0)),
          vipLabel: String(hostProfile.vipLabel || hostProfile.vipLevel || hostMember?.vipLabel || room.hostVip || ''),
          agencyBadge: String(hostProfile.agencyName || hostProfile.agencyBadge || hostMember?.agencyBadge || room.hostAgency || ''),
          photoURL: String(hostProfile.photoURL || hostMember?.photoURL || room.hostPhoto || ''),
          verifiedTag: Boolean(hostProfile.verifiedTag || hostProfile.kycStatus === 'approved'),
          giftCoins: Number(room.hostGiftCoins || 0),
          micOn: room.hostMicOn !== false,
        },
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load party state.', 500); }
  }],
  'POST /api/party/room/subscribe': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; connection_id?: string };
      if (!body.roomId || !body.connection_id) return error('Room and live connection are required.', 400);
      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const room = await roomRef.get();
      if (!room.exists || room.data()?.status !== 'active') return error('Party room is not active.', 404);
      await roomRef.collection('seatDesignSubscriptions').doc(String(body.connection_id)).set({ uid: user.uid, connectionId: String(body.connection_id), createdAt: new Date() });
      return json({ subscribed: true, seatDesign: room.data()?.seatDesign || 'sun' });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not subscribe to live seat updates.', 500); }
  }],
  'POST /api/party/room/unsubscribe': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; connection_id?: string };
      if (!body.roomId || !body.connection_id) return json({ unsubscribed: true });
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId).collection('seatDesignSubscriptions').doc(String(body.connection_id));
      const snap = await ref.get();
      if (snap.exists && snap.data()?.uid === user.uid) await ref.delete();
      return json({ unsubscribed: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not unsubscribe from live seat updates.', 500); }
  }],
  'POST /api/party/room/seat-design': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; seatDesign?: string };
      const allowed = ['sun', 'moon', 'aurora', 'lotus', 'ruby', 'crown', 'cyber', 'crystal', 'plus', 'diya', 'throne'];
      const seatDesign = String(body.seatDesign || '');
      if (!body.roomId || !allowed.includes(seatDesign)) return error('Choose a valid party seat design.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      if (snap.data()?.ownerUid !== user.uid) return error('Only the host can change the party seat design.', 403);
      await ref.update({ seatDesign, seatDesignUpdatedAt: new Date() });
      await notifyRoomSeatDesign(body.roomId, seatDesign);
      return json({ updated: true, seatDesign });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update party seat design.', 500); }
  }],
  'POST /api/party/room/appearance': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; roomTheme?: string; roomBackground?: string; seatDesign?: string; seatStyle?: string; seats?: number };
      if (!body.roomId) return error('Room ID is required.', 400);
      const allowedThemes = ['midnight', 'royal', 'ruby', 'emerald', 'obsidian', 'sunset', 'cyber', 'sakura'];
      const allowedBgs = [
        'moonlight', 'seaview', 'skyline', 'starry-sky', 'lantern-garden', 'sakura-moon', 'room-cover', 'royal-palace',
        'city', 'stars', 'aurora', 'fireflies', 'neon-grid', 'sakura-petals', 'ocean-wave', 'royal-curtain',
      ];
      const allowedDesigns = ['sun', 'moon', 'aurora', 'lotus', 'ruby', 'crown', 'cyber', 'crystal'];
      const allowedStyles = ['crystal', 'glass', 'gold', 'neon', 'velvet'];
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      if (snap.data()?.ownerUid !== user.uid) return error('Only the host can customize this party room.', 403);
      const updates: Record<string, any> = { appearanceUpdatedAt: new Date() };
      if (body.roomTheme && allowedThemes.includes(body.roomTheme)) updates.roomTheme = body.roomTheme;
      if (body.roomBackground && allowedBgs.includes(body.roomBackground)) updates.roomBackground = body.roomBackground;
      if (body.seatDesign && allowedDesigns.includes(body.seatDesign)) updates.seatDesign = body.seatDesign;
      if (body.seatStyle && allowedStyles.includes(body.seatStyle)) updates.seatStyle = body.seatStyle;
      if (body.seats && [4, 8, 12, 16].includes(Number(body.seats))) updates.seats = Number(body.seats);
      await ref.update(updates);
      if (updates.seatDesign) await notifyRoomSeatDesign(body.roomId, updates.seatDesign);
      return json({ updated: true, ...updates });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update room appearance.', 500); }
  }],
  'POST /api/party/room/mic': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; micOn?: boolean; targetUid?: string; kickSeat?: boolean };
      if (!body.roomId) return error('Party room is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      const room = snap.data()!;
      const isHost = room.ownerUid === user.uid;
      const targetUid = body.targetUid && isHost ? String(body.targetUid) : user.uid;
      const members = Array.isArray(room.members) ? room.members : [];
      const nextMic = Boolean(body.micOn);
      const updates: Record<string, any> = {};
      if (targetUid === room.ownerUid) {
        updates.hostMicOn = nextMic;
      }
      const hostForceMute = Boolean(isHost && targetUid !== room.ownerUid && !nextMic);
      updates.members = members.map((m: any) => {
        if (m.uid !== targetUid) return m;
        if (body.kickSeat && isHost && targetUid !== room.ownerUid) {
          return { ...m, seat: null, micOn: false, mutedByHost: false };
        }
        return { ...m, micOn: nextMic, mutedByHost: hostForceMute };
      });
      if (body.kickSeat && isHost && targetUid !== room.ownerUid) {
        const target = members.find((m: any) => m.uid === targetUid);
        if (room.music?.controllerUid === targetUid) {
          updates.music = null;
        }
        updates.latestNotice = {
          id: randomUUID(),
          type: 'remove_seat',
          targetUid,
          text: `${target?.name || 'Guest'} was removed from the stage seat.`,
          createdAt: Date.now(),
        };
      }
      await ref.update(updates);
      return json({ updated: true, targetUid, micOn: nextMic, members: updates.members.filter((m: any) => !m.isHost && m.uid !== room.ownerUid) });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update microphone state.', 500); }
  }],
  'GET /api/party/music/search': [async (ctx) => {
    try {
      const rawQ = String(ctx.query?.q || '').trim();
      const queryTerm = rawQ || 'Atif Aslam';
      const decodeHtml = (v: unknown) =>
        String(v || '')
          .replace(/&quot;/g, '"')
          .replace(/&#039;|&apos;/g, "'")
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .trim();

      const tracks: Array<{
        id: string;
        title: string;
        artist: string;
        album: string;
        artwork: string;
        previewUrl: string;
        fullUrl: string;
        durationMs: number;
        isFullSong: boolean;
        source: string;
      }> = [];
      const seenKeys = new Set<string>();

      const pushTrack = (t: (typeof tracks)[number]) => {
        if (!t.previewUrl || !t.previewUrl.startsWith('https://')) return;
        const key = `${t.title.toLowerCase()}__${t.artist.toLowerCase()}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        tracks.push(t);
      };

      // 1) Primary Full-Song Source: JioSaavn public API (real 3-7 min full songs in 160kbps/320kbps AAC/MP4, CORS *)
      try {
        const saavnUrl = `https://saavn.sumit.co/api/search/songs?query=${encodeURIComponent(queryTerm)}&limit=24`;
        const saavnRes = await fetch(saavnUrl, {
          signal: AbortSignal.timeout(7000),
          headers: { Accept: 'application/json', 'User-Agent': 'PardaisParty/1.0' },
        });
        if (saavnRes.ok) {
          const saavnJson = (await saavnRes.json()) as { data?: { results?: any[] } };
          const results = Array.isArray(saavnJson?.data?.results) ? saavnJson.data!.results! : [];
          for (const item of results) {
            const dlList: Array<{ quality?: string; url?: string }> = Array.isArray(item?.downloadUrl) ? item.downloadUrl : [];
            const preferred =
              dlList.find((d) => d?.quality === '160kbps' && d?.url) ||
              dlList.find((d) => d?.quality === '320kbps' && d?.url) ||
              dlList.find((d) => d?.quality === '96kbps' && d?.url) ||
              dlList[dlList.length - 1];
            const streamUrl = String(preferred?.url || '').trim();
            if (!streamUrl.startsWith('https://')) continue;
            const imgList: Array<{ quality?: string; url?: string }> = Array.isArray(item?.image) ? item.image : [];
            const artwork = String(imgList[imgList.length - 1]?.url || imgList[0]?.url || '').trim();
            const primaryArtists: string[] = Array.isArray(item?.artists?.primary)
              ? item.artists.primary.map((a: any) => decodeHtml(a?.name)).filter(Boolean)
              : [];
            const durationSec = Math.max(0, Number(item?.duration || 0));
            pushTrack({
              id: `saavn_${String(item?.id || randomUUID())}`,
              title: decodeHtml(item?.name || 'Untitled Song'),
              artist: primaryArtists.join(', ') || decodeHtml(item?.label || 'Artist'),
              album: decodeHtml(item?.album?.name || ''),
              artwork,
              previewUrl: streamUrl,
              fullUrl: streamUrl,
              durationMs: durationSec > 0 ? durationSec * 1000 : 210000,
              isFullSong: durationSec >= 45 || durationSec === 0,
              source: 'saavn',
            });
          }
        }
      } catch {
        // Fall through to secondary full-song source
      }

      // 2) Secondary Full-Song Source: Audius public API (full-length tracks when Saavn returns few results)
      if (tracks.length < 8) {
        try {
          const audiusUrl = `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(queryTerm)}&app_name=pardaisparty`;
          const audiusRes = await fetch(audiusUrl, {
            signal: AbortSignal.timeout(6500),
            headers: { Accept: 'application/json' },
          });
          if (audiusRes.ok) {
            const audiusJson = (await audiusRes.json()) as { data?: any[] };
            const items = Array.isArray(audiusJson?.data) ? audiusJson.data : [];
            for (const item of items.slice(0, 12)) {
              const tid = String(item?.id || '').trim();
              if (!tid || item?.is_streamable === false) continue;
              const streamUrl = `https://api.audius.co/v1/tracks/${encodeURIComponent(tid)}/stream?app_name=pardaisparty`;
              const durationSec = Math.max(0, Number(item?.duration || 0));
              const artwork = String(item?.artwork?.['480x480'] || item?.artwork?.['150x150'] || '').trim();
              pushTrack({
                id: `audius_${tid}`,
                title: decodeHtml(item?.title || 'Untitled Track'),
                artist: decodeHtml(item?.user?.name || item?.user?.handle || 'Artist'),
                album: decodeHtml(item?.genre || ''),
                artwork,
                previewUrl: streamUrl,
                fullUrl: streamUrl,
                durationMs: durationSec > 0 ? durationSec * 1000 : 180000,
                isFullSong: durationSec >= 45 || durationSec === 0,
                source: 'audius',
              });
            }
          }
        } catch {
          // Fall through if Audius is unreachable
        }
      }

      // 3) Last-resort fallback only if both full-song APIs returned zero tracks
      if (tracks.length === 0) {
        try {
          const url = `https://itunes.apple.com/search?term=${encodeURIComponent(queryTerm)}&media=music&entity=song&limit=16`;
          const res = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { Accept: 'application/json' } });
          if (res.ok) {
            const payload = (await res.json()) as { results?: any[] };
            const items = Array.isArray(payload.results) ? payload.results : [];
            for (const item of items) {
              if (typeof item?.previewUrl !== 'string' || !item.previewUrl.startsWith('https://')) continue;
              pushTrack({
                id: `itunes_${String(item.trackId || randomUUID())}`,
                title: String(item.trackName || 'Untitled Track'),
                artist: String(item.artistName || 'Unknown Artist'),
                album: String(item.collectionName || ''),
                artwork: String(item.artworkUrl100 || item.artworkUrl60 || '').replace('100x100bb', '240x240bb'),
                previewUrl: String(item.previewUrl),
                fullUrl: String(item.previewUrl),
                durationMs: 30000,
                isFullSong: false,
                source: 'itunes',
              });
            }
          }
        } catch {
          // ignore
        }
      }

      return json({ query: queryTerm, tracks });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not search songs right now.', 500); }
  }],
  'POST /api/party/room/music': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        roomId?: string;
        action?: 'play' | 'pause' | 'stop' | 'release';
        positionSec?: number;
        sourceType?: 'catalog' | 'local' | 'rtc';
        rtcPublished?: boolean;
        track?: {
          id?: string;
          title?: string;
          artist?: string;
          artwork?: string;
          previewUrl?: string;
          fullUrl?: string;
          durationMs?: number;
          isFullSong?: boolean;
        };
      };
      if (!body.roomId) return error('Party room is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const userProfileSnap = await db.collection('ppUsers').doc(user.uid).get();
      const userProfile = userProfileSnap.data() || {};

      const outcome = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists || snap.data()?.status !== 'active') throw new Error('Party room is not active.');
        const room = snap.data()!;
        const members = Array.isArray(room.members) ? room.members : [];
        const isHost = String(room.ownerUid) === user.uid;
        const myMember = members.find((m: any) => String(m?.uid || '') === user.uid);
        const mySeat = isHost ? 0 : (myMember?.seat ?? null);

        // Strict server-side authorization: ONLY Host or Seated Guests may control room music. Viewers are denied.
        if (!isHost && mySeat === null) {
          const err: any = new Error('Only the room host or seated guests can control party music.');
          err.statusCode = 403;
          throw err;
        }

        const prevMusic = room.music || null;
        const prevVersion = Number(prevMusic?.version || 0);
        const controllerName = String(userProfile.displayName || myMember?.name || user.name || 'Host');
        const nowMs = Date.now();

        if (body.action === 'stop' || body.action === 'release') {
          const canStop =
            isHost ||
            !prevMusic?.controllerUid ||
            prevMusic.controllerUid === user.uid;
          if (!canStop) {
            const err: any = new Error('Another seated speaker currently controls room music. Play a track to take over.');
            err.statusCode = 409;
            throw err;
          }
          const updates: Record<string, any> = { music: null };
          if (prevMusic && body.action === 'stop') {
            updates.latestNotice = {
              id: randomUUID(),
              type: 'music_stopped',
              text: `${controllerName} stopped room music.`,
              createdAt: nowMs,
            };
          }
          tx.update(ref, updates);
          return { music: null, handedOver: false };
        }

        const sourceType = body.sourceType === 'local' || body.sourceType === 'rtc' ? body.sourceType : 'catalog';
        const rawUrl = String(body.track?.fullUrl || body.track?.previewUrl || prevMusic?.fullUrl || prevMusic?.previewUrl || '').trim();
        if (sourceType === 'catalog' && !rawUrl.startsWith('https://')) {
          throw new Error('Choose a valid song track.');
        }

        const handedOver = Boolean(
          prevMusic?.controllerUid &&
          prevMusic.controllerUid !== user.uid &&
          prevMusic.playing,
        );
        const isPause = body.action === 'pause';
        const musicState = {
          id: String(body.track?.id || prevMusic?.id || randomUUID()),
          title: String(body.track?.title || prevMusic?.title || 'Party Music').slice(0, 120),
          artist: String(body.track?.artist || prevMusic?.artist || controllerName).slice(0, 100),
          artwork: String(body.track?.artwork || prevMusic?.artwork || '').slice(0, 400),
          previewUrl: sourceType === 'catalog' ? rawUrl.slice(0, 600) : '',
          fullUrl: sourceType === 'catalog' ? rawUrl.slice(0, 600) : '',
          durationMs: Math.max(0, Number(body.track?.durationMs ?? prevMusic?.durationMs ?? 0)),
          isFullSong: body.track?.isFullSong ?? prevMusic?.isFullSong ?? true,
          rtcPublished: Boolean(body.rtcPublished),
          sourceType,
          playing: !isPause,
          version: prevVersion + 1,
          controllerUid: user.uid,
          controllerName,
          controllerSeat: mySeat,
          startedAt: nowMs,
          positionSec: Math.max(0, Number(body.positionSec || 0)),
          updatedAt: nowMs,
          startedBy: user.uid,
        };

        const updates: Record<string, any> = { music: musicState };
        if (handedOver) {
          updates.latestNotice = {
            id: randomUUID(),
            type: 'music_handover',
            text: `${controllerName} took over room music: ${musicState.title}`,
            createdAt: nowMs,
          };
        }
        tx.update(ref, updates);
        return { music: musicState, handedOver };
      });

      return json(outcome);
    } catch (e: any) {
      return error(e instanceof Error ? e.message : 'Could not update room music.', Number(e?.statusCode) || 500);
    }
  }],
  'POST /api/party/room/seat': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; seat?: number };
      const seat = Number(body.seat);
      if (!body.roomId || !Number.isInteger(seat) || seat < 1) return error('Choose a valid seat.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      if (ownerUid !== user.uid) {
        const kickedUids = Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : [];
        if (kickedUids.includes(user.uid)) return error('You were removed from this broadcast.', 403);
        const block = await getActiveHostBlock(db, ownerUid, user.uid);
        if (block) return error(formatHostBlockMessage(block), 403);
      }
      if (seat > Number(room.seats || 8)) return error('This seat is outside the room layout.', 400);
      const members = Array.isArray(room.members) ? room.members : [];
      if (members.some((m: any) => m.seat === seat && m.uid !== user.uid)) return error('This seat is already occupied.', 409);
      const [profileSnap, modUids] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        getHostModeratorUidSet(db, ownerUid),
      ]);
      const profile = profileSnap.data() || {};
      const myName = String(profile.displayName || user.name || user.email?.split('@')[0] || 'Member');
      const myUsername = String(profile.username || '');
      const myPublicId = String(profile.publicId || profile.uniqueId || user.uid.slice(0, 8).toUpperCase());
      const myPhoto = String(profile.photoURL || user.picture || '');
      const myLevel = resolveUserLevel(profile, 0);
      const myVip = String(profile.vipLabel || profile.vipLevel || '');
      const myAgency = String(profile.agencyName || profile.agencyBadge || '');
      const isModerator = modUids.has(user.uid);
      const next = members.map((m: any) =>
        m.uid === user.uid
          ? { ...m, name: myName, username: myUsername, publicId: myPublicId, photoURL: myPhoto, level: myLevel, vipLabel: myVip, agencyBadge: myAgency, isModerator, seat, micOn: true, mutedByHost: false }
          : m
      );
      if (!next.some((m: any) => m.uid === user.uid)) {
        next.push({
          uid: user.uid,
          agoraUid: makeUid(user.uid),
          name: myName,
          username: myUsername,
          publicId: myPublicId,
          photoURL: myPhoto,
          level: myLevel,
          vipLabel: myVip,
          agencyBadge: myAgency,
          isModerator,
          seat,
          micOn: true,
          mutedByHost: false,
          giftCoins: 0,
          joinedAt: new Date(),
        });
      }
      await ref.update({ members: next });
      return json({ seated: true, members: next.filter((m: any) => !m.isHost && m.uid !== ownerUid) });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not take seat.', 500); }
  }],
  'POST /api/party/room/leave-seat': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string };
      if (!body.roomId) return error('Party room is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists) return error('Party room not found.', 404);
      const room = snap.data() || {};
      const members = (room.members || []).map((m: any) => m.uid === user.uid ? { ...m, seat: null, micOn: false } : m);
      const updates: Record<string, any> = { members };
      if (room.music?.controllerUid === user.uid) {
        updates.music = null;
        updates.latestNotice = {
          id: randomUUID(),
          type: 'music_stopped',
          text: `${room.music?.controllerName || 'Speaker'} stepped off stage and stopped room music.`,
          createdAt: Date.now(),
        };
      }
      await ref.update(updates);
      return json({ leftSeat: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not leave seat.', 500); }
  }],
  'POST /api/party/room/comment': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; text?: string; replyTo?: any };
      const text = String(body.text || '').trim().slice(0, 500);
      if (!body.roomId || !text) return error('Write a comment first.', 400);

      // Server-side rate limiting & duplicate spam prevention
      const nowMs = Date.now();
      const rateKey = `${body.roomId}:${user.uid}`;
      const prevRate = partyCommentRateMap.get(rateKey);
      if (prevRate && nowMs - prevRate.lastAt < 1100) {
        return error('Please slow down before sending another comment.', 429);
      }
      if (prevRate && prevRate.lastText === text.toLowerCase() && nowMs - prevRate.lastAt < 5000) {
        return error('Please avoid sending duplicate comments.', 429);
      }

      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await roomRef.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party is no longer active.', 404);
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      const isHost = ownerUid === user.uid;

      if (!isHost) {
        const kickedUids = Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : [];
        if (kickedUids.includes(user.uid)) return error('You were removed from this broadcast.', 403);
        const block = await getActiveHostBlock(db, ownerUid, user.uid);
        if (block) return error(formatHostBlockMessage(block), 403);
      }

      const [profileSnap, modUids] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        getHostModeratorUidSet(db, ownerUid),
      ]);
      const profile = profileSnap.data() || {};
      const mentions = [...new Set((text.match(/@([A-Za-z0-9_.-]{2,32})/g) || []).map((m) => m.slice(1).toLowerCase()))].slice(0, 8);
      const replySafe = body.replyTo && typeof body.replyTo === 'object'
        ? {
            id: String(body.replyTo.id || '').slice(0, 80),
            uid: String(body.replyTo.uid || '').slice(0, 80),
            name: String(body.replyTo.name || '').slice(0, 60),
            text: String(body.replyTo.text || '').slice(0, 120),
          }
        : null;

      const commentPayload = {
        uid: user.uid,
        name: String(profile.displayName || user.name || 'Member'),
        username: String(profile.username || ''),
        publicId: String(profile.publicId || profile.uniqueId || user.uid.slice(0, 8).toUpperCase()),
        photoURL: String(profile.photoURL || user.picture || ''),
        level: resolveUserLevel(profile, 0),
        vipLabel: String(profile.vipLabel || profile.vipLevel || ''),
        agencyBadge: String(profile.agencyName || profile.agencyBadge || ''),
        isHost,
        isModerator: !isHost && modUids.has(user.uid),
        text,
        mentions,
        replyTo: replySafe,
        edited: false,
        createdAt: new Date(),
      };
      const ref = await roomRef.collection('comments').add(commentPayload);
      partyCommentRateMap.set(rateKey, { lastAt: nowMs, lastText: text.toLowerCase() });
      return json({ created: true, id: ref.id, comment: { id: ref.id, ...commentPayload, createdAt: commentPayload.createdAt.toISOString() } });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not post comment.', 500); }
  }],
  'GET /api/party/room/comments/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const limitNum = Math.min(150, Math.max(15, Number(ctx.query?.limit || 80)));
      const roomRef = db.collection('ppPartyRooms').doc(ctx.params.id);
      const [roomSnap, snap] = await Promise.all([
        roomRef.get(),
        roomRef.collection('comments').orderBy('createdAt', 'desc').limit(limitNum).get(),
      ]);
      const ownerUid = String(roomSnap.data()?.ownerUid || '');
      const modUids = ownerUid ? await getHostModeratorUidSet(db, ownerUid) : new Set<string>();
      const comments = snap.docs
        .map((d) => {
          const data = d.data();
          const uid = String(data.uid || '');
          return {
            id: d.id,
            ...data,
            isHost: ownerUid ? uid === ownerUid : Boolean(data.isHost),
            isModerator: ownerUid ? uid !== ownerUid && modUids.has(uid) : Boolean(data.isModerator),
            createdAt: data.createdAt?.toDate?.()?.toISOString?.() || (typeof data.createdAt === 'string' ? data.createdAt : null),
          };
        })
        .reverse();
      return json({ comments });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load comments.', 500); }
  }],
  'POST /api/party/room/comment/update': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; commentId?: string; text?: string };
      const text = String(body.text || '').trim().slice(0, 500);
      if (!body.roomId || !body.commentId || !text) return error('Comment text is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId).collection('comments').doc(body.commentId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.uid !== user.uid) return error('You can only edit your own comment.', 403);
      await ref.update({ text, edited: true, updatedAt: new Date() });
      return json({ updated: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update comment.', 500); }
  }],
  'POST /api/party/room/comment/delete': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; commentId?: string };
      if (!body.roomId || !body.commentId) return error('Comment is required.', 400);
      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const commentRef = roomRef.collection('comments').doc(body.commentId);
      const [roomSnap, commentSnap] = await Promise.all([roomRef.get(), commentRef.get()]);
      if (!commentSnap.exists) return error('Comment not found.', 404);
      const comment = commentSnap.data()!;
      const ownerUid = String(roomSnap.data()?.ownerUid || '');
      const isAuthor = comment.uid === user.uid;
      const isHost = ownerUid === user.uid;
      const modUids = ownerUid ? await getHostModeratorUidSet(db, ownerUid) : new Set<string>();
      const isModerator = !isHost && modUids.has(user.uid);
      if (!isAuthor && !isHost && !isModerator) {
        return error('Only the author, host, or a room moderator can delete this comment.', 403);
      }
      await commentRef.delete();
      if (!isAuthor) {
        await logPartyModerationAction(db, body.roomId, ownerUid, {
          action: 'delete_comment',
          actorUid: user.uid,
          actorRole: isHost ? 'host' : 'moderator',
          targetUid: String(comment.uid || ''),
          detail: `Deleted comment by ${comment.name || 'Member'}`,
        });
      }
      return json({ deleted: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not delete comment.', 500); }
  }],
  'POST /api/party/room/comments/clear': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string };
      if (!body.roomId) return error('Party room is required.', 400);
      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const roomSnap = await roomRef.get();
      if (!roomSnap.exists || roomSnap.data()?.ownerUid !== user.uid) {
        return error('Only the host can clear room comment history.', 403);
      }
      const snap = await roomRef.collection('comments').limit(200).get();
      const batch = db.batch();
      snap.docs.forEach((docSnap: any) => batch.delete(docSnap.ref));
      await batch.commit();
      await roomRef.update({
        latestNotice: {
          id: randomUUID(),
          type: 'clear_chat',
          text: 'The host cleared the room comment history.',
          createdAt: Date.now(),
        },
      });
      await logPartyModerationAction(db, body.roomId, user.uid, {
        action: 'clear_comments',
        actorUid: user.uid,
        actorRole: 'host',
        targetUid: '',
        detail: `Cleared ${snap.docs.length} room comments`,
      });
      return json({ cleared: true, count: snap.docs.length });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not clear comments.', 500); }
  }],
  'POST /api/party/room/heart': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; count?: number };
      if (!body.roomId) return error('Party room is required.', 400);
      const count = Math.min(25, Math.max(1, Math.floor(Number(body.count || 1))));
      const nowMs = Date.now();
      const heartKey = `${body.roomId}:${user.uid}`;
      const lastHeartAt = partyHeartRateMap.get(heartKey) || 0;
      if (nowMs - lastHeartAt < 250) {
        return json({ sent: true, throttled: true });
      }
      partyHeartRateMap.set(heartKey, nowMs);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const heartCount = await db.runTransaction(async (tx: any) => {
        const snap = await tx.get(ref);
        if (!snap.exists || snap.data()?.status !== 'active') throw new Error('Party is not active.');
        const nextCount = Number(snap.data()?.heartCount || 0) + count;
        tx.update(ref, { heartCount: nextCount });
        return nextCount;
      });
      return json({ sent: true, heartCount });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send heart.', 500); }
  }],
  'POST /api/party/room/reaction': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        roomId?: string;
        reactionType?: 'emoji' | 'sound';
        emoji?: string;
        emojiId?: string;
        emojiLabel?: string;
        emojiAnim?: string;
        soundId?: string;
      };
      const roomId = String(body.roomId || '').trim();
      const reactionType = body.reactionType === 'sound' ? 'sound' : 'emoji';
      if (!roomId) return error('Party room is required.', 400);
      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(roomId);
      const [roomSnap, userSnap] = await Promise.all([
        roomRef.get(),
        db.collection('ppUsers').doc(user.uid).get(),
      ]);
      if (!roomSnap.exists || roomSnap.data()?.status !== 'active') {
        return error('Party room is not active.', 404);
      }
      const room = roomSnap.data() || {};
      const profile = userSnap.data() || {};
      const members = Array.isArray(room.members) ? room.members : [];
      const me = members.find((m: any) => String(m?.uid || '') === user.uid);
      const isHost = String(room.ownerUid || room.hostUid || '') === user.uid;
      const now = new Date();
      const nowMs = now.getTime();

      let payload: Record<string, any> = {
        type: 'reaction',
        reactionType,
        uid: user.uid,
        name: String(profile.displayName || me?.name || user.name || 'Member'),
        photoURL: String(profile.photoURL || me?.photoURL || ''),
        isHost,
        seat: isHost ? 'host' : typeof me?.seat === 'number' ? me.seat : null,
        createdAt: now,
        createdAtMs: nowMs,
      };

      if (reactionType === 'sound') {
        await ensureDefaultFunnySoundsSeeded(db);
        const soundId = String(body.soundId || '').trim();
        const soundSnap = soundId ? await db.collection('ppFunnySounds').doc(soundId).get() : null;
        if (!soundSnap?.exists) return error('Funny sound not found.', 404);
        const sound = normalizeFunnySoundDoc(soundSnap.id, soundSnap.data());
        if (!sound.active) return error('This sound is disabled.', 400);
        payload = {
          ...payload,
          soundId: sound.id,
          soundName: sound.name,
          emoji: sound.emoji,
          audioUrl: sound.audioUrl,
          synthPreset: sound.synthPreset,
          volume: sound.volume,
        };
      } else {
        payload = {
          ...payload,
          emoji: String(body.emoji || '😂').trim().slice(0, 12),
          emojiId: String(body.emojiId || 'laugh').trim().slice(0, 32),
          emojiLabel: String(body.emojiLabel || '').trim().slice(0, 32),
          emojiAnim: String(body.emojiAnim || 'bounce').trim().slice(0, 24),
        };
      }

      const eventId = `prx_${nowMs}_${randomUUID().slice(0, 6)}`;
      await roomRef.collection('roomEvents').doc(eventId).set(payload);
      return json({ ok: true, reaction: { id: eventId, ...payload, createdAt: now.toISOString() } });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not send room reaction.', 400);
    }
  }],
  'POST /api/party/wallet': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const allowedTestEmails = new Set(['pardaisliveofficial@gmail.com', 'alphamateapp@gmail.com']);
      const accountEmail = String(user.email || '').trim().toLowerCase();
      let testCreditGranted = false;
      if (allowedTestEmails.has(accountEmail)) {
        const profileRef = db.collection('ppUsers').doc(user.uid);
        const grantRef = db.collection('ppTestCreditGrants').doc(user.uid);
        await db.runTransaction(async tx => {
          const [profileSnap, grantSnap] = await Promise.all([tx.get(profileRef), tx.get(grantRef)]);
          if (!profileSnap.exists) throw new Error('Pardais Party profile was not found for this signed-in account.');
          if (grantSnap.exists) return;
          const current = profileSnap.data() || {};
          const balance = Math.max(0, Number(current.coinBalance ?? current.coinsBalance ?? current.walletCoins ?? 0));
          const amount = 2000000;
          tx.set(profileRef, { coinBalance: balance + amount, updatedAt: new Date() }, { merge: true });
          tx.create(grantRef, { uid: user.uid, email: accountEmail, amount, type: 'owner_test_credit', createdAt: new Date() });
          tx.create(db.collection('ppWalletTransactions').doc(), {
            uid: user.uid, type: 'test_credit', coinDelta: amount,
            note: 'One-time Pardais Party owner testing Coins', createdAt: new Date()
          });
          testCreditGranted = true;
        });
      }
      const profile = (await db.collection('ppUsers').doc(user.uid).get()).data() || {};
      const coinBalance = Math.max(0, Math.floor(Number(profile.coinBalance ?? profile.coinsBalance ?? profile.walletCoins ?? 0)));
      const earningDiamonds = Math.max(0, Math.floor(Number(profile.earningDiamonds ?? profile.diamondsBalance ?? profile.walletDiamonds ?? 0)));
      const kycStatus = String(profile.kycStatus || (profile.verifiedTag ? 'approved' : 'none'));
      const verifiedTag = Boolean(profile.verifiedTag || kycStatus === 'approved');
      const [transactionsSnap, withdrawsSnap, notificationsSnap, withdrawConfig, levelConfig] = await Promise.all([
        db.collection('ppWalletTransactions').where('uid', '==', user.uid).limit(120).get(),
        db.collection('ppWithdrawRequests').where('uid', '==', user.uid).limit(40).get(),
        db.collection('ppUserNotifications').where('uid', '==', user.uid).limit(30).get(),
        getWithdrawConfig(db),
        getLevelConfig(db),
      ]);
      const qualifyingSpent = Math.max(
        0,
        Math.floor(Number(profile.totalQualifyingCoinsSpent ?? profile.totalCoinsGifted ?? 0)),
      );
      const effectiveLevel = resolveUserLevel(profile, 0);
      const levelProgress = computeLevelProgress(qualifyingSpent, levelConfig.levels, effectiveLevel);
      const allTransactions = transactionsSnap.docs
        .map(d => {
          const x = d.data() || {};
          const coinDelta = Math.trunc(Number(x.coinDelta || 0));
          const diamondDelta = Math.trunc(Number(x.diamondDelta || 0));
          const inferredWalletType =
            x.walletType === 'gifting' || x.walletType === 'earning'
              ? x.walletType
              : diamondDelta !== 0 && coinDelta === 0
              ? 'earning'
              : 'gifting';
          return {
            id: d.id,
            ...x,
            walletType: inferredWalletType,
            coinDelta,
            diamondDelta,
            status: String(x.status || 'completed'),
            description: String(x.description || x.note || x.type || 'Transaction'),
            createdAt: x.createdAt?.toDate?.()?.toISOString?.() || null,
          };
        })
        .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

      const giftingTransactions = allTransactions
        .filter((tx: any) => tx.walletType === 'gifting' || (tx.walletType !== 'earning' && tx.coinDelta !== 0))
        .slice(0, 40);
      const earningTransactions = allTransactions
        .filter((tx: any) => tx.walletType === 'earning' || (tx.walletType !== 'gifting' && tx.diamondDelta !== 0))
        .slice(0, 40);
      const transactions = allTransactions.slice(0, 40);

      const withdrawRequests = withdrawsSnap.docs
        .map(d => {
          const x = d.data() || {};
          return {
            id: d.id,
            ...x,
            status: String(x.status || 'pending'),
            refunded: Boolean(x.refunded),
            reason: String(x.reason || x.rejectionReason || ''),
            paymentReference: String(x.paymentReference || ''),
            statusHistory: Array.isArray(x.statusHistory)
              ? x.statusHistory.map((h: any) => ({
                  ...h,
                  at: h?.at?.toDate?.()?.toISOString?.() || (typeof h?.at === 'string' ? h.at : null),
                }))
              : [],
            createdAt: x.createdAt?.toDate?.()?.toISOString?.() || null,
            updatedAt: x.updatedAt?.toDate?.()?.toISOString?.() || null,
            reviewedAt: x.reviewedAt?.toDate?.()?.toISOString?.() || null,
          };
        })
        .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
        .slice(0, 30);

      const notifications = notificationsSnap.docs
        .map(d => {
          const x = d.data() || {};
          return {
            id: d.id,
            type: String(x.type || 'info'),
            title: String(x.title || 'Wallet Update'),
            message: String(x.message || ''),
            relatedId: String(x.relatedId || ''),
            read: Boolean(x.read),
            createdAt: x.createdAt?.toDate?.()?.toISOString?.() || null,
          };
        })
        .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
        .slice(0, 15);

      return json({
        coinBalance,
        earningDiamonds,
        level: levelProgress.level,
        totalQualifyingCoinsSpent: qualifyingSpent,
        levelProgress,
        kycStatus,
        verifiedTag,
        minWithdrawDiamonds: withdrawConfig.minWithdrawDiamonds,
        withdrawDiamondsPerPkr: withdrawConfig.withdrawDiamondsPerPkr,
        diamondsPerPkr: withdrawConfig.withdrawDiamondsPerPkr,
        withdrawEnabled: withdrawConfig.withdrawEnabled,
        withdrawRateLabel: withdrawConfig.withdrawRateLabel,
        exchangeRateLabel: '1 Diamond = 1 Coin',
        coinsPerPkr: 10,
        hostSharePercent: 60,
        appSharePercent: 40,
        allowedCombos: ALLOWED_GIFT_COMBOS,
        testCreditGranted,
        transactions,
        giftingTransactions,
        earningTransactions,
        withdrawRequests,
        notifications,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load wallet.', 500); }
  }],
  'POST /api/party/gifts/catalog': [async (ctx) => {
    try {
      await verifiedUser(ctx);
      const { db } = await services();
      await ensureDefaultGiftsSeeded(db);
      const snap = await db.collection('ppGiftCatalog').where('active', '==', true).limit(200).get();
      const gifts = snap.docs
        .map((d) => normalizeGiftDoc(d.id, d.data()))
        .filter((g) => g.coins > 0)
        .sort((a, b) => a.displayOrder - b.displayOrder || a.coins - b.coins || a.name.localeCompare(b.name));
      return json({ gifts });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load gift catalogue.', 500); }
  }],
  'POST /api/party/room/gift': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?:string; giftId?:string; recipientUids?:string[]; quantity?:number; idempotencyKey?:string };
      const recipientUids = Array.isArray(body.recipientUids)
        ? [...new Set(body.recipientUids.map((u) => String(u || '').trim()).filter(Boolean))]
        : [];
      const idempotencyKey = sanitizeIdempotencyKey(body.idempotencyKey);
      if (!body.roomId || !body.giftId || !recipientUids.length || recipientUids.length > 17) {
        return error('Choose a gift and at least one recipient (max 17).', 400);
      }
      if (recipientUids.includes(user.uid)) {
        return error('You cannot include yourself as a gift recipient.', 400);
      }
      let quantity: number;
      try {
        quantity = normalizeComboQuantity(body.quantity ?? 1);
      } catch (qErr) {
        return error(qErr instanceof Error ? qErr.message : 'Invalid gift combo.', 400);
      }
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');
      const levelConfig = await getLevelConfig(db);
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const senderRef = db.collection('ppUsers').doc(user.uid);
      const giftRef = db.collection('ppGiftCatalog').doc(body.giftId);
      const idempRef = idempotencyKey ? db.collection('ppWalletIdempotency').doc(`party_gift_${user.uid}_${idempotencyKey}`) : null;
      const result = await db.runTransaction(async tx => {
        if (idempRef) {
          const prevIdemp = await tx.get(idempRef);
          if (prevIdemp.exists) return prevIdemp.data()!.response;
        }
        const [roomSnap, senderSnap, giftSnap] = await Promise.all([tx.get(roomRef), tx.get(senderRef), tx.get(giftRef)]);
        if (!roomSnap.exists || roomSnap.data()?.status !== 'active') throw new Error('Party is not active.');
        if (!senderSnap.exists) throw new Error('Your account profile is missing.');
        if (!giftSnap.exists || giftSnap.data()?.active !== true) throw new Error('This gift is not available.');
        const room = roomSnap.data()!;
        const gift = giftSnap.data()!;
        const members = Array.isArray(room.members) ? room.members : [];
        const validUids = new Set([String(room.ownerUid), ...members.map((m:any) => String(m.uid))]);
        if (recipientUids.some(uid => !validUids.has(uid))) {
          throw new Error('One or more recipients are no longer in this room.');
        }
        const sender = senderSnap.data()!;
        const balance = Math.max(0, Math.floor(Number(sender.coinBalance ?? sender.coinsBalance ?? sender.walletCoins ?? 0)));
        const unitCoins = Math.floor(Number(gift.coins ?? gift.coinValue ?? 0));
        if (!Number.isSafeInteger(unitCoins) || unitCoins <= 0) throw new Error('Gift coin price is invalid.');

        const calc = calculateMultiRecipientGift(unitCoins, quantity, recipientUids.length);
        if (balance < calc.totalCoins) {
          throw new Error(`Insufficient Gifting Wallet balance. Required: ${calc.totalCoins.toLocaleString()} Coins, available: ${balance.toLocaleString()} Coins.`);
        }
        const newBalance = balance - calc.totalCoins;
        const recipientRefs = recipientUids.map(uid => db.collection('ppUsers').doc(uid));
        const recipientSnaps = await Promise.all(recipientRefs.map(ref => tx.get(ref)));
        const now = new Date();
        const senderName = String(sender.displayName || user.name || 'Member');
        const senderPhoto = String(sender.photoURL || user.picture || '');
        const giftName = String(gift.name || 'Gift');

        const levelOutcome = applyQualifyingGiftSpendInTx(tx, db, {
          uid: user.uid,
          displayName: senderName,
          photoURL: senderPhoto,
          senderData: sender,
          coinsSpent: calc.totalCoins,
          roomType: 'party',
          roomId: body.roomId!,
          levelConfig,
          now,
        });

        const senderUpdates:any = {
          coinBalance: newBalance,
          totalGiftsSent: Math.max(0, Math.floor(Number(sender.totalGiftsSent || 0))) + recipientUids.length * calc.comboQuantity,
          ...levelOutcome.senderLevelPatch,
          updatedAt: now,
        };
        const roomUpdates:any = {};
        let hostGiftCoins = Math.max(0, Math.floor(Number(room.hostGiftCoins || 0)));
        let nextMembers = members.map((m: any) =>
          String(m.uid) === user.uid ? { ...m, level: levelOutcome.newLevel } : m
        );
        if (String(room.ownerUid) === user.uid) {
          roomUpdates.hostLevel = levelOutcome.newLevel;
        }

        const ledgerRef = db.collection('ppAppGiftLedger').doc();
        const giftEvents:any[] = [];
        const recipientSummary: Array<{ uid: string; name: string; coins: number; diamonds: number; commission: number }> = [];

        recipientUids.forEach((uid, index) => {
          const member = members.find((m:any) => String(m.uid) === uid);
          const recipientName = uid === String(room.ownerUid) ? String(room.hostName || 'Host') : String(member?.name || 'Member');
          const recipientProfile = recipientSnaps[index].data() || {};
          const recPrevDiamonds = Math.max(0, Math.floor(Number(recipientProfile.earningDiamonds ?? recipientProfile.diamondsBalance ?? 0)));
          const recNewDiamonds = recPrevDiamonds + calc.perRecipientDiamonds;

          if (recipientSnaps[index].exists) {
            tx.update(recipientRefs[index], {
              earningDiamonds: recNewDiamonds,
              totalGiftsReceived: Math.max(0, Math.floor(Number(recipientProfile.totalGiftsReceived || 0))) + calc.comboQuantity,
              updatedAt: now,
            });
          } else {
            tx.set(recipientRefs[index], {
              uid,
              publicId: generatePermanentPublicId(uid),
              displayName: recipientName,
              accountStatus: 'active',
              coinBalance: 0,
              earningDiamonds: recNewDiamonds,
              totalQualifyingCoinsSpent: 0,
              totalCoinsGifted: 0,
              totalGiftsSent: 0,
              totalGiftsReceived: calc.comboQuantity,
              level: 0,
              createdAt: now,
              updatedAt: now,
            }, { merge: true });
          }
          if (uid === String(room.ownerUid)) {
            hostGiftCoins += calc.perRecipientCoins;
          } else {
            nextMembers = nextMembers.map((m:any) =>
              String(m.uid) === uid ? { ...m, giftCoins: Math.max(0, Math.floor(Number(m.giftCoins || 0))) + calc.perRecipientCoins } : m
            );
          }

          const eventRef = roomRef.collection('gifts').doc();
          const event = {
            senderUid: user.uid,
            senderName,
            senderLevel: levelOutcome.newLevel,
            recipientUid: uid,
            recipientName,
            giftId: body.giftId,
            giftName,
            unitCoins: calc.unitCoins,
            comboIndex: calc.comboQuantity,
            comboQuantity: calc.comboQuantity,
            coins: calc.perRecipientCoins,
            totalCoins: calc.perRecipientCoins,
            recipientDiamonds: calc.perRecipientDiamonds,
            hostDiamonds: calc.perRecipientDiamonds,
            platformCommission: calc.perRecipientCommission,
            appCoins: calc.perRecipientCommission,
            imageUrl: gift.imageUrl || gift.pngUrl || '',
            animationUrl: gift.animationUrl || gift.webmUrl || '',
            animationType: detectAnimationType(gift.animationUrl || gift.webmUrl || '', gift.animationType),
            opacity: clampOpacity(gift.opacity, 0.9),
            volume: clampVolume(gift.volume, 1),
            ledgerId: ledgerRef.id,
            createdAt: now,
          };
          tx.set(eventRef, event);
          giftEvents.push({ id: eventRef.id, ...event });

          const rTxRef = db.collection('ppWalletTransactions').doc();
          tx.set(rTxRef, {
            transactionId: rTxRef.id,
            uid,
            walletType: 'earning',
            type: 'gift_received',
            amount: calc.perRecipientDiamonds,
            coinDelta: 0,
            diamondDelta: calc.perRecipientDiamonds,
            previousBalance: recPrevDiamonds,
            newBalance: recNewDiamonds,
            status: 'completed',
            giftId: body.giftId,
            giftName,
            unitCoins: calc.unitCoins,
            comboQuantity: calc.comboQuantity,
            recipientCount: recipientUids.length,
            senderUid: user.uid,
            roomId: body.roomId,
            relatedId: ledgerRef.id,
            description: `Received ${giftName} x${calc.comboQuantity} from ${senderName} (+${calc.perRecipientDiamonds.toLocaleString()} Diamonds, 60% share)`,
            note: `Received ${giftName} x${calc.comboQuantity} from ${senderName}`,
            createdAt: now,
          });

          recipientSummary.push({
            uid,
            name: recipientName,
            coins: calc.perRecipientCoins,
            diamonds: calc.perRecipientDiamonds,
            commission: calc.perRecipientCommission,
          });
        });

        const senderTxRef = db.collection('ppWalletTransactions').doc();
        const senderTxType = recipientUids.length > 1 ? 'multi_gift_sent' : calc.comboQuantity > 1 ? 'combo_gift_sent' : 'gift_sent';
        const recipientLabel = recipientSummary.length === 1 ? recipientSummary[0].name : `${recipientSummary.length} recipients`;
        tx.set(senderTxRef, {
          transactionId: senderTxRef.id,
          uid: user.uid,
          walletType: 'gifting',
          type: senderTxType,
          amount: calc.totalCoins,
          coinDelta: -calc.totalCoins,
          diamondDelta: 0,
          previousBalance: balance,
          newBalance,
          status: 'completed',
          qualifyingSpend: true,
          giftId: body.giftId,
          giftName,
          unitCoins: calc.unitCoins,
          comboQuantity: calc.comboQuantity,
          recipientCount: recipientUids.length,
          recipientUids,
          roomId: body.roomId,
          relatedId: ledgerRef.id,
          description: `Sent ${giftName} x${calc.comboQuantity} to ${recipientLabel} (-${calc.totalCoins.toLocaleString()} Coins)`,
          note: `Sent ${giftName} x${calc.comboQuantity} to ${recipientLabel}`,
          createdAt: now,
        });

        tx.set(ledgerRef, {
          transactionId: ledgerRef.id,
          roomType: 'party',
          roomId: body.roomId,
          senderUid: user.uid,
          senderName,
          recipientUid: recipientUids[0],
          recipientUids,
          recipients: recipientSummary,
          giftId: body.giftId,
          giftName,
          unitCoins: calc.unitCoins,
          comboQuantity: calc.comboQuantity,
          recipientCount: recipientUids.length,
          isCombo: calc.comboQuantity > 1,
          isMultiRecipient: recipientUids.length > 1,
          coins: calc.totalCoins,
          totalCoins: calc.totalCoins,
          recipientDiamonds: calc.totalRecipientDiamonds,
          hostDiamonds: calc.totalRecipientDiamonds,
          platformCommission: calc.totalPlatformCommission,
          appCoins: calc.totalPlatformCommission,
          createdAt: now,
        });

        if (hostGiftCoins !== Math.max(0, Math.floor(Number(room.hostGiftCoins || 0)))) roomUpdates.hostGiftCoins = hostGiftCoins;
        if (nextMembers.length) roomUpdates.members = nextMembers;
        tx.update(senderRef, senderUpdates);
        if (Object.keys(roomUpdates).length) tx.update(roomRef, roomUpdates);

        const responsePayload = {
          transactionId: ledgerRef.id,
          coinBalance: newBalance,
          unitCoins: calc.unitCoins,
          comboQuantity: calc.comboQuantity,
          recipientCount: recipientUids.length,
          totalCoins: calc.totalCoins,
          totalRecipientDiamonds: calc.totalRecipientDiamonds,
          totalPlatformCommission: calc.totalPlatformCommission,
          gifts: giftEvents,
          leveledUp: levelOutcome.leveledUp,
          previousLevel: levelOutcome.previousLevel,
          newLevel: levelOutcome.newLevel,
          levelProgress: levelOutcome.levelProgress,
          levelUpEvent: levelOutcome.levelUpEvent,
        };
        if (idempRef) {
          tx.set(idempRef, { uid: user.uid, createdAt: now, response: responsePayload });
        }
        return responsePayload;
      });
      if (Array.isArray(result.gifts)) {
        result.gifts.forEach((g: any) => {
          const recUid = String(g?.recipientUid || '');
          if (recUid && recUid !== user.uid) {
            void dispatchNotification(db, {
              uid: recUid,
              category: 'gifts',
              type: 'Gift Received',
              title: `${String(g.senderName || 'Someone')} sent you ${g.giftName || 'a gift'}!`,
              body: `${Number(g.comboQuantity || 1)}× ${g.giftName || 'Gift'} in Party Room (+${Number(g.recipientDiamonds || 0).toLocaleString()} Diamonds)`,
              actorUid: user.uid,
              actorName: String(g.senderName || 'Member'),
              actorPhoto: String(g.senderPhoto || ''),
              actionType: 'party',
              actionTarget: String(body.roomId || ''),
              relatedId: String(result.transactionId || ''),
            });
          }
        });
      }
      if (result.leveledUp && result.newLevel) {
        void dispatchNotification(db, {
          uid: user.uid,
          category: 'walletAndLevel',
          type: 'Official',
          title: `Level Up! You reached Level ${result.newLevel}`,
          body: `Congratulations! Your qualifying gift spend unlocked Level ${result.newLevel}.`,
          actionType: 'profile',
          actionTarget: user.uid,
          relatedId: `lvl_${result.newLevel}`,
        });
      }
      return json({
        sent: true,
        transactionId: result.transactionId,
        coinBalance: result.coinBalance,
        unitCoins: result.unitCoins,
        comboQuantity: result.comboQuantity,
        recipientCount: result.recipientCount,
        totalCoins: result.totalCoins,
        totalRecipientDiamonds: result.totalRecipientDiamonds,
        totalPlatformCommission: result.totalPlatformCommission,
        gifts: result.gifts,
        gift: result.gifts[0],
        leveledUp: result.leveledUp,
        previousLevel: result.previousLevel,
        newLevel: result.newLevel,
        levelProgress: result.levelProgress,
        levelUpEvent: result.levelUpEvent,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send gift.', 400); }
  }],
  'GET /api/party/room/profile/:uid': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const targetUid = String(ctx.params.uid || '').trim();
      if (!targetUid) return error('Member ID is required.', 400);
      const roomId = String(ctx.query?.roomId || '').trim();
      const { db } = await services();
      const [userSnap, followSnap, followersSnap, roomSnap] = await Promise.all([
        db.collection('ppUsers').doc(targetUid).get(),
        db.collection('ppReelFollows').doc(user.uid + '_' + targetUid).get(),
        db.collection('ppReelFollows').where('followingUid', '==', targetUid).limit(500).get(),
        roomId ? db.collection('ppPartyRooms').doc(roomId).get() : Promise.resolve(null as any),
      ]);
      const p = userSnap.data() || {};
      const ownerUid = roomSnap?.exists ? String(roomSnap.data()?.ownerUid || '') : '';
      let isModerator = false;
      let activeBlock: any = null;
      if (ownerUid) {
        const modUids = await getHostModeratorUidSet(db, ownerUid);
        isModerator = targetUid !== ownerUid && modUids.has(targetUid);
        if (user.uid === ownerUid && targetUid !== ownerUid) {
          activeBlock = await getActiveHostBlock(db, ownerUid, targetUid);
        }
      }
      return json({
        profile: {
          uid: targetUid,
          name: String(p.displayName || p.username || 'Member'),
          username: String(p.username || ''),
          photoURL: String(p.photoURL || ''),
          bio: String(p.bio || ''),
          level: resolveUserLevel(p, 0),
          publicId: String(p.publicId || p.uniqueId || targetUid.slice(0, 8).toUpperCase()),
          countryCode: normalizeCountryCode(p.countryCode || p.loginCountryCode || p.registeredCountryCode),
          countryName: String(p.countryName || getCountryName(p.countryCode || p.loginCountryCode || p.registeredCountryCode)),
          registeredCountryCode: normalizeCountryCode(p.registeredCountryCode || p.countryCode),
          loginCountryCode: normalizeCountryCode(p.loginCountryCode || p.countryCode),
          badgeName: String(p.badgeName || p.levelBadge || 'Member'),
          vipLabel: String(p.vipLabel || p.vipLevel || ''),
          vipLevel: String(p.vipLevel || p.vipLabel || ''),
          agencyBadge: String(p.agencyName || p.agencyBadge || ''),
          verifiedTag: Boolean(p.verifiedTag || p.kycStatus === 'approved'),
          kycStatus: String(p.kycStatus || (p.verifiedTag ? 'approved' : 'none')),
          followersCount: followersSnap.size,
          isHost: Boolean(ownerUid && targetUid === ownerUid),
          isModerator,
          isBlocked: Boolean(activeBlock),
          blockType: activeBlock?.type || null,
          blockExpiresAt: activeBlock?.expiresAt || null,
        },
        following: followSnap.exists,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load member profile.', 500); }
  }],
  'POST /api/party/room/follow': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { ownerUid?: string };
      if (!body.ownerUid || body.ownerUid === user.uid) return error('A valid member is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppReelFollows').doc(user.uid + '_' + body.ownerUid);
      const reverseRef = db.collection('ppReelFollows').doc(body.ownerUid + '_' + user.uid);
      const [snap, reverseSnap] = await Promise.all([ref.get(), reverseRef.get()]);
      const followsMe = reverseSnap.exists;
      if (snap.exists) {
        await ref.delete();
        return json({ following: false, followsMe, isFriend: false, relationship: 'none' });
      }
      await ref.set({ followerUid: user.uid, followingUid: body.ownerUid, createdAt: new Date() });
      const isFriend = followsMe;
      return json({
        following: true,
        followsMe,
        isFriend,
        relationship: isFriend ? 'friends' : 'following',
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not follow member.', 500); }
  }],
  'POST /api/party/room/kick': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; targetUid?: string };
      if (!body.roomId || !body.targetUid || body.targetUid === user.uid) return error('A valid member is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      const isHost = ownerUid === user.uid;
      const modUids = await getHostModeratorUidSet(db, ownerUid);
      const isMod = !isHost && modUids.has(user.uid);
      if (!isHost && !isMod) return error('Only the host or a permanent moderator can remove members.', 403);
      if (body.targetUid === ownerUid) return error('Cannot remove the room host.', 403);
      if (isMod && modUids.has(body.targetUid)) return error('Moderators cannot remove other moderators.', 403);
      const members = (room.members || []).filter((m: any) => m.uid !== body.targetUid);
      const kickedUids = [...new Set([...(Array.isArray(room.kickedUids) ? room.kickedUids : []), body.targetUid])];
      const kickUpdates: Record<string, any> = { members, kickedUids };
      if (room.music?.controllerUid === body.targetUid) kickUpdates.music = null;
      await ref.update(kickUpdates);
      return json({ removed: true, members: members.filter((m: any) => !m.isHost) });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not remove member.', 500); }
  }],
  'POST /api/party/room/moderate': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        roomId?: string;
        targetUid?: string;
        action?: 'remove_seat' | 'kick_broadcast' | 'ban_24h' | 'ban_15d' | 'permanent_block';
        reason?: string;
      };
      const roomId = String(body.roomId || '').trim();
      const targetUid = String(body.targetUid || '').trim();
      const action = String(body.action || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 240);
      const allowedActions = ['remove_seat', 'kick_broadcast', 'ban_24h', 'ban_15d', 'permanent_block'];
      if (!roomId || !targetUid || !allowedActions.includes(action)) {
        return error('Valid room, target member, and moderation action are required.', 400);
      }
      if (targetUid === user.uid) return error('You cannot apply moderation actions to yourself.', 400);

      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(roomId);
      const roomSnap = await roomRef.get();
      if (!roomSnap.exists || roomSnap.data()?.status !== 'active') return error('Party room is not active.', 404);
      const room = roomSnap.data()!;
      const ownerUid = String(room.ownerUid);
      if (targetUid === ownerUid) return error('The room host cannot be moderated.', 403);

      const isHost = ownerUid === user.uid;
      const modUids = await getHostModeratorUidSet(db, ownerUid);
      const isMod = !isHost && modUids.has(user.uid);
      if (!isHost && !isMod) return error('You do not have moderation permission in this room.', 403);
      if (isMod) {
        if (action !== 'kick_broadcast') {
          return error('Moderators can only kick disruptive viewers from the current broadcast.', 403);
        }
        if (modUids.has(targetUid)) {
          return error('Moderators cannot kick other moderators.', 403);
        }
      }

      const members = Array.isArray(room.members) ? room.members : [];
      const targetMember = members.find((m: any) => m.uid === targetUid);
      const targetSnap = await db.collection('ppUsers').doc(targetUid).get();
      const targetProfile = targetSnap.data() || {};
      const targetName = String(targetProfile.displayName || targetMember?.name || 'Member');
      const targetUsername = String(targetProfile.username || targetMember?.username || '');
      const targetPhoto = String(targetProfile.photoURL || targetMember?.photoURL || '');
      const targetPublicId = String(targetProfile.publicId || targetProfile.uniqueId || targetUid.slice(0, 8).toUpperCase());
      const targetLevel = resolveUserLevel(targetProfile, Number(targetMember?.level ?? 0));
      const targetVip = String(targetProfile.vipLabel || targetProfile.vipLevel || targetMember?.vipLabel || '');

      const nowMs = Date.now();
      let nextMembers = members;
      const kickedSet = new Set<string>(Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : []);
      let noticeText = '';

      if (action === 'remove_seat') {
        nextMembers = members.map((m: any) => (m.uid === targetUid ? { ...m, seat: null, micOn: false } : m));
        noticeText = `${targetName} was removed from the stage seat.`;
      } else {
        nextMembers = members.filter((m: any) => m.uid !== targetUid);
        kickedSet.add(targetUid);
        if (action === 'kick_broadcast') {
          noticeText = `${targetName} was removed from this broadcast.`;
        } else {
          const durationMs =
            action === 'ban_24h' ? 24 * 60 * 60 * 1000 : action === 'ban_15d' ? 15 * 24 * 60 * 60 * 1000 : null;
          const expiresAtMs = durationMs ? nowMs + durationMs : null;
          const blockDoc = {
            hostUid: ownerUid,
            targetUid,
            type: action,
            reason: reason || (action === 'permanent_block' ? 'Blocked by host' : 'Temporarily restricted by host'),
            targetName,
            targetUsername,
            targetPhoto,
            targetPublicId,
            targetLevel,
            targetVip,
            blockedAt: new Date(nowMs),
            blockedAtMs: nowMs,
            expiresAt: expiresAtMs ? new Date(expiresAtMs) : null,
            expiresAtMs,
          };
          await db.collection('hostBlocks').doc(ownerUid).collection('users').doc(targetUid).set(blockDoc);
          if (action === 'permanent_block' && modUids.has(targetUid)) {
            await db.collection('hostModerators').doc(ownerUid).collection('members').doc(targetUid).delete();
          }
          noticeText =
            action === 'ban_24h'
              ? `${targetName} was restricted for 24 hours.`
              : action === 'ban_15d'
              ? `${targetName} was restricted for 15 days.`
              : `${targetName} was permanently blocked from this host's rooms.`;
        }
      }

      const notice = { id: randomUUID(), type: action, targetUid, text: noticeText, createdAt: nowMs };
      const modUpdates: Record<string, any> = {
        members: nextMembers,
        kickedUids: [...kickedSet],
        latestNotice: notice,
      };
      if (room.music?.controllerUid === targetUid) {
        modUpdates.music = null;
      }
      await roomRef.update(modUpdates);

      await logPartyModerationAction(db, roomId, ownerUid, {
        action,
        actorUid: user.uid,
        actorRole: isHost ? 'host' : 'moderator',
        targetUid,
        detail: reason || noticeText,
      });

      return json({
        applied: true,
        action,
        notice: noticeText,
        members: nextMembers.filter((m: any) => !m.isHost && m.uid !== ownerUid),
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not complete moderation action.', 500); }
  }],
  'POST /api/party/room/report': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; targetUid?: string; reason?: string };
      const targetUid = String(body.targetUid || '').trim();
      const reason = String(body.reason || 'Inappropriate behavior').trim().slice(0, 300);
      if (!targetUid || targetUid === user.uid) return error('Choose a member to report.', 400);
      const { db } = await services();
      const roomId = String(body.roomId || '').trim();
      const reportRecord = {
        roomId: roomId || null,
        reporterUid: user.uid,
        targetUid,
        reason,
        status: 'open',
        createdAt: new Date(),
      };
      await db.collection('ppReports').add(reportRecord);
      if (roomId) {
        const roomSnap = await db.collection('ppPartyRooms').doc(roomId).get();
        const ownerUid = String(roomSnap.data()?.ownerUid || '');
        if (ownerUid) {
          await logPartyModerationAction(db, roomId, ownerUid, {
            action: 'report_user',
            actorUid: user.uid,
            actorRole: ownerUid === user.uid ? 'host' : 'viewer',
            targetUid,
            detail: reason,
          });
        }
      }
      return json({ reported: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not submit report.', 500); }
  }],
  'POST /api/party/room/dm': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string; text?: string };
      const targetUid = String(body.targetUid || '').trim();
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!targetUid || targetUid === user.uid || !text) return error('Choose a recipient and write a message.', 400);
      const { db } = await services();
      const targetSnap = await db.collection('ppUsers').doc(targetUid).get();
      if (!targetSnap.exists) return error('Member profile not found.', 404);
      const chatId = [user.uid, targetUid].sort().join('_');
      const chatRef = db.collection('ppChats').doc(chatId);
      const chatSnap = await chatRef.get();
      if (chatSnap.exists) {
        await chatRef.collection('messages').add({ fromUid: user.uid, text, createdAt: new Date() });
        await chatRef.update({ updatedAt: new Date() });
        return json({ sent: true, mode: 'chat' });
      }
      const reqRef = db.collection('ppMessageRequests').doc(user.uid + '_' + targetUid);
      const reqSnap = await reqRef.get();
      if (!reqSnap.exists) {
        await reqRef.set({
          fromUid: user.uid,
          toUid: targetUid,
          status: 'pending',
          firstMessage: text,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      } else {
        await reqRef.update({ firstMessage: text, updatedAt: new Date() });
      }
      await reqRef.collection('messages').add({ fromUid: user.uid, text, createdAt: new Date() });
      return json({ sent: true, mode: 'request' });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send private message.', 500); }
  }],
  'POST /api/host/moderators': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const snap = await db.collection('hostModerators').doc(user.uid).collection('members').get();
      const rawMods = snap.docs.map((d: any) => ({ uid: d.id, ...d.data() }));
      const profiles = await Promise.all(rawMods.map((m: any) => db.collection('ppUsers').doc(m.uid).get()));
      const moderators = rawMods
        .map((m: any, idx: number) => {
          const p = profiles[idx]?.data() || {};
          return {
            uid: m.uid,
            name: String(p.displayName || m.name || 'Member'),
            username: String(p.username || m.username || ''),
            publicId: String(p.publicId || p.uniqueId || m.publicId || m.uid.slice(0, 8).toUpperCase()),
            photoURL: String(p.photoURL || m.photoURL || ''),
            level: resolveUserLevel(p, Number(m.level ?? 0)),
            vipLabel: String(p.vipLabel || p.vipLevel || m.vipLabel || ''),
            agencyBadge: String(p.agencyName || p.agencyBadge || m.agencyBadge || ''),
            appointedAt: m.appointedAt?.toDate?.()?.toISOString?.() || (m.appointedAtMs ? new Date(m.appointedAtMs).toISOString() : null),
            appointedAtMs: Number(m.appointedAtMs || m.appointedAt?.toDate?.()?.getTime?.() || 0),
          };
        })
        .sort((a: any, b: any) => b.appointedAtMs - a.appointedAtMs);
      return json({ moderators, count: moderators.length, maxLimit: 10 });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load host moderators.', 500); }
  }],
  'POST /api/host/moderators/add': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string; roomId?: string };
      const targetUid = String(body.targetUid || '').trim();
      if (!targetUid || targetUid === user.uid) return error('Choose a valid user to appoint as moderator.', 400);
      const { db } = await services();
      const colRef = db.collection('hostModerators').doc(user.uid).collection('members');
      const [existingAll, targetSnap] = await Promise.all([colRef.get(), db.collection('ppUsers').doc(targetUid).get()]);
      if (!targetSnap.exists) return error('Selected user account was not found.', 404);
      const alreadyMod = existingAll.docs.some((d: any) => d.id === targetUid);
      if (!alreadyMod && existingAll.size >= 10) {
        return error('You have reached the maximum limit of 10 permanent moderators. Remove one before adding another.', 400);
      }
      const p = targetSnap.data() || {};
      const nowMs = Date.now();
      const record = {
        uid: targetUid,
        hostUid: user.uid,
        name: String(p.displayName || p.username || 'Member'),
        username: String(p.username || ''),
        publicId: String(p.publicId || p.uniqueId || targetUid.slice(0, 8).toUpperCase()),
        photoURL: String(p.photoURL || ''),
        level: resolveUserLevel(p, 0),
        vipLabel: String(p.vipLabel || p.vipLevel || ''),
        agencyBadge: String(p.agencyName || p.agencyBadge || ''),
        appointedAt: new Date(nowMs),
        appointedAtMs: nowMs,
      };
      await colRef.doc(targetUid).set(record, { merge: true });
      if (body.roomId) {
        const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
        const roomSnap = await roomRef.get();
        if (roomSnap.exists && roomSnap.data()?.ownerUid === user.uid) {
          await roomRef.update({
            latestNotice: {
              id: randomUUID(),
              type: 'moderator_added',
              targetUid,
              text: `${record.name} was appointed as a Permanent Moderator.`,
              createdAt: nowMs,
            },
          });
          await logPartyModerationAction(db, body.roomId, user.uid, {
            action: 'add_moderator',
            actorUid: user.uid,
            actorRole: 'host',
            targetUid,
            detail: `Appointed ${record.name} as permanent moderator`,
          });
        }
      }
      return json({ added: true, moderator: { ...record, appointedAt: new Date(nowMs).toISOString() }, count: alreadyMod ? existingAll.size : existingAll.size + 1, maxLimit: 10 });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not appoint moderator.', 500); }
  }],
  'POST /api/host/moderators/remove': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string; roomId?: string };
      const targetUid = String(body.targetUid || '').trim();
      if (!targetUid) return error('Moderator ID is required.', 400);
      const { db } = await services();
      const docRef = db.collection('hostModerators').doc(user.uid).collection('members').doc(targetUid);
      const snap = await docRef.get();
      const targetName = String(snap.data()?.name || 'Moderator');
      await docRef.delete();
      if (body.roomId) {
        const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
        const roomSnap = await roomRef.get();
        if (roomSnap.exists && roomSnap.data()?.ownerUid === user.uid) {
          await roomRef.update({
            latestNotice: {
              id: randomUUID(),
              type: 'moderator_removed',
              targetUid,
              text: `${targetName}'s moderator permissions were removed.`,
              createdAt: Date.now(),
            },
          });
          await logPartyModerationAction(db, body.roomId, user.uid, {
            action: 'remove_moderator',
            actorUid: user.uid,
            actorRole: 'host',
            targetUid,
            detail: `Removed ${targetName} from permanent moderators`,
          });
        }
      }
      const remaining = await db.collection('hostModerators').doc(user.uid).collection('members').get();
      return json({ removed: true, count: remaining.size, maxLimit: 10 });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not remove moderator.', 500); }
  }],
  'POST /api/host/blocks': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const colRef = db.collection('hostBlocks').doc(user.uid).collection('users');
      const snap = await colRef.get();
      const nowMs = Date.now();
      const activeDocs: any[] = [];
      for (const d of snap.docs) {
        const data = d.data();
        const expiresAtMs = Number(data.expiresAtMs || data.expiresAt?.toDate?.()?.getTime?.() || 0);
        if (expiresAtMs > 0 && expiresAtMs <= nowMs) {
          await d.ref.delete().catch(() => undefined);
          continue;
        }
        activeDocs.push({ uid: d.id, ...data, expiresAtMs: expiresAtMs || null });
      }
      const profiles = await Promise.all(activeDocs.map((b) => db.collection('ppUsers').doc(b.uid).get()));
      const blocks = activeDocs
        .map((b, idx) => {
          const p = profiles[idx]?.data() || {};
          return {
            uid: b.uid,
            name: String(p.displayName || b.targetName || 'Member'),
            username: String(p.username || b.targetUsername || ''),
            publicId: String(p.publicId || p.uniqueId || b.targetPublicId || b.uid.slice(0, 8).toUpperCase()),
            photoURL: String(p.photoURL || b.targetPhoto || ''),
            level: resolveUserLevel(p, Number(b.targetLevel ?? 0)),
            vipLabel: String(p.vipLabel || p.vipLevel || b.targetVip || ''),
            type: String(b.type || 'permanent_block'),
            reason: String(b.reason || ''),
            blockedAt: b.blockedAt?.toDate?.()?.toISOString?.() || (b.blockedAtMs ? new Date(b.blockedAtMs).toISOString() : null),
            expiresAt: b.expiresAtMs ? new Date(b.expiresAtMs).toISOString() : null,
            expiresAtMs: b.expiresAtMs,
          };
        })
        .sort((a, b) => (b.blockedAt || '').localeCompare(a.blockedAt || ''));
      return json({ blocks });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load blocked users.', 500); }
  }],
  'POST /api/host/blocks/unblock': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string };
      const targetUid = String(body.targetUid || '').trim();
      if (!targetUid) return error('User ID is required.', 400);
      const { db } = await services();
      await db.collection('hostBlocks').doc(user.uid).collection('users').doc(targetUid).delete();
      return json({ unblocked: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not unblock user.', 500); }
  }],

  'POST /api/stories/upload-url': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { contentType?: string; size?: number };
      const contentType = String(body.contentType || '');
      const size = Number(body.size || 0);
      if (!['image/jpeg','image/png','image/webp','video/mp4','video/webm','audio/mpeg','audio/mp4','audio/aac','audio/wav','audio/ogg'].includes(contentType)) return error('Choose a supported photo, video or audio file.', 400);
      if (!Number.isFinite(size) || size < 1 || size > 35 * 1024 * 1024) return error('Story media must be 35 MB or smaller.', 400);
      const storage = await r2();
      const ext = contentType.split('/')[1].replace('jpeg','jpg').replace('mpeg','mp3');
      const key = 'stories/' + user.uid + '/' + randomUUID() + '.' + ext;
      const now = new Date();
      const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\\.\\d{3}/, '');
      const dateStamp = amzDate.slice(0, 8);
      const host = storage.accountId + '.r2.cloudflarestorage.com';
      const canonicalUri = '/' + encodeURIComponent(storage.bucket) + '/' + key.split('/').map(segment => encodeURIComponent(segment)).join('/');
      const scope = dateStamp + '/auto/s3/aws4_request';
      const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      const query = [['X-Amz-Algorithm','AWS4-HMAC-SHA256'],['X-Amz-Credential',storage.accessKeyId + '/' + scope],['X-Amz-Date',amzDate],['X-Amz-Expires','900'],['X-Amz-SignedHeaders','host']].sort((a,b) => a[0].localeCompare(b[0])).map(([k,v]) => encode(k) + '=' + encode(v)).join('&');
      const nl = String.fromCharCode(10);
      const canonicalRequest = ['PUT', canonicalUri, query, 'host:' + host + nl, 'host', 'UNSIGNED-PAYLOAD'].join(nl);
      const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join(nl);
      const dateKey = hmac('AWS4' + storage.secretAccessKey, dateStamp);
      const regionKey = hmac(dateKey, 'auto');
      const serviceKey = hmac(regionKey, 's3');
      const signingKey = hmac(serviceKey, 'aws4_request');
      const signature = hmac(signingKey, stringToSign, 'hex');
      return json({ uploadUrl:'https://' + host + canonicalUri + '?' + query + '&X-Amz-Signature=' + signature, key, expiresIn:900 });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not prepare story upload.', 500); }
  }],
  'POST /api/stories/create': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { key?:string; text?:string; type?:string };
      const text = String(body.text || '').trim().slice(0, 500);
      const key = String(body.key || '');
      if (!text && !key) return error('Add a message or media to your story.', 400);
      if (key && !key.startsWith('stories/' + user.uid + '/')) return error('Invalid story media.', 400);
      const { db } = await services();
      const profile = (await db.collection('ppUsers').doc(user.uid).get()).data() || {};
      const now = new Date();
      const ref = await db.collection('ppStories').add({ ownerUid:user.uid, ownerName:profile.displayName || user.name || 'Member', ownerUsername:profile.username || '', ownerPhoto:profile.photoURL || '', text, type:String(body.type || (key ? 'media' : 'text')), objectKey:key, createdAt:now, expiresAt:new Date(now.getTime()+86400000) });
      return json({ created:true, storyId:ref.id, expiresAt:new Date(now.getTime()+86400000).toISOString() });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not publish story.', 500); }
  }],
  'POST /api/stories/feed': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const [follows, snap, livesSnap] = await Promise.all([
        db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(300).get(),
        db.collection('ppStories').orderBy('createdAt', 'desc').limit(300).get(),
        db.collection('ppLiveStreams').where('status', '==', 'live').limit(100).get(),
      ]);
      const followedUids = follows.docs.map(d => String(d.data().followingUid || '')).filter(Boolean);
      const allowed = new Set([user.uid, ...followedUids]);
      const nowMs = Date.now();
      const docs = snap.docs.filter(d => allowed.has(String(d.data().ownerUid || '')) && (d.data().expiresAt?.toDate?.()?.getTime?.() || 0) > nowMs);
      const lives = livesSnap.docs
        .filter(d => allowed.has(String(d.data().ownerUid || '')))
        .map(d => ({ id: d.id, ownerUid: d.data().ownerUid, hostName: d.data().hostName || '', title: d.data().title || 'Live now' }));

      // Batch fetch unique story owners once (eliminates N+1 profile queries)
      const uniqueOwnerUids = Array.from(new Set(docs.map(d => String(d.data().ownerUid || '')).filter(Boolean)));
      const ownerSnaps = uniqueOwnerUids.length
        ? await Promise.all(uniqueOwnerUids.map(uid => db.collection('ppUsers').doc(uid).get().catch(() => null)))
        : [];
      const ownerProfileMap = new Map<string, Record<string, any>>();
      ownerSnaps.forEach((s, idx) => {
        if (s && s.exists) ownerProfileMap.set(uniqueOwnerUids[idx], s.data() || {});
      });

      const stories = await Promise.all(docs.map(async d => {
        const x = d.data();
        const ownerUid = String(x.ownerUid || '');
        const profile = ownerProfileMap.get(ownerUid) || {};
        let viewers: { uid: string; name: string; photoURL: string; viewedAt: string | null }[] = [];
        if (ownerUid === user.uid) {
          const vSnap = await d.ref.collection('views').orderBy('viewedAt', 'desc').limit(50).get().catch(() => ({ docs: [] }));
          viewers = vSnap.docs.map((v: any) => {
            const vd = v.data() || {};
            return {
              uid: String(vd.uid || v.id),
              name: String(vd.name || 'Member'),
              photoURL: String(vd.photoURL || ''),
              viewedAt: vd.viewedAt?.toDate?.()?.toISOString?.() || null,
            };
          });
        }
        return {
          id: d.id,
          ownerUid,
          ownerName: profile.displayName || x.ownerName || 'Member',
          ownerUsername: profile.username || x.ownerUsername || '',
          ownerPhoto: profile.photoURL || x.ownerPhoto || '',
          text: x.text || '',
          type: x.type || 'text',
          mediaUrl: x.objectKey ? await signedR2GetUrl(String(x.objectKey)) : '',
          viewsCount: Math.max(Number(x.viewsCount || 0), viewers.length),
          viewers: ownerUid === user.uid ? viewers : undefined,
          createdAt: x.createdAt?.toDate?.()?.toISOString?.() || null,
          expiresAt: x.expiresAt?.toDate?.()?.toISOString?.() || null,
        };
      }));
      return json({ stories, lives, followedUids });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load stories.', 500); }
  }],
  'POST /api/stories/view': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const storyId = String((ctx.body || {}).storyId || '').trim();
      if (!storyId) return error('Story ID is required.', 400);
      const { db } = await services();
      const storyRef = db.collection('ppStories').doc(storyId);
      const viewRef = storyRef.collection('views').doc(user.uid);
      const [storySnap, viewSnap] = await Promise.all([storyRef.get(), viewRef.get()]);
      if (!storySnap.exists) return error('Story not found.', 404);
      const storyData = storySnap.data() || {};
      if (storyData.ownerUid === user.uid || viewSnap.exists) {
        return json({ recorded: false, viewsCount: Number(storyData.viewsCount || 0) });
      }
      const viewerProfile = (await db.collection('ppUsers').doc(user.uid).get().catch(() => null))?.data?.() || {};
      await viewRef.set({
        uid: user.uid,
        name: String(viewerProfile.displayName || user.name || 'Member'),
        photoURL: String(viewerProfile.photoURL || ''),
        viewedAt: new Date(),
      });
      const nextCount = Number(storyData.viewsCount || 0) + 1;
      await storyRef.update({ viewsCount: nextCount });
      return json({ recorded: true, viewsCount: nextCount });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not record story view.', 500); }
  }],
  'POST /api/stories/delete': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const storyId = String((ctx.body || {}).storyId || '').trim();
      if (!storyId) return error('Story ID is required.', 400);
      const { db } = await services();
      const storyRef = db.collection('ppStories').doc(storyId);
      const storySnap = await storyRef.get();
      if (!storySnap.exists) return error('Story not found.', 404);
      if (String(storySnap.data()?.ownerUid || '') !== user.uid) {
        return error('You can only delete your own story.', 403);
      }
      await storyRef.delete();
      return json({ deleted: true, storyId });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not delete story.', 500); }
  }],
  'POST /api/people/connections': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { uid?: string; type?: 'followers' | 'following' };
      const targetUid = String(body.uid || user.uid).trim();
      const listType = body.type === 'following' ? 'following' : 'followers';
      const { db } = await services();

      const [edgeSnap, myFollowingSnap, myFollowersSnap] = await Promise.all([
        listType === 'followers'
          ? db.collection('ppReelFollows').where('followingUid', '==', targetUid).limit(200).get()
          : db.collection('ppReelFollows').where('followerUid', '==', targetUid).limit(200).get(),
        db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(500).get(),
        db.collection('ppReelFollows').where('followingUid', '==', user.uid).limit(500).get(),
      ]);

      const myFollowingSet = new Set(myFollowingSnap.docs.map(d => String(d.data().followingUid || '')).filter(Boolean));
      const myFollowersSet = new Set(myFollowersSnap.docs.map(d => String(d.data().followerUid || '')).filter(Boolean));

      const peerUids = Array.from(
        new Set(
          edgeSnap.docs
            .map(d => String(listType === 'followers' ? d.data().followerUid || '' : d.data().followingUid || ''))
            .filter(Boolean)
        )
      ).slice(0, 100);

      const profileSnaps = peerUids.length
        ? await Promise.all(peerUids.map(uid => db.collection('ppUsers').doc(uid).get().catch(() => null)))
        : [];

      const items = profileSnaps
        .map((snap, idx) => {
          const uid = peerUids[idx];
          const p: any = snap?.exists ? snap.data() || {} : {};
          const photoURL = p?.photoStorage === 'firestore'
            ? `/api/profile/media/${uid}/avatar${p.photoVersion ? `?v=${encodeURIComponent(String(p.photoVersion))}` : ''}`
            : String(p.photoURL || '');
          const isFollowing = uid !== user.uid && myFollowingSet.has(uid);
          const followsMe = uid !== user.uid && myFollowersSet.has(uid);
          return {
            uid,
            id: String(p.publicId || p.uniqueId || uid.slice(0, 8).toUpperCase()),
            displayName: String(p.displayName || p.name || 'Pardais Member'),
            username: String(p.username || ''),
            photoURL,
            level: resolveUserLevel(p, 0),
            vipLabel: String(p.vipLabel || p.vipLevel || 'Member'),
            verifiedTag: Boolean(p.verifiedTag || p.kycStatus === 'approved'),
            countryCode: String(p.countryCode || p.loginCountryCode || p.registeredCountryCode || ''),
            isSelf: uid === user.uid,
            isFollowing,
            followsMe,
            isFriend: isFollowing && followsMe,
          };
        });

      return json({ type: listType, uid: targetUid, count: items.length, items });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load connections.', 500); }
  }],
  'POST /api/people/resolve': [async (ctx) => {
    try {
      await verifiedUser(ctx);
      const body = (ctx.body || {}) as { handle?: string; uid?: string; publicId?: string };
      const rawHandle = String(body.handle || body.uid || body.publicId || '').trim().replace(/^@/, '');
      if (!rawHandle) return error('Profile handle or ID is required.', 400);
      const { db } = await services();

      // 1. Direct UID match
      const directSnap = await db.collection('ppUsers').doc(rawHandle).get().catch(() => null);
      let matchedSnap: any = directSnap?.exists ? directSnap : null;

      // 2. Username match (exact lowercase)
      if (!matchedSnap) {
        const lower = rawHandle.toLowerCase();
        const byUsername = await db.collection('ppUsers').where('username', '==', lower).limit(1).get().catch(() => ({ docs: [] }));
        if (byUsername.docs.length) matchedSnap = byUsername.docs[0];
      }

      // 3. Public ID match (exact uppercase)
      if (!matchedSnap) {
        const upper = rawHandle.toUpperCase();
        const byPublicId = await db.collection('ppUsers').where('publicId', '==', upper).limit(1).get().catch(() => ({ docs: [] }));
        if (byPublicId.docs.length) matchedSnap = byPublicId.docs[0];
      }

      if (!matchedSnap) return error('Member profile not found.', 404);
      const p: any = matchedSnap.data() || {};
      const uid = matchedSnap.id;
      const photoURL = p?.photoStorage === 'firestore'
        ? `/api/profile/media/${uid}/avatar${p.photoVersion ? `?v=${encodeURIComponent(String(p.photoVersion))}` : ''}`
        : String(p.photoURL || '');
      return json({
        user: {
          uid,
          id: String(p.publicId || p.uniqueId || uid.slice(0, 8).toUpperCase()),
          name: String(p.displayName || p.name || 'Pardais Member'),
          username: String(p.username || ''),
          dp: photoURL,
          level: resolveUserLevel(p, 0),
          vip: String(p.vipLabel || p.vipLevel || 'Member'),
          countryCode: String(p.countryCode || p.loginCountryCode || p.registeredCountryCode || ''),
        },
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not resolve member profile.', 500); }
  }],
  'POST /api/agency/me': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const [userSnap, realAgencies, reqSnap, txSnap, liveMinsMap] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        listRealAgencies(db),
        db.collection('ppAgencyRequests').where('uid', '==', user.uid).limit(20).get().catch(() => ({ docs: [] })),
        db.collection('ppWalletTransactions').where('uid', '==', user.uid).limit(50).get().catch(() => ({ docs: [] })),
        computeHostLiveMinutesMap(db),
      ]);
      const u: any = userSnap.data() || {};
      const allAgencies = realAgencies.filter((a) => !a.isLegacyMock && a.active && !a.frozen);

      const ownedAgencyId = String(u.ownedAgencyId || '').trim().toLowerCase();
      const userAgencyId = String(u.agencyId || '').trim().toLowerCase();
      const userAgencyCode = String(u.agencyCode || '').trim().toUpperCase();

      const myAgency =
        realAgencies.find(
          (a) =>
            (a.ownerUid && a.ownerUid === user.uid) ||
            (ownedAgencyId && a.id.toLowerCase() === ownedAgencyId),
        ) || null;

      const myHostAgency =
        realAgencies.find(
          (a) =>
            (userAgencyId && a.id.toLowerCase() === userAgencyId) ||
            (userAgencyCode && a.code.toUpperCase() === userAgencyCode),
        ) || null;

      let rosterHosts: any[] = [];
      let agencyLedger: any[] = [];
      if (myAgency) {
        const [usersSnap, agTxSnap] = await Promise.all([
          db.collection('ppUsers').limit(500).get().catch(() => ({ docs: [] })),
          db.collection('ppAgencyTransactions').where('agencyId', '==', myAgency.id).limit(50).get().catch(() => ({ docs: [] })),
        ]);
        rosterHosts = usersSnap.docs
          .filter((h: any) => {
            const hd = h.data() || {};
            return (
              String(hd.agencyId || '').trim().toLowerCase() === myAgency.id.toLowerCase() ||
              String(hd.agencyCode || '').trim().toLowerCase() === myAgency.code.toLowerCase()
            );
          })
          .map((h: any) => {
            const hd = h.data() || {};
            const liveMinutes = Math.round((Math.max(0, Number(hd.totalLiveMinutes || 0)) + (liveMinsMap.get(h.id) || 0)) * 10) / 10;
            return {
              uid: h.id,
              name: String(hd.displayName || hd.name || 'Host'),
              publicId: String(hd.permanentId || hd.publicId || h.id.slice(0, 8).toUpperCase()),
              level: resolveUserLevel(hd, 0),
              earningDiamonds: Math.max(0, Number(hd.earningDiamonds ?? hd.diamondsBalance ?? 0)),
              liveHours: Math.round((liveMinutes / 60) * 10) / 10,
              releaseRequested: Boolean(hd.agencyReleaseRequested),
            };
          });
        agencyLedger = agTxSnap.docs
          .map((d: any) => {
            const t = d.data() || {};
            return {
              id: d.id,
              type: String(t.type || 'Agency'),
              note: String(t.note || t.type || ''),
              amount: Number(t.coinDelta || 0),
              currency: 'Coins',
              createdAt: t.createdAt?.toDate?.()?.toISOString?.() || null,
            };
          })
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
      }

      const walletTransfers = txSnap.docs
        .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .filter((t: any) => /agency|commission|recharge|gift|withdraw/i.test(String(t.type || t.category || '')))
        .sort((a: any, b: any) => (b.createdAt?.toDate?.()?.getTime?.() || 0) - (a.createdAt?.toDate?.()?.getTime?.() || 0))
        .slice(0, 20)
        .map((t: any) => ({
          id: t.id,
          type: String(t.type || 'Transaction'),
          note: String(t.note || t.description || t.type || ''),
          amount: Number(t.amount || t.coins || t.diamonds || 0),
          currency: String(t.currency || (t.diamonds ? 'Diamonds' : 'Coins')),
          createdAt: t.createdAt?.toDate?.()?.toISOString?.() || null,
        }));

      const myRequests = reqSnap.docs
        .map((d: any) => {
          const r = d.data() || {};
          return {
            id: d.id,
            requestType: String(r.requestType || 'agency_application'),
            category: inferAgencyCategory(r),
            agencyName: String(r.agencyName || ''),
            status: String(r.status || 'pending').toLowerCase(),
            reviewNote: String(r.reviewNote || ''),
            approvedAgencyCode: String(r.approvedAgencyCode || ''),
            createdAt: r.createdAt?.toDate?.()?.toISOString?.() || null,
          };
        })
        .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

      return json({
        myAgency,
        myHostAgency,
        agencyReleaseRequested: Boolean(u.agencyReleaseRequested),
        agencyCoinBalance: myAgency ? myAgency.coinBalance : Math.max(0, Number(u.agencyCoinBalance ?? 0)),
        hostEarningsDiamonds: Math.max(0, Number(u.earningDiamonds ?? u.diamondsBalance ?? 0)),
        rosterHosts,
        transfers: agencyLedger.length > 0 ? agencyLedger : walletTransfers,
        myRequests,
        officialAgencies: allAgencies.map((a) => ({
          id: a.code,
          docId: a.id,
          code: a.code,
          name: a.name,
          initials: a.initials,
          category: a.category,
          type: a.type,
          level: a.level,
          status: a.status,
          whatsapp: a.whatsapp,
          country: a.country,
          ownerUid: a.ownerUid,
          commissionPercent: a.commissionPercent,
        })),
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load Agency Center.', 500); }
  }],
  'POST /api/agencies/apply': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        category?: string;
        agencyName?: string;
        whatsapp?: string;
        country?: string;
        experienceNote?: string;
      };
      const agencyName = String(body.agencyName || '').trim().slice(0, 90);
      if (agencyName.length < 2) {
        return error('Please enter a valid Agency Name (at least 2 characters).', 400);
      }
      const category = inferAgencyCategory({ category: body.category });
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'general');

      // Prevent duplicate pending application for same user & category
      const existingSnap = await db.collection('ppAgencyRequests').where('uid', '==', user.uid).limit(20).get().catch(() => ({ docs: [] }));
      const hasPending = existingSnap.docs.some((d: any) => {
        const r = d.data() || {};
        return r.requestType === 'agency_application' && r.status === 'pending' && inferAgencyCategory(r) === category;
      });
      if (hasPending) {
        return error(`You already have a pending ${category === 'host_agency' ? 'Host Agency' : 'Coin Agency'} request under review.`, 400);
      }

      const userSnap = await db.collection('ppUsers').doc(user.uid).get();
      const u = userSnap.data() || {};
      const now = new Date();
      const docRef = await db.collection('ppAgencyRequests').add({
        requestType: 'agency_application',
        category,
        type: category === 'host_agency' ? 'Host Agency' : 'Coin Agency',
        uid: user.uid,
        applicantName: String(u.displayName || u.name || user.name || 'Member'),
        applicantPermanentId: String(u.permanentId || u.publicId || ''),
        applicantEmail: String(user.email || u.email || ''),
        agencyName,
        whatsapp: String(body.whatsapp || '').trim().slice(0, 40),
        country: String(body.country || u.countryCode || '').trim().slice(0, 40),
        experienceNote: String(body.experienceNote || '').trim().slice(0, 400),
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });

      return json({ ok: true, requestId: docRef.id, status: 'pending', category, agencyName });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not submit agency application.';
      return error(msg, msg === 'Sign in is required.' ? 401 : 400);
    }
  }],
  'POST /api/agencies/host-release-request': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { reason?: string };
      const reason = String(body.reason || 'Host requested release from agency').trim().slice(0, 300);
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'general');

      const userSnap = await db.collection('ppUsers').doc(user.uid).get();
      const u = userSnap.data() || {};
      const agencyId = String(u.agencyId || '').trim();
      const agencyCode = String(u.agencyCode || '').trim();
      const agencyName = String(u.agencyName || '').trim();
      if (!agencyId && !agencyCode && !agencyName) {
        return error('Your account is not currently linked to a Host Agency.', 400);
      }

      const now = new Date();
      await db.collection('ppUsers').doc(user.uid).set(
        {
          agencyReleaseRequested: true,
          agencyReleaseReason: reason,
          updatedAt: now,
        },
        { merge: true },
      );

      const docRef = await db.collection('ppAgencyRequests').add({
        requestType: 'host_release',
        category: 'host_agency',
        uid: user.uid,
        hostName: String(u.displayName || u.name || user.name || 'Host'),
        applicantName: String(u.displayName || u.name || user.name || 'Host'),
        applicantPermanentId: String(u.permanentId || u.publicId || ''),
        applicantEmail: String(user.email || u.email || ''),
        agencyId,
        agencyCode,
        agencyName,
        reason,
        experienceNote: reason,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      });

      return json({ ok: true, requestId: docRef.id, status: 'pending' });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not submit host release request.';
      return error(msg, msg === 'Sign in is required.' ? 401 : 400);
    }
  }],
  'POST /api/reels/user-profile': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { uid?:string };
      if (!body.uid) return error('Creator ID is required.', 400);
      const { db } = await services();
      const snap = await db.collection('ppUsers').doc(body.uid).get();
      if (!snap.exists) return error('Creator profile not found.', 404);
      const p=snap.data()||{};
      const follow=await db.collection('ppReelFollows').doc(user.uid+'_'+body.uid).get();
      const reels=await db.collection('ppReels').where('ownerUid','==',body.uid).limit(100).get();
      const publicReels=reels.docs.filter(d=>d.data().status==='published'&&d.data().privacy==='Public');
      return json({profile:{uid:body.uid,name:p.displayName||p.username||'Member',username:p.username||'',photoURL:p.photoURL||'',bio:p.bio||'',level:resolveUserLevel(p,0),vipLabel:p.vipLabel||p.vipLevel||'',publicId:p.publicId||p.uniqueId||''},following:follow.exists,reelsCount:publicReels.length});
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load creator profile.', 500); }
  }],
  'POST /api/people/search': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { query?: string; filter?: string; includeSelf?: boolean; limit?: number };
      const query = String(body.query || '').trim().toLowerCase();
      const filter = String(body.filter || 'all').trim().toLowerCase();
      const maxResults = Math.max(20, Math.min(500, Number(body.limit || 500)));
      const { db } = await services();
      const resolveAvatar = (uid: string, p: any) => {
        if (p?.photoStorage === 'firestore') {
          const ver = String(p.photoVersion || '').trim();
          return `/api/profile/media/${uid}/avatar${ver ? `?v=${encodeURIComponent(ver)}` : ''}`;
        }
        return String(p?.photoURL || '');
      };
      const resolveCover = (uid: string, p: any) => {
        if (p?.coverStorage === 'firestore') {
          const ver = String(p.coverVersion || '').trim();
          return `/api/profile/media/${uid}/cover${ver ? `?v=${encodeURIComponent(ver)}` : ''}`;
        }
        return String(p?.coverURL || '');
      };
      const [snap, myFollowingSnap, myFollowersSnap, myChatsSnap, outReqSnap, inReqSnap] = await Promise.all([
        db.collection('ppUsers').limit(1000).get(),
        db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(1000).get(),
        db.collection('ppReelFollows').where('followingUid', '==', user.uid).limit(1000).get(),
        db.collection('ppChats').where('participants', 'array-contains', user.uid).limit(200).get(),
        db.collection('ppMessageRequests').where('fromUid', '==', user.uid).where('status', '==', 'pending').limit(200).get(),
        db.collection('ppMessageRequests').where('toUid', '==', user.uid).where('status', '==', 'pending').limit(200).get(),
      ]);
      const followingSet = new Set(myFollowingSnap.docs.map(d => String(d.data().followingUid || '')).filter(Boolean));
      const followerSet = new Set(myFollowersSnap.docs.map(d => String(d.data().followerUid || '')).filter(Boolean));
      const chatPartnerSet = new Set<string>();
      myChatsSnap.docs.forEach(d => {
        const parts = Array.isArray(d.data().participants) ? d.data().participants : [];
        parts.filter((id: string) => id && id !== user.uid).forEach((id: string) => chatPartnerSet.add(String(id)));
      });
      const outReqByUid = new Map<string, string>();
      outReqSnap.docs.forEach(d => {
        const toUid = String(d.data().toUid || '');
        if (toUid) outReqByUid.set(toUid, d.id);
      });
      const inReqByUid = new Map<string, string>();
      inReqSnap.docs.forEach(d => {
        const fromUid = String(d.data().fromUid || '');
        if (fromUid) inReqByUid.set(fromUid, d.id);
      });

      const allActive = snap.docs
        .filter(d => body.includeSelf ? true : d.id !== user.uid)
        .map(d => ({ uid: d.id, ...(d.data() as Record<string, any>) }))
        .filter((p: any) => String(p.accountStatus || 'active').toLowerCase() === 'active')
        .map((p: any) => {
          const isFollowing = followingSet.has(p.uid);
          const followsMe = followerSet.has(p.uid);
          const isFriend = isFollowing && followsMe;
          const relationship = isFriend ? 'friends' : isFollowing ? 'following' : 'none';
          const inReqId = inReqByUid.get(p.uid) || '';
          const outReqId = outReqByUid.get(p.uid) || '';
          const chatStatus = chatPartnerSet.has(p.uid)
            ? 'chat'
            : inReqId
              ? 'pending_incoming'
              : outReqId
                ? 'pending_outgoing'
                : 'none';
          return {
            uid: p.uid,
            displayName: String(p.displayName || p.username || 'Pardais Member'),
            username: String(p.username || ''),
            photoURL: resolveAvatar(p.uid, p),
            coverURL: resolveCover(p.uid, p),
            bio: String(p.bio || '').slice(0, 220),
            publicId: String(p.publicId || p.uniqueId || ''),
            level: resolveUserLevel(p, 0),
            vipLabel: String(p.vipLabel || p.vipLevel || '').trim(),
            verifiedTag: Boolean(p.verifiedTag || p.kycStatus === 'approved'),
            isFollowing,
            followsMe,
            isFriend,
            relationship,
            chatStatus,
            requestId: inReqId || outReqId || '',
          };
        });

      const totalCount = allActive.length;
      const friendsCount = allActive.filter(u => u.relationship === 'friends').length;
      const followingCount = allActive.filter(u => u.isFollowing).length;

      let filtered = allActive;
      if (query) {
        filtered = filtered.filter(u =>
          [u.displayName, u.username, u.publicId, u.uid].some(v => String(v || '').toLowerCase().includes(query))
        );
      }
      if (filter === 'friends') {
        filtered = filtered.filter(u => u.relationship === 'friends');
      } else if (filter === 'following') {
        filtered = filtered.filter(u => u.isFollowing);
      }

      filtered.sort((a, b) => {
        if (query) {
          const aStarts = a.displayName.toLowerCase().startsWith(query) || a.username.toLowerCase().startsWith(query) ? 1 : 0;
          const bStarts = b.displayName.toLowerCase().startsWith(query) || b.username.toLowerCase().startsWith(query) ? 1 : 0;
          if (aStarts !== bStarts) return bStarts - aStarts;
        }
        const rank = (u: typeof a) => (u.isFriend ? 3 : u.isFollowing ? 2 : u.followsMe ? 1 : 0);
        const rDiff = rank(b) - rank(a);
        if (rDiff !== 0) return rDiff;
        if (b.level !== a.level) return b.level - a.level;
        return a.displayName.localeCompare(b.displayName);
      });

      return json({
        users: filtered.slice(0, maxResults),
        totalCount,
        friendsCount,
        followingCount,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not search members.', 500); }
  }],
  'POST /api/people/profile': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { uid?: string };
      const targetUid = String(body.uid || '').trim();
      if (!targetUid) return error('Member ID is required.', 400);
      const { db } = await services();
      const userSnap = await db.collection('ppUsers').doc(targetUid).get();
      if (!userSnap.exists) return error('Member profile not found.', 404);
      const p: any = userSnap.data() || {};
      const resolveAvatar = (uid: string, data: any) => {
        if (data?.photoStorage === 'firestore') {
          const ver = String(data.photoVersion || '').trim();
          return `/api/profile/media/${uid}/avatar${ver ? `?v=${encodeURIComponent(ver)}` : ''}`;
        }
        return String(data?.photoURL || '');
      };
      const resolveCover = (uid: string, data: any) => {
        if (data?.coverStorage === 'firestore') {
          const ver = String(data.coverVersion || '').trim();
          return `/api/profile/media/${uid}/cover${ver ? `?v=${encodeURIComponent(ver)}` : ''}`;
        }
        return String(data?.coverURL || '');
      };

      const chatId = [user.uid, targetUid].sort().join('_');
      const [
        iFollowSnap,
        followsMeSnap,
        targetFollowersSnap,
        targetFollowingSnap,
        reelsSnap,
        chatSnap,
        outReqSnap,
        inReqSnap,
      ] = await Promise.all([
        db.collection('ppReelFollows').doc(`${user.uid}_${targetUid}`).get(),
        db.collection('ppReelFollows').doc(`${targetUid}_${user.uid}`).get(),
        db.collection('ppReelFollows').where('followingUid', '==', targetUid).limit(1000).get(),
        db.collection('ppReelFollows').where('followerUid', '==', targetUid).limit(1000).get(),
        db.collection('ppReels').where('ownerUid', '==', targetUid).limit(100).get(),
        targetUid !== user.uid ? db.collection('ppChats').doc(chatId).get() : Promise.resolve(null),
        targetUid !== user.uid ? db.collection('ppMessageRequests').doc(`${user.uid}_${targetUid}`).get() : Promise.resolve(null),
        targetUid !== user.uid ? db.collection('ppMessageRequests').doc(`${targetUid}_${user.uid}`).get() : Promise.resolve(null),
      ]);

      const targetFollowerUids = new Set(targetFollowersSnap.docs.map(d => String(d.data().followerUid || '')).filter(Boolean));
      const targetFollowingUids = new Set(targetFollowingSnap.docs.map(d => String(d.data().followingUid || '')).filter(Boolean));
      let friendsCount = 0;
      targetFollowingUids.forEach(uid => { if (targetFollowerUids.has(uid)) friendsCount += 1; });

      const isFollowing = targetUid !== user.uid && iFollowSnap.exists;
      const followsMe = targetUid !== user.uid && followsMeSnap.exists;
      const isFriend = isFollowing && followsMe;
      const relationship = isFriend ? 'friends' : isFollowing ? 'following' : 'none';

      const hasChat = Boolean(chatSnap && chatSnap.exists);
      const hasInReq = Boolean(inReqSnap && inReqSnap.exists && inReqSnap.data()?.status === 'pending');
      const hasOutReq = Boolean(outReqSnap && outReqSnap.exists && outReqSnap.data()?.status === 'pending');
      const chatStatus = hasChat
        ? 'chat'
        : hasInReq
          ? 'pending_incoming'
          : hasOutReq
            ? 'pending_outgoing'
            : 'none';
      const requestId = hasInReq ? `${targetUid}_${user.uid}` : hasOutReq ? `${user.uid}_${targetUid}` : '';

      const publicReelDocs = reelsSnap.docs
        .filter(d => {
          const x = d.data();
          return x.status === 'published' && (targetUid === user.uid || x.privacy === 'Public');
        })
        .sort((a, b) => {
          const at = a.data().createdAt?.toDate?.()?.getTime?.() || 0;
          const bt = b.data().createdAt?.toDate?.()?.getTime?.() || 0;
          return bt - at;
        });

      const reels = await Promise.all(
        publicReelDocs.slice(0, 60).map(async d => {
          const x = d.data();
          let videoUrl = '';
          if (x.objectKey && String(x.objectKey).startsWith('reels/')) {
            try {
              videoUrl = await signedR2GetUrl(String(x.objectKey));
            } catch {
              videoUrl = `/api/reels/play/${d.id}`;
            }
          } else if (x.videoUrl) {
            videoUrl = String(x.videoUrl);
          }
          return {
            id: d.id,
            caption: String(x.caption || ''),
            videoUrl,
            likesCount: Number(x.likesCount || 0),
            commentsCount: Number(x.commentsCount || 0),
            viewsCount: Number(x.viewsCount || 0),
            privacy: String(x.privacy || 'Public'),
            createdAt: x.createdAt?.toDate?.()?.toISOString?.() || null,
          };
        })
      );

      const totalLikes = reels.reduce((sum, r) => sum + Number(r.likesCount || 0), 0);

      return json({
        profile: {
          uid: targetUid,
          displayName: String(p.displayName || p.username || 'Pardais Member'),
          username: String(p.username || ''),
          publicId: String(p.publicId || p.uniqueId || targetUid.slice(0, 8)),
          countryCode: normalizeCountryCode(p.countryCode || p.loginCountryCode || p.registeredCountryCode),
          countryName: String(p.countryName || getCountryName(p.countryCode || p.loginCountryCode || p.registeredCountryCode)),
          registeredCountryCode: normalizeCountryCode(p.registeredCountryCode || p.countryCode),
          loginCountryCode: normalizeCountryCode(p.loginCountryCode || p.countryCode),
          photoURL: resolveAvatar(targetUid, p),
          coverURL: resolveCover(targetUid, p),
          bio: String(p.bio || ''),
          level: resolveUserLevel(p, 0),
          vipLabel: String(p.vipLabel || p.vipLevel || '').trim(),
          verifiedTag: Boolean(p.verifiedTag || p.kycStatus === 'approved'),
          agencyName: String(p.agencyName || ''),
          followersCount: targetFollowerUids.size,
          followingCount: targetFollowingUids.size,
          friendsCount,
          reelsCount: reels.length,
          totalLikes,
          isFollowing,
          followsMe,
          isFriend,
          relationship,
          chatStatus,
          requestId,
          isSelf: targetUid === user.uid,
        },
        reels,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load member profile.', 500); }
  }],
  'POST /api/couple/status': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const [meSnap, myFollowingSnap, myFollowersSnap, incomingSnap, outgoingSnap] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(1000).get(),
        db.collection('ppReelFollows').where('followingUid', '==', user.uid).limit(1000).get(),
        db.collection('ppCoupleRequests').where('toUid', '==', user.uid).where('status', '==', 'pending').limit(50).get(),
        db.collection('ppCoupleRequests').where('fromUid', '==', user.uid).where('status', '==', 'pending').limit(50).get(),
      ]);
      const me = meSnap.data() || {};
      const partnerUid = String(me.couplePartnerUid || '').trim();
      const followingSet = new Set(myFollowingSnap.docs.map(d => String(d.data().followingUid || '')).filter(Boolean));
      const followerSet = new Set(myFollowersSnap.docs.map(d => String(d.data().followerUid || '')).filter(Boolean));
      const mutualUids = [...followingSet].filter(uid => uid !== user.uid && followerSet.has(uid));

      const lookupIds = new Set<string>(mutualUids);
      if (partnerUid) lookupIds.add(partnerUid);
      incomingSnap.docs.forEach(d => lookupIds.add(String(d.data().fromUid || '')));
      outgoingSnap.docs.forEach(d => lookupIds.add(String(d.data().toUid || '')));
      lookupIds.delete('');

      const profileSnaps = await Promise.all([...lookupIds].map(uid => db.collection('ppUsers').doc(uid).get()));
      const profileMap = new Map(profileSnaps.map(s => [s.id, s.data() || {}]));
      const buildMini = (uid: string) => {
        const p: any = profileMap.get(uid) || {};
        const photoURL = p.photoStorage === 'firestore'
          ? `/api/profile/media/${uid}/avatar${p.photoVersion ? `?v=${encodeURIComponent(String(p.photoVersion))}` : ''}`
          : String(p.photoURL || '');
        const displayName = String(p.displayName || p.username || 'Pardais Member');
        return {
          uid,
          displayName,
          username: String(p.username || ''),
          publicId: String(p.publicId || p.uniqueId || uid.slice(0, 8)),
          photoURL,
          level: resolveUserLevel(p, 0),
          vipLabel: String(p.vipLabel || p.vipLevel || '').trim(),
          verifiedTag: Boolean(p.verifiedTag || p.kycStatus === 'approved'),
        };
      };

      const partner = partnerUid && profileMap.has(partnerUid) ? buildMini(partnerUid) : null;
      const mutualFriends = mutualUids.map(buildMini);
      const incomingRequests = incomingSnap.docs.map(d => ({
        requestId: d.id,
        ...buildMini(String(d.data().fromUid || '')),
        createdAt: d.data().createdAt?.toDate?.()?.toISOString?.() || null,
      }));
      const outgoingRequests = outgoingSnap.docs.map(d => ({
        requestId: d.id,
        ...buildMini(String(d.data().toUid || '')),
        createdAt: d.data().createdAt?.toDate?.()?.toISOString?.() || null,
      }));

      return json({ partner, mutualFriends, incomingRequests, outgoingRequests });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load Couple Space.', 500); }
  }],
  'POST /api/couple/request': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string };
      const targetUid = String(body.targetUid || '').trim();
      if (!targetUid || targetUid === user.uid) return error('Select a valid mutual friend.', 400);
      const { db } = await services();
      const [meSnap, targetSnap, f1, f2] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        db.collection('ppUsers').doc(targetUid).get(),
        db.collection('ppReelFollows').doc(`${user.uid}_${targetUid}`).get(),
        db.collection('ppReelFollows').doc(`${targetUid}_${user.uid}`).get(),
      ]);
      if (!targetSnap.exists) return error('Member not found.', 404);
      if (!f1.exists || !f2.exists) return error('You can only send a Couple Space request to a mutual friend.', 400);
      if (meSnap.data()?.couplePartnerUid) return error('Unlink your current couple partner first.', 409);
      if (targetSnap.data()?.couplePartnerUid) return error('This friend is already coupled with someone else.', 409);
      const reqRef = db.collection('ppCoupleRequests').doc(`${user.uid}_${targetUid}`);
      await reqRef.set({ fromUid: user.uid, toUid: targetUid, status: 'pending', createdAt: new Date(), updatedAt: new Date() }, { merge: true });
      const meData = meSnap.data() || {};
      const meName = String(meData.displayName || user.name || 'Your friend');
      void dispatchNotification(db, {
        uid: targetUid,
        category: 'followers',
        type: 'Follow',
        title: `Couple Space Request from ${meName}`,
        body: `${meName} invited you to link together in Couple Space!`,
        actorUid: user.uid,
        actorName: meName,
        actorPhoto: String(meData.photoURL || ''),
        actionType: 'profile',
        actionTarget: user.uid,
        relatedId: reqRef.id,
      });
      return json({ ok: true, requestId: reqRef.id });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send couple request.', 500); }
  }],
  'POST /api/couple/respond': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { requestId?: string; accept?: boolean };
      const requestId = String(body.requestId || '').trim();
      if (!requestId) return error('Request ID is required.', 400);
      const { db } = await services();
      const reqRef = db.collection('ppCoupleRequests').doc(requestId);
      const reqSnap = await reqRef.get();
      if (!reqSnap.exists) return error('Couple request not found.', 404);
      const reqData = reqSnap.data() || {};
      if (reqData.toUid !== user.uid || reqData.status !== 'pending') return error('Request is no longer pending.', 409);
      const now = new Date();
      if (!body.accept) {
        await reqRef.set({ status: 'declined', updatedAt: now }, { merge: true });
        return json({ ok: true, accepted: false });
      }
      const fromUid = String(reqData.fromUid || '');
      await Promise.all([
        reqRef.set({ status: 'accepted', updatedAt: now }, { merge: true }),
        db.collection('ppUsers').doc(user.uid).set({ couplePartnerUid: fromUid, coupleLinkedAt: now, updatedAt: now }, { merge: true }),
        db.collection('ppUsers').doc(fromUid).set({ couplePartnerUid: user.uid, coupleLinkedAt: now, updatedAt: now }, { merge: true }),
      ]);
      const meSnap = await db.collection('ppUsers').doc(user.uid).get().catch(() => null);
      const meData = meSnap?.data?.() || {};
      const meName = String(meData.displayName || user.name || 'Your friend');
      void dispatchNotification(db, {
        uid: fromUid,
        category: 'followers',
        type: 'Follow',
        title: `${meName} accepted your Couple request!`,
        body: 'You are now linked together in Pardais Party Couple Space.',
        actorUid: user.uid,
        actorName: meName,
        actorPhoto: String(meData.photoURL || ''),
        actionType: 'profile',
        actionTarget: user.uid,
        relatedId: requestId,
      });
      return json({ ok: true, accepted: true, partnerUid: fromUid });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not respond to couple request.', 500); }
  }],
  'POST /api/couple/unlink': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const meSnap = await db.collection('ppUsers').doc(user.uid).get();
      const partnerUid = String(meSnap.data()?.couplePartnerUid || '').trim();
      const now = new Date();
      const ops: Promise<any>[] = [
        db.collection('ppUsers').doc(user.uid).set({ couplePartnerUid: '', updatedAt: now }, { merge: true }),
      ];
      if (partnerUid) {
        ops.push(db.collection('ppUsers').doc(partnerUid).set({ couplePartnerUid: '', updatedAt: now }, { merge: true }));
      }
      await Promise.all(ops);
      return json({ ok: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not unlink couple.', 500); }
  }],
  'POST /api/chat/inbox': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx); const { db } = await services();
      const [chatSnap, incomingSnap, outgoingSnap, myFollowingSnap, myFollowersSnap] = await Promise.all([
        db.collection('ppChats').where('participants', 'array-contains', user.uid).limit(100).get(),
        db.collection('ppMessageRequests').where('toUid', '==', user.uid).where('status', '==', 'pending').limit(100).get(),
        db.collection('ppMessageRequests').where('fromUid', '==', user.uid).where('status', '==', 'pending').limit(100).get(),
        db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(1000).get(),
        db.collection('ppReelFollows').where('followingUid', '==', user.uid).limit(1000).get(),
      ]);
      const followingSet = new Set(myFollowingSnap.docs.map(d => String(d.data().followingUid || '')).filter(Boolean));
      const followerSet = new Set(myFollowersSnap.docs.map(d => String(d.data().followerUid || '')).filter(Boolean));
      const ids = new Set<string>();
      chatSnap.docs.forEach(d => (d.data().participants || []).filter((id: string) => id !== user.uid).forEach((id: string) => ids.add(id)));
      [...incomingSnap.docs, ...outgoingSnap.docs].forEach(d => { const x = d.data(); ids.add(x.fromUid === user.uid ? x.toUid : x.fromUid); });
      const profiles = await Promise.all([...ids].map(uid => db.collection('ppUsers').doc(uid).get()));
      const map = new Map(profiles.map(p => [p.id, p.data() || {}]));
      const person = (uid: string) => {
        const p: any = map.get(uid) || {};
        const photoURL = p.photoStorage === 'firestore'
          ? `/api/profile/media/${uid}/avatar${p.photoVersion ? `?v=${encodeURIComponent(String(p.photoVersion))}` : ''}`
          : String(p.photoURL || '');
        const isFollowing = followingSet.has(uid);
        const followsMe = followerSet.has(uid);
        const isFriend = isFollowing && followsMe;
        return {
          uid,
          displayName: p.displayName || p.username || 'Pardais Member',
          username: p.username || '',
          photoURL,
          publicId: p.publicId || p.uniqueId || '',
          level: resolveUserLevel(p, 0),
          vipLabel: String(p.vipLabel || p.vipLevel || '').trim(),
          verifiedTag: Boolean(p.verifiedTag || p.kycStatus === 'approved'),
          isFollowing,
          followsMe,
          isFriend,
          online: isUserOnline(uid),
          relationship: isFriend ? 'friends' : isFollowing ? 'following' : 'none',
        };
      };
      const chatsRaw = await Promise.all(chatSnap.docs.map(async d => {
        const x = d.data() || {};
        const other = (x.participants || []).find((id: string) => id !== user.uid);
        const last = await d.ref.collection('messages').orderBy('createdAt', 'desc').limit(1).get();
        const m = last.empty ? null : last.docs[0].data();
        const lastMessageAtMs = m?.createdAt?.toDate?.()?.getTime?.() || x.updatedAt?.toDate?.()?.getTime?.() || 0;
        const unreadMap = x.unreadByUid && typeof x.unreadByUid === 'object' ? x.unreadByUid : {};
        const unreadCount = Math.max(0, Math.floor(Number(unreadMap[user.uid] || 0)));
        const readMap = x.lastReadByUid && typeof x.lastReadByUid === 'object' ? x.lastReadByUid : {};
        const otherLastReadAtMs = Number(readMap[other] || 0);
        return {
          ...person(other),
          chatId: d.id,
          lastMessage: m?.text || x.lastMessageText || '',
          lastMessageAt: lastMessageAtMs ? new Date(lastMessageAtMs).toISOString() : '',
          lastMessageAtMs,
          unreadCount,
          otherLastReadAtMs,
        };
      }));
      const chats = chatsRaw.sort((a, b) => Number(b.lastMessageAtMs || 0) - Number(a.lastMessageAtMs || 0));
      const requests = [
        ...incomingSnap.docs.map(d => ({ x: d.data(), id: d.id, direction: 'incoming' as const })),
        ...outgoingSnap.docs.map(d => ({ x: d.data(), id: d.id, direction: 'outgoing' as const })),
      ].map(v => ({
        ...person(v.direction === 'incoming' ? v.x.fromUid : v.x.toUid),
        requestId: v.id,
        direction: v.direction,
        lastMessage: v.x.firstMessage || '',
      }));
      const totalUnread = chats.reduce((sum, c) => sum + Number(c.unreadCount || 0), 0) + incomingSnap.docs.length;
      return json({ chats, requests, totalUnread });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load inbox.', 500); }
  }],
  'POST /api/chat/request': [async (ctx) => {
    try {
      const user=await verifiedUser(ctx);const body=(ctx.body||{}) as {targetUid?:string;text?:string};
      const targetUid=String(body.targetUid||'');const text=String(body.text||'').trim().slice(0,2000);
      if(!targetUid||targetUid===user.uid||!text)return error('A valid member and message are required.',400);
      const {db}=await services();
      const [target, senderSnap] = await Promise.all([
        db.collection('ppUsers').doc(targetUid).get(),
        db.collection('ppUsers').doc(user.uid).get(),
      ]);
      if(!target.exists||String(target.data()?.accountStatus||'active')!=='active')return error('Member not found.',404);
      const senderData = senderSnap.data() || {};
      const senderName = String(senderData.displayName || user.name || 'Pardais Member');
      const senderPhoto = senderData.photoStorage === 'firestore'
        ? `/api/profile/media/${user.uid}/avatar${senderData.photoVersion ? `?v=${encodeURIComponent(String(senderData.photoVersion))}` : ''}`
        : String(senderData.photoURL || '');
      const now = new Date();
      const nowMs = now.getTime();
      const chatId=[user.uid,targetUid].sort().join('_');const chat=await db.collection('ppChats').doc(chatId).get();
      if(chat.exists){
        const ref=db.collection('ppChats').doc(chatId);
        const msgRef = await ref.collection('messages').add({fromUid:user.uid,text,createdAt:now,createdAtMs:nowMs});
        const curUnread = Number(chat.data()?.unreadByUid?.[targetUid] || 0);
        await ref.set({
          updatedAt: now,
          lastMessageText: text,
          lastMessageAtMs: nowMs,
          unreadByUid: { ...(chat.data()?.unreadByUid || {}), [targetUid]: curUnread + 1, [user.uid]: 0 },
          lastReadByUid: { ...(chat.data()?.lastReadByUid || {}), [user.uid]: nowMs },
        }, { merge: true });
        const msgPayload = { id: msgRef.id, chatId, fromUid: user.uid, toUid: targetUid, text, createdAt: now.toISOString(), createdAtMs: nowMs, senderName, senderPhoto };
        emitToUser(targetUid, 'chat:message', msgPayload);
        emitToUser(user.uid, 'chat:message', msgPayload);
        void dispatchNotification(db, {
          uid: targetUid,
          category: 'messages',
          type: 'Message',
          title: senderName,
          body: text.slice(0, 140),
          actorUid: user.uid,
          actorName: senderName,
          actorPhoto: senderPhoto,
          actionType: 'chat',
          actionTarget: user.uid,
          relatedId: msgRef.id,
          tag: `chat_${chatId}`,
        });
        return json({sent:true,chat:true,message:msgPayload});
      }
      const reverse=await db.collection('ppMessageRequests').doc(targetUid+'_'+user.uid).get();
      if(reverse.exists&&reverse.data()?.status==='pending')return error('This member has already sent you a request. Open Requests and accept it.',409);
      const ref=db.collection('ppMessageRequests').doc(user.uid+'_'+targetUid);const existing=await ref.get();
      if(existing.exists&&existing.data()?.status==='pending')return json({sent:true,pending:true});
      await ref.set({fromUid:user.uid,toUid:targetUid,status:'pending',firstMessage:text,createdAt:now,updatedAt:now});
      await ref.collection('messages').add({fromUid:user.uid,text,createdAt:now,createdAtMs:nowMs});
      emitToUser(targetUid, 'chat:request', { requestId: ref.id, fromUid: user.uid, senderName, senderPhoto, text, createdAt: now.toISOString() });
      void dispatchNotification(db, {
        uid: targetUid,
        category: 'messages',
        type: 'Message Request',
        title: `Message request from ${senderName}`,
        body: text.slice(0, 140),
        actorUid: user.uid,
        actorName: senderName,
        actorPhoto: senderPhoto,
        actionType: 'chat',
        actionTarget: user.uid,
        relatedId: ref.id,
        tag: `chat_req_${ref.id}`,
      });
      return json({sent:true,pending:true});
    } catch(e){return error(e instanceof Error?e.message:'Could not send message request.',500);}
  }],
  'POST /api/chat/respond': [async (ctx) => {
    try {
      const user=await verifiedUser(ctx);const body=(ctx.body||{}) as {requestId?:string;action?:string};
      if(!body.requestId||!['accept','decline'].includes(String(body.action)))return error('Invalid request action.',400);
      const {db}=await services();const ref=db.collection('ppMessageRequests').doc(body.requestId);const snap=await ref.get();
      if(!snap.exists||snap.data()?.toUid!==user.uid||snap.data()?.status!=='pending')return error('Message request not found.',404);
      const request=snap.data()!;
      const now = new Date();
      if(body.action==='decline'){
        await ref.update({status:'declined',updatedAt:now});
        emitToUser(String(request.fromUid), 'chat:request_updated', { requestId: body.requestId, action: 'decline', byUid: user.uid });
        return json({declined:true});
      }
      const chatId=[request.fromUid,request.toUid].sort().join('_');const chatRef=db.collection('ppChats').doc(chatId);
      await chatRef.set({
        participants:[request.fromUid,request.toUid],
        createdAt:now,
        updatedAt:now,
        lastMessageText: String(request.firstMessage || ''),
        lastMessageAtMs: now.getTime(),
        unreadByUid: { [request.fromUid]: 0, [request.toUid]: 0 },
        lastReadByUid: { [request.fromUid]: now.getTime(), [request.toUid]: now.getTime() },
      },{merge:true});
      const first=await ref.collection('messages').orderBy('createdAt','asc').limit(50).get();
      for(const m of first.docs)await chatRef.collection('messages').add(m.data());
      await ref.update({status:'accepted',chatId,updatedAt:now});
      const meSnap = await db.collection('ppUsers').doc(user.uid).get().catch(() => null);
      const meData = meSnap?.data?.() || {};
      const meName = String(meData.displayName || user.name || 'Pardais Member');
      emitToUser(String(request.fromUid), 'chat:request_updated', { requestId: body.requestId, action: 'accept', chatId, byUid: user.uid, byName: meName });
      void dispatchNotification(db, {
        uid: String(request.fromUid),
        category: 'messages',
        type: 'Message',
        title: `${meName} accepted your message request`,
        body: 'You can now chat in real time!',
        actorUid: user.uid,
        actorName: meName,
        actorPhoto: String(meData.photoURL || ''),
        actionType: 'chat',
        actionTarget: user.uid,
        relatedId: chatId,
      });
      return json({accepted:true,chatId});
    } catch(e){return error(e instanceof Error?e.message:'Could not update message request.',500);}
  }],
  'POST /api/chat/messages': [async (ctx) => {
    try {
      const user=await verifiedUser(ctx);const body=(ctx.body||{}) as {targetUid?:string};
      if(!body.targetUid||body.targetUid===user.uid)return error('Member is required.',400);
      const {db}=await services();const chatId=[user.uid,body.targetUid].sort().join('_');const ref=db.collection('ppChats').doc(chatId);const chat=await ref.get();
      if(!chat.exists||(chat.data()?.participants||[]).indexOf(user.uid)<0)return json({messages:[], online: isUserOnline(body.targetUid), otherLastReadAtMs: 0});
      const chatData = chat.data() || {};
      const snap=await ref.collection('messages').orderBy('createdAt','asc').limit(200).get();
      const nowMs = Date.now();
      const unreadMap = chatData.unreadByUid && typeof chatData.unreadByUid === 'object' ? chatData.unreadByUid : {};
      if (Number(unreadMap[user.uid] || 0) > 0) {
        await ref.set({
          unreadByUid: { ...unreadMap, [user.uid]: 0 },
          lastReadByUid: { ...(chatData.lastReadByUid || {}), [user.uid]: nowMs },
        }, { merge: true }).catch(() => undefined);
        emitToUser(body.targetUid, 'chat:read', { chatId, byUid: user.uid, readAtMs: nowMs });
      }
      const otherLastReadAtMs = Number(chatData.lastReadByUid?.[body.targetUid] || 0);
      return json({
        messages: snap.docs.map(d=>({
          id: d.id,
          ...d.data(),
          createdAt: d.data().createdAt?.toDate?.()?.toISOString?.() || '',
          createdAtMs: Number(d.data().createdAtMs || d.data().createdAt?.toDate?.()?.getTime?.() || 0),
        })),
        online: isUserOnline(body.targetUid),
        otherLastReadAtMs,
      });
    } catch(e){return error(e instanceof Error?e.message:'Could not load messages.',500);}
  }],
  'POST /api/chat/read': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string };
      const targetUid = String(body.targetUid || '').trim();
      if (!targetUid || targetUid === user.uid) return error('Member is required.', 400);
      const { db } = await services();
      const chatId = [user.uid, targetUid].sort().join('_');
      const ref = db.collection('ppChats').doc(chatId);
      const snap = await ref.get();
      if (!snap.exists) return json({ ok: true });
      const data = snap.data() || {};
      const nowMs = Date.now();
      await ref.set({
        unreadByUid: { ...(data.unreadByUid || {}), [user.uid]: 0 },
        lastReadByUid: { ...(data.lastReadByUid || {}), [user.uid]: nowMs },
      }, { merge: true });
      emitToUser(targetUid, 'chat:read', { chatId, byUid: user.uid, readAtMs: nowMs });
      return json({ ok: true, readAtMs: nowMs });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not mark chat read.', 500);
    }
  }],
  'POST /api/chat/send': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as Record<string, any>;
      const targetUid = String(body.targetUid || '').trim();
      const rich = sanitizeRichChatPayload(body);
      const hasAttachment =
        (rich.messageType === 'image' && Boolean(rich.mediaUrl)) ||
        (rich.messageType === 'voice' && Boolean(rich.mediaUrl)) ||
        (rich.messageType === 'video' && Boolean(rich.mediaUrl)) ||
        (rich.messageType === 'link' && Boolean(rich.linkUrl)) ||
        rich.messageType === 'call';
      const previewText = buildChatPreviewText(rich);
      if (!targetUid || targetUid === user.uid || (!rich.text && !hasAttachment)) {
        return error('A valid member and message are required.', 400);
      }
      const { db } = await services();
      const chatId = [user.uid, targetUid].sort().join('_');
      const ref = db.collection('ppChats').doc(chatId);
      const [snap, senderSnap] = await Promise.all([ref.get(), db.collection('ppUsers').doc(user.uid).get()]);
      if (!snap.exists || (snap.data()?.participants || []).indexOf(user.uid) < 0) {
        return error('Accept the message request before chatting.', 403);
      }
      const now = new Date();
      const nowMs = now.getTime();
      const messageDoc: Record<string, any> = {
        fromUid: user.uid,
        messageType: rich.messageType,
        text: previewText,
        createdAt: now,
        createdAtMs: nowMs,
      };
      if (rich.mediaUrl) messageDoc.mediaUrl = rich.mediaUrl;
      if (rich.mediaThumbUrl) messageDoc.mediaThumbUrl = rich.mediaThumbUrl;
      if (rich.mediaMime) messageDoc.mediaMime = rich.mediaMime;
      if (rich.mediaSize > 0) messageDoc.mediaSize = rich.mediaSize;
      if (rich.mediaDurationSec > 0) messageDoc.mediaDurationSec = rich.mediaDurationSec;
      if (rich.mediaWaveform.length > 0) messageDoc.mediaWaveform = rich.mediaWaveform;
      if (rich.linkUrl) messageDoc.linkUrl = rich.linkUrl;
      if (rich.linkTitle) messageDoc.linkTitle = rich.linkTitle;
      if (rich.callId) messageDoc.callId = rich.callId;
      if (rich.callStatus) messageDoc.callStatus = rich.callStatus;
      if (rich.callDurationSec > 0) messageDoc.callDurationSec = rich.callDurationSec;

      const msgRef = await ref.collection('messages').add(messageDoc);
      const prevData = snap.data() || {};
      const prevUnread = Number(prevData.unreadByUid?.[targetUid] || 0);
      await ref.set({
        updatedAt: now,
        lastMessageText: previewText,
        lastMessageAtMs: nowMs,
        unreadByUid: { ...(prevData.unreadByUid || {}), [targetUid]: prevUnread + 1, [user.uid]: 0 },
        lastReadByUid: { ...(prevData.lastReadByUid || {}), [user.uid]: nowMs },
      }, { merge: true });
      const senderData = senderSnap.data() || {};
      const senderName = String(senderData.displayName || user.name || 'Pardais Member');
      const senderPhoto = senderData.photoStorage === 'firestore'
        ? `/api/profile/media/${user.uid}/avatar${senderData.photoVersion ? `?v=${encodeURIComponent(String(senderData.photoVersion))}` : ''}`
        : String(senderData.photoURL || '');
      const messagePayload = {
        id: msgRef.id,
        clientMsgId: String(body.clientMsgId || ''),
        chatId,
        fromUid: user.uid,
        toUid: targetUid,
        messageType: rich.messageType,
        text: previewText,
        mediaUrl: rich.mediaUrl || undefined,
        mediaThumbUrl: rich.mediaThumbUrl || undefined,
        mediaMime: rich.mediaMime || undefined,
        mediaSize: rich.mediaSize || undefined,
        mediaDurationSec: rich.mediaDurationSec || undefined,
        mediaWaveform: rich.mediaWaveform.length ? rich.mediaWaveform : undefined,
        linkUrl: rich.linkUrl || undefined,
        linkTitle: rich.linkTitle || undefined,
        callId: rich.callId || undefined,
        callStatus: rich.callStatus || undefined,
        callDurationSec: rich.callDurationSec || undefined,
        createdAt: now.toISOString(),
        createdAtMs: nowMs,
        senderName,
        senderPhoto,
      };
      emitToUser(targetUid, 'chat:message', messagePayload);
      emitToUser(user.uid, 'chat:message', messagePayload);
      void dispatchNotification(db, {
        uid: targetUid,
        category: 'messages',
        type: 'Message',
        title: senderName,
        body: previewText.slice(0, 140),
        actorUid: user.uid,
        actorName: senderName,
        actorPhoto: senderPhoto,
        actionType: 'chat',
        actionTarget: user.uid,
        relatedId: msgRef.id,
        tag: `chat_${chatId}`,
      });
      return json({ sent: true, message: messagePayload });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not send message.', 500);
    }
  }],
  // ==================== REAL-TIME NOTIFICATIONS & PUSH PREFERENCES ====================
  'GET /api/push/vapid-public-key': [async () => {
    try {
      const { db } = await services();
      const vapid = await getOrCreateVapidKeys(db);
      return json({ publicKey: vapid?.publicKey || '', enabled: Boolean(vapid?.publicKey) });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load push configuration.', 500);
    }
  }],
  'POST /api/notifications/list': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const [snap, preferences] = await Promise.all([
        db.collection('ppUserNotifications').where('uid', '==', user.uid).limit(80).get(),
        getUserNotificationPreferences(db, user.uid),
      ]);
      const items = snap.docs
        .map((d: any) => {
          const x = d.data() || {};
          const createdAtMs = Number(x.createdAtMs || x.createdAt?.toDate?.()?.getTime?.() || 0);
          return {
            id: d.id,
            category: String(x.category || 'official'),
            type: String(x.type || 'Official'),
            title: String(x.title || 'Pardais Party'),
            body: String(x.body || x.message || ''),
            actorUid: String(x.actorUid || ''),
            actorName: String(x.actorName || ''),
            actorPhoto: String(x.actorPhoto || ''),
            actionType: String(x.actionType || 'notifications'),
            actionTarget: String(x.actionTarget || ''),
            relatedId: String(x.relatedId || ''),
            read: Boolean(x.read),
            createdAt: createdAtMs || Date.now(),
          };
        })
        .sort((a: any, b: any) => b.createdAt - a.createdAt)
        .slice(0, 60);
      const unreadCount = items.filter((n: any) => !n.read).length;
      return json({ notifications: items, unreadCount, preferences });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load notifications.', 500);
    }
  }],
  'POST /api/notifications/mark-read': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { id?: string; all?: boolean };
      const { db } = await services();
      if (body.all) {
        const snap = await db.collection('ppUserNotifications').where('uid', '==', user.uid).limit(100).get();
        const batch = db.batch();
        let count = 0;
        snap.docs.forEach((d: any) => {
          if (!d.data()?.read) {
            batch.update(d.ref, { read: true, readAt: new Date() });
            count += 1;
          }
        });
        if (count > 0) await batch.commit();
        emitToUser(user.uid, 'notification:read_all', { ts: Date.now() });
        return json({ ok: true, updated: count });
      }
      const id = String(body.id || '').trim();
      if (!id) return error('Notification ID is required.', 400);
      const ref = db.collection('ppUserNotifications').doc(id);
      const snap = await ref.get();
      if (snap.exists && String(snap.data()?.uid || '') === user.uid) {
        await ref.set({ read: true, readAt: new Date() }, { merge: true });
        emitToUser(user.uid, 'notification:read', { id });
      }
      return json({ ok: true, id });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not mark notification read.', 500);
    }
  }],
  'POST /api/notifications/preferences/get': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const preferences = await getUserNotificationPreferences(db, user.uid);
      return json({ preferences });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load notification preferences.', 500);
    }
  }],
  'POST /api/notifications/preferences/save': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { preferences?: Record<string, any> };
      const { db } = await services();
      const preferences = await saveUserNotificationPreferences(db, user.uid, body.preferences || {});
      return json({ ok: true, preferences });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not save notification preferences.', 500);
    }
  }],
  'POST /api/notifications/push/subscribe': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { subscription?: any; userAgent?: string };
      if (!body.subscription?.endpoint) return error('Valid push subscription is required.', 400);
      const { db } = await services();
      await savePushSubscription(db, user.uid, body.subscription, String(body.userAgent || ctx.event?.headers?.['user-agent'] || ''));
      await saveUserNotificationPreferences(db, user.uid, { pushEnabled: true });
      return json({ ok: true, subscribed: true });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not save push subscription.', 500);
    }
  }],
  'POST /api/notifications/push/unsubscribe': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { endpoint?: string };
      const { db } = await services();
      await removePushSubscription(db, user.uid, body.endpoint);
      await saveUserNotificationPreferences(db, user.uid, { pushEnabled: false });
      return json({ ok: true, subscribed: false });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not unsubscribe push.', 500);
    }
  }],
  'POST /api/notifications/test': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const res = await dispatchNotification(db, {
        uid: user.uid,
        category: 'official',
        type: 'Official',
        title: 'Pardais Party Real-Time Alerts Active',
        body: 'Instant in-app and device push notifications are working on your account!',
        actionType: 'notifications',
        forceDeliver: true,
      });
      return json({ ok: true, ...res });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not send test notification.', 500);
    }
  }],
  'POST /api/account/request-deletion': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const ref = db.collection('ppUsers').doc(user.uid);
      const snap = await ref.get();
      if (!snap.exists) return error('Account profile not found.', 404);
      const now = new Date();
      const deleteAfter = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      await ref.set({ accountStatus:'deletion_pending', deletionRequestedAt:now, deletionRecoverableUntil:deleteAfter, deletionScheduledAt:deleteAfter, updatedAt:now }, { merge:true });
      await db.collection('ppAccountDeletionRequests').doc(user.uid).set({ uid:user.uid, status:'pending', requestedAt:now, recoverableUntil:deleteAfter, scheduledDeletionAt:deleteAfter, recoveryMethods:['google_reauthentication','email_otp_pending'] }, { merge:true });
      return json({ requested:true, status:'deletion_pending', recoverableUntil:deleteAfter.toISOString() });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not request account deletion.', 500); }
  }],
  'POST /api/account/recover-deletion': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const ref = db.collection('ppUsers').doc(user.uid);
      const snap = await ref.get();
      if (!snap.exists) return error('Account profile not found.', 404);
      const profile = snap.data() || {};
      const until = profile.deletionRecoverableUntil?.toDate?.() || (profile.deletionRecoverableUntil ? new Date(profile.deletionRecoverableUntil) : null);
      if (profile.accountStatus !== 'deletion_pending' || !until || until.getTime() < Date.now()) return error('This account is not within its recovery period.', 409);
      await ref.set({ accountStatus:'active', deletionRequestedAt:null, deletionRecoverableUntil:null, deletionScheduledAt:null, updatedAt:new Date() }, { merge:true });
      await db.collection('ppAccountDeletionRequests').doc(user.uid).set({ status:'recovered', recoveredAt:new Date() }, { merge:true });
      return json({ recovered:true, status:'active' });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not recover account.', 500); }
  }],
  'POST /api/party/room/leave': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; graceful?: boolean };
      if (!body.roomId) return error('Party room ID is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists) return json({ left: true });
      const room = snap.data() || {};
      const now = new Date();
      const nowMs = now.getTime();
      if (room.ownerUid === user.uid) {
        if (body.graceful) {
          // Host disconnected/closed tab: immediately remove host presence & auto-close room in 5 seconds if they don't return
          const remaining = (Array.isArray(room.members) ? room.members : []).filter((m: any) => m.uid !== user.uid);
          const patch: Record<string, any> = {
            hostPresent: false,
            hostLeftAtMs: nowMs,
            members: remaining,
            music: room.music?.controllerUid === user.uid ? null : (room.music || null),
          };
          if (remaining.length === 0) patch.emptySinceMs = nowMs;
          await ref.update(patch);
        } else {
          await ref.update({
            status: 'ended',
            endedAt: now,
            hostPresent: false,
            hostLeftAtMs: nowMs,
            members: [],
            music: null,
          });
        }
      } else {
        const remaining = (Array.isArray(room.members) ? room.members : []).filter((m: any) => m.uid !== user.uid);
        const leaveUpdates: Record<string, any> = {
          members: remaining,
        };
        if (remaining.length === 0) {
          leaveUpdates.emptySinceMs = nowMs;
        }
        if (room.music?.controllerUid === user.uid) {
          leaveUpdates.music = null;
        }
        await ref.update(leaveUpdates);
      }
      return json({ left: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not leave party room.', 500); }
  }],
  'POST /api/checkin/status': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const schedule = [50, 100, 150, 300, 500, 800, 1500];
      const cooldownMs = 24 * 60 * 60 * 1000;
      const docSnap = await db.collection('ppDailyCheckins').doc(user.uid).get();
      const data = docSnap.exists ? docSnap.data() || {} : {};
      const lastClaimAtMs = data.lastClaimAt?.toDate?.()?.getTime?.() || (data.lastClaimAt ? Date.parse(String(data.lastClaimAt)) : 0);
      const now = Date.now();
      const elapsed = lastClaimAtMs > 0 ? now - lastClaimAtMs : cooldownMs + 1;
      const canClaim = elapsed >= cooldownMs;
      const remainingMs = canClaim ? 0 : Math.max(0, cooldownMs - elapsed);
      const rawStreak = Math.max(0, Math.min(7, Number(data.streakDay || 0)));
      const streakDay = canClaim && rawStreak >= 7 ? 0 : rawStreak;
      const nextDay = (streakDay % 7) + 1;
      const nextReward = schedule[nextDay - 1] || schedule[0];
      return json({
        streakDay,
        nextDay,
        nextReward,
        canClaim,
        remainingMs,
        nextClaimAt: canClaim ? null : new Date(lastClaimAtMs + cooldownMs).toISOString(),
        totalClaimedCoins: Math.max(0, Number(data.totalClaimedCoins || 0)),
        schedule,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load daily check-in status.', 500); }
  }],
  'POST /api/checkin/claim': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const schedule = [50, 100, 150, 300, 500, 800, 1500];
      const cooldownMs = 24 * 60 * 60 * 1000;
      const checkinRef = db.collection('ppDailyCheckins').doc(user.uid);
      const userRef = db.collection('ppUsers').doc(user.uid);
      const result = await db.runTransaction(async (tx) => {
        const [checkinSnap, userSnap] = await Promise.all([tx.get(checkinRef), tx.get(userRef)]);
        const data = checkinSnap.exists ? checkinSnap.data() || {} : {};
        const lastClaimAtMs = data.lastClaimAt?.toDate?.()?.getTime?.() || 0;
        const now = Date.now();
        if (lastClaimAtMs > 0 && now - lastClaimAtMs < cooldownMs) {
          const leftHrs = Math.ceil((cooldownMs - (now - lastClaimAtMs)) / 3600000);
          throw new Error(`Daily check-in already claimed. Next reward unlocks in ~${leftHrs}h.`);
        }
        const prevStreak = Math.max(0, Number(data.streakDay || 0));
        const nextDay = (prevStreak % 7) + 1;
        const rewardCoins = schedule[nextDay - 1] || 50;
        const profile = userSnap.exists ? userSnap.data() || {} : {};
        const currentCoins = Math.max(0, Number(profile.coinBalance ?? profile.coinsBalance ?? profile.walletCoins ?? 0));
        const nextBalance = currentCoins + rewardCoins;
        const totalClaimedCoins = Math.max(0, Number(data.totalClaimedCoins || 0)) + rewardCoins;
        const nowDate = new Date(now);
        tx.set(userRef, { coinBalance: nextBalance, updatedAt: nowDate }, { merge: true });
        tx.set(checkinRef, {
          uid: user.uid,
          streakDay: nextDay,
          lastClaimAt: nowDate,
          lastRewardCoins: rewardCoins,
          totalClaimedCoins,
          updatedAt: nowDate,
        }, { merge: true });
        tx.set(db.collection('ppWalletTransactions').doc(), {
          uid: user.uid,
          type: 'daily_checkin',
          coinDelta: rewardCoins,
          diamondDelta: 0,
          day: nextDay,
          note: `Day ${nextDay} Daily Check-in Reward (+${rewardCoins} Coins)`,
          createdAt: nowDate,
        });
        return {
          claimed: true,
          day: nextDay,
          rewardCoins,
          coinBalance: nextBalance,
          nextClaimAt: new Date(now + cooldownMs).toISOString(),
          totalClaimedCoins,
        };
      });
      return json(result);
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not claim daily check-in.', 400); }
  }],
  'POST /api/wallet/convert': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { diamonds?: number; idempotencyKey?: string };
      const rawDiamonds = Number(body.diamonds ?? 0);
      if (!Number.isSafeInteger(rawDiamonds) || rawDiamonds < 100) {
        return error('Enter a whole number of at least 100 Diamonds to exchange into Gifting Coins.', 400);
      }
      const diamonds = rawDiamonds;
      const idempotencyKey = sanitizeIdempotencyKey(body.idempotencyKey);
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');
      const userRef = db.collection('ppUsers').doc(user.uid);
      const idempRef = idempotencyKey ? db.collection('ppWalletIdempotency').doc(`convert_${user.uid}_${idempotencyKey}`) : null;
      const result = await db.runTransaction(async (tx) => {
        if (idempRef) {
          const prevIdemp = await tx.get(idempRef);
          if (prevIdemp.exists) return prevIdemp.data()!.response;
        }
        const snap = await tx.get(userRef);
        if (!snap.exists) throw new Error('Account profile not found.');
        const p = snap.data() || {};
        const currentDiamonds = Math.max(0, Math.floor(Number(p.earningDiamonds ?? p.diamondsBalance ?? p.walletDiamonds ?? 0)));
        const currentCoins = Math.max(0, Math.floor(Number(p.coinBalance ?? p.coinsBalance ?? p.walletCoins ?? 0)));
        if (currentDiamonds < diamonds) {
          throw new Error(`Not enough Earning Diamonds to exchange. Available: ${currentDiamonds.toLocaleString()} Diamonds.`);
        }
        // Fixed 1 Diamond = 1 Coin exchange rate. Strictly NEVER counts as qualifying gift spend or increases user level.
        const coinsAdded = diamonds;
        const nextDiamonds = currentDiamonds - diamonds;
        const nextCoins = currentCoins + coinsAdded;
        const now = new Date();
        const exchangeId = `ex_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

        tx.set(userRef, {
          earningDiamonds: nextDiamonds,
          coinBalance: nextCoins,
          updatedAt: now,
        }, { merge: true });

        const earningTxRef = db.collection('ppWalletTransactions').doc();
        tx.set(earningTxRef, {
          transactionId: earningTxRef.id,
          uid: user.uid,
          walletType: 'earning',
          type: 'diamond_exchange_out',
          amount: diamonds,
          coinDelta: 0,
          diamondDelta: -diamonds,
          previousBalance: currentDiamonds,
          newBalance: nextDiamonds,
          status: 'completed',
          qualifyingSpend: false,
          relatedId: exchangeId,
          description: `Exchanged ${diamonds.toLocaleString()} Diamonds into ${coinsAdded.toLocaleString()} Gifting Coins (1:1)`,
          note: `Exchanged ${diamonds.toLocaleString()} Diamonds → ${coinsAdded.toLocaleString()} Coins`,
          createdAt: now,
        });

        const giftingTxRef = db.collection('ppWalletTransactions').doc();
        tx.set(giftingTxRef, {
          transactionId: giftingTxRef.id,
          uid: user.uid,
          walletType: 'gifting',
          type: 'diamond_exchange_in',
          amount: coinsAdded,
          coinDelta: coinsAdded,
          diamondDelta: 0,
          previousBalance: currentCoins,
          newBalance: nextCoins,
          status: 'completed',
          qualifyingSpend: false,
          relatedId: exchangeId,
          description: `Received +${coinsAdded.toLocaleString()} Gifting Coins from Diamond exchange (1:1)`,
          note: `Received +${coinsAdded.toLocaleString()} Coins from Diamond exchange`,
          createdAt: now,
        });

        const responsePayload = {
          converted: true,
          exchangeId,
          diamondsConverted: diamonds,
          coinsAdded,
          previousDiamonds: currentDiamonds,
          previousCoins: currentCoins,
          coinBalance: nextCoins,
          earningDiamonds: nextDiamonds,
          qualifyingSpend: false,
        };
        if (idempRef) {
          tx.set(idempRef, { uid: user.uid, createdAt: now, response: responsePayload });
        }
        return responsePayload;
      });
      return json(result);
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not exchange Diamonds.', 400); }
  }],
  'GET /api/payments/coin-packages': [async () => {
    try {
      const { db } = await services();
      const packages = await getCoinPackagesCatalog(db, { includeInactive: false });
      const safepay = getSafepayConfig();
      const googlePlay = getGooglePlayBillingConfigStatus();
      return json({
        currency: 'PKR',
        conversionRate: {
          pkrBase: 10000,
          coinsBase: 100000,
          coinsPerPkr: OFFICIAL_COINS_PER_PKR,
        },
        packages,
        customCoins: {
          enabledOnWebsite: true,
          enabledOnPlayStoreAndroid: false,
          minCoins: CUSTOM_COIN_MIN,
          maxCoins: CUSTOM_COIN_MAX,
          step: CUSTOM_COIN_STEP,
          coinsPerPkr: OFFICIAL_COINS_PER_PKR,
        },
        providers: {
          googlePlay: {
            packageName: googlePlay.packageName,
            serverVerificationConfigured: googlePlay.configured,
          },
          safepay: {
            configured: safepay.configured,
            environment: safepay.env,
          },
          jazzcash: { enabledOnWebsite: true },
          easypaisa: { enabledOnWebsite: true },
          bankTransfer: { enabledOnWebsite: true },
        },
      });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load coin packages.', 500);
    }
  }],
  'POST /api/payments/google-play/verify': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        packageName?: string;
        productId?: string;
        purchaseToken?: string;
        orderId?: string;
        localizedPrice?: string;
        currencyCode?: string;
      };
      const packageName = String(body.packageName || '').trim();
      const productId = String(body.productId || '').trim();
      const purchaseToken = String(body.purchaseToken || '').trim();
      const clientOrderId = String(body.orderId || '').trim().slice(0, 120);
      const localizedPrice = String(body.localizedPrice || '').trim().slice(0, 48);
      const currencyCode = String(body.currencyCode || 'PKR').trim().toUpperCase().slice(0, 8) || 'PKR';

      if (!packageName || !productId || !purchaseToken) {
        return error('packageName, productId, and purchaseToken are required.', 400);
      }

      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');

      const pkg = await resolveCoinPackageByProductId(db, productId, {
        allowInactive: true,
        requirePlayStore: false,
      });
      if (!pkg) {
        return error(`Unknown Google Play coin product: ${productId}.`, 400);
      }

      const tokenHash = hashPurchaseToken(purchaseToken);
      const gpRef = db.collection('ppGooglePlayPurchases').doc(tokenHash);
      const existingSnap = await gpRef.get();
      if (existingSnap.exists) {
        const existing = existingSnap.data() || {};
        if (existing.credited === true) {
          if (String(existing.uid || '') !== user.uid) {
            return error('This Google Play purchase token has already been claimed by another account.', 409);
          }
          const userSnap = await db.collection('ppUsers').doc(user.uid).get();
          const userData = userSnap.data() || {};
          const coinBalance = Math.max(0, Math.floor(Number(userData.coinBalance ?? userData.coinsBalance ?? 0)));
          return json({
            ok: true,
            status: 'paid',
            credited: true,
            alreadyCredited: true,
            shouldConsume: true,
            productId: pkg.productId,
            coins: Number(existing.coins || pkg.coins),
            amountPkr: Number(existing.amountPkr || pkg.pricePkr),
            coinBalance,
            orderId: String(existing.googlePlayOrderId || existing.orderId || clientOrderId),
            isTestPurchase: Boolean(existing.isTestPurchase),
          });
        }
      }

      // Server-side verification against official Google Play Developer API v3
      const verification = await verifyGooglePlayProductPurchase({
        packageName,
        productId: pkg.googlePlayProductId || productId,
        purchaseToken,
      });

      const orderDocId = `gp_${tokenHash.slice(0, 28)}`;
      const orderRef = db.collection('ppPaymentOrders').doc(orderDocId);
      const now = new Date();

      if (verification.status === 'pending') {
        await Promise.all([
          gpRef.set(
            {
              purchaseTokenHash: tokenHash,
              uid: user.uid,
              packageName,
              productId: pkg.productId,
              googlePlayProductId: pkg.googlePlayProductId,
              googlePlayOrderId: verification.orderId || clientOrderId,
              coins: pkg.coins,
              amountPkr: pkg.pricePkr,
              localizedPrice,
              currency: currencyCode,
              status: 'pending',
              purchaseState: verification.purchaseState,
              consumptionState: verification.consumptionState,
              acknowledgementState: verification.acknowledgementState,
              purchaseType: verification.purchaseType,
              isTestPurchase: verification.isTestPurchase,
              credited: false,
              updatedAt: now,
              createdAt: existingSnap.exists ? existingSnap.data()?.createdAt || now : now,
            },
            { merge: true },
          ),
          orderRef.set(
            {
              orderId: orderDocId,
              googlePlayOrderId: verification.orderId || clientOrderId,
              purchaseTokenHash: tokenHash,
              uid: user.uid,
              provider: 'google_play',
              environment: verification.isTestPurchase ? 'internal_test' : 'production',
              packageId: pkg.productId,
              googlePlayProductId: pkg.googlePlayProductId,
              isCustom: false,
              coins: pkg.coins,
              amountPkr: pkg.pricePkr,
              localizedPrice,
              currency: currencyCode,
              status: 'pending',
              isTestPurchase: verification.isTestPurchase,
              credited: false,
              updatedAt: now,
              createdAt: now,
            },
            { merge: true },
          ),
        ]);
        return json({
          ok: true,
          status: 'pending',
          credited: false,
          shouldConsume: false,
          productId: pkg.productId,
          coins: pkg.coins,
          orderId: verification.orderId || clientOrderId,
          message: 'Your Google Play purchase is pending payment confirmation. Coins will be credited automatically once Google Play marks it completed.',
        });
      }

      if (verification.status !== 'purchased') {
        const failStatus = verification.status === 'canceled' ? 'cancelled' : 'failed';
        await orderRef.set(
          {
            orderId: orderDocId,
            googlePlayOrderId: verification.orderId || clientOrderId,
            purchaseTokenHash: tokenHash,
            uid: user.uid,
            provider: 'google_play',
            packageId: pkg.productId,
            coins: pkg.coins,
            amountPkr: pkg.pricePkr,
            localizedPrice,
            currency: currencyCode,
            status: failStatus,
            failureReason: verification.errorMessage || `Google Play purchaseState=${verification.purchaseState}`,
            credited: false,
            updatedAt: now,
            createdAt: now,
          },
          { merge: true },
        );
        return error(
          verification.errorMessage || 'Google Play could not verify this purchase as completed.',
          400,
        );
      }

      // Atomic Firestore transaction: prevents concurrent double-credit and protects diamonds/levels
      const txResult = await db.runTransaction(async (tx) => {
        const freshGpSnap = await tx.get(gpRef);
        const freshGp = freshGpSnap.exists ? freshGpSnap.data() || {} : {};
        const userRef = db.collection('ppUsers').doc(user.uid);
        const userSnap = await tx.get(userRef);
        const userData = userSnap.exists ? userSnap.data() || {} : {};
        const currentCoins = Math.max(0, Math.floor(Number(userData.coinBalance ?? userData.coinsBalance ?? 0)));

        if (freshGp.credited === true) {
          if (String(freshGp.uid || '') !== user.uid) {
            throw new Error('CONFLICT_OTHER_USER');
          }
          return {
            alreadyCredited: true,
            coins: Number(freshGp.coins || pkg.coins),
            amountPkr: Number(freshGp.amountPkr || pkg.pricePkr),
            coinBalance: currentCoins,
            googlePlayOrderId: String(freshGp.googlePlayOrderId || verification.orderId || clientOrderId),
          };
        }

        const coinsToAdd = Math.max(1, Math.floor(Number(pkg.coins)));
        const amountPkr = Math.max(1, Math.round(Number(pkg.pricePkr)));
        const nextCoins = currentCoins + coinsToAdd;
        const verifiedAt = new Date();
        const gpOrderId = verification.orderId || clientOrderId || orderDocId;

        tx.set(
          userRef,
          {
            coinBalance: nextCoins,
            updatedAt: verifiedAt,
          },
          { merge: true },
        );

        tx.set(
          gpRef,
          {
            purchaseTokenHash: tokenHash,
            uid: user.uid,
            packageName,
            productId: pkg.productId,
            googlePlayProductId: pkg.googlePlayProductId,
            googlePlayOrderId: gpOrderId,
            coins: coinsToAdd,
            amountPkr,
            localizedPrice,
            currency: currencyCode,
            regionCode: verification.regionCode,
            purchaseState: verification.purchaseState,
            consumptionState: verification.consumptionState,
            acknowledgementState: verification.acknowledgementState,
            purchaseType: verification.purchaseType,
            purchaseTimeMillis: verification.purchaseTimeMillis,
            isTestPurchase: verification.isTestPurchase,
            status: 'paid',
            credited: true,
            creditedAt: verifiedAt,
            updatedAt: verifiedAt,
            createdAt: freshGp.createdAt || verifiedAt,
          },
          { merge: true },
        );

        tx.set(
          orderRef,
          {
            orderId: orderDocId,
            googlePlayOrderId: gpOrderId,
            purchaseTokenHash: tokenHash,
            uid: user.uid,
            userDisplayName: String(userData.displayName || user.name || 'Member'),
            userPermanentId: String(userData.permanentId || ''),
            provider: 'google_play',
            environment: verification.isTestPurchase ? 'internal_test' : 'production',
            packageId: pkg.productId,
            googlePlayProductId: pkg.googlePlayProductId,
            isCustom: false,
            coins: coinsToAdd,
            amountPkr,
            localizedPrice,
            currency: currencyCode,
            regionCode: verification.regionCode,
            status: 'paid',
            isTestPurchase: verification.isTestPurchase,
            credited: true,
            paidAt: verifiedAt,
            verifiedVia: 'google_play_developer_api',
            providerReference: gpOrderId,
            updatedAt: verifiedAt,
            createdAt: freshGp.createdAt || verifiedAt,
          },
          { merge: true },
        );

        const walletTxRef = db.collection('ppWalletTransactions').doc(`gp_${tokenHash.slice(0, 24)}`);
        tx.set(walletTxRef, {
          transactionId: walletTxRef.id,
          uid: user.uid,
          walletType: 'gifting',
          type: 'google_play_purchase',
          amount: coinsToAdd,
          coinDelta: coinsToAdd,
          diamondDelta: 0,
          amountPkr,
          localizedPrice,
          currency: currencyCode,
          previousBalance: currentCoins,
          newBalance: nextCoins,
          status: 'completed',
          qualifyingSpend: false,
          relatedId: orderDocId,
          provider: 'google_play',
          providerReference: gpOrderId,
          isTestPurchase: verification.isTestPurchase,
          description: `Purchased +${coinsToAdd.toLocaleString()} Coins via Google Play (${localizedPrice || `Rs. ${amountPkr.toLocaleString()}`})`,
          note: verification.isTestPurchase
            ? `Google Play Test Purchase (+${coinsToAdd.toLocaleString()} Coins)`
            : `Google Play Coin Top-up (+${coinsToAdd.toLocaleString()} Coins)`,
          createdAt: verifiedAt,
        });

        return {
          alreadyCredited: false,
          coins: coinsToAdd,
          amountPkr,
          coinBalance: nextCoins,
          googlePlayOrderId: gpOrderId,
        };
      });

      if (!txResult.alreadyCredited) {
        void dispatchNotification(db, {
          uid: user.uid,
          category: 'official',
          type: 'Wallet',
          title: 'Coins Credited via Google Play',
          body: `+${txResult.coins.toLocaleString()} Gifting Coins have been verified and added to your wallet.`,
        });
      }

      return json({
        ok: true,
        status: 'paid',
        credited: true,
        alreadyCredited: txResult.alreadyCredited,
        shouldConsume: true,
        productId: pkg.productId,
        coins: txResult.coins,
        amountPkr: txResult.amountPkr,
        coinBalance: txResult.coinBalance,
        orderId: txResult.googlePlayOrderId,
        isTestPurchase: verification.isTestPurchase,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not verify Google Play purchase.';
      if (msg === 'CONFLICT_OTHER_USER') {
        return error('This Google Play purchase token has already been claimed by another account.', 409);
      }
      const statusCode =
        msg === 'Sign in is required.'
          ? 401
          : msg.includes('not configured on the server')
            ? 503
            : 400;
      return error(msg, statusCode);
    }
  }],
  'POST /api/payments/website-order': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        provider?: string;
        packageId?: string;
        productId?: string;
        customCoins?: number | string;
        referenceNote?: string;
      };
      const rawProvider = String(body.provider || '').trim().toLowerCase();
      const providerMap: Record<string, 'jazzcash' | 'easypaisa' | 'bank_transfer'> = {
        jazzcash: 'jazzcash',
        easypaisa: 'easypaisa',
        bank_transfer: 'bank_transfer',
        'bank transfer': 'bank_transfer',
      };
      const provider = providerMap[rawProvider];
      if (!provider) {
        return error('Provider must be jazzcash, easypaisa, or bank_transfer.', 400);
      }

      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');

      const resolved = await resolveWebsiteCoinPurchase(db, {
        packageId: body.packageId,
        productId: body.productId,
        customCoins: body.customCoins,
      });
      if (!resolved.ok) {
        return error(resolved.error, 400);
      }

      const userSnap = await db.collection('ppUsers').doc(user.uid).get();
      const userData = userSnap.data() || {};
      const orderId = `web_${provider.slice(0, 2)}_${Date.now()}_${randomUUID().replace(/-/g, '').slice(0, 8)}`;
      const now = new Date();
      await db.collection('ppPaymentOrders').doc(orderId).set({
        orderId,
        uid: user.uid,
        userDisplayName: String(userData.displayName || user.name || 'Member'),
        userPermanentId: String(userData.permanentId || ''),
        provider,
        environment: 'website',
        packageId: resolved.id,
        isCustom: resolved.isCustom,
        coins: resolved.coins,
        amountPkr: resolved.pricePkr,
        amountPaisas: resolved.pricePkr * 100,
        currency: 'PKR',
        status: 'pending',
        credited: false,
        referenceNote: String(body.referenceNote || '').trim().slice(0, 200),
        createdAt: now,
        updatedAt: now,
      });

      return json({
        ok: true,
        orderId,
        provider,
        packageId: resolved.id,
        coins: resolved.coins,
        amountPkr: resolved.pricePkr,
        status: 'pending',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not create website coin order.';
      return error(msg, msg === 'Sign in is required.' ? 401 : 400);
    }
  }],
  'GET /api/payments/safepay/config': [async () => {
    const cfg = getSafepayConfig();
    let livePackages = SAFEPAY_COIN_PACKAGES;
    try {
      const { db } = await services();
      const catalog = await getCoinPackagesCatalog(db, { includeInactive: false });
      const websitePkgs = catalog.filter((p) => p.websiteEnabled);
      if (websitePkgs.length > 0) {
        livePackages = websitePkgs.map((p) => ({
          id: p.productId,
          coins: p.coins,
          amountPkr: p.pricePkr,
          amountPaisas: p.pricePkr * 100,
          label: p.coins.toLocaleString(),
          priceLabel: `Rs. ${p.pricePkr.toLocaleString()}`,
          popular: p.popular,
        }));
      }
    } catch {
      // Fallback to static official list if DB unavailable
    }
    return json({
      provider: 'safepay',
      providerName: 'Safepay Pakistan',
      currency: 'PKR',
      configured: cfg.configured,
      webhookConfigured: cfg.webhookConfigured,
      environment: cfg.env,
      supportedMethods: ['Visa', 'Mastercard', 'UnionPay', 'Pakistani Debit/Credit Cards'],
      packages: livePackages,
      customCoins: {
        enabled: true,
        minCoins: CUSTOM_COIN_MIN,
        maxCoins: CUSTOM_COIN_MAX,
        step: CUSTOM_COIN_STEP,
        coinsPerPkr: OFFICIAL_COINS_PER_PKR,
      },
    });
  }],
  'POST /api/payments/safepay/checkout': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        packageId?: string;
        productId?: string;
        customCoins?: number | string;
        coins?: number | string;
        paymentMethod?: string;
        mobileNumber?: string;
      };
      const rawMethod = String(body.paymentMethod || 'card').trim().toLowerCase();
      const paymentMethod: 'card' | 'easypaisa' | 'jazzcash' | 'bank_transfer' =
        rawMethod === 'easypaisa' || rawMethod === 'jazzcash' || rawMethod === 'bank_transfer'
          ? rawMethod
          : 'card';

      // Validate Pakistani mobile wallet number when provided for Easypaisa / JazzCash
      let normalizedMobile = '';
      if (body.mobileNumber !== undefined && String(body.mobileNumber).trim() !== '') {
        const digits = String(body.mobileNumber).replace(/[\s\-()]/g, '');
        if (/^03\d{9}$/.test(digits)) {
          normalizedMobile = `+92${digits.slice(1)}`;
        } else if (/^\+923\d{9}$/.test(digits)) {
          normalizedMobile = digits;
        } else if (/^923\d{9}$/.test(digits)) {
          normalizedMobile = `+${digits}`;
        } else {
          return error('Please enter a valid 11-digit Pakistani mobile number (e.g. 03001234567).', 400);
        }
      } else if (paymentMethod === 'easypaisa' || paymentMethod === 'jazzcash') {
        return error(`Please enter your ${paymentMethod === 'easypaisa' ? 'Easypaisa' : 'JazzCash'} mobile number to receive the payment OTP.`, 400);
      }

      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');

      const resolved = await resolveWebsiteCoinPurchase(db, {
        packageId: body.packageId,
        productId: body.productId,
        customCoins: body.customCoins !== undefined ? body.customCoins : body.coins,
      });
      if (!resolved.ok) {
        return error(resolved.error, 400);
      }
      const pkg = {
        id: resolved.id,
        coins: resolved.coins,
        amountPkr: resolved.pricePkr,
        amountPaisas: resolved.pricePkr * 100,
        isCustom: resolved.isCustom,
      };

      const cfg = getSafepayConfig();
      if (!cfg.configured) {
        const methodName =
          paymentMethod === 'easypaisa'
            ? 'Easypaisa'
            : paymentMethod === 'jazzcash'
              ? 'JazzCash'
              : paymentMethod === 'bank_transfer'
                ? 'Bank Transfer'
                : 'Card';
        return error(
          `${methodName} online payment API is not connected yet. Please try again once the payment gateway is activated.`,
          503,
        );
      }

      const userSnap = await db.collection('ppUsers').doc(user.uid).get();
      const userData = userSnap.data() || {};
      const orderId = `sp_${Date.now()}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const origin = resolveSafePublicOrigin(ctx.headers);
      const redirectUrl = `${origin}/?payment=safepay&orderId=${encodeURIComponent(orderId)}&status=success`;
      const cancelUrl = `${origin}/?payment=safepay&orderId=${encodeURIComponent(orderId)}&status=cancelled`;

      const session = await createSafepayCheckoutSession({
        amountPaisas: pkg.amountPaisas,
        orderId,
        redirectUrl,
        cancelUrl,
        paymentMethod,
        mobileNumber: normalizedMobile || undefined,
      });

      const now = new Date();
      await db.collection('ppPaymentOrders').doc(orderId).set({
        orderId,
        uid: user.uid,
        userDisplayName: String(userData.displayName || user.name || 'Member'),
        userPermanentId: String(userData.permanentId || ''),
        provider: 'safepay',
        paymentMethod,
        mobileLast4: normalizedMobile ? normalizedMobile.slice(-4) : '',
        environment: session.env,
        packageId: pkg.id,
        isCustom: Boolean(pkg.isCustom),
        coins: pkg.coins,
        amountPkr: pkg.amountPkr,
        amountPaisas: pkg.amountPaisas,
        currency: 'PKR',
        tracker: session.tracker,
        status: 'pending',
        credited: false,
        createdAt: now,
        updatedAt: now,
      });

      return json({
        orderId,
        tracker: session.tracker,
        checkoutUrl: session.checkoutUrl,
        packageId: pkg.id,
        paymentMethod,
        coins: pkg.coins,
        amountPkr: pkg.amountPkr,
        currency: 'PKR',
        environment: session.env,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Payment gateway connection failed. Please try again later.';
      const statusCode = msg === 'Sign in is required.' ? 401 : 502;
      return error(msg, statusCode);
    }
  }],
  'POST /api/payments/safepay/verify': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { orderId?: string; cancelled?: boolean };
      const orderId = String(body.orderId || '').trim();
      if (!orderId || !/^sp_[a-zA-Z0-9_-]{8,64}$/.test(orderId)) {
        return error('Invalid payment order reference.', 400);
      }

      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');

      const orderRef = db.collection('ppPaymentOrders').doc(orderId);
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists) {
        return error('Payment order not found.', 404);
      }
      const order = orderSnap.data() || {};
      if (String(order.uid || '') !== user.uid) {
        return error('You do not have permission to verify this payment order.', 403);
      }

      // Already credited (e.g. webhook arrived first)
      if (order.credited === true) {
        const userSnap = await db.collection('ppUsers').doc(user.uid).get();
        const userData = userSnap.data() || {};
        const coinBalance = Math.max(0, Math.floor(Number(userData.coinBalance ?? userData.coinsBalance ?? 0)));
        return json({
          paid: true,
          alreadyCredited: true,
          orderId,
          coins: Number(order.coins || 0),
          amountPkr: Number(order.amountPkr || 0),
          coinBalance,
          status: 'paid',
        });
      }

      if (body.cancelled === true) {
        await orderRef.set({ status: 'cancelled', updatedAt: new Date() }, { merge: true });
        return json({
          paid: false,
          status: 'cancelled',
          orderId,
          coins: Number(order.coins || 0),
          amountPkr: Number(order.amountPkr || 0),
        });
      }

      const tracker = String(order.tracker || '').trim();
      if (!tracker) {
        return error('Payment tracker is missing for this order.', 400);
      }

      const providerStatus = await fetchSafepayPaymentStatus(tracker);
      if (providerStatus.paid) {
        // Verify currency and paid amount strictly match our server-created order
        if (providerStatus.currency && providerStatus.currency !== 'PKR') {
          return error('Payment currency mismatch detected.', 400);
        }
        const expectedPaisas = Number(order.amountPaisas || 0);
        const expectedPkr = Number(order.amountPkr || 0);
        if (
          providerStatus.amountPaisas !== null &&
          providerStatus.amountPaisas !== expectedPaisas &&
          providerStatus.amountPaisas !== expectedPkr
        ) {
          return error('Paid amount does not match the ordered Coin package.', 400);
        }

        const creditResult = await db.runTransaction(async (tx) => {
          const freshOrderSnap = await tx.get(orderRef);
          if (!freshOrderSnap.exists) throw new Error('Payment order not found.');
          const freshOrder = freshOrderSnap.data() || {};
          const userRef = db.collection('ppUsers').doc(user.uid);
          const userSnap = await tx.get(userRef);
          const userData = userSnap.exists ? userSnap.data() || {} : {};
          const currentCoins = Math.max(0, Math.floor(Number(userData.coinBalance ?? userData.coinsBalance ?? 0)));

          if (freshOrder.credited === true) {
            return {
              alreadyCredited: true,
              coins: Number(freshOrder.coins || 0),
              amountPkr: Number(freshOrder.amountPkr || 0),
              coinBalance: currentCoins,
            };
          }

          const coinsToAdd = Math.max(0, Math.floor(Number(freshOrder.coins || 0)));
          const amountPkr = Math.max(0, Math.floor(Number(freshOrder.amountPkr || 0)));
          if (coinsToAdd <= 0) throw new Error('Invalid Coin package on payment order.');

          const nextCoins = currentCoins + coinsToAdd;
          const now = new Date();

          tx.set(
            userRef,
            {
              coinBalance: nextCoins,
              updatedAt: now,
            },
            { merge: true },
          );

          tx.set(
            orderRef,
            {
              status: 'paid',
              credited: true,
              paidAt: now,
              updatedAt: now,
              verifiedVia: 'server_verify',
              providerState: providerStatus.state,
              providerReference: providerStatus.reference || tracker,
            },
            { merge: true },
          );

          const walletTxRef = db.collection('ppWalletTransactions').doc(`sp_${orderId}`);
          tx.set(walletTxRef, {
            transactionId: walletTxRef.id,
            uid: user.uid,
            walletType: 'gifting',
            type: 'safepay_card_purchase',
            amount: coinsToAdd,
            coinDelta: coinsToAdd,
            diamondDelta: 0,
            amountPkr,
            currency: 'PKR',
            previousBalance: currentCoins,
            newBalance: nextCoins,
            status: 'completed',
            qualifyingSpend: false,
            relatedId: orderId,
            provider: 'safepay',
            providerTracker: tracker,
            providerReference: providerStatus.reference || tracker,
            description: `Purchased +${coinsToAdd.toLocaleString()} Coins via Online Payment (Rs. ${amountPkr.toLocaleString()})`,
            note: `Online Coin Top-up (+${coinsToAdd.toLocaleString()} Coins)`,
            createdAt: now,
          });

          return {
            alreadyCredited: false,
            coins: coinsToAdd,
            amountPkr,
            coinBalance: nextCoins,
          };
        });

        if (!creditResult.alreadyCredited) {
          void dispatchNotification(db, {
            uid: user.uid,
            category: 'official',
            type: 'Wallet',
            title: 'Coins Credited to Your Wallet',
            body: `+${creditResult.coins.toLocaleString()} Gifting Coins (Rs. ${creditResult.amountPkr.toLocaleString()}) have been added to your wallet.`,
          });
        }

        return json({
          paid: true,
          alreadyCredited: creditResult.alreadyCredited,
          orderId,
          coins: creditResult.coins,
          amountPkr: creditResult.amountPkr,
          coinBalance: creditResult.coinBalance,
          status: 'paid',
        });
      }

      if (providerStatus.failed) {
        await orderRef.set(
          {
            status: 'failed',
            providerState: providerStatus.state,
            updatedAt: new Date(),
          },
          { merge: true },
        );
        return json({
          paid: false,
          status: 'failed',
          state: providerStatus.state,
          orderId,
        });
      }

      return json({
        paid: false,
        status: 'pending',
        state: providerStatus.state,
        orderId,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not verify Safepay payment.';
      const statusCode = msg === 'Sign in is required.' ? 401 : 400;
      return error(msg, statusCode);
    }
  }],
  'POST /api/payments/safepay/webhook': [async (ctx) => {
    try {
      const verification = verifySafepayWebhookSignature({
        rawBody: ctx.rawBody,
        headers: ctx.headers,
        parsedBody: ctx.body,
      });

      if (!verification.valid) {
        return error(verification.reason || 'Invalid Safepay webhook signature.', 401);
      }

      const payload = (ctx.body || {}) as Record<string, any>;
      const dataObj = (payload.data && typeof payload.data === 'object' ? payload.data : {}) as Record<string, any>;
      const notifObj = (
        dataObj.notification && typeof dataObj.notification === 'object' ? dataObj.notification : dataObj
      ) as Record<string, any>;

      const eventType = String(payload.type || payload.event || '').trim().toLowerCase();
      const providerState = String(
        notifObj.state || notifObj.status || dataObj.state || dataObj.status || '',
      )
        .trim()
        .toUpperCase();

      const tracker = String(
        notifObj.tracker || dataObj.tracker?.token || dataObj.tracker || payload.tracker || '',
      ).trim();

      const orderIdFromPayload = String(
        notifObj.metadata?.order_id ||
          notifObj.order_id ||
          dataObj.metadata?.order_id ||
          dataObj.order_id ||
          '',
      ).trim();

      const rawEventId = ctx.headers['x-sfpy-event-id'];
      const webhookEventId = String(Array.isArray(rawEventId) ? rawEventId[0] : rawEventId || '').trim();

      const { db } = await services();

      let orderDocRef: any = null;
      if (orderIdFromPayload && /^sp_[a-zA-Z0-9_-]{8,64}$/.test(orderIdFromPayload)) {
        const directRef = db.collection('ppPaymentOrders').doc(orderIdFromPayload);
        const directSnap = await directRef.get();
        if (directSnap.exists) {
          orderDocRef = directRef;
        }
      }

      if (!orderDocRef && tracker) {
        const querySnap = await db
          .collection('ppPaymentOrders')
          .where('tracker', '==', tracker)
          .limit(1)
          .get();
        if (!querySnap.empty) {
          orderDocRef = querySnap.docs[0].ref;
        }
      }

      if (!orderDocRef) {
        return json({ received: true, matched: false });
      }

      const isPaidEvent =
        eventType === 'payment.succeeded' ||
        eventType === 'payment.completed' ||
        eventType === 'tracker.ended' ||
        isSafepayPaidState(providerState);

      const isFailedEvent =
        eventType === 'payment.failed' ||
        eventType === 'payment.cancelled' ||
        eventType === 'tracker.cancelled' ||
        isSafepayFailedState(providerState);

      if (isPaidEvent) {
        const webhookCurrency = String(notifObj.currency || dataObj.currency || '').trim().toUpperCase();
        const rawWebhookAmount = notifObj.amount ?? notifObj.net ?? dataObj.amount ?? null;
        const webhookAmount = rawWebhookAmount !== null && rawWebhookAmount !== undefined ? Number(rawWebhookAmount) : null;
        const providerReference = String(
          notifObj.reference || notifObj.reference_code || dataObj.reference || tracker || orderDocRef.id,
        ).trim();

        const txResult = await db.runTransaction(async (tx) => {
          const freshOrderSnap = await tx.get(orderDocRef);
          if (!freshOrderSnap.exists) return null;
          const freshOrder = freshOrderSnap.data() || {};
          const uid = String(freshOrder.uid || '').trim();
          if (!uid) return null;

          if (freshOrder.credited === true) {
            return { alreadyCredited: true, uid, orderId: freshOrderSnap.id, coins: Number(freshOrder.coins || 0), amountPkr: Number(freshOrder.amountPkr || 0) };
          }

          if (webhookCurrency && webhookCurrency !== 'PKR') {
            throw new Error('Webhook currency mismatch.');
          }
          const expectedPaisas = Number(freshOrder.amountPaisas || 0);
          const expectedPkr = Number(freshOrder.amountPkr || 0);
          if (
            webhookAmount !== null &&
            Number.isFinite(webhookAmount) &&
            webhookAmount !== expectedPaisas &&
            webhookAmount !== expectedPkr
          ) {
            throw new Error('Webhook payment amount mismatch.');
          }

          const coinsToAdd = Math.max(0, Math.floor(Number(freshOrder.coins || 0)));
          const amountPkr = Math.max(0, Math.floor(Number(freshOrder.amountPkr || 0)));
          if (coinsToAdd <= 0) return null;

          const userRef = db.collection('ppUsers').doc(uid);
          const userSnap = await tx.get(userRef);
          const userData = userSnap.exists ? userSnap.data() || {} : {};
          const currentCoins = Math.max(0, Math.floor(Number(userData.coinBalance ?? userData.coinsBalance ?? 0)));
          const nextCoins = currentCoins + coinsToAdd;
          const now = new Date();

          tx.set(userRef, { coinBalance: nextCoins, updatedAt: now }, { merge: true });
          tx.set(
            orderDocRef,
            {
              status: 'paid',
              credited: true,
              paidAt: now,
              updatedAt: now,
              verifiedVia: 'webhook',
              providerState: providerState || eventType.toUpperCase() || 'PAID',
              providerReference,
              ...(webhookEventId ? { webhookEventId } : {}),
            },
            { merge: true },
          );

          const walletTxRef = db.collection('ppWalletTransactions').doc(`sp_${freshOrderSnap.id}`);
          tx.set(walletTxRef, {
            transactionId: walletTxRef.id,
            uid,
            walletType: 'gifting',
            type: 'safepay_card_purchase',
            amount: coinsToAdd,
            coinDelta: coinsToAdd,
            diamondDelta: 0,
            amountPkr,
            currency: 'PKR',
            previousBalance: currentCoins,
            newBalance: nextCoins,
            status: 'completed',
            qualifyingSpend: false,
            relatedId: freshOrderSnap.id,
            provider: 'safepay',
            providerTracker: tracker || String(freshOrder.tracker || ''),
            providerReference,
            description: `Purchased +${coinsToAdd.toLocaleString()} Coins via Online Payment (Rs. ${amountPkr.toLocaleString()})`,
            note: `Online Coin Top-up (+${coinsToAdd.toLocaleString()} Coins)`,
            createdAt: now,
          });

          return {
            alreadyCredited: false,
            uid,
            orderId: freshOrderSnap.id,
            coins: coinsToAdd,
            amountPkr,
          };
        });

        if (txResult && !txResult.alreadyCredited) {
          void dispatchNotification(db, {
            uid: txResult.uid,
            category: 'official',
            type: 'Wallet',
            title: 'Coins Credited to Your Wallet',
            body: `+${txResult.coins.toLocaleString()} Gifting Coins (Rs. ${txResult.amountPkr.toLocaleString()}) have been added to your wallet.`,
          });
        }

        return json({ received: true, matched: true, status: 'paid', orderId: orderDocRef.id });
      }

      if (isFailedEvent) {
        const snap = await orderDocRef.get();
        if (snap.exists && snap.data()?.credited !== true) {
          await orderDocRef.set(
            {
              status: 'failed',
              providerState: providerState || eventType.toUpperCase() || 'FAILED',
              updatedAt: new Date(),
              ...(webhookEventId ? { webhookEventId } : {}),
            },
            { merge: true },
          );
        }
        return json({ received: true, matched: true, status: 'failed', orderId: orderDocRef.id });
      }

      return json({ received: true, matched: true, status: 'ignored', orderId: orderDocRef.id });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Webhook processing failed.', 400);
    }
  }],
  'POST /api/wallet/withdraw': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        diamonds?: number;
        method?: string;
        accountTitle?: string;
        accountNumber?: string;
        bankName?: string;
        idempotencyKey?: string;
      };
      const rawDiamonds = Number(body.diamonds ?? 0);
      const methodRaw = String(body.method || '').trim();
      const accountTitle = String(body.accountTitle || '').trim().slice(0, 100);
      const accountNumber = String(body.accountNumber || '').trim().slice(0, 48);
      const bankName = String(body.bankName || '').trim().slice(0, 80);
      const idempotencyKey = sanitizeIdempotencyKey(body.idempotencyKey);
      const allowedMethods = new Set(['Easypaisa', 'JazzCash', 'Bank Transfer', 'Bank Account']);
      if (!allowedMethods.has(methodRaw)) {
        return error('Choose Easypaisa, JazzCash, or Bank Transfer.', 400);
      }
      const method = methodRaw === 'Bank Account' ? 'Bank Transfer' : methodRaw;
      if (!accountTitle || !accountNumber) {
        return error('Enter your account holder name and payout number / IBAN.', 400);
      }
      if (method === 'Bank Transfer' && !bankName) {
        return error('Enter your Bank Name for bank transfer withdrawal.', 400);
      }

      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');
      const withdrawConfig = await getWithdrawConfig(db);
      if (!withdrawConfig.withdrawEnabled) {
        return error('Withdrawals are temporarily disabled by Super Admin.', 400);
      }
      if (!Number.isSafeInteger(rawDiamonds) || rawDiamonds < withdrawConfig.minWithdrawDiamonds) {
        const minPkr = calculateWithdrawalPkr(withdrawConfig.minWithdrawDiamonds, withdrawConfig.withdrawDiamondsPerPkr);
        return error(
          `Minimum withdrawal is ${withdrawConfig.minWithdrawDiamonds.toLocaleString()} Diamonds (Rs. ${minPkr.toLocaleString()} at ${withdrawConfig.withdrawRateLabel}).`,
          400
        );
      }
      const diamonds = rawDiamonds;
      const pkrAmount = calculateWithdrawalPkr(diamonds, withdrawConfig.withdrawDiamondsPerPkr);
      if (pkrAmount <= 0) {
        return error('Withdrawal amount is too small for the configured payout rate.', 400);
      }

      const userRef = db.collection('ppUsers').doc(user.uid);
      const idempRef = idempotencyKey ? db.collection('ppWalletIdempotency').doc(`withdraw_${user.uid}_${idempotencyKey}`) : null;
      const result = await db.runTransaction(async (tx) => {
        if (idempRef) {
          const prevIdemp = await tx.get(idempRef);
          if (prevIdemp.exists) return prevIdemp.data()!.response;
        }
        const snap = await tx.get(userRef);
        if (!snap.exists) throw new Error('Account profile not found.');
        const p = snap.data() || {};
        const currentDiamonds = Math.max(0, Math.floor(Number(p.earningDiamonds ?? p.diamondsBalance ?? p.walletDiamonds ?? 0)));
        if (currentDiamonds < diamonds) {
          throw new Error(`Insufficient Earning Diamonds for this withdrawal. Available: ${currentDiamonds.toLocaleString()} Diamonds.`);
        }
        const nextDiamonds = currentDiamonds - diamonds;
        const now = new Date();
        const reqRef = db.collection('ppWithdrawRequests').doc();
        const publicId = String(p.publicId || p.uniqueId || user.uid.slice(0, 8).toUpperCase());
        const username = String(p.username || '');
        const displayName = String(p.displayName || user.name || 'Member');
        const email = String(user.email || p.email || '');

        tx.set(userRef, { earningDiamonds: nextDiamonds, updatedAt: now }, { merge: true });
        tx.set(reqRef, {
          uid: user.uid,
          publicId,
          username,
          displayName,
          email,
          diamonds,
          pkrAmount,
          withdrawDiamondsPerPkr: withdrawConfig.withdrawDiamondsPerPkr,
          method,
          accountTitle,
          accountNumber,
          bankName,
          kycStatus: String(p.kycStatus || (p.verifiedTag ? 'approved' : 'none')),
          status: 'pending',
          refunded: false,
          reason: '',
          paymentReference: '',
          statusHistory: [
            {
              status: 'pending',
              previousStatus: null,
              actorUid: user.uid,
              actorEmail: email,
              at: now,
              note: `Submitted withdrawal request (${diamonds.toLocaleString()} Diamonds = Rs. ${pkrAmount.toLocaleString()}) via ${method}`,
            },
          ],
          createdAt: now,
          updatedAt: now,
        });

        const txRef = db.collection('ppWalletTransactions').doc();
        tx.set(txRef, {
          transactionId: txRef.id,
          uid: user.uid,
          walletType: 'earning',
          type: 'withdraw_reserve',
          amount: diamonds,
          coinDelta: 0,
          diamondDelta: -diamonds,
          previousBalance: currentDiamonds,
          newBalance: nextDiamonds,
          pkrAmount,
          method,
          relatedId: reqRef.id,
          status: 'pending',
          description: `Withdrawal requested: ${diamonds.toLocaleString()} Diamonds (Rs. ${pkrAmount.toLocaleString()}) via ${method}`,
          note: `Withdrawal request: Rs. ${pkrAmount.toLocaleString()} via ${method}`,
          createdAt: now,
        });

        const responsePayload = {
          submitted: true,
          requestId: reqRef.id,
          diamonds,
          pkrAmount,
          withdrawDiamondsPerPkr: withdrawConfig.withdrawDiamondsPerPkr,
          earningDiamonds: nextDiamonds,
          previousDiamonds: currentDiamonds,
          status: 'pending',
        };
        if (idempRef) {
          tx.set(idempRef, { uid: user.uid, createdAt: now, response: responsePayload });
        }
        return responsePayload;
      });
      return json(result);
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not submit withdrawal request.', 400); }
  }],
  'POST /api/wallet/withdraw/cancel': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { requestId?: string };
      const requestId = String(body.requestId || '').trim();
      if (!requestId) return error('Withdrawal request ID is required.', 400);
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');
      const reqRef = db.collection('ppWithdrawRequests').doc(requestId);
      const userRef = db.collection('ppUsers').doc(user.uid);
      const result = await db.runTransaction(async (tx) => {
        const [reqSnap, userSnap] = await Promise.all([tx.get(reqRef), tx.get(userRef)]);
        if (!reqSnap.exists) throw new Error('Withdrawal request not found.');
        const r = reqSnap.data() || {};
        if (String(r.uid || '') !== user.uid) throw new Error('You can only cancel your own withdrawal request.');
        if (String(r.status || '') !== 'pending') {
          throw new Error(`Only pending requests can be cancelled (current status: ${String(r.status || 'unknown')}).`);
        }
        const transition = validateWithdrawTransition(r.status, 'cancelled');
        const diamonds = Math.max(0, Math.floor(Number(r.diamonds || 0)));
        const now = new Date();
        const curDiamonds = userSnap.exists ? Math.max(0, Math.floor(Number(userSnap.data()?.earningDiamonds ?? 0))) : 0;
        let nextDiamonds = curDiamonds;
        const alreadyRefunded = Boolean(r.refunded);

        if (transition.shouldRefund && !alreadyRefunded && diamonds > 0) {
          nextDiamonds = curDiamonds + diamonds;
          tx.set(userRef, { earningDiamonds: nextDiamonds, updatedAt: now }, { merge: true });
          const txRef = db.collection('ppWalletTransactions').doc();
          tx.set(txRef, {
            transactionId: txRef.id,
            uid: user.uid,
            walletType: 'earning',
            type: 'withdraw_reversal',
            amount: diamonds,
            coinDelta: 0,
            diamondDelta: diamonds,
            previousBalance: curDiamonds,
            newBalance: nextDiamonds,
            relatedId: requestId,
            status: 'completed',
            description: `Withdrawal cancelled by user — restored +${diamonds.toLocaleString()} Diamonds`,
            note: `Withdrawal cancelled — restored +${diamonds.toLocaleString()} Diamonds`,
            createdAt: now,
          });
        }

        const history = Array.isArray(r.statusHistory) ? [...r.statusHistory] : [];
        history.push({
          status: 'cancelled',
          previousStatus: transition.prevStatus,
          actorUid: user.uid,
          actorEmail: String(user.email || ''),
          at: now,
          note: 'Cancelled by user before review',
        });

        tx.set(reqRef, {
          status: 'cancelled',
          refunded: true,
          reason: 'Cancelled by user',
          statusHistory: history,
          updatedAt: now,
        }, { merge: true });

        tx.set(db.collection('ppUserNotifications').doc(), {
          uid: user.uid,
          type: 'withdrawal_cancelled',
          title: 'Withdrawal Cancelled',
          message: `Your withdrawal request for ${diamonds.toLocaleString()} Diamonds was cancelled and restored to your Earning Wallet.`,
          relatedId: requestId,
          read: false,
          createdAt: now,
        });

        return { cancelled: true, requestId, status: 'cancelled', refundedDiamonds: alreadyRefunded ? 0 : diamonds, earningDiamonds: nextDiamonds };
      });
      return json(result);
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not cancel withdrawal request.', 400); }
  }],
  'POST /api/kyc/status': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const [userSnap, kycSnap] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        db.collection('ppKycSubmissions').doc(user.uid).get(),
      ]);
      const p = userSnap.data() || {};
      const sub = kycSnap.exists ? kycSnap.data() || {} : null;
      const status = String(sub?.status || p.kycStatus || (p.verifiedTag ? 'approved' : 'none'));
      const verifiedTag = Boolean(p.verifiedTag || status === 'approved');
      const isAdmin = isSuperAdminEmail(user.email);
      return json({
        status,
        verifiedTag,
        isAdmin,
        submission: sub ? {
          uid: user.uid,
          fullName: String(sub.fullName || ''),
          payoutMobile: String(sub.payoutMobile || ''),
          cnicNumber: String(sub.cnicNumber || ''),
          payoutMethod: String(sub.payoutMethod || 'Easypaisa'),
          bankName: String(sub.bankName || ''),
          idFrontUrl: String(sub.idFrontUrl || ''),
          idBackUrl: String(sub.idBackUrl || ''),
          status,
          rejectionReason: String(sub.rejectionReason || ''),
          submittedAt: sub.submittedAt?.toDate?.()?.toISOString?.() || null,
          reviewEtaAt: sub.reviewEtaAt?.toDate?.()?.toISOString?.() || null,
          reviewedAt: sub.reviewedAt?.toDate?.()?.toISOString?.() || null,
        } : null,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load KYC status.', 500); }
  }],
  'POST /api/kyc/submit': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        fullName?: string;
        payoutMobile?: string;
        cnicNumber?: string;
        payoutMethod?: string;
        bankName?: string;
        idFrontData?: string;
        idBackData?: string;
      };
      const fullName = String(body.fullName || '').trim().slice(0, 120);
      const payoutMobile = String(body.payoutMobile || '').trim().slice(0, 48);
      const cnicNumber = String(body.cnicNumber || '').trim().slice(0, 40);
      const payoutMethod = String(body.payoutMethod || 'Easypaisa').trim().slice(0, 40);
      const bankName = String(body.bankName || '').trim().slice(0, 80);
      const idFrontData = String(body.idFrontData || '').trim();
      const idBackData = String(body.idBackData || '').trim();
      if (!fullName || !payoutMobile || !cnicNumber) {
        return error('Full name, payout mobile number, and CNIC/ID number are required.', 400);
      }
      const isSafeImg = (val: string) =>
        !val || val.startsWith('data:image/jpeg;base64,') || val.startsWith('data:image/png;base64,') || val.startsWith('data:image/webp;base64,') || val.startsWith('https://');
      if (!isSafeImg(idFrontData) || !isSafeImg(idBackData)) {
        return error('Unsupported ID image format.', 400);
      }
      if (idFrontData.length > 420000 || idBackData.length > 420000) {
        return error('ID card image is too large. Please choose a smaller photo.', 400);
      }
      if (!idFrontData) {
        return error('Please attach your CNIC / National ID front photo.', 400);
      }
      const { db } = await services();
      const now = new Date();
      const reviewEtaAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const userSnap = await db.collection('ppUsers').doc(user.uid).get();
      const p = userSnap.data() || {};
      await db.collection('ppKycSubmissions').doc(user.uid).set({
        uid: user.uid,
        email: String(user.email || p.email || ''),
        displayName: String(p.displayName || user.name || 'Member'),
        fullName,
        payoutMobile,
        cnicNumber,
        payoutMethod,
        bankName,
        idFrontUrl: idFrontData,
        idBackUrl: idBackData,
        status: 'pending',
        rejectionReason: '',
        submittedAt: now,
        reviewEtaAt,
        updatedAt: now,
      }, { merge: true });
      await db.collection('ppUsers').doc(user.uid).set({
        kycStatus: 'pending',
        updatedAt: now,
      }, { merge: true });
      return json({
        submitted: true,
        status: 'pending',
        reviewEtaAt: reviewEtaAt.toISOString(),
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not submit KYC verification.', 500); }
  }],
  'POST /api/admin/kyc/list': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      if (!isSuperAdminEmail(user.email)) {
        return error('Super Admin privileges required.', 403);
      }
      const { db } = await services();
      const snap = await db.collection('ppKycSubmissions').limit(100).get();
      const submissions = snap.docs
        .map(d => {
          const x = d.data() || {};
          return {
            uid: d.id,
            email: String(x.email || ''),
            displayName: String(x.displayName || ''),
            fullName: String(x.fullName || ''),
            payoutMobile: String(x.payoutMobile || ''),
            cnicNumber: String(x.cnicNumber || ''),
            payoutMethod: String(x.payoutMethod || ''),
            bankName: String(x.bankName || ''),
            idFrontUrl: String(x.idFrontUrl || ''),
            idBackUrl: String(x.idBackUrl || ''),
            status: String(x.status || 'pending'),
            rejectionReason: String(x.rejectionReason || ''),
            submittedAt: x.submittedAt?.toDate?.()?.toISOString?.() || null,
            reviewEtaAt: x.reviewEtaAt?.toDate?.()?.toISOString?.() || null,
            reviewedAt: x.reviewedAt?.toDate?.()?.toISOString?.() || null,
          };
        })
        .sort((a, b) => Date.parse(b.submittedAt || '') - Date.parse(a.submittedAt || ''));
      return json({ submissions });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load KYC queue.', 500); }
  }],
  'POST /api/admin/kyc/review': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      if (!isSuperAdminEmail(user.email)) {
        return error('Super Admin privileges required.', 403);
      }
      const body = (ctx.body || {}) as { targetUid?: string; decision?: string; rejectionReason?: string };
      const targetUid = String(body.targetUid || '').trim();
      const decision = String(body.decision || '').trim().toLowerCase();
      if (!targetUid || !['approve', 'reject'].includes(decision)) {
        return error('Valid target user and decision (approve/reject) are required.', 400);
      }
      const { db } = await services();
      const now = new Date();
      const approved = decision === 'approve';
      const nextStatus = approved ? 'approved' : 'rejected';
      const reason = approved ? '' : String(body.rejectionReason || 'Verification details could not be approved.').trim().slice(0, 300);
      await db.collection('ppKycSubmissions').doc(targetUid).set({
        status: nextStatus,
        rejectionReason: reason,
        reviewedBy: user.uid,
        reviewedByEmail: String(user.email || ''),
        reviewedAt: now,
        updatedAt: now,
      }, { merge: true });
      await db.collection('ppUsers').doc(targetUid).set({
        kycStatus: nextStatus,
        verifiedTag: approved,
        verifiedAt: approved ? now : null,
        updatedAt: now,
      }, { merge: true });
      void dispatchNotification(db, {
        uid: targetUid,
        category: 'official',
        type: 'Official',
        title: approved ? 'KYC Verification Approved ✓' : 'KYC Verification Update',
        body: approved
          ? 'Your identity is verified! You now have the Verified badge and withdrawal access.'
          : reason || 'Your KYC submission needs an update. Please review in Settings.',
        actionType: 'profile',
        actionTarget: targetUid,
        relatedId: `kyc_${targetUid}`,
      });
      return json({ updated: true, targetUid, status: nextStatus, verifiedTag: approved });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update KYC review.', 500); }
  }],
  'POST /api/referral/status': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const REWARD_DIAMONDS = 500;

      const buildCodeCandidate = (uid: string, salt = 0): string => {
        const hash = createHash('sha256')
          .update(`pardais-ref:${uid}:${salt}`)
          .digest('hex')
          .toUpperCase();
        const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let out = 'PP';
        for (let i = 0; i < 6; i += 1) {
          const byte = parseInt(hash.slice(i * 2, i * 2 + 2), 16);
          out += alphabet[byte % alphabet.length];
        }
        return out;
      };

      const refProfileRef = db.collection('ppReferralProfiles').doc(user.uid);
      const userRef = db.collection('ppUsers').doc(user.uid);

      const profileState = await db.runTransaction(async (tx) => {
        const [refSnap, userSnap] = await Promise.all([tx.get(refProfileRef), tx.get(userRef)]);
        const refData = refSnap.exists ? refSnap.data() || {} : {};
        const userData = userSnap.exists ? userSnap.data() || {} : {};
        const earningDiamonds = Math.max(
          0,
          Number(userData.earningDiamonds ?? userData.diamondsBalance ?? userData.walletDiamonds ?? 0),
        );

        let code = String(refData.referralCode || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{4,24}$/.test(code)) {
          for (let attempt = 0; attempt < 8; attempt += 1) {
            const candidate = buildCodeCandidate(user.uid, attempt);
            const codeSnap = await tx.get(db.collection('ppReferralCodes').doc(candidate));
            if (!codeSnap.exists || String(codeSnap.data()?.uid || '') === user.uid) {
              code = candidate;
              break;
            }
          }
          if (!code) {
            code = `PP${randomUUID().replace(/-/g, '').toUpperCase().slice(0, 6)}`;
          }
          const now = new Date();
          tx.set(db.collection('ppReferralCodes').doc(code), {
            code,
            uid: user.uid,
            createdAt: now,
          }, { merge: true });
          tx.set(refProfileRef, {
            uid: user.uid,
            referralCode: code,
            referralCount: Math.max(0, Number(refData.referralCount || 0)),
            referralDiamondsEarned: Math.max(0, Number(refData.referralDiamondsEarned || 0)),
            createdAt: refData.createdAt || now,
            updatedAt: now,
          }, { merge: true });
        }

        return {
          referralCode: code,
          referralCount: Math.max(0, Number(refData.referralCount || 0)),
          totalEarnedDiamonds: Math.max(0, Number(refData.referralDiamondsEarned || 0)),
          alreadyReferred: Boolean(refData.referredByUid),
          referredByCode: refData.referredByCode ? String(refData.referredByCode) : null,
          earningDiamonds,
        };
      });

      const invitedSnap = await db
        .collection('ppReferrals')
        .where('inviterUid', '==', user.uid)
        .limit(100)
        .get();

      const invitedFriends = invitedSnap.docs
        .map((d) => {
          const x = d.data() || {};
          return {
            inviteeUid: String(x.inviteeUid || d.id),
            inviteeName: String(x.inviteeName || 'Pardais Member'),
            inviteePhoto: String(x.inviteePhoto || ''),
            rewardDiamonds: Math.max(0, Number(x.rewardDiamonds || REWARD_DIAMONDS)),
            status: String(x.status || 'credited'),
            createdAt: x.createdAt?.toDate?.()?.toISOString?.() || null,
          };
        })
        .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

      const actualCount = Math.max(profileState.referralCount, invitedFriends.length);
      const actualEarned = Math.max(
        profileState.totalEarnedDiamonds,
        invitedFriends.reduce((sum, item) => sum + item.rewardDiamonds, 0),
      );

      return json({
        referralCode: profileState.referralCode,
        rewardPerInvite: REWARD_DIAMONDS,
        referralCount: actualCount,
        totalEarnedDiamonds: actualEarned,
        earningDiamonds: profileState.earningDiamonds,
        alreadyReferred: profileState.alreadyReferred,
        referredByCode: profileState.referredByCode,
        invitedFriends,
      });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load Share & Earn status.', 500);
    }
  }],
  'POST /api/referral/claim': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { code?: string; auto?: boolean };
      const rawCode = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const isAuto = Boolean(body.auto);
      const REWARD_DIAMONDS = 500;

      if (!rawCode || rawCode.length < 4 || rawCode.length > 24) {
        if (isAuto) return json({ claimed: false, skipped: true, reason: 'invalid_code' });
        return error('Please enter a valid invite code (e.g. PP7A9K2M).', 400);
      }

      const { db } = await services();
      const codeRef = db.collection('ppReferralCodes').doc(rawCode);
      const inviteeReferralRef = db.collection('ppReferrals').doc(user.uid);
      const inviteeProfileRef = db.collection('ppReferralProfiles').doc(user.uid);
      const inviteeUserRef = db.collection('ppUsers').doc(user.uid);

      const outcome = await db.runTransaction(async (tx) => {
        const [codeSnap, existingRefSnap, inviteeRefProfSnap, inviteeUserSnap] = await Promise.all([
          tx.get(codeRef),
          tx.get(inviteeReferralRef),
          tx.get(inviteeProfileRef),
          tx.get(inviteeUserRef),
        ]);

        if (existingRefSnap.exists || Boolean(inviteeRefProfSnap.data()?.referredByUid)) {
          if (isAuto) return { claimed: false, alreadyClaimed: true };
          throw new Error('This account has already used a friend invite code.');
        }

        if (!codeSnap.exists) {
          if (isAuto) return { claimed: false, skipped: true, reason: 'not_found' };
          throw new Error('Invite code not found. Please check the code and try again.');
        }

        const inviterUid = String(codeSnap.data()?.uid || '').trim();
        if (!inviterUid) {
          throw new Error('Invite code is not linked to an active account.');
        }
        if (inviterUid === user.uid) {
          if (isAuto) return { claimed: false, skipped: true, reason: 'self_referral' };
          throw new Error('You cannot use your own invite code.');
        }

        const inviterUserRef = db.collection('ppUsers').doc(inviterUid);
        const inviterProfileRef = db.collection('ppReferralProfiles').doc(inviterUid);
        const reciprocalRef = db.collection('ppReferrals').doc(inviterUid);

        const [inviterUserSnap, inviterRefProfSnap, reciprocalSnap] = await Promise.all([
          tx.get(inviterUserRef),
          tx.get(inviterProfileRef),
          tx.get(reciprocalRef),
        ]);

        if (reciprocalSnap.exists && String(reciprocalSnap.data()?.inviterUid || '') === user.uid) {
          if (isAuto) return { claimed: false, skipped: true, reason: 'reciprocal' };
          throw new Error('Reciprocal invite codes cannot be claimed.');
        }

        const inviterUserData = inviterUserSnap.exists ? inviterUserSnap.data() || {} : {};
        const inviteeUserData = inviteeUserSnap.exists ? inviteeUserSnap.data() || {} : {};
        const inviterRefProf = inviterRefProfSnap.exists ? inviterRefProfSnap.data() || {} : {};

        const currentInviterDiamonds = Math.max(
          0,
          Number(inviterUserData.earningDiamonds ?? inviterUserData.diamondsBalance ?? inviterUserData.walletDiamonds ?? 0),
        );
        const nextInviterDiamonds = currentInviterDiamonds + REWARD_DIAMONDS;
        const nextReferralCount = Math.max(0, Number(inviterRefProf.referralCount || 0)) + 1;
        const nextReferralDiamonds = Math.max(0, Number(inviterRefProf.referralDiamondsEarned || 0)) + REWARD_DIAMONDS;

        const inviteeName = String(inviteeUserData.displayName || user.name || 'New Member').trim().slice(0, 120);
        const inviteePhoto = String(inviteeUserData.photoURL || user.picture || '').slice(0, 2048);
        const inviterName = String(inviterUserData.displayName || 'Your Friend').trim().slice(0, 120);
        const now = new Date();

        // Direct +500 Diamonds reward into the Inviter's Earning Wallet
        tx.set(inviterUserRef, {
          earningDiamonds: nextInviterDiamonds,
          updatedAt: now,
        }, { merge: true });

        tx.set(inviterProfileRef, {
          uid: inviterUid,
          referralCode: rawCode,
          referralCount: nextReferralCount,
          referralDiamondsEarned: nextReferralDiamonds,
          updatedAt: now,
        }, { merge: true });

        tx.set(inviteeProfileRef, {
          uid: user.uid,
          referredByUid: inviterUid,
          referredByCode: rawCode,
          referredAt: now,
          updatedAt: now,
        }, { merge: true });

        tx.set(inviteeReferralRef, {
          inviteeUid: user.uid,
          inviterUid,
          referralCode: rawCode,
          inviteeName,
          inviteePhoto,
          rewardDiamonds: REWARD_DIAMONDS,
          status: 'credited',
          createdAt: now,
        });

        tx.set(db.collection('ppWalletTransactions').doc(), {
          uid: inviterUid,
          type: 'referral_reward',
          coinDelta: 0,
          diamondDelta: REWARD_DIAMONDS,
          inviteeUid: user.uid,
          inviteeName,
          referralCode: rawCode,
          note: `Share & Earn reward: ${inviteeName} registered (+${REWARD_DIAMONDS} Diamonds)`,
          createdAt: now,
        });

        return {
          claimed: true,
          rewardDiamonds: REWARD_DIAMONDS,
          inviterName,
          referralCode: rawCode,
        };
      });

      return json(outcome);
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not apply invite code.', 400);
    }
  }],
  ...createChatMediaAndCallRoutes({
    verifiedUser,
    services,
    getR2: r2,
    agoraCredentials,
    makeUid,
    json,
    error,
  }),
  ...createSuperAdminRoutes({
    verifiedUser,
    services,
    databaseId: resolveDatabaseId(adminProjectId),
  }),
});
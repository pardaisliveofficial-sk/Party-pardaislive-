import { randomUUID } from 'node:crypto';
import { json, error, type RouteContext, type RouteMap } from './httpRouter.ts';
import {
  buildLevelBands,
  buildMilestoneCheckpoints,
  computeLevelProgress,
  DEFAULT_ELIGIBILITY_RULES,
  DEFAULT_LEVEL_ROWS,
  getLevelConfig,
  LEVEL_SCHEMA_VERSION,
  MAX_LEVEL,
  PKR_PER_COIN,
  resolveUserLevel,
  sanitizeEligibilityRules,
  validateAndSanitizeLevelRows,
} from './levelEconomy.ts';
import { dispatchNotification } from './realtimeHub.ts';
import {
  getCountryName,
  normalizeCountryCode,
  normalizeLanguageCode,
} from '../src/lib/localeCatalog.ts';
import {
  isValidWithdrawStatus,
  validateWithdrawTransition,
} from './walletEconomy.ts';
import {
  getPkConfig,
  normalizePkConfig,
} from './pkEconomy.ts';
import {
  clampOpacity,
  clampVolume,
  detectAnimationType,
  ensureDefaultGiftsSeeded,
  normalizeGiftDoc,
} from './giftCatalog.ts';
import {
  clampEntryOpacity,
  clampEntryVolume,
  detectEntryAnimationType,
  ensureDefaultEntryEffectsSeeded,
  normalizeEntryEffectDoc,
} from './entryEffectCatalog.ts';
import {
  clampSoundVolume,
  ensureDefaultFunnySoundsSeeded,
  normalizeFunnySoundDoc,
} from './funnySoundCatalog.ts';
import {
  getCoinPackagesCatalog,
  resetDefaultCoinPackages,
  saveCoinPackageConfig,
} from './coinPackages.ts';
import {
  fetchGooglePlayVoidedPurchases,
  getGooglePlayBillingConfigStatus,
} from './googlePlayBilling.ts';
import {
  LEGACY_MOCK_AGENCY_IDS,
  computeHostLiveMinutesMap,
  findUserByIdentifier,
  inferAgencyCategory,
  listRealAgencies,
  normalizeAgencyDoc,
  recordAgencyTransaction,
} from './agencySystem.ts';

export const SUPER_ADMIN_EMAILS = new Set<string>([
  'saifkhokhar657@gmail.com',
  'pardaislive@gmail.com',
  'saifkhokharskd@gmail.com',
]);

export function isSuperAdminEmail(email?: string | null): boolean {
  return SUPER_ADMIN_EMAILS.has(String(email || '').trim().toLowerCase());
}

export function extractDeviceId(ctx: RouteContext): string {
  const raw =
    ctx.headers?.['x-device-id'] ||
    ctx.event?.headers?.['x-device-id'] ||
    ctx.headers?.['X-Device-Id'] ||
    ctx.event?.headers?.['X-Device-Id'] ||
    '';
  const val = Array.isArray(raw) ? raw[0] : String(raw || '');
  const cleaned = val.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  return cleaned.length >= 8 ? cleaned : '';
}

const DEFAULT_APP_SETTINGS = {
  appName: 'Pardais Party',
  maintenanceMode: false,
  maintenanceMessage: 'Pardais Party is undergoing scheduled maintenance. Please check back shortly.',
  liveEnabled: true,
  partyEnabled: true,
  reelsEnabled: true,
  storiesEnabled: true,
  dailyCheckinEnabled: true,
  vipEntryBannersEnabled: true,
  entryAnimationsEnabled: true,
  profileFlagsEnabled: true,
  customCoinsEnabled: true,
  minCustomCoins: 1000,
  maxCustomCoins: 5000000,
  pkRankingsEnabled: true,
  agencyRankingsEnabled: true,
  defaultLanguage: 'en',
  defaultCountryCode: 'PK',
  shareEarnRewardDiamonds: 500,
  minWithdrawDiamonds: 10000,
  withdrawDiamondsPerPkr: 10,
  withdrawEnabled: true,
  coinRateLabel: '100,000 Coins = PKR 10,000',
  announcementBanner: '',
  whatsappChannelUrl: '',
  whatsappChannelEnabled: false,
};

const DEFAULT_ABOUT_APP = {
  version: '1.5.0',
  tagline: 'LIVE · CONNECT · CELEBRATE',
  description:
    'Welcome to Pardais Party — connect with friends, enjoy live voice party rooms, share reels, send animated gifts, and celebrate together.',
  supportEmail: 'pardaislive@gmail.com',
  supportWhatsapp: '',
  termsUrl: '',
  privacyUrl: '',
  copyright: '© 2026 Pardais Party Official. All rights reserved.',
};

const DEFAULT_APIS_CONFIG = {
  agoraEnabled: true,
  r2MediaEnabled: true,
  pwaEnabled: true,
  pushNotificationsEnabled: true,
  officialWebsite: '',
  cdnBaseUrl: '',
  webhookUrl: '',
};

// Mock agencies intentionally removed — only real Admin-created or approved agencies exist in ppAgencies.
const DEFAULT_STORE_ITEMS = [
  { id: 'store-vip-gold-frame', name: 'Royal Gold VIP Frame', category: 'VIP Frames', coins: 25000, badge: 'VIP', description: 'Animated golden crown avatar border', active: true },
  { id: 'store-celestial-entry', name: 'Celestial Phoenix Entry', category: 'Entry Effects', coins: 50000, badge: 'EPIC', description: 'Grand entrance spotlight on Party Room join', active: true },
  { id: 'store-moonlight-theme', name: 'Moonlight Palace Room Theme', category: 'Room Themes', coins: 35000, badge: 'NEW', description: 'Animated starry night stage background', active: true },
  { id: 'store-diamond-badge', name: 'Diamond Supporter Badge', category: 'Badges', coins: 15000, badge: 'PRO', description: 'Shimmering diamond crest beside your name', active: true },
];

function toIso(value: any): string | null {
  if (!value) return null;
  if (typeof value?.toDate === 'function') {
    const d = value.toDate();
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export async function enforceUserAccess(
  db: any,
  user: { uid: string; email?: string },
  ctx: RouteContext,
  scope: 'general' | 'live' | 'party' | 'wallet' | 'reels' = 'general',
) {
  const deviceId = extractDeviceId(ctx);
  if (deviceId && user?.uid) {
    // Record user's latest device ID asynchronously (non-blocking)
    void db
      .collection('ppUserControls')
      .doc(user.uid)
      .set({ uid: user.uid, lastDeviceId: deviceId, lastSeenAt: new Date() }, { merge: true })
      .catch(() => undefined);
  }

  // Super Admins are never locked out by maintenance or user restrictions
  if (isSuperAdminEmail(user?.email)) {
    return { allowed: true, isSuperAdmin: true, deviceId };
  }

  const [ctrlSnap, deviceSnap, settingsSnap] = await Promise.all([
    db.collection('ppUserControls').doc(user.uid).get(),
    deviceId ? db.collection('ppBlockedDevices').doc(deviceId).get() : Promise.resolve(null),
    db.collection('ppAdminConfig').doc('appSettings').get(),
  ]);

  const ctrl = ctrlSnap.exists ? ctrlSnap.data() || {} : {};
  const devData = deviceSnap && deviceSnap.exists ? deviceSnap.data() || {} : {};
  const settings = { ...DEFAULT_APP_SETTINGS, ...(settingsSnap.exists ? settingsSnap.data() || {} : {}) };

  if (ctrl.banned) {
    throw new Error(
      ctrl.banReason
        ? `Your account has been banned: ${String(ctrl.banReason)}`
        : 'Your account has been banned by Super Admin.',
    );
  }

  if (ctrl.suspended) {
    const untilIso = toIso(ctrl.suspendedUntil);
    const untilMs = untilIso ? Date.parse(untilIso) : 0;
    if (!untilMs || untilMs > Date.now()) {
      throw new Error(
        untilIso
          ? `Your ID is suspended until ${new Date(untilIso).toLocaleString()}.`
          : 'Your ID is currently suspended by Super Admin.',
      );
    }
  }

  if (ctrl.deviceBlocked || devData.blocked) {
    throw new Error('This device has been blocked by Super Admin.');
  }

  if (settings.maintenanceMode) {
    throw new Error(String(settings.maintenanceMessage || 'App is in maintenance mode.'));
  }

  if (scope === 'live') {
    if (!settings.liveEnabled) throw new Error('Live streaming is temporarily turned off by Super Admin.');
    if (ctrl.liveDisabled) throw new Error('Live streaming has been disabled for your account.');
  }

  if (scope === 'party') {
    if (!settings.partyEnabled) throw new Error('Party rooms are temporarily turned off by Super Admin.');
    if (ctrl.partyDisabled) throw new Error('Party rooms have been disabled for your account.');
  }

  if (scope === 'wallet') {
    if (ctrl.walletFrozen) throw new Error('Your wallet is currently frozen by Super Admin.');
  }

  if (scope === 'reels') {
    if (!settings.reelsEnabled) throw new Error('Reels uploads are temporarily disabled by Super Admin.');
  }

  return { allowed: true, isSuperAdmin: false, deviceId, ctrl, settings };
}

type Deps = {
  verifiedUser: (ctx: RouteContext) => Promise<any>;
  services: () => Promise<{ db: any; projectId?: string; databaseId?: string; isFallback?: boolean }>;
  databaseId: string;
};

export function createSuperAdminRoutes({ verifiedUser, services, databaseId }: Deps): RouteMap {
  async function requireSuperAdmin(ctx: RouteContext) {
    const user = await verifiedUser(ctx);
    if (!isSuperAdminEmail(user?.email)) {
      throw new Error('FORBIDDEN: Super Admin access is restricted to authorized accounts only.');
    }
    return user;
  }

  function handleAdminError(e: unknown) {
    const msg = e instanceof Error ? e.message : 'Admin request failed.';
    if (msg.startsWith('FORBIDDEN:')) return error(msg.replace(/^FORBIDDEN:\s*/, ''), 403);
    if (msg === 'Sign in is required.') return error(msg, 401);
    return error(msg, 400);
  }

  async function logAudit(db: any, admin: any, action: string, targetId: string, details: string) {
    try {
      await db.collection('ppAdminAuditLogs').add({
        adminUid: String(admin.uid || ''),
        adminEmail: String(admin.email || '').toLowerCase(),
        action,
        targetId,
        details: details.slice(0, 400),
        createdAt: new Date(),
      });
    } catch {
      // Non-fatal audit write
    }
  }

  async function ensureSeededStore(db: any) {
    const snap = await db.collection('ppStoreCatalog').limit(100).get();
    if (!snap.empty) {
      return snap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
    }
    const batch = db.batch();
    const now = new Date();
    for (const item of DEFAULT_STORE_ITEMS) {
      batch.set(db.collection('ppStoreCatalog').doc(item.id), { ...item, createdAt: now, updatedAt: now });
    }
    await batch.commit();
    return DEFAULT_STORE_ITEMS;
  }

  return {
    'GET /api/app/public-config': [async () => {
      try {
        const { db } = await services();
        const [settingsSnap, aboutSnap, agenciesList, storeList] = await Promise.all([
          db.collection('ppAdminConfig').doc('appSettings').get(),
          db.collection('ppAdminConfig').doc('aboutApp').get(),
          listRealAgencies(db),
          ensureSeededStore(db),
        ]);
        const appSettings = { ...DEFAULT_APP_SETTINGS, ...(settingsSnap.exists ? settingsSnap.data() || {} : {}) };
        const aboutApp = { ...DEFAULT_ABOUT_APP, ...(aboutSnap.exists ? aboutSnap.data() || {} : {}) };
        const agencies = agenciesList
          .filter((a: any) => !a.isLegacyMock && a.active !== false && !a.frozen && String(a.status || 'ACTIVE') !== 'DELETED')
          .map((a: any) => ({
            id: String(a.code || a.id),
            docId: String(a.id),
            name: String(a.name || 'Official Agency'),
            initials: String(a.initials || 'PP').slice(0, 3).toUpperCase(),
            status: String(a.status || 'ACTIVE'),
            type: String(a.type || 'Coin Seller'),
            whatsapp: String(a.whatsapp || ''),
          }));
        const storeItems = storeList.filter((s: any) => s.active !== false);
        return json({ appSettings, aboutApp, agencies, storeItems });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not load app config.', 500);
      }
    }],

    'GET /api/entry-effects/catalog': [async () => {
      try {
        const { db } = await services();
        await ensureDefaultEntryEffectsSeeded(db);
        const snap = await db.collection('ppEntryEffects').limit(150).get();
        const effects = snap.docs
          .map((d: any) => normalizeEntryEffectDoc(d.id, d.data()))
          .filter((item: any) => item.active !== false)
          .sort((a: any, b: any) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
        return json({ effects });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not load entry effects.', 500);
      }
    }],

    'GET /api/funny-sounds/catalog': [async () => {
      try {
        const { db } = await services();
        await ensureDefaultFunnySoundsSeeded(db);
        const snap = await db.collection('ppFunnySounds').limit(120).get();
        const sounds = snap.docs
          .map((d: any) => normalizeFunnySoundDoc(d.id, d.data()))
          .filter((item: any) => item.active !== false)
          .sort((a: any, b: any) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
        return json({ sounds });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not load funny sounds.', 500);
      }
    }],

    'POST /api/app/session-check': [async (ctx) => {
      try {
        const user = await verifiedUser(ctx);
        const { db } = await services();
        const deviceId = extractDeviceId(ctx);
        const superAdmin = isSuperAdminEmail(user.email);

        if (deviceId) {
          await db
            .collection('ppUserControls')
            .doc(user.uid)
            .set({ uid: user.uid, lastDeviceId: deviceId, lastSeenAt: new Date() }, { merge: true });
        }

        const [userSnap, ctrlSnap, deviceSnap, settingsSnap, levelConfig, followersSnap, followingSnap, userReelsSnap] = await Promise.all([
          db.collection('ppUsers').doc(user.uid).get(),
          db.collection('ppUserControls').doc(user.uid).get(),
          deviceId ? db.collection('ppBlockedDevices').doc(deviceId).get() : Promise.resolve(null),
          db.collection('ppAdminConfig').doc('appSettings').get(),
          getLevelConfig(db),
          db.collection('ppReelFollows').where('followingUid', '==', user.uid).limit(1000).get().catch(() => ({ docs: [] })),
          db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(1000).get().catch(() => ({ docs: [] })),
          db.collection('ppReels').where('ownerUid', '==', user.uid).limit(200).get().catch(() => ({ docs: [] })),
        ]);

        // Refresh user's real online presence timestamp non-destructively
        void db.collection('ppUsers').doc(user.uid).set({ lastActiveAt: new Date() }, { merge: true }).catch(() => undefined);

        const u = userSnap.exists ? userSnap.data() || {} : {};
        const c = ctrlSnap.exists ? ctrlSnap.data() || {} : {};
        const d = deviceSnap && deviceSnap.exists ? deviceSnap.data() || {} : {};
        const settings = { ...DEFAULT_APP_SETTINGS, ...(settingsSnap.exists ? settingsSnap.data() || {} : {}) };

        const suspendedUntil = toIso(c.suspendedUntil);
        const suspendedActive = Boolean(c.suspended) && (!suspendedUntil || Date.parse(suspendedUntil) > Date.now());
        const spent = Math.max(0, Number(u.totalQualifyingCoinsSpent ?? u.totalCoinsGifted ?? 0));
        const effectiveLevel = resolveUserLevel(u, 0);
        const levelProgress = computeLevelProgress(spent, levelConfig.levels, effectiveLevel);

        const followerUids = new Set((followersSnap.docs || []).map((doc: any) => String(doc.data()?.followerUid || '')).filter(Boolean));
        const followingUids = new Set((followingSnap.docs || []).map((doc: any) => String(doc.data()?.followingUid || '')).filter(Boolean));
        let friendsCount = 0;
        followingUids.forEach((fUid) => { if (followerUids.has(fUid)) friendsCount += 1; });
        const likesCount = (userReelsSnap.docs || []).reduce(
          (sum: number, doc: any) => sum + Math.max(0, Number(doc.data()?.likesCount || 0)),
          0,
        );

        const rawPhotoUrl = String(u.photoURL || '').trim();
        const rawCoverUrl = String(u.coverURL || '').trim();
        const photoVersion = String(u.photoVersion || '').trim();
        const coverVersion = String(u.coverVersion || '').trim();
        const photoStorage = String(u.photoStorage || '').trim();
        const coverStorage = String(u.coverStorage || '').trim();
        const resolvedPhotoUrl =
          photoStorage === 'firestore' ||
          (u.photoKey && (rawPhotoUrl.includes('r2.cloudflarestorage.com') || rawPhotoUrl.includes('.r2.dev/')))
            ? `/api/profile/media/${encodeURIComponent(user.uid)}/avatar?v=${encodeURIComponent(photoVersion || '1')}`
            : rawPhotoUrl;
        const resolvedCoverUrl =
          coverStorage === 'firestore' ||
          (u.coverKey && (rawCoverUrl.includes('r2.cloudflarestorage.com') || rawCoverUrl.includes('.r2.dev/')))
            ? `/api/profile/media/${encodeURIComponent(user.uid)}/cover?v=${encodeURIComponent(coverVersion || '1')}`
            : rawCoverUrl;

        return json({
          isSuperAdmin: superAdmin,
          deviceId,
          publicId: String(u.publicId || ''),
          countryCode: normalizeCountryCode(u.countryCode || u.loginCountryCode || u.registeredCountryCode),
          countryName: String(u.countryName || getCountryName(u.countryCode || u.loginCountryCode || u.registeredCountryCode)),
          registeredCountryCode: normalizeCountryCode(u.registeredCountryCode || u.countryCode),
          loginCountryCode: normalizeCountryCode(u.loginCountryCode || u.countryCode),
          countryAuto: Boolean(u.countryAuto),
          language: normalizeLanguageCode(u.language || 'en'),
          photoURL: resolvedPhotoUrl,
          photoVersion,
          photoStorage,
          coverURL: resolvedCoverUrl,
          coverVersion,
          coverStorage,
          level: levelProgress.level,
          levelProgress,
          followersCount: followerUids.size,
          followingCount: followingUids.size,
          friendsCount,
          likesCount,
          vipLevel: Math.max(0, Number(u.vipLevel || 0)),
          vipLabel: String(u.vipLabel || (Number(u.vipLevel || 0) > 0 ? `VIP ${u.vipLevel}` : 'Member')),
          coinBalance: Number(u.coinBalance ?? 0),
          earningDiamonds: Math.max(0, Number(u.earningDiamonds ?? 0)),
          verifiedTag: Boolean(u.verifiedTag),
          restrictions: superAdmin
            ? {
                banned: false,
                banReason: '',
                suspended: false,
                suspendedUntil: null,
                deviceBlocked: false,
                liveDisabled: false,
                partyDisabled: false,
                walletFrozen: false,
                maintenanceMode: false,
                maintenanceMessage: '',
              }
            : {
                banned: Boolean(c.banned),
                banReason: String(c.banReason || ''),
                suspended: suspendedActive,
                suspendedUntil,
                deviceBlocked: Boolean(c.deviceBlocked || d.blocked),
                liveDisabled: Boolean(c.liveDisabled),
                partyDisabled: Boolean(c.partyDisabled),
                walletFrozen: Boolean(c.walletFrozen),
                maintenanceMode: Boolean(settings.maintenanceMode),
                maintenanceMessage: String(settings.maintenanceMessage || ''),
              },
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/dashboard': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const [
          usersSnap,
          controlsSnap,
          roomsSnap,
          livesSnap,
          reelsSnap,
          kycSnap,
          withdrawSnap,
          agenciesList,
          storeList,
          giftsSnap,
          adsSnap,
          auditSnap,
          walletTxSnap,
          giftLedgerSnap,
          levelHistorySnap,
        ] = await Promise.all([
          db.collection('ppUsers').get(),
          db.collection('ppUserControls').get(),
          db.collection('ppPartyRooms').where('status', '==', 'active').get(),
          db.collection('ppLiveStreams').where('status', '==', 'live').get(),
          db.collection('ppReels').get(),
          db.collection('ppKycSubmissions').get(),
          db.collection('ppWithdrawRequests').get(),
          ensureSeededAgencies(db),
          ensureSeededStore(db),
          db.collection('ppGiftCatalog').get(),
          db.collection('ppAds').get(),
          db.collection('ppAdminAuditLogs').limit(60).get(),
          db.collection('ppWalletTransactions').get(),
          db.collection('ppAppGiftLedger').get(),
          db.collection('ppLevelHistory').get(),
        ]);

        const nowMs = Date.now();
        const onlineWindowMs = 3 * 60 * 1000;
        const dayMs = 24 * 60 * 60 * 1000;

        let totalCoins = 0;
        let totalDiamonds = 0;
        let verifiedUsers = 0;
        let onlineUsers = 0;
        let newRegistrations24h = 0;

        const ctrlMap = new Map<string, any>();
        controlsSnap.docs.forEach((doc: any) => ctrlMap.set(doc.id, doc.data() || {}));

        usersSnap.docs.forEach((doc: any) => {
          const d = doc.data() || {};
          const c = ctrlMap.get(doc.id) || {};
          totalCoins += Number(d.coinBalance ?? 0);
          totalDiamonds += Math.max(0, Number(d.earningDiamonds ?? 0));
          if (d.verifiedTag) verifiedUsers += 1;
          const activeIso = toIso(d.lastActiveAt || c.lastSeenAt || d.lastLoginAt);
          if (activeIso && nowMs - Date.parse(activeIso) <= onlineWindowMs) {
            onlineUsers += 1;
          }
          const createdIso = toIso(d.createdAt);
          if (createdIso && nowMs - Date.parse(createdIso) <= dayMs) {
            newRegistrations24h += 1;
          }
        });

        let bannedUsers = 0;
        let suspendedUsers = 0;
        let frozenWallets = 0;
        let blockedDevices = 0;
        controlsSnap.docs.forEach((doc: any) => {
          const c = doc.data() || {};
          if (c.banned) bannedUsers += 1;
          const suspendedUntil = toIso(c.suspendedUntil);
          if (c.suspended && (!suspendedUntil || Date.parse(suspendedUntil) > nowMs)) suspendedUsers += 1;
          if (c.walletFrozen) frozenWallets += 1;
          if (c.deviceBlocked) blockedDevices += 1;
        });

        let activeAds = 0;
        let totalAdImpressions = 0;
        let totalAdClicks = 0;
        adsSnap.docs.forEach((doc: any) => {
          const a = doc.data() || {};
          if (a.active !== false) activeAds += 1;
          totalAdImpressions += Math.max(0, Number(a.impressions || 0));
          totalAdClicks += Math.max(0, Number(a.clicks || 0));
        });

        const pendingKyc = kycSnap.docs.filter((d: any) => String(d.data()?.status || '') === 'pending').length;
        const pendingWithdrawals = withdrawSnap.docs.filter((d: any) => String(d.data()?.status || '') === 'pending').length;

        const auditLogs = auditSnap.docs
          .map((d: any) => {
            const x = d.data() || {};
            return {
              id: d.id,
              adminEmail: String(x.adminEmail || ''),
              action: String(x.action || ''),
              targetId: String(x.targetId || ''),
              details: String(x.details || ''),
              createdAt: toIso(x.createdAt),
            };
          })
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
          .slice(0, 40);

        return json({
          stats: {
            totalUsers: usersSnap.size,
            onlineUsers,
            offlineUsers: Math.max(0, usersSnap.size - onlineUsers),
            newRegistrations24h,
            verifiedUsers,
            bannedUsers,
            suspendedUsers,
            frozenWallets,
            blockedDevices,
            activePartyRooms: roomsSnap.size,
            activeLives: livesSnap.size,
            totalReels: reelsSnap.size,
            pendingKyc,
            pendingWithdrawals,
            totalCoins,
            totalDiamonds,
            totalAgencies: agenciesList.length,
            totalStoreItems: storeList.length,
            totalGifts: giftsSnap.size,
            totalAds: adsSnap.size,
            activeAds,
            totalAdImpressions,
            totalAdClicks,
            totalWalletTransactions: walletTxSnap.size,
            totalGiftTransactions: giftLedgerSnap.size,
            totalLevelUps: levelHistorySnap.size,
          },
          auditLogs,
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/users/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          query?: string;
          filter?: string;
          page?: number;
          pageSize?: number;
        };
        const q = String(body.query || '').trim().toLowerCase();
        const filter = String(body.filter || 'all').trim().toLowerCase();
        const page = Math.max(1, Math.floor(Number(body.page || 1)));
        const pageSize = Math.max(5, Math.min(100, Math.floor(Number(body.pageSize || 25))));
        const { db } = await services();

        // Always load ALL persistent registered users from Firestore (never session-only cache)
        const [usersSnap, controlsSnap] = await Promise.all([
          db.collection('ppUsers').get(),
          db.collection('ppUserControls').get(),
        ]);

        const ctrlMap = new Map<string, any>();
        controlsSnap.docs.forEach((d: any) => ctrlMap.set(d.id, d.data() || {}));

        const nowMs = Date.now();
        const onlineWindowMs = 3 * 60 * 1000;
        const dayMs = 24 * 60 * 60 * 1000;

        let onlineCount = 0;
        let suspendedCount = 0;
        let bannedCount = 0;
        let newRegistrations24h = 0;
        let totalCoinsInCirculation = 0;

        const allUsers = usersSnap.docs.map((d: any) => {
          const u = d.data() || {};
          const c = ctrlMap.get(d.id) || {};
          const suspendedUntil = toIso(c.suspendedUntil);
          const suspendedActive = Boolean(c.suspended) && (!suspendedUntil || Date.parse(suspendedUntil) > nowMs);
          const lastActiveAt = toIso(u.lastActiveAt || c.lastSeenAt || u.lastLoginAt);
          const lastLoginAt = toIso(u.lastLoginAt || u.updatedAt || u.createdAt);
          const createdAt = toIso(u.createdAt);
          const online = Boolean(lastActiveAt && nowMs - Date.parse(lastActiveAt) <= onlineWindowMs);

          if (online) onlineCount += 1;
          if (c.banned) bannedCount += 1;
          if (suspendedActive) suspendedCount += 1;
          if (createdAt && nowMs - Date.parse(createdAt) <= dayMs) newRegistrations24h += 1;
          totalCoinsInCirculation += Number(u.coinBalance ?? 0);

          return {
            uid: d.id,
            publicId: String(u.publicId || u.uniqueId || d.id.slice(0, 8).toUpperCase()),
            displayName: String(u.displayName || 'Pardais Member'),
            username: String(u.username || ''),
            email: String(u.email || ''),
            photoURL: String(u.photoURL || ''),
            bio: String(u.bio || ''),
            agencyName: String(u.agencyName || u.agencyBadge || ''),
            coinBalance: Number(u.coinBalance ?? 0),
            earningDiamonds: Math.max(0, Number(u.earningDiamonds ?? 0)),
            totalQualifyingCoinsSpent: Math.max(0, Number(u.totalQualifyingCoinsSpent ?? u.totalCoinsGifted ?? 0)),
            totalGiftsSent: Math.max(0, Number(u.totalGiftsSent || 0)),
            totalGiftsReceived: Math.max(0, Number(u.totalGiftsReceived || 0)),
            level: resolveUserLevel(u, 0),
            vipLevel: Math.max(0, Number(u.vipLevel || 0)),
            vipLabel: String(u.vipLabel || (Number(u.vipLevel || 0) > 0 ? `VIP ${u.vipLevel}` : 'Member')),
            isSvip: Boolean(u.isSvip === true || Number(u.vipLevel || 0) >= 13 || /SUPER\s*VIP|\bSVIP\b/i.test(String(u.vipLabel || ''))),
            equippedEntryEffectId: String(u.equippedEntryEffectId || ''),
            countryCode: String(u.countryCode || '').toUpperCase(),
            verifiedTag: Boolean(u.verifiedTag),
            kycStatus: String(u.kycStatus || 'none'),
            accountStatus: String(u.accountStatus || 'active'),
            online,
            lastActiveAt,
            lastLoginAt,
            banned: Boolean(c.banned),
            banReason: String(c.banReason || ''),
            suspended: suspendedActive,
            suspendedUntil,
            deviceBlocked: Boolean(c.deviceBlocked),
            lastDeviceId: String(c.lastDeviceId || ''),
            liveDisabled: Boolean(c.liveDisabled),
            partyDisabled: Boolean(c.partyDisabled),
            walletFrozen: Boolean(c.walletFrozen),
            isSuperAdmin: isSuperAdminEmail(u.email),
            createdAt,
          };
        });

        let filtered = allUsers;
        if (q) {
          filtered = filtered.filter((u: any) =>
            [u.displayName, u.username, u.email, u.uid, u.publicId, u.lastDeviceId, u.agencyName].some((v) =>
              String(v || '').toLowerCase().includes(q),
            ),
          );
        }

        if (filter === 'online') filtered = filtered.filter((u: any) => u.online);
        else if (filter === 'offline') filtered = filtered.filter((u: any) => !u.online);
        else if (filter === 'banned') filtered = filtered.filter((u: any) => u.banned);
        else if (filter === 'suspended') filtered = filtered.filter((u: any) => u.suspended);
        else if (filter === 'frozen') filtered = filtered.filter((u: any) => u.walletFrozen);
        else if (filter === 'device_blocked') filtered = filtered.filter((u: any) => u.deviceBlocked);
        else if (filter === 'verified') filtered = filtered.filter((u: any) => u.verifiedTag);

        filtered.sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

        const totalFiltered = filtered.length;
        const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
        const safePage = Math.min(page, totalPages);
        const startIdx = (safePage - 1) * pageSize;
        const pagedUsers = filtered.slice(startIdx, startIdx + pageSize);

        return json({
          users: pagedUsers,
          pagination: {
            page: safePage,
            pageSize,
            totalFiltered,
            totalPages,
          },
          summary: {
            totalRegistered: allUsers.length,
            onlineCount,
            offlineCount: Math.max(0, allUsers.length - onlineCount),
            suspendedCount,
            bannedCount,
            newRegistrations24h,
            totalCoinsInCirculation,
          },
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/users/detail': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const targetUid = String((ctx.body || {}).targetUid || '').trim();
        if (!targetUid) return error('Target user UID is required.', 400);
        const { db } = await services();

        const [
          userSnap,
          ctrlSnap,
          txSnap,
          reelsSnap,
          followersSnap,
          followingSnap,
          sentGiftsSnap,
          receivedGiftsSnap,
          levelHistorySnap,
          levelConfig,
        ] = await Promise.all([
          db.collection('ppUsers').doc(targetUid).get(),
          db.collection('ppUserControls').doc(targetUid).get(),
          db.collection('ppWalletTransactions').where('uid', '==', targetUid).limit(80).get(),
          db.collection('ppReels').where('ownerUid', '==', targetUid).limit(50).get(),
          db.collection('ppReelFollows').where('followingUid', '==', targetUid).limit(500).get(),
          db.collection('ppReelFollows').where('followerUid', '==', targetUid).limit(500).get(),
          db.collection('ppAppGiftLedger').where('senderUid', '==', targetUid).limit(60).get(),
          db.collection('ppAppGiftLedger').where('recipientUid', '==', targetUid).limit(60).get(),
          db.collection('ppUsers').doc(targetUid).collection('levelHistory').limit(50).get(),
          getLevelConfig(db),
        ]);

        if (!userSnap.exists) return error('User not found.', 404);
        const u = userSnap.data() || {};
        const c = ctrlSnap.exists ? ctrlSnap.data() || {} : {};
        const spent = Math.max(0, Number(u.totalQualifyingCoinsSpent ?? u.totalCoinsGifted ?? 0));
        const levelProgress = computeLevelProgress(spent, levelConfig.levels, resolveUserLevel(u, 0));

        const walletHistory = txSnap.docs
          .map((d: any) => {
            const x = d.data() || {};
            return {
              id: d.id,
              type: String(x.type || 'tx'),
              coinDelta: Number(x.coinDelta || 0),
              diamondDelta: Number(x.diamondDelta || 0),
              previousBalance: typeof x.previousBalance === 'number' ? x.previousBalance : null,
              newBalance: typeof x.newBalance === 'number' ? x.newBalance : null,
              reason: String(x.reason || x.note || ''),
              adminEmail: String(x.adminEmail || ''),
              status: String(x.status || 'completed'),
              createdAt: toIso(x.createdAt),
            };
          })
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
          .slice(0, 50);

        const uploadedVideos = reelsSnap.docs
          .map((d: any) => {
            const r = d.data() || {};
            return {
              id: d.id,
              caption: String(r.caption || 'Untitled Reel'),
              privacy: String(r.privacy || 'Public'),
              status: String(r.status || 'published'),
              likesCount: Number(r.likesCount || 0),
              commentsCount: Number(r.commentsCount || 0),
              createdAt: toIso(r.createdAt),
            };
          })
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

        const giftHistory = [
          ...sentGiftsSnap.docs.map((d: any) => ({
            id: d.id,
            direction: 'sent',
            giftName: String(d.data()?.giftName || d.data()?.giftId || 'Gift'),
            coins: Number(d.data()?.coins || 0),
            hostDiamonds: Number(d.data()?.hostDiamonds || 0),
            peerUid: String(d.data()?.recipientUid || ''),
            createdAt: toIso(d.data()?.createdAt),
          })),
          ...receivedGiftsSnap.docs.map((d: any) => ({
            id: d.id,
            direction: 'received',
            giftName: String(d.data()?.giftName || d.data()?.giftId || 'Gift'),
            coins: Number(d.data()?.coins || 0),
            hostDiamonds: Number(d.data()?.hostDiamonds || 0),
            peerUid: String(d.data()?.senderUid || ''),
            createdAt: toIso(d.data()?.createdAt),
          })),
        ]
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
          .slice(0, 50);

        const levelHistory = levelHistorySnap.docs
          .map((d: any) => ({
            id: d.id,
            previousLevel: Number(d.data()?.previousLevel ?? 0),
            newLevel: Number(d.data()?.newLevel ?? 0),
            totalQualifyingCoinsSpent: Number(d.data()?.totalQualifyingCoinsSpent || 0),
            roomType: String(d.data()?.roomType || ''),
            createdAt: toIso(d.data()?.createdAt),
          }))
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

        return json({
          profile: {
            uid: targetUid,
            publicId: String(u.publicId || targetUid.slice(0, 8).toUpperCase()),
            displayName: String(u.displayName || 'Pardais Member'),
            username: String(u.username || ''),
            email: String(u.email || ''),
            photoURL: String(u.photoURL || ''),
            bio: String(u.bio || ''),
            agencyName: String(u.agencyName || u.agencyBadge || ''),
            coinBalance: Number(u.coinBalance ?? 0),
            earningDiamonds: Math.max(0, Number(u.earningDiamonds ?? 0)),
            level: levelProgress.level,
            levelProgress,
            vipLevel: Math.max(0, Number(u.vipLevel || 0)),
            vipLabel: String(u.vipLabel || 'Member'),
            isSvip: Boolean(u.isSvip === true || Number(u.vipLevel || 0) >= 13 || /SUPER\s*VIP|\bSVIP\b/i.test(String(u.vipLabel || ''))),
            equippedEntryEffectId: String(u.equippedEntryEffectId || ''),
            countryCode: String(u.countryCode || '').toUpperCase(),
            verifiedTag: Boolean(u.verifiedTag),
            accountStatus: String(u.accountStatus || 'active'),
            createdAt: toIso(u.createdAt),
            lastLoginAt: toIso(u.lastLoginAt),
            lastActiveAt: toIso(u.lastActiveAt || c.lastSeenAt),
            lastDeviceId: String(c.lastDeviceId || ''),
          },
          counts: {
            uploadedVideos: uploadedVideos.length,
            followers: followersSnap.size,
            following: followingSnap.size,
            giftsSentCount: sentGiftsSnap.size,
            giftsReceivedCount: receivedGiftsSnap.size,
          },
          walletHistory,
          giftHistory,
          uploadedVideos,
          levelHistory,
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/users/moderate': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          targetUid?: string;
          action?: string;
          reason?: string;
          durationHours?: number;
          enabled?: boolean;
          level?: number;
          vipLevel?: number;
          vipLabel?: string;
          isSvip?: boolean;
          equippedEntryEffectId?: string;
          countryCode?: string;
          verifiedTag?: boolean;
          amount?: number;
          allowNegative?: boolean;
          walletMode?: 'grant' | 'zero';
        };
        const targetUid = String(body.targetUid || '').trim();
        const action = String(body.action || '').trim().toLowerCase();
        if (!targetUid || !action) return error('Target user and action are required.', 400);

        const { db } = await services();
        const userRef = db.collection('ppUsers').doc(targetUid);
        const ctrlRef = db.collection('ppUserControls').doc(targetUid);

        const userSnap = await userRef.get();
        if (!userSnap.exists) return error('Target user account not found.', 404);
        const targetData = userSnap.data() || {};
        const targetEmail = String(targetData.email || '');

        if (
          isSuperAdminEmail(targetEmail) &&
          ['ban', 'suspend', 'device_block', 'freeze_wallet'].includes(action)
        ) {
          return error('Cannot ban, suspend, device-block, or freeze a Super Admin account.', 400);
        }

        const now = new Date();
        let message = 'User updated.';

        if (action === 'ban' || action === 'unban') {
          const isBan = action === 'ban';
          const reason = isBan ? String(body.reason || 'Violated community guidelines').trim().slice(0, 240) : '';
          await ctrlRef.set({ uid: targetUid, banned: isBan, banReason: reason, updatedAt: now }, { merge: true });
          await logAudit(db, admin, action, targetUid, `${isBan ? 'Banned' : 'Unbanned'} ${targetData.displayName || targetUid} ${reason}`);
          message = isBan ? 'User has been banned.' : 'User has been unbanned.';
        } else if (action === 'suspend' || action === 'unsuspend') {
          const isSuspend = action === 'suspend';
          const hrs = Math.max(0, Math.min(8760, Math.floor(Number(body.durationHours || 0))));
          const suspendedUntil = isSuspend && hrs > 0 ? new Date(now.getTime() + hrs * 3600000) : null;
          await ctrlRef.set(
            { uid: targetUid, suspended: isSuspend, suspendedUntil, updatedAt: now },
            { merge: true },
          );
          await logAudit(
            db,
            admin,
            action,
            targetUid,
            `${isSuspend ? `Suspended (${hrs > 0 ? `${hrs}h` : 'indefinite'})` : 'Unsuspended'} ${targetData.displayName || targetUid}`,
          );
          message = isSuspend ? 'User ID suspended.' : 'User ID unsuspended.';
        } else if (action === 'device_block' || action === 'device_unblock') {
          const block = action === 'device_block';
          const ctrlSnap = await ctrlRef.get();
          const lastDeviceId = String(ctrlSnap.data()?.lastDeviceId || '').trim();
          await ctrlRef.set({ uid: targetUid, deviceBlocked: block, updatedAt: now }, { merge: true });
          if (lastDeviceId) {
            await db.collection('ppBlockedDevices').doc(lastDeviceId).set(
              {
                deviceId: lastDeviceId,
                blocked: block,
                targetUid,
                reason: String(body.reason || 'Device blocked by Super Admin').slice(0, 200),
                blockedBy: String(admin.email || ''),
                updatedAt: now,
              },
              { merge: true },
            );
          }
          await logAudit(db, admin, action, targetUid, `${block ? 'Blocked' : 'Unblocked'} device ${lastDeviceId || 'account-level'}`);
          message = block
            ? `Device blocked${lastDeviceId ? ` (${lastDeviceId.slice(0, 12)}…)` : ' on account'}.`
            : 'Device unblocked.';
        } else if (action === 'toggle_live') {
          const liveDisabled = !Boolean(body.enabled);
          await ctrlRef.set({ uid: targetUid, liveDisabled, updatedAt: now }, { merge: true });
          await logAudit(db, admin, 'toggle_live', targetUid, `Live ${liveDisabled ? 'OFF' : 'ON'} for ${targetData.displayName || targetUid}`);
          message = `Live turned ${liveDisabled ? 'OFF' : 'ON'} for this user.`;
        } else if (action === 'toggle_party') {
          const partyDisabled = !Boolean(body.enabled);
          await ctrlRef.set({ uid: targetUid, partyDisabled, updatedAt: now }, { merge: true });
          await logAudit(db, admin, 'toggle_party', targetUid, `Party ${partyDisabled ? 'OFF' : 'ON'} for ${targetData.displayName || targetUid}`);
          message = `Party Rooms turned ${partyDisabled ? 'OFF' : 'ON'} for this user.`;
        } else if (action === 'set_level_vip') {
          const level = Math.max(0, Math.min(100, Math.floor(Number(body.level ?? resolveUserLevel(targetData, 0)))));
          const vipLevel = Math.max(0, Math.min(16, Math.floor(Number(body.vipLevel ?? targetData.vipLevel ?? 0))));
          const isSvip = typeof body.isSvip === 'boolean' ? body.isSvip : Boolean(targetData.isSvip || vipLevel >= 13);
          const effectiveVipLevel = isSvip && vipLevel === 0 ? 1 : vipLevel;
          const vipLabel =
            String(body.vipLabel || '').trim().slice(0, 32) ||
            (isSvip
              ? `SVIP · VIP ${Math.max(1, effectiveVipLevel)}`
              : effectiveVipLevel > 0
                ? `VIP ${effectiveVipLevel}`
                : 'Member');
          const patch: Record<string, any> = {
            level,
            adminLevelOverride: level > 0,
            vipLevel: effectiveVipLevel,
            isSvip,
            vipLabel,
            updatedAt: now,
          };
          if (typeof body.equippedEntryEffectId === 'string') {
            patch.equippedEntryEffectId = body.equippedEntryEffectId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
          }
          if (typeof body.countryCode === 'string' && body.countryCode.trim()) {
            const cc = normalizeCountryCode(body.countryCode);
            patch.countryCode = cc;
            patch.countryName = getCountryName(cc);
          }
          if (typeof body.verifiedTag === 'boolean') {
            patch.verifiedTag = body.verifiedTag;
            patch.kycStatus = body.verifiedTag ? 'approved' : String(targetData.kycStatus || 'none');
          }
          await userRef.set(patch, { merge: true });
          await logAudit(
            db,
            admin,
            'set_level_vip',
            targetUid,
            `Set Level ${level}, ${vipLabel}, SVIP=${isSvip}, EntryEffect=${patch.equippedEntryEffectId ?? String(targetData.equippedEntryEffectId || 'auto')}, Verified=${patch.verifiedTag ?? Boolean(targetData.verifiedTag)}`,
          );
          message = `Updated to Level ${level} · ${vipLabel}${isSvip ? ' (SVIP)' : ''}.`;
        } else if (action === 'freeze_wallet' || action === 'unfreeze_wallet') {
          const frozen = action === 'freeze_wallet';
          await ctrlRef.set({ uid: targetUid, walletFrozen: frozen, updatedAt: now }, { merge: true });
          await logAudit(db, admin, action, targetUid, `${frozen ? 'Frozen' : 'Unfrozen'} wallet for ${targetData.displayName || targetUid}`);
          message = frozen ? 'User wallet frozen.' : 'User wallet unfrozen.';
        } else if (action === 'edit_profile') {
          const nextName = String((body as any).displayName ?? targetData.displayName ?? '').trim().slice(0, 120);
          const rawUsername = String((body as any).username ?? targetData.username ?? '')
            .trim()
            .replace(/^@+/, '')
            .replace(/[^a-zA-Z0-9_.-]/g, '')
            .slice(0, 60);
          const nextAgency = String((body as any).agencyName ?? targetData.agencyName ?? '').trim().slice(0, 80);
          const nextBio = String((body as any).bio ?? targetData.bio ?? '').trim().slice(0, 500);
          if (!nextName) return error('Display name cannot be empty.', 400);
          const patch: Record<string, any> = {
            displayName: nextName,
            ...(rawUsername ? { username: rawUsername } : {}),
            agencyName: nextAgency,
            bio: nextBio,
            updatedAt: now,
          };
          await userRef.set(patch, { merge: true });
          await logAudit(db, admin, 'edit_profile', targetUid, `Edited profile for ${nextName} (@${rawUsername || targetData.username || ''})`);
          message = 'User profile updated.';
        } else if (action === 'adjust_coins' || action === 'free_wallet') {
          const rawAmount = Math.trunc(Number(body.amount || 0));
          const mode = body.walletMode || 'grant';
          const allowNegative = Boolean(body.allowNegative);
          const reasonText = String(body.reason || '').trim().slice(0, 200);
          const idempotencyKey = String((body as any).idempotencyKey || '')
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 96);

          const txResult = await db.runTransaction(async (tx: any) => {
            if (idempotencyKey) {
              const idemRef = db.collection('ppWalletIdempotency').doc(idempotencyKey);
              const idemSnap = await tx.get(idemRef);
              if (idemSnap.exists) {
                const prev = idemSnap.data() || {};
                return {
                  nextBalance: Number(prev.newBalance ?? 0),
                  previousBalance: Number(prev.previousBalance ?? 0),
                  delta: Number(prev.delta ?? 0),
                  note: `${String(prev.note || 'Duplicate request ignored')} (Already processed)`,
                  transactionId: String(prev.transactionId || ''),
                  duplicate: true,
                };
              }
            }

            const snap = await tx.get(userRef);
            const cur = snap.exists ? Number(snap.data()?.coinBalance ?? 0) : 0;
            let nextBalance = cur;
            let delta = rawAmount;
            let note = '';

            if (action === 'free_wallet' && mode === 'zero') {
              delta = -cur;
              nextBalance = 0;
              note = reasonText || 'Super Admin Free/Reset Wallet (balance set to 0 Coins)';
            } else {
              if (!Number.isFinite(rawAmount) || rawAmount === 0) {
                throw new Error('Enter a non-zero coin amount.');
              }
              if (Math.abs(rawAmount) > 500000000) {
                throw new Error('Single adjustment limit is 500,000,000 Coins.');
              }
              nextBalance = allowNegative ? cur + rawAmount : Math.max(0, cur + rawAmount);
              delta = nextBalance - cur;
              const baseLabel =
                action === 'free_wallet'
                  ? `Super Admin Free Wallet Credit (+${Math.abs(delta).toLocaleString()} Coins)`
                  : delta > 0
                    ? `Super Admin added +${delta.toLocaleString()} Coins`
                    : `Super Admin deducted ${delta.toLocaleString()} Coins${nextBalance < 0 ? ' (Negative balance)' : ''}`;
              note = reasonText ? `${baseLabel} · ${reasonText}` : baseLabel;
            }

            // CRITICAL: Admin coin credits/deductions NEVER modify totalQualifyingCoinsSpent or user level!
            const txDocRef = db.collection('ppWalletTransactions').doc();
            tx.set(userRef, { coinBalance: nextBalance, updatedAt: now }, { merge: true });
            tx.set(txDocRef, {
              transactionId: txDocRef.id,
              uid: targetUid,
              type: action === 'free_wallet' ? 'admin_free_wallet' : delta >= 0 ? 'admin_coin_add' : 'admin_coin_deduct',
              coinDelta: delta,
              diamondDelta: 0,
              previousBalance: cur,
              newBalance: nextBalance,
              adminId: String(admin.uid || ''),
              adminEmail: String(admin.email || ''),
              reason: reasonText || note,
              note,
              status: 'completed',
              createdAt: now,
            });
            if (idempotencyKey) {
              tx.set(db.collection('ppWalletIdempotency').doc(idempotencyKey), {
                key: idempotencyKey,
                uid: targetUid,
                transactionId: txDocRef.id,
                previousBalance: cur,
                newBalance: nextBalance,
                delta,
                note,
                adminEmail: String(admin.email || ''),
                createdAt: now,
              });
            }
            return { nextBalance, previousBalance: cur, delta, note, transactionId: txDocRef.id, duplicate: false };
          });

          if (!txResult.duplicate) {
            await logAudit(
              db,
              admin,
              action,
              targetUid,
              `${txResult.note} (${txResult.previousBalance.toLocaleString()} -> ${txResult.nextBalance.toLocaleString()} Coins)`,
            );
            void dispatchNotification(db, {
              uid: targetUid,
              category: 'walletAndLevel',
              type: 'Coin Load',
              title: txResult.delta >= 0 ? 'Coins Credited to Wallet' : 'Wallet Balance Updated',
              body: `${txResult.delta >= 0 ? `+${txResult.delta.toLocaleString()}` : txResult.delta.toLocaleString()} Coins · New balance: ${txResult.nextBalance.toLocaleString()} Coins`,
              actionType: 'wallet',
              relatedId: txResult.transactionId,
            });
          }
          message = `${txResult.note} (Balance: ${txResult.nextBalance.toLocaleString()} Coins).`;
        } else if (action === 'adjust_diamonds') {
          const rawAmount = Math.trunc(Number(body.amount || 0));
          const reasonText = String(body.reason || '').trim().slice(0, 200);
          if (!Number.isFinite(rawAmount) || rawAmount === 0) {
            return error('Enter a non-zero Diamond amount.', 400);
          }
          const txResult = await db.runTransaction(async (tx: any) => {
            const snap = await tx.get(userRef);
            const cur = snap.exists ? Math.max(0, Number(snap.data()?.earningDiamonds ?? 0)) : 0;
            const nextDiamonds = Math.max(0, cur + rawAmount);
            const delta = nextDiamonds - cur;
            const baseLabel =
              delta >= 0
                ? `Super Admin added +${delta.toLocaleString()} Earning Diamonds`
                : `Super Admin deducted ${delta.toLocaleString()} Earning Diamonds`;
            const note = reasonText ? `${baseLabel} · ${reasonText}` : baseLabel;
            const txDocRef = db.collection('ppWalletTransactions').doc();
            tx.set(userRef, { earningDiamonds: nextDiamonds, updatedAt: now }, { merge: true });
            tx.set(txDocRef, {
              transactionId: txDocRef.id,
              uid: targetUid,
              type: delta >= 0 ? 'admin_diamond_add' : 'admin_diamond_deduct',
              coinDelta: 0,
              diamondDelta: delta,
              previousBalance: cur,
              newBalance: nextDiamonds,
              adminId: String(admin.uid || ''),
              adminEmail: String(admin.email || ''),
              reason: reasonText || note,
              note,
              status: 'completed',
              createdAt: now,
            });
            return { nextDiamonds, note };
          });
          await logAudit(db, admin, 'adjust_diamonds', targetUid, `${txResult.note} -> New Balance: ${txResult.nextDiamonds.toLocaleString()} Diamonds`);
          message = `${txResult.note} (Balance: ${txResult.nextDiamonds.toLocaleString()} Diamonds).`;
        } else {
          return error('Unsupported moderation action.', 400);
        }

        return json({ ok: true, message });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/live-party/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const [roomsSnap, livesSnap] = await Promise.all([
          db.collection('ppPartyRooms').where('status', '==', 'active').limit(100).get(),
          db.collection('ppLiveStreams').where('status', '==', 'live').limit(100).get(),
        ]);

        const partyRooms = roomsSnap.docs.map((d: any) => {
          const r = d.data() || {};
          return {
            id: d.id,
            title: String(r.title || 'Party Room'),
            hostName: String(r.hostName || 'Host'),
            ownerUid: String(r.ownerUid || ''),
            seats: Number(r.seats || 8),
            region: String(r.region || 'Pakistan'),
            privacy: String(r.privacy || 'Public'),
            viewers: Array.isArray(r.members) ? r.members.length : Number(r.viewerCount || 0),
            createdAt: toIso(r.createdAt),
          };
        });

        const liveStreams = livesSnap.docs.map((d: any) => {
          const l = d.data() || {};
          return {
            id: d.id,
            title: String(l.title || 'Solo Live'),
            hostName: String(l.hostName || 'Host'),
            ownerUid: String(l.ownerUid || ''),
            viewers: Number(l.viewers || 0),
            startedAt: toIso(l.startedAt),
          };
        });

        return json({ partyRooms, liveStreams });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/live-party/end': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { kind?: 'party' | 'live'; id?: string };
        const id = String(body.id || '').trim();
        if (!id || !['party', 'live'].includes(String(body.kind || ''))) {
          return error('Valid kind (party/live) and id are required.', 400);
        }
        const { db } = await services();
        const col = body.kind === 'party' ? 'ppPartyRooms' : 'ppLiveStreams';
        await db.collection(col).doc(id).set(
          { status: 'ended', endedAt: new Date(), endedByAdmin: String(admin.email || '') },
          { merge: true },
        );
        await logAudit(db, admin, `force_end_${body.kind}`, id, `Force ended ${body.kind} session ${id}`);
        return json({ ended: true, kind: body.kind, id });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/reels/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const snap = await db.collection('ppReels').limit(120).get();
        const reels = snap.docs
          .map((d: any) => {
            const r = d.data() || {};
            return {
              id: d.id,
              ownerUid: String(r.ownerUid || ''),
              creatorName: String(r.creatorName || r.authorName || 'Member'),
              caption: String(r.caption || ''),
              privacy: String(r.privacy || 'Public'),
              status: String(r.status || 'published'),
              likes: Number(r.likesCount || r.likes || 0),
              comments: Number(r.commentsCount || 0),
              createdAt: toIso(r.createdAt),
            };
          })
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
        return json({ reels });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/reels/action': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { reelId?: string; action?: 'hide' | 'publish' | 'delete' };
        const reelId = String(body.reelId || '').trim();
        const action = String(body.action || '').trim();
        if (!reelId || !['hide', 'publish', 'delete'].includes(action)) {
          return error('Valid reelId and action are required.', 400);
        }
        const { db } = await services();
        if (action === 'delete') {
          const existingSnap = await db.collection('ppReels').doc(reelId).get().catch(() => null);
          const objectKey = String(existingSnap?.data?.()?.objectKey || '').trim();
          if (objectKey) {
            await db.collection('ppDeletedReelKeys').doc(reelId).set({
              reelId,
              objectKey,
              deletedBy: admin.email || admin.uid || 'super_admin',
              deletedAt: new Date(),
            }, { merge: true }).catch(() => undefined);
          }
          await db.collection('ppReels').doc(reelId).delete();
        } else {
          await db.collection('ppReels').doc(reelId).set(
            { status: action === 'hide' ? 'hidden' : 'published', updatedAt: new Date() },
            { merge: true },
          );
        }
        await logAudit(db, admin, `reel_${action}`, reelId, `Reel ${reelId} marked ${action}`);
        return json({ ok: true, reelId, action });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/store/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const items = await ensureSeededStore(db);
        return json({ items });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/store/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          id?: string;
          name?: string;
          category?: string;
          coins?: number;
          badge?: string;
          description?: string;
          active?: boolean;
        };
        const name = String(body.name || '').trim().slice(0, 80);
        const category = String(body.category || 'VIP Frames').trim().slice(0, 40);
        const coins = Math.max(1, Math.floor(Number(body.coins || 0)));
        if (!name) return error('Item name is required.', 400);

        const { db } = await services();
        const id = String(body.id || '').trim() || `store-${randomUUID().slice(0, 8)}`;
        const now = new Date();
        const payload = {
          id,
          name,
          category,
          coins,
          badge: String(body.badge || 'VIP').trim().slice(0, 16),
          description: String(body.description || '').trim().slice(0, 180),
          active: body.active !== false,
          updatedAt: now,
        };
        await db.collection('ppStoreCatalog').doc(id).set(payload, { merge: true });
        await logAudit(db, admin, 'store_save', id, `Saved store item ${name} (${coins} Coins)`);
        return json({ ok: true, item: payload });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/store/delete': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const id = String((ctx.body || {}).id || '').trim();
        if (!id) return error('Store item ID is required.', 400);
        const { db } = await services();
        await db.collection('ppStoreCatalog').doc(id).delete();
        await logAudit(db, admin, 'store_delete', id, `Deleted store item ${id}`);
        return json({ ok: true, id });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    // ==================== COMPLETE REAL AGENCY CENTER (COIN & HOST AGENCIES) ====================
    'POST /api/super-admin/agencies/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const [rawAgencies, usersSnap, reqSnap, liveMinsMap] = await Promise.all([
          listRealAgencies(db),
          db.collection('ppUsers').limit(500).get().catch(() => ({ docs: [] as any[] })),
          db.collection('ppAgencyRequests').limit(200).get().catch(() => ({ docs: [] as any[] })),
          computeHostLiveMinutesMap(db),
        ]);

        const hostStatsByAgency = new Map<string, { hostCount: number; totalEarningsDiamonds: number; totalLiveMinutes: number; releaseRequests: number }>();
        for (const uDoc of usersSnap.docs) {
          const u = uDoc.data() || {};
          const keys = [String(u.agencyId || '').trim().toLowerCase(), String(u.agencyCode || '').trim().toLowerCase()].filter(Boolean);
          if (keys.length === 0) continue;
          const earned = Math.max(0, Math.floor(Number(u.earningDiamonds ?? u.diamondsBalance ?? 0)));
          const mins = Math.max(0, Number(u.totalLiveMinutes || 0)) + (liveMinsMap.get(uDoc.id) || 0);
          const rel = Boolean(u.agencyReleaseRequested);
          const uniqueKeys = Array.from(new Set(keys));
          for (const key of uniqueKeys) {
            const cur = hostStatsByAgency.get(key) || { hostCount: 0, totalEarningsDiamonds: 0, totalLiveMinutes: 0, releaseRequests: 0 };
            cur.hostCount += 1;
            cur.totalEarningsDiamonds += earned;
            cur.totalLiveMinutes = Math.round((cur.totalLiveMinutes + mins) * 10) / 10;
            if (rel) cur.releaseRequests += 1;
            hostStatsByAgency.set(key, cur);
          }
        }

        const agencies = rawAgencies.map((ag) => {
          const byId = hostStatsByAgency.get(ag.id.toLowerCase());
          const byCode = hostStatsByAgency.get(ag.code.toLowerCase());
          const stats = byId || byCode || { hostCount: 0, totalEarningsDiamonds: 0, totalLiveMinutes: 0, releaseRequests: 0 };
          return {
            ...ag,
            hostCount: stats.hostCount,
            totalHostEarningsDiamonds: stats.totalEarningsDiamonds,
            totalHostLiveHours: Math.round((stats.totalLiveMinutes / 60) * 10) / 10,
            totalHostLiveMinutes: stats.totalLiveMinutes,
            hostReleaseRequestsCount: stats.releaseRequests,
          };
        });

        const pendingRequestsCount = reqSnap.docs.filter((d: any) => String(d.data()?.status || 'pending').toLowerCase() === 'pending').length;
        const legacyMockCount = agencies.filter((a) => a.isLegacyMock).length;

        return json({ agencies, pendingRequestsCount, legacyMockCount });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/purge-mocks': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const { db } = await services();
        const removed: string[] = [];
        for (const mockId of LEGACY_MOCK_AGENCY_IDS) {
          const ref = db.collection('ppAgencies').doc(mockId);
          const snap = await ref.get();
          if (snap.exists) {
            await ref.delete();
            removed.push(mockId);
          }
        }
        await logAudit(db, admin, 'agency_purge_mocks', 'ppAgencies', `Removed ${removed.length} legacy mock agencies: ${removed.join(', ') || 'none'}`);
        return json({ ok: true, removedCount: removed.length, removed });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as Record<string, any>;
        const name = String(body.name || '').trim().slice(0, 90);
        if (!name) return error('Agency name is required.', 400);
        const { db } = await services();

        const category = inferAgencyCategory({ category: body.category, type: body.type });
        const prefix = category === 'host_agency' ? 'PP-HA' : 'PP-CA';
        const code =
          String(body.code || '')
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9-]/g, '')
            .slice(0, 24) || `${prefix}${Math.floor(1000 + Math.random() * 9000)}`;
        const id =
          String(body.id || '')
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '') || code.toLowerCase();

        const existingRef = db.collection('ppAgencies').doc(id);
        const existingSnap = await existingRef.get();
        const existing = existingSnap.exists ? existingSnap.data() || {} : {};

        let ownerUid = String(body.ownerUid ?? existing.ownerUid ?? '').trim();
        let ownerName = String(body.ownerName ?? existing.ownerName ?? '').trim();
        let ownerPermanentId = String(body.ownerPermanentId ?? existing.ownerPermanentId ?? '').trim();
        const ownerLookup = String(body.ownerLookup || '').trim();
        if (ownerLookup) {
          const found = await findUserByIdentifier(db, ownerLookup);
          if (!found) {
            return error(`Could not find user "${ownerLookup}" by Permanent ID, UID, or username.`, 404);
          }
          ownerUid = found.uid;
          ownerName = String(found.data.displayName || found.data.name || found.data.username || 'Owner');
          ownerPermanentId = String(found.data.permanentId || found.data.publicId || '');
        }

        const initials =
          String(body.initials || existing.initials || '')
            .trim()
            .toUpperCase()
            .slice(0, 3) ||
          name
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0] || '')
            .join('')
            .toUpperCase() ||
          'AG';

        const frozen = body.frozen !== undefined ? Boolean(body.frozen) : Boolean(existing.frozen);
        const coinsSuspended = body.coinsSuspended !== undefined ? Boolean(body.coinsSuspended) : Boolean(existing.coinsSuspended);
        const rawStatus = String(body.status || existing.status || 'ACTIVE').trim().toUpperCase();
        const status = frozen ? 'FROZEN' : ['ACTIVE', 'PAUSED', 'SUSPENDED', 'FROZEN'].includes(rawStatus) ? rawStatus : 'ACTIVE';
        const level = Math.max(1, Math.min(10, Math.floor(Number(body.level ?? existing.level ?? 1))));
        const commissionPercent = Math.max(
          0,
          Math.min(100, Number(body.commissionPercent ?? existing.commissionPercent ?? (category === 'host_agency' ? 15 : 5))),
        );
        const monthlyTargetDiamonds = Math.max(0, Math.floor(Number(body.monthlyTargetDiamonds ?? existing.monthlyTargetDiamonds ?? 0)));
        const monthlyTargetHours = Math.max(0, Number(body.monthlyTargetHours ?? existing.monthlyTargetHours ?? 0));
        const now = new Date();

        const payload: Record<string, any> = {
          id,
          code,
          name,
          initials,
          category,
          type: category === 'host_agency' ? 'Host Agency' : 'Coin Agency',
          level,
          commissionPercent,
          monthlyTargetDiamonds,
          monthlyTargetHours,
          ownerUid,
          ownerName,
          ownerPermanentId,
          whatsapp: String(body.whatsapp ?? existing.whatsapp ?? '').trim().slice(0, 40),
          country: String(body.country ?? existing.country ?? '').trim().slice(0, 40),
          status,
          frozen,
          coinsSuspended,
          active: !frozen && body.active !== false && status === 'ACTIVE',
          coinBalance: Math.max(0, Math.floor(Number(existing.coinBalance || 0))),
          totalCoinsAdded: Math.max(0, Math.floor(Number(existing.totalCoinsAdded || 0))),
          totalCoinsDeducted: Math.max(0, Math.floor(Number(existing.totalCoinsDeducted || 0))),
          totalCoinsSold: Math.max(0, Math.floor(Number(existing.totalCoinsSold || 0))),
          updatedAt: now,
        };
        if (!existingSnap.exists) {
          payload.createdAt = now;
          payload.createdBy = admin.email;
        }

        await existingRef.set(payload, { merge: true });

        if (ownerUid) {
          await db.collection('ppUsers').doc(ownerUid).set(
            {
              ownedAgencyId: id,
              ownedAgencyCode: code,
              ownedAgencyName: name,
              updatedAt: now,
            },
            { merge: true },
          );
        }

        if (!existingSnap.exists) {
          await recordAgencyTransaction(db, {
            agencyId: id,
            agencyCode: code,
            agencyName: name,
            category,
            type: 'agency_created',
            note: `Agency created (Level ${level}, Commission ${commissionPercent}%)`,
            actorEmail: admin.email,
          });
        }

        await logAudit(db, admin, 'agency_save', id, `Saved ${payload.type} ${name} (${code}, Lv.${level}, ${commissionPercent}%, ${status})`);
        return json({ ok: true, agency: normalizeAgencyDoc(id, payload) });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/delete': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const id = String((ctx.body || {}).id || '').trim();
        if (!id) return error('Agency ID is required.', 400);
        const { db } = await services();
        const docRef = db.collection('ppAgencies').doc(id);
        const snap = await docRef.get();
        const agData = snap.exists ? snap.data() || {} : {};
        const code = String(agData.code || '').trim();

        await docRef.delete();

        // Also unlink any users referencing this deleted agency so no stale badges remain
        const usersSnap = await db.collection('ppUsers').limit(500).get().catch(() => ({ docs: [] as any[] }));
        const now = new Date();
        for (const uDoc of usersSnap.docs) {
          const u = uDoc.data() || {};
          const matchHost =
            (u.agencyId && String(u.agencyId) === id) ||
            (code && u.agencyCode && String(u.agencyCode).toUpperCase() === code.toUpperCase());
          const matchOwner = u.ownedAgencyId && String(u.ownedAgencyId) === id;
          if (matchHost || matchOwner) {
            const patch: Record<string, any> = { updatedAt: now };
            if (matchHost) {
              patch.agencyId = '';
              patch.agencyCode = '';
              patch.agencyName = '';
              patch.agencyReleaseRequested = false;
            }
            if (matchOwner) {
              patch.ownedAgencyId = '';
              patch.ownedAgencyCode = '';
              patch.ownedAgencyName = '';
            }
            await db.collection('ppUsers').doc(uDoc.id).set(patch, { merge: true });
          }
        }

        await logAudit(db, admin, 'agency_delete', id, `Permanently deleted agency ${agData.name || id} (${code || id})`);
        return json({ ok: true, id });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/detail': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const agencyId = String((ctx.body || {}).agencyId || '').trim();
        if (!agencyId) return error('agencyId is required.', 400);
        const { db } = await services();
        const snap = await db.collection('ppAgencies').doc(agencyId).get();
        if (!snap.exists) return error('Agency not found.', 404);
        const agency = normalizeAgencyDoc(snap.id, snap.data());

        const [txSnap, usersSnap, liveMinsMap] = await Promise.all([
          db.collection('ppAgencyTransactions').where('agencyId', '==', agencyId).limit(150).get().catch(() => ({ docs: [] as any[] })),
          db.collection('ppUsers').limit(500).get().catch(() => ({ docs: [] as any[] })),
          computeHostLiveMinutesMap(db),
        ]);

        const transactions = txSnap.docs
          .map((d: any) => {
            const t = d.data() || {};
            return {
              id: d.id,
              type: String(t.type || ''),
              coinDelta: Number(t.coinDelta || 0),
              previousBalance: Number(t.previousBalance || 0),
              newBalance: Number(t.newBalance || 0),
              note: String(t.note || ''),
              actorEmail: String(t.actorEmail || ''),
              targetUid: String(t.targetUid || ''),
              targetName: String(t.targetName || ''),
              createdAt: toIso(t.createdAt),
            };
          })
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

        const hosts = usersSnap.docs
          .filter((d: any) => {
            const u = d.data() || {};
            return (
              String(u.agencyId || '').trim().toLowerCase() === agency.id.toLowerCase() ||
              String(u.agencyCode || '').trim().toLowerCase() === agency.code.toLowerCase()
            );
          })
          .map((d: any) => {
            const u = d.data() || {};
            const liveMinutes = Math.round((Math.max(0, Number(u.totalLiveMinutes || 0)) + (liveMinsMap.get(d.id) || 0)) * 10) / 10;
            return {
              uid: d.id,
              displayName: String(u.displayName || u.name || u.username || 'Host'),
              username: String(u.username || ''),
              permanentId: String(u.permanentId || u.publicId || d.id.slice(0, 8).toUpperCase()),
              photoURL: String(u.photoURL || ''),
              level: resolveUserLevel(u, 0),
              earningDiamonds: Math.max(0, Math.floor(Number(u.earningDiamonds ?? u.diamondsBalance ?? 0))),
              liveMinutes,
              liveHours: Math.round((liveMinutes / 60) * 10) / 10,
              releaseRequested: Boolean(u.agencyReleaseRequested),
              releaseReason: String(u.agencyReleaseReason || ''),
              joinedAt: toIso(u.agencyJoinedAt),
            };
          })
          .sort((a: any, b: any) => Number(b.releaseRequested) - Number(a.releaseRequested) || b.earningDiamonds - a.earningDiamonds);

        const totalHostEarningsDiamonds = hosts.reduce((acc: number, h: any) => acc + h.earningDiamonds, 0);
        const totalHostLiveMinutes = Math.round(hosts.reduce((acc: number, h: any) => acc + h.liveMinutes, 0) * 10) / 10;
        const estimatedAgencyCommissionDiamonds = Math.floor((totalHostEarningsDiamonds * agency.commissionPercent) / 100);

        return json({
          agency,
          hosts,
          transactions,
          metrics: {
            hostCount: hosts.length,
            totalHostEarningsDiamonds,
            totalHostLiveMinutes,
            totalHostLiveHours: Math.round((totalHostLiveMinutes / 60) * 10) / 10,
            estimatedAgencyCommissionDiamonds,
            targetDiamondProgressPct:
              agency.monthlyTargetDiamonds > 0
                ? Math.min(100, Math.round((totalHostEarningsDiamonds / agency.monthlyTargetDiamonds) * 100))
                : 0,
            targetHoursProgressPct:
              agency.monthlyTargetHours > 0
                ? Math.min(100, Math.round(((totalHostLiveMinutes / 60) / agency.monthlyTargetHours) * 100))
                : 0,
          },
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/coins': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { agencyId?: string; action?: 'add' | 'deduct'; amount?: number; reason?: string };
        const agencyId = String(body.agencyId || '').trim();
        const action = body.action === 'deduct' ? 'deduct' : 'add';
        const amount = Math.floor(Number(body.amount || 0));
        const reason = String(body.reason || (action === 'add' ? 'Admin coin top-up to agency' : 'Admin coin deduction from agency')).trim().slice(0, 240);
        if (!agencyId) return error('agencyId is required.', 400);
        if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 500_000_000) {
          return error('Amount must be a positive integer.', 400);
        }

        const { db } = await services();
        const agencyRef = db.collection('ppAgencies').doc(agencyId);

        const result = await db.runTransaction(async (tx: any) => {
          const snap = await tx.get(agencyRef);
          if (!snap.exists) throw new Error('Agency not found.');
          const ag = normalizeAgencyDoc(snap.id, snap.data());
          const prevBal = ag.coinBalance;
          if (action === 'deduct' && prevBal < amount) {
            throw new Error(`Insufficient agency balance (${prevBal.toLocaleString()} Coins available).`);
          }
          const delta = action === 'add' ? amount : -amount;
          const nextBal = Math.max(0, prevBal + delta);
          const now = new Date();

          tx.set(
            agencyRef,
            {
              coinBalance: nextBal,
              totalCoinsAdded: ag.totalCoinsAdded + (action === 'add' ? amount : 0),
              totalCoinsDeducted: ag.totalCoinsDeducted + (action === 'deduct' ? amount : 0),
              updatedAt: now,
            },
            { merge: true },
          );

          if (ag.ownerUid) {
            tx.set(
              db.collection('ppUsers').doc(ag.ownerUid),
              { agencyCoinBalance: nextBal, updatedAt: now },
              { merge: true },
            );
          }

          return { ag, prevBal, nextBal, delta };
        });

        await recordAgencyTransaction(db, {
          agencyId: result.ag.id,
          agencyCode: result.ag.code,
          agencyName: result.ag.name,
          category: result.ag.category,
          type: action === 'add' ? 'coins_added' : 'coins_deducted',
          coinDelta: result.delta,
          previousBalance: result.prevBal,
          newBalance: result.nextBal,
          note: reason,
          actorEmail: admin.email,
        });

        await logAudit(
          db,
          admin,
          `agency_coins_${action}`,
          result.ag.id,
          `${action === 'add' ? '+' : '-'}${amount.toLocaleString()} Coins for agency ${result.ag.name} (${result.prevBal.toLocaleString()} -> ${result.nextBal.toLocaleString()}). Reason: ${reason}`,
        );

        if (result.ag.ownerUid) {
          void dispatchNotification(db, {
            uid: result.ag.ownerUid,
            category: 'official',
            type: 'Agency',
            title: action === 'add' ? 'Agency Coins Added' : 'Agency Coins Adjusted',
            body: `${action === 'add' ? '+' : '-'}${amount.toLocaleString()} Coins on ${result.ag.name}. New Agency Balance: ${result.nextBal.toLocaleString()} Coins.`,
          });
        }

        return json({ ok: true, agencyId, coinBalance: result.nextBal, previousBalance: result.prevBal, delta: result.delta });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/control': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          agencyId?: string;
          action?: 'freeze' | 'unfreeze' | 'suspend_coins' | 'unsuspend_coins' | 'update_terms';
          reason?: string;
          name?: string;
          level?: number;
          commissionPercent?: number;
          monthlyTargetDiamonds?: number;
          monthlyTargetHours?: number;
        };
        const agencyId = String(body.agencyId || '').trim();
        const action = String(body.action || '').trim();
        const reason = String(body.reason || '').trim().slice(0, 240);
        if (!agencyId || !action) return error('agencyId and action are required.', 400);

        const { db } = await services();
        const ref = db.collection('ppAgencies').doc(agencyId);
        const snap = await ref.get();
        if (!snap.exists) return error('Agency not found.', 404);
        const ag = normalizeAgencyDoc(snap.id, snap.data());
        const now = new Date();
        const patch: Record<string, any> = { updatedAt: now };
        let txType = action;
        let txNote = reason;

        if (action === 'freeze') {
          patch.frozen = true;
          patch.status = 'FROZEN';
          patch.active = false;
          txType = 'agency_frozen';
          txNote = reason || 'Agency frozen by Super Admin';
        } else if (action === 'unfreeze') {
          patch.frozen = false;
          patch.status = 'ACTIVE';
          patch.active = true;
          txType = 'agency_unfrozen';
          txNote = reason || 'Agency unfrozen by Super Admin';
        } else if (action === 'suspend_coins') {
          patch.coinsSuspended = true;
          txType = 'coins_suspended';
          txNote = reason || 'Agency coin stock suspended by Super Admin';
        } else if (action === 'unsuspend_coins') {
          patch.coinsSuspended = false;
          txType = 'coins_unsuspended';
          txNote = reason || 'Agency coin stock restored by Super Admin';
        } else if (action === 'update_terms') {
          if (body.name && String(body.name).trim()) patch.name = String(body.name).trim().slice(0, 90);
          if ((body as any).code && String((body as any).code).trim()) {
            patch.code = String((body as any).code).trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
          }
          if ((body as any).whatsapp !== undefined) patch.whatsapp = String((body as any).whatsapp || '').trim().slice(0, 40);
          if ((body as any).country !== undefined) patch.country = String((body as any).country || '').trim().slice(0, 40);
          if (body.level !== undefined) patch.level = Math.max(1, Math.min(10, Math.floor(Number(body.level))));
          if (body.commissionPercent !== undefined) {
            patch.commissionPercent = Math.max(0, Math.min(100, Number(body.commissionPercent)));
          }
          if (body.monthlyTargetDiamonds !== undefined) {
            patch.monthlyTargetDiamonds = Math.max(0, Math.floor(Number(body.monthlyTargetDiamonds)));
          }
          if (body.monthlyTargetHours !== undefined) {
            patch.monthlyTargetHours = Math.max(0, Number(body.monthlyTargetHours));
          }
          txType = 'target_updated';
          txNote =
            reason ||
            `Updated terms: Lv.${patch.level ?? ag.level}, Commission ${patch.commissionPercent ?? ag.commissionPercent}%, Target ${(patch.monthlyTargetDiamonds ?? ag.monthlyTargetDiamonds).toLocaleString()} Diamonds / ${patch.monthlyTargetHours ?? ag.monthlyTargetHours}h`;
        } else {
          return error('Unsupported agency control action.', 400);
        }

        await ref.set(patch, { merge: true });
        const freshSnap = await ref.get();
        const updated = normalizeAgencyDoc(agencyId, freshSnap.data());

        await recordAgencyTransaction(db, {
          agencyId: updated.id,
          agencyCode: updated.code,
          agencyName: updated.name,
          category: updated.category,
          type: txType,
          previousBalance: updated.coinBalance,
          newBalance: updated.coinBalance,
          note: txNote,
          actorEmail: admin.email,
        });
        await logAudit(db, admin, `agency_${txType}`, updated.id, `${updated.name}: ${txNote}`);

        if (updated.ownerUid && ['agency_frozen', 'agency_unfrozen', 'coins_suspended', 'coins_unsuspended'].includes(txType)) {
          void dispatchNotification(db, {
            uid: updated.ownerUid,
            category: 'official',
            type: 'Agency',
            title: `Agency Status Update (${updated.name})`,
            body: txNote,
          });
        }

        return json({ ok: true, agency: updated });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/hosts/add': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { agencyId?: string; userIdentifier?: string };
        const agencyId = String(body.agencyId || '').trim();
        const identifier = String(body.userIdentifier || '').trim();
        if (!agencyId || !identifier) return error('agencyId and userIdentifier (Permanent ID, UID, or username) are required.', 400);

        const { db } = await services();
        const agSnap = await db.collection('ppAgencies').doc(agencyId).get();
        if (!agSnap.exists) return error('Agency not found.', 404);
        const ag = normalizeAgencyDoc(agSnap.id, agSnap.data());

        const found = await findUserByIdentifier(db, identifier);
        if (!found) return error(`User "${identifier}" was not found.`, 404);

        const now = new Date();
        await db.collection('ppUsers').doc(found.uid).set(
          {
            agencyId: ag.id,
            agencyCode: ag.code,
            agencyName: ag.name,
            agencyJoinedAt: now,
            agencyReleaseRequested: false,
            agencyReleaseReason: '',
            updatedAt: now,
          },
          { merge: true },
        );

        const hostName = String(found.data.displayName || found.data.username || found.uid);
        await recordAgencyTransaction(db, {
          agencyId: ag.id,
          agencyCode: ag.code,
          agencyName: ag.name,
          category: ag.category,
          type: 'host_added',
          note: `Added host ${hostName} (${found.data.permanentId || found.data.publicId || found.uid}) to ${ag.name}`,
          actorEmail: admin.email,
          targetUid: found.uid,
          targetName: hostName,
        });
        await logAudit(db, admin, 'agency_host_add', ag.id, `Linked host ${hostName} to ${ag.name} (${ag.code})`);
        void dispatchNotification(db, {
          uid: found.uid,
          category: 'official',
          type: 'Agency',
          title: 'Joined Host Agency',
          body: `You are now linked to Host Agency ${ag.name} (${ag.code}).`,
        });
        return json({ ok: true, uid: found.uid, hostName });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/hosts/remove': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { agencyId?: string; hostUid?: string; reason?: string };
        const agencyId = String(body.agencyId || '').trim();
        const hostUid = String(body.hostUid || '').trim();
        const reason = String(body.reason || 'Host released/removed by Super Admin').trim().slice(0, 240);
        if (!hostUid) return error('hostUid is required.', 400);

        const { db } = await services();
        const hostSnap = await db.collection('ppUsers').doc(hostUid).get();
        if (!hostSnap.exists) return error('Host user not found.', 404);
        const hostData = hostSnap.data() || {};
        const resolvedAgencyId = agencyId || String(hostData.agencyId || '').trim();
        const agSnap = resolvedAgencyId ? await db.collection('ppAgencies').doc(resolvedAgencyId).get() : null;
        const ag = agSnap?.exists ? normalizeAgencyDoc(agSnap.id, agSnap.data()) : null;
        const now = new Date();

        await db.collection('ppUsers').doc(hostUid).set(
          {
            agencyId: '',
            agencyCode: '',
            agencyName: '',
            agencyReleaseRequested: false,
            agencyReleaseReason: '',
            agencyReleasedAt: now,
            updatedAt: now,
          },
          { merge: true },
        );

        // Mark any pending host_release requests from this host as approved
        const reqSnap = await db
          .collection('ppAgencyRequests')
          .where('uid', '==', hostUid)
          .limit(20)
          .get()
          .catch(() => ({ docs: [] as any[] }));
        for (const rDoc of reqSnap.docs) {
          const r = rDoc.data() || {};
          if (r.requestType === 'host_release' && String(r.status || 'pending') === 'pending') {
            await rDoc.ref.set(
              { status: 'approved', reviewedBy: admin.email, reviewNote: reason, updatedAt: now },
              { merge: true },
            );
          }
        }

        const hostName = String(hostData.displayName || hostData.username || hostUid);
        if (ag) {
          await recordAgencyTransaction(db, {
            agencyId: ag.id,
            agencyCode: ag.code,
            agencyName: ag.name,
            category: ag.category,
            type: 'host_removed',
            note: `Removed/released host ${hostName}: ${reason}`,
            actorEmail: admin.email,
            targetUid: hostUid,
            targetName: hostName,
          });
        }
        await logAudit(db, admin, 'agency_host_remove', resolvedAgencyId || hostUid, `Released host ${hostName} from ${ag?.name || hostData.agencyName || 'agency'}. Reason: ${reason}`);
        void dispatchNotification(db, {
          uid: hostUid,
          category: 'official',
          type: 'Agency',
          title: 'Released from Host Agency',
          body: `You have been released from ${ag?.name || hostData.agencyName || 'your Host Agency'} by Pardais Party Admin.`,
        });
        return json({ ok: true, hostUid, hostName });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/requests/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const statusFilter = String((ctx.body || {}).status || 'all').trim().toLowerCase();
        const { db } = await services();
        const snap = await db.collection('ppAgencyRequests').limit(200).get().catch(() => ({ docs: [] as any[] }));
        const requests = snap.docs
          .map((d: any) => {
            const r = d.data() || {};
            return {
              id: d.id,
              requestType: String(r.requestType || 'agency_application'),
              category: inferAgencyCategory(r),
              uid: String(r.uid || ''),
              applicantName: String(r.applicantName || r.hostName || 'Member'),
              applicantPermanentId: String(r.applicantPermanentId || r.hostPermanentId || ''),
              applicantEmail: String(r.applicantEmail || ''),
              agencyId: String(r.agencyId || ''),
              agencyCode: String(r.agencyCode || ''),
              agencyName: String(r.agencyName || ''),
              whatsapp: String(r.whatsapp || ''),
              country: String(r.country || ''),
              experienceNote: String(r.experienceNote || r.reason || ''),
              status: String(r.status || 'pending').toLowerCase(),
              reviewedBy: String(r.reviewedBy || ''),
              reviewNote: String(r.reviewNote || ''),
              approvedAgencyId: String(r.approvedAgencyId || ''),
              createdAt: toIso(r.createdAt),
              updatedAt: toIso(r.updatedAt),
            };
          })
          .filter((r: any) => !statusFilter || statusFilter === 'all' || r.status === statusFilter)
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

        return json({ requests });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/requests/review': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          requestId?: string;
          decision?: 'approve' | 'reject';
          reviewNote?: string;
          level?: number;
          commissionPercent?: number;
          monthlyTargetDiamonds?: number;
          monthlyTargetHours?: number;
          initialCoins?: number;
        };
        const requestId = String(body.requestId || '').trim();
        const decision = body.decision === 'approve' ? 'approve' : body.decision === 'reject' ? 'reject' : '';
        if (!requestId || !decision) return error('requestId and decision (approve/reject) are required.', 400);

        const { db } = await services();
        const reqRef = db.collection('ppAgencyRequests').doc(requestId);
        const reqSnap = await reqRef.get();
        if (!reqSnap.exists) return error('Agency request not found.', 404);
        const reqData = reqSnap.data() || {};
        if (String(reqData.status || 'pending').toLowerCase() !== 'pending') {
          return error('This request has already been reviewed.', 400);
        }

        const now = new Date();
        const reviewNote = String(body.reviewNote || '').trim().slice(0, 240);

        if (decision === 'reject') {
          await reqRef.set({ status: 'rejected', reviewedBy: admin.email, reviewNote, updatedAt: now }, { merge: true });
          if (reqData.requestType === 'host_release' && reqData.uid) {
            await db.collection('ppUsers').doc(String(reqData.uid)).set(
              { agencyReleaseRequested: false, updatedAt: now },
              { merge: true },
            );
          }
          await logAudit(db, admin, 'agency_request_reject', requestId, `Rejected ${reqData.requestType || 'agency'} request from ${reqData.applicantName || reqData.uid}`);
          if (reqData.uid) {
            void dispatchNotification(db, {
              uid: String(reqData.uid),
              category: 'official',
              type: 'Agency',
              title: 'Agency Request Update',
              body: reviewNote || 'Your agency request was not approved at this time.',
            });
          }
          return json({ ok: true, status: 'rejected', requestId });
        }

        // APPROVE HOST RELEASE REQUEST
        if (reqData.requestType === 'host_release') {
          const hostUid = String(reqData.uid || '').trim();
          const agencyId = String(reqData.agencyId || '').trim();
          if (hostUid) {
            await db.collection('ppUsers').doc(hostUid).set(
              {
                agencyId: '',
                agencyCode: '',
                agencyName: '',
                agencyReleaseRequested: false,
                agencyReleaseReason: '',
                agencyReleasedAt: now,
                updatedAt: now,
              },
              { merge: true },
            );
          }
          await reqRef.set({ status: 'approved', reviewedBy: admin.email, reviewNote: reviewNote || 'Host released by Admin', updatedAt: now }, { merge: true });
          if (agencyId) {
            await recordAgencyTransaction(db, {
              agencyId,
              agencyCode: String(reqData.agencyCode || ''),
              agencyName: String(reqData.agencyName || ''),
              category: 'host_agency',
              type: 'host_removed',
              note: `Approved host release request for ${reqData.hostName || reqData.applicantName || hostUid}`,
              actorEmail: admin.email,
              targetUid: hostUid,
              targetName: String(reqData.hostName || reqData.applicantName || ''),
            });
          }
          await logAudit(db, admin, 'host_release_approve', requestId, `Released host ${reqData.hostName || hostUid} from ${reqData.agencyName || agencyId}`);
          if (hostUid) {
            void dispatchNotification(db, {
              uid: hostUid,
              category: 'official',
              type: 'Agency',
              title: 'Host Release Approved',
              body: `You have been released from ${reqData.agencyName || 'your Host Agency'}.`,
            });
          }
          return json({ ok: true, status: 'approved', requestId });
        }

        // APPROVE AGENCY APPLICATION -> Create real Coin Agency or Host Agency in ppAgencies
        const category = inferAgencyCategory(reqData);
        const prefix = category === 'host_agency' ? 'PP-HA' : 'PP-CA';
        const code = `${prefix}${Math.floor(1000 + Math.random() * 9000)}`;
        const agencyId = code.toLowerCase();
        const agencyName = String((body as any).agencyName || reqData.agencyName || `${reqData.applicantName || 'Member'} Agency`).trim().slice(0, 90);
        const initials =
          agencyName
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0] || '')
            .join('')
            .toUpperCase() || 'AG';
        const level = Math.max(1, Math.min(10, Math.floor(Number(body.level || 1))));
        const commissionPercent = Math.max(0, Math.min(100, Number(body.commissionPercent ?? (category === 'host_agency' ? 15 : 5))));
        const monthlyTargetDiamonds = Math.max(0, Math.floor(Number(body.monthlyTargetDiamonds || 0)));
        const monthlyTargetHours = Math.max(0, Number(body.monthlyTargetHours || 0));
        const initialCoins = Math.max(0, Math.floor(Number(body.initialCoins || 0)));

        const agencyPayload = {
          id: agencyId,
          code,
          name: agencyName,
          initials,
          category,
          type: category === 'host_agency' ? 'Host Agency' : 'Coin Agency',
          level,
          commissionPercent,
          monthlyTargetDiamonds,
          monthlyTargetHours,
          ownerUid: String(reqData.uid || ''),
          ownerName: String(reqData.applicantName || ''),
          ownerPermanentId: String(reqData.applicantPermanentId || ''),
          whatsapp: String(reqData.whatsapp || ''),
          country: String(reqData.country || ''),
          status: 'ACTIVE',
          frozen: false,
          coinsSuspended: false,
          active: true,
          coinBalance: initialCoins,
          totalCoinsAdded: initialCoins,
          totalCoinsDeducted: 0,
          totalCoinsSold: 0,
          approvedBy: admin.email,
          createdAt: now,
          updatedAt: now,
        };

        await db.collection('ppAgencies').doc(agencyId).set(agencyPayload);
        await reqRef.set(
          {
            status: 'approved',
            approvedAgencyId: agencyId,
            approvedAgencyCode: code,
            reviewedBy: admin.email,
            reviewNote: reviewNote || `Approved as ${code}`,
            updatedAt: now,
          },
          { merge: true },
        );

        if (reqData.uid) {
          await db.collection('ppUsers').doc(String(reqData.uid)).set(
            {
              ownedAgencyId: agencyId,
              ownedAgencyCode: code,
              ownedAgencyName: agencyName,
              ...(initialCoins > 0 ? { agencyCoinBalance: initialCoins } : {}),
              updatedAt: now,
            },
            { merge: true },
          );
        }

        await recordAgencyTransaction(db, {
          agencyId,
          agencyCode: code,
          agencyName,
          category,
          type: 'agency_approved',
          coinDelta: initialCoins,
          previousBalance: 0,
          newBalance: initialCoins,
          note: `Approved agency application (${agencyPayload.type}, Lv.${level}, ${commissionPercent}%)${initialCoins > 0 ? ` with +${initialCoins.toLocaleString()} starting Coins` : ''}`,
          actorEmail: admin.email,
        });

        await logAudit(db, admin, 'agency_request_approve', agencyId, `Approved ${agencyPayload.type} ${agencyName} (${code}) for ${reqData.applicantName || reqData.uid}`);
        if (reqData.uid) {
          void dispatchNotification(db, {
            uid: String(reqData.uid),
            category: 'official',
            type: 'Agency',
            title: 'Agency Request Approved!',
            body: `Congratulations! Your ${agencyPayload.type} "${agencyName}" (${code}) has been approved and is now active.`,
          });
        }

        return json({ ok: true, status: 'approved', requestId, agency: normalizeAgencyDoc(agencyId, agencyPayload) });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/gifts/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        await ensureDefaultGiftsSeeded(db);
        const snap = await db.collection('ppGiftCatalog').limit(250).get();
        const gifts = snap.docs
          .map((d: any) => normalizeGiftDoc(d.id, d.data()))
          .sort((a: any, b: any) => a.displayOrder - b.displayOrder || a.coins - b.coins || a.name.localeCompare(b.name));
        return json({ gifts });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/gifts/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          id?: string;
          name?: string;
          coins?: number;
          category?: string;
          imageUrl?: string;
          animationUrl?: string;
          animationType?: string;
          opacity?: number;
          volume?: number;
          durationSec?: number;
          displayOrder?: number;
          active?: boolean;
        };
        const name = String(body.name || '').trim().slice(0, 60);
        const coins = Math.max(1, Math.floor(Number(body.coins || 0)));
        if (!name) return error('Gift name is required.', 400);
        const { db } = await services();
        const existingId = String(body.id || '').trim();
        const id =
          existingId ||
          `gift-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}-${randomUUID().slice(0, 4)}`;
        const rawImage = String(body.imageUrl ?? '').trim().slice(0, 500);
        const safeImg =
          !rawImage || rawImage.startsWith('/') || rawImage.startsWith('https://')
            ? rawImage
            : '';
        const rawAnim = String(body.animationUrl ?? '').trim().slice(0, 500);
        const safeAnim =
          !rawAnim || rawAnim.startsWith('/') || rawAnim.startsWith('https://')
            ? rawAnim
            : '';
        const animationType = detectAnimationType(safeAnim, body.animationType);
        const opacity = clampOpacity(body.opacity, 0.9);
        const volume = clampVolume(body.volume, 1);
        const durationSec = Math.max(0, Math.min(120, Math.round(Number(body.durationSec || 0) * 10) / 10));
        const now = new Date();
        const payload: Record<string, any> = {
          id,
          name,
          coins,
          category: String(body.category || 'Luxury').trim().slice(0, 32) || 'Luxury',
          opacity,
          volume,
          durationSec,
          animationType,
          displayOrder: Math.max(1, Math.floor(Number(body.displayOrder || 50))),
          active: body.active !== false,
          updatedAt: now,
        };
        if (body.imageUrl !== undefined) {
          payload.imageUrl = safeImg;
        }
        if (body.animationUrl !== undefined) {
          payload.animationUrl = safeAnim;
        }
        if (!existingId) {
          payload.createdAt = now;
        }
        await db.collection('ppGiftCatalog').doc(id).set(payload, { merge: true });
        const savedSnap = await db.collection('ppGiftCatalog').doc(id).get();
        const savedGift = normalizeGiftDoc(id, savedSnap.data());
        await logAudit(
          db,
          admin,
          'gift_save',
          id,
          `Saved gift ${name} (${coins} Coins, ${savedGift.animationType.toUpperCase()}, opacity=${Math.round(savedGift.opacity * 100)}%, volume=${Math.round(savedGift.volume * 100)}%, active=${savedGift.active})`,
        );
        return json({ ok: true, gift: savedGift });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/gifts/delete': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const id = String((ctx.body || {}).id || '').trim();
        if (!id) return error('Gift ID is required.', 400);
        const { db } = await services();
        await db.collection('ppGiftCatalog').doc(id).delete();
        await logAudit(db, admin, 'gift_delete', id, `Deleted gift ${id}`);
        return json({ ok: true, id });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    // ==================== ENTRY EFFECTS STUDIO (VIP / SVIP / CAR / HORSE ANIMATIONS) ====================
    'POST /api/super-admin/entry-effects/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        await ensureDefaultEntryEffectsSeeded(db);
        const snap = await db.collection('ppEntryEffects').limit(200).get();
        const effects = snap.docs
          .map((d: any) => normalizeEntryEffectDoc(d.id, d.data()))
          .sort((a: any, b: any) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
        return json({ effects });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/entry-effects/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as Record<string, any>;
        const name = String(body.name || '').trim().slice(0, 64);
        if (!name) return error('Entry effect name is required.', 400);
        const { db } = await services();
        const existingId = String(body.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        const id =
          existingId ||
          `entry-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}-${randomUUID().slice(0, 4)}`;

        const rawImage = String(body.imageUrl ?? '').trim().slice(0, 500);
        const safeImg = !rawImage || rawImage.startsWith('/') || rawImage.startsWith('https://') ? rawImage : '';
        const rawAnim = String(body.animationUrl ?? '').trim().slice(0, 500);
        const safeAnim = !rawAnim || rawAnim.startsWith('/') || rawAnim.startsWith('https://') ? rawAnim : '';

        const rawCat = String(body.category || 'VIP').trim();
        const category = rawCat === 'SVIP' || rawCat === 'VIP' || rawCat === 'Store' ? rawCat : 'VIP';
        const rawStyle = String(body.bannerStyle || '').trim();
        const bannerStyle =
          rawStyle === 'svip_royal' || rawStyle === 'vip_gold' || rawStyle === 'standard'
            ? rawStyle
            : category === 'SVIP'
              ? 'svip_royal'
              : category === 'VIP'
                ? 'vip_gold'
                : 'standard';

        const animationType = detectEntryAnimationType(safeAnim, body.animationType);
        const now = new Date();
        const payload: Record<string, any> = {
          id,
          name,
          category,
          bannerStyle,
          minVipLevel: Math.max(0, Math.min(16, Math.floor(Number(body.minVipLevel ?? (category === 'Store' ? 0 : 1))))),
          isSvipOnly: Boolean(body.isSvipOnly ?? category === 'SVIP'),
          minLevel: Math.max(0, Math.min(100, Math.floor(Number(body.minLevel ?? 0)))),
          coins: Math.max(0, Math.floor(Number(body.coins ?? 0))),
          opacity: clampEntryOpacity(body.opacity, 0.94),
          volume: clampEntryVolume(body.volume, 0.85),
          durationSec: Math.max(2, Math.min(20, Math.round(Number(body.durationSec || 5.8) * 10) / 10)),
          animationType,
          displayOrder: Math.max(1, Math.floor(Number(body.displayOrder || 20))),
          active: body.active !== false,
          updatedAt: now,
        };
        if (body.imageUrl !== undefined) payload.imageUrl = safeImg;
        if (body.animationUrl !== undefined) payload.animationUrl = safeAnim;
        if (!existingId) payload.createdAt = now;

        await db.collection('ppEntryEffects').doc(id).set(payload, { merge: true });
        const savedSnap = await db.collection('ppEntryEffects').doc(id).get();
        const effect = normalizeEntryEffectDoc(id, savedSnap.data());
        await logAudit(
          db,
          admin,
          'entry_effect_save',
          id,
          `Saved entry effect ${name} (${effect.category}, ${effect.animationType.toUpperCase()}, minVIP=${effect.minVipLevel}, active=${effect.active})`,
        );
        return json({ ok: true, effect });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/entry-effects/delete': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const id = String((ctx.body || {}).id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        if (!id) return error('Entry effect ID is required.', 400);
        const { db } = await services();
        await db.collection('ppEntryEffects').doc(id).delete();
        await logAudit(db, admin, 'entry_effect_delete', id, `Deleted entry effect ${id}`);
        return json({ ok: true, id });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    // ==================== FUNNY SOUND REACTIONS STUDIO (EDITABLE AUDIO) ====================
    'POST /api/super-admin/funny-sounds/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        await ensureDefaultFunnySoundsSeeded(db);
        const snap = await db.collection('ppFunnySounds').limit(150).get();
        const sounds = snap.docs
          .map((d: any) => normalizeFunnySoundDoc(d.id, d.data()))
          .sort((a: any, b: any) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
        return json({ sounds });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/funny-sounds/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as Record<string, any>;
        const name = String(body.name || '').trim().slice(0, 48);
        if (!name) return error('Sound name is required.', 400);
        const { db } = await services();
        const existingId = String(body.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        const id =
          existingId ||
          `sound-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24)}-${randomUUID().slice(0, 4)}`;
        const rawAudio = String(body.audioUrl ?? '').trim().slice(0, 500);
        const safeAudio = !rawAudio || rawAudio.startsWith('/') || rawAudio.startsWith('https://') ? rawAudio : '';
        const rawCat = String(body.category || 'Comedy').trim();
        const category = ['Comedy', 'Applause', 'Drama', 'Vibe'].includes(rawCat) ? rawCat : 'Comedy';
        const now = new Date();
        const payload: Record<string, any> = {
          id,
          name,
          emoji: String(body.emoji || '😂').trim().slice(0, 8) || '😂',
          category,
          synthPreset: String(body.synthPreset || 'laugh').trim().replace(/[^a-z0-9_]/gi, '').slice(0, 32) || 'laugh',
          volume: clampSoundVolume(body.volume, 0.9),
          displayOrder: Math.max(1, Math.floor(Number(body.displayOrder || 20))),
          active: body.active !== false,
          updatedAt: now,
        };
        if (body.audioUrl !== undefined) payload.audioUrl = safeAudio;
        if (!existingId) payload.createdAt = now;

        await db.collection('ppFunnySounds').doc(id).set(payload, { merge: true });
        const savedSnap = await db.collection('ppFunnySounds').doc(id).get();
        const sound = normalizeFunnySoundDoc(id, savedSnap.data());
        await logAudit(
          db,
          admin,
          'funny_sound_save',
          id,
          `Saved funny sound ${sound.emoji} ${sound.name} (${sound.audioUrl ? 'custom audio' : `preset:${sound.synthPreset}`}, active=${sound.active})`,
        );
        return json({ ok: true, sound });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/funny-sounds/delete': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const id = String((ctx.body || {}).id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        if (!id) return error('Funny sound ID is required.', 400);
        const { db } = await services();
        await db.collection('ppFunnySounds').doc(id).delete();
        await logAudit(db, admin, 'funny_sound_delete', id, `Deleted funny sound ${id}`);
        return json({ ok: true, id });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    // ==================== STORIES & MODERATION REPORTS ====================
    'POST /api/super-admin/stories/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const snap = await db.collection('ppStories').orderBy('createdAt', 'desc').limit(150).get().catch(() => ({ docs: [] as any[] }));
        const nowMs = Date.now();
        const stories = snap.docs.map((d: any) => {
          const s = d.data() || {};
          const expiresIso = toIso(s.expiresAt);
          const expiresMs = expiresIso ? Date.parse(expiresIso) : 0;
          return {
            id: d.id,
            ownerUid: String(s.ownerUid || ''),
            ownerName: String(s.ownerName || 'Member'),
            ownerUsername: String(s.ownerUsername || ''),
            ownerPhoto: String(s.ownerPhoto || ''),
            text: String(s.text || ''),
            type: String(s.type || 'text'),
            viewsCount: Number(s.viewsCount || (Array.isArray(s.viewerUids) ? s.viewerUids.length : 0)),
            active: !expiresMs || expiresMs > nowMs,
            createdAt: toIso(s.createdAt),
            expiresAt: expiresIso,
          };
        });
        return json({ stories });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/stories/delete': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const storyId = String((ctx.body || {}).storyId || '').trim();
        if (!storyId) return error('Story ID is required.', 400);
        const { db } = await services();
        await db.collection('ppStories').doc(storyId).delete();
        await logAudit(db, admin, 'story_delete', storyId, `Deleted story ${storyId}`);
        return json({ ok: true, storyId });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/reports/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const statusFilter = String((ctx.body || {}).status || 'all').trim().toLowerCase();
        const { db } = await services();
        const snap = await db.collection('ppReports').limit(200).get().catch(() => ({ docs: [] as any[] }));
        const reports = snap.docs
          .map((d: any) => {
            const r = d.data() || {};
            return {
              id: d.id,
              type: String(r.type || r.targetType || 'content'),
              targetId: String(r.reelId || r.targetUid || r.liveId || r.roomId || r.targetId || ''),
              targetUid: String(r.targetUid || r.ownerUid || ''),
              reelId: String(r.reelId || ''),
              reporterUid: String(r.reporterUid || r.uid || ''),
              reporterName: String(r.reporterName || r.reporterEmail || 'Member'),
              reason: String(r.reason || 'Reported content'),
              details: String(r.details || r.note || ''),
              status: String(r.status || 'open').toLowerCase(),
              resolutionNote: String(r.resolutionNote || ''),
              resolvedBy: String(r.resolvedBy || ''),
              createdAt: toIso(r.createdAt),
              resolvedAt: toIso(r.resolvedAt),
            };
          })
          .filter((r: any) => !statusFilter || statusFilter === 'all' || r.status === statusFilter)
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
        return json({ reports });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/reports/resolve': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          reportId?: string;
          status?: 'resolved' | 'dismissed' | 'open';
          resolutionNote?: string;
          removeReel?: boolean;
        };
        const reportId = String(body.reportId || '').trim();
        if (!reportId) return error('Report ID is required.', 400);
        const nextStatus =
          body.status === 'dismissed' || body.status === 'open' ? body.status : 'resolved';
        const { db } = await services();
        const reportRef = db.collection('ppReports').doc(reportId);
        const reportSnap = await reportRef.get();
        if (!reportSnap.exists) return error('Report not found.', 404);
        const rData = reportSnap.data() || {};
        const now = new Date();
        const note = String(body.resolutionNote || '').trim().slice(0, 240);
        if (body.removeReel && rData.reelId) {
          await db.collection('ppReels').doc(String(rData.reelId)).set(
            { status: 'removed', removedByAdmin: String(admin.email || ''), updatedAt: now },
            { merge: true },
          );
        }
        await reportRef.set(
          {
            status: nextStatus,
            resolutionNote: note,
            resolvedBy: String(admin.email || ''),
            resolvedAt: now,
            updatedAt: now,
          },
          { merge: true },
        );
        await logAudit(
          db,
          admin,
          'report_resolve',
          reportId,
          `Marked report ${reportId} as ${nextStatus}${body.removeReel && rData.reelId ? ` & removed reel ${rData.reelId}` : ''}`,
        );
        return json({ ok: true, reportId, status: nextStatus });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/withdrawals/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { query?: string; status?: string; method?: string };
        const q = String(body.query || '').trim().toLowerCase();
        const statusFilter = String(body.status || 'all').trim().toLowerCase();
        const methodFilter = String(body.method || 'all').trim().toLowerCase();
        const { db } = await services();
        const snap = await db.collection('ppWithdrawRequests').limit(300).get();
        const requests = snap.docs
          .map((d: any) => {
            const x = d.data() || {};
            return {
              id: d.id,
              uid: String(x.uid || ''),
              publicId: String(x.publicId || String(x.uid || '').slice(0, 8).toUpperCase()),
              username: String(x.username || ''),
              displayName: String(x.displayName || 'Member'),
              email: String(x.email || ''),
              diamonds: Math.max(0, Math.floor(Number(x.diamonds || 0))),
              pkrAmount: Math.max(0, Math.floor(Number(x.pkrAmount || 0))),
              withdrawDiamondsPerPkr: Math.max(1, Math.floor(Number(x.withdrawDiamondsPerPkr || 10))),
              method: String(x.method || ''),
              accountTitle: String(x.accountTitle || ''),
              accountNumber: String(x.accountNumber || ''),
              bankName: String(x.bankName || ''),
              kycStatus: String(x.kycStatus || 'none'),
              status: String(x.status || 'pending'),
              refunded: Boolean(x.refunded),
              reason: String(x.reason || x.rejectionReason || ''),
              paymentReference: String(x.paymentReference || ''),
              reviewedBy: String(x.reviewedBy || ''),
              reviewedAt: toIso(x.reviewedAt),
              statusHistory: Array.isArray(x.statusHistory)
                ? x.statusHistory.map((h: any) => ({
                    status: String(h?.status || ''),
                    previousStatus: h?.previousStatus ? String(h.previousStatus) : null,
                    actorEmail: String(h?.actorEmail || h?.adminEmail || ''),
                    note: String(h?.note || h?.reason || ''),
                    paymentReference: String(h?.paymentReference || ''),
                    at: toIso(h?.at || h?.timestamp),
                  }))
                : [],
              createdAt: toIso(x.createdAt),
              updatedAt: toIso(x.updatedAt),
            };
          })
          .filter((r: any) => {
            if (statusFilter && statusFilter !== 'all' && r.status.toLowerCase() !== statusFilter) return false;
            if (methodFilter && methodFilter !== 'all' && r.method.toLowerCase() !== methodFilter) return false;
            if (q) {
              const hay = `${r.id} ${r.uid} ${r.publicId} ${r.username} ${r.displayName} ${r.email} ${r.accountTitle} ${r.accountNumber} ${r.paymentReference}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          })
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
        return json({ requests });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/withdrawals/review': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          requestId?: string;
          status?: string;
          reason?: string;
          paymentReference?: string;
        };
        const requestId = String(body.requestId || '').trim();
        const nextStatusRaw = String(body.status || '').trim().toLowerCase();
        const reason = String(body.reason || '').trim().slice(0, 240);
        const paymentReference = String(body.paymentReference || '').trim().slice(0, 120);
        if (!requestId || !isValidWithdrawStatus(nextStatusRaw) || nextStatusRaw === 'pending') {
          return error('Valid requestId and target status (under_review, approved, processing, paid, rejected, cancelled) are required.', 400);
        }
        if ((nextStatusRaw === 'rejected' || nextStatusRaw === 'cancelled') && !reason) {
          return error(`A reason is required when marking a withdrawal as "${nextStatusRaw}".`, 400);
        }
        const { db } = await services();
        const reqRef = db.collection('ppWithdrawRequests').doc(requestId);
        const now = new Date();
        const outcome = await db.runTransaction(async (tx: any) => {
          const snap = await tx.get(reqRef);
          if (!snap.exists) throw new Error('Withdrawal request not found.');
          const r = snap.data() || {};
          const transition = validateWithdrawTransition(r.status, nextStatusRaw);
          const diamonds = Math.max(0, Math.floor(Number(r.diamonds || 0)));
          const pkrAmount = Math.max(0, Math.floor(Number(r.pkrAmount || 0)));
          const alreadyRefunded = Boolean(r.refunded);
          let refundedNow = false;

          if (transition.shouldRefund && !alreadyRefunded && r.uid && diamonds > 0) {
            const uRef = db.collection('ppUsers').doc(String(r.uid));
            const uSnap = await tx.get(uRef);
            const curD = uSnap.exists ? Math.max(0, Math.floor(Number(uSnap.data()?.earningDiamonds ?? 0))) : 0;
            const nextD = curD + diamonds;
            tx.set(uRef, { earningDiamonds: nextD, updatedAt: now }, { merge: true });
            const txRef = db.collection('ppWalletTransactions').doc();
            tx.set(txRef, {
              transactionId: txRef.id,
              uid: String(r.uid),
              walletType: 'earning',
              type: 'withdraw_reversal',
              amount: diamonds,
              coinDelta: 0,
              diamondDelta: diamonds,
              previousBalance: curD,
              newBalance: nextD,
              relatedId: requestId,
              status: 'completed',
              description: `Withdrawal ${transition.nextStatus} — restored +${diamonds.toLocaleString()} Diamonds (${reason})`,
              note: `Withdrawal ${transition.nextStatus} — refunded +${diamonds.toLocaleString()} Diamonds`,
              createdAt: now,
            });
            refundedNow = true;
          }

          if (transition.nextStatus === 'paid' && r.uid) {
            const paidLogRef = db.collection('ppWalletTransactions').doc();
            const uSnap = await tx.get(db.collection('ppUsers').doc(String(r.uid)));
            const curD = uSnap.exists ? Math.max(0, Math.floor(Number(uSnap.data()?.earningDiamonds ?? 0))) : 0;
            tx.set(paidLogRef, {
              transactionId: paidLogRef.id,
              uid: String(r.uid),
              walletType: 'earning',
              type: 'withdraw_paid',
              amount: diamonds,
              coinDelta: 0,
              diamondDelta: 0,
              previousBalance: curD,
              newBalance: curD,
              pkrAmount,
              method: String(r.method || ''),
              paymentReference,
              relatedId: requestId,
              status: 'paid',
              description: `Withdrawal marked PAID: Rs. ${pkrAmount.toLocaleString()} via ${String(r.method || 'Payout')}${paymentReference ? ` (Ref: ${paymentReference})` : ''}`,
              note: `Withdrawal PAID: Rs. ${pkrAmount.toLocaleString()}`,
              createdAt: now,
            });
          }

          const history = Array.isArray(r.statusHistory) ? [...r.statusHistory] : [];
          history.push({
            status: transition.nextStatus,
            previousStatus: transition.prevStatus,
            adminId: String(admin.uid || ''),
            actorEmail: String(admin.email || ''),
            withdrawalId: requestId,
            reason,
            paymentReference,
            note: reason || (paymentReference ? `Payment Ref: ${paymentReference}` : `Status updated to ${transition.nextStatus}`),
            at: now,
          });

          tx.set(
            reqRef,
            {
              status: transition.nextStatus,
              refunded: alreadyRefunded || refundedNow,
              reason: reason || String(r.reason || ''),
              paymentReference: paymentReference || String(r.paymentReference || ''),
              reviewedBy: String(admin.email || ''),
              reviewedAt: now,
              statusHistory: history,
              updatedAt: now,
            },
            { merge: true },
          );

          if (r.uid) {
            const notifMessages: Record<string, string> = {
              under_review: `Your withdrawal request (${diamonds.toLocaleString()} Diamonds / Rs. ${pkrAmount.toLocaleString()}) is now under review.`,
              approved: `Your withdrawal request (${diamonds.toLocaleString()} Diamonds / Rs. ${pkrAmount.toLocaleString()}) has been approved.`,
              processing: `Your withdrawal request (Rs. ${pkrAmount.toLocaleString()} via ${String(r.method || '')}) is currently processing.`,
              paid: `Your withdrawal of Rs. ${pkrAmount.toLocaleString()} via ${String(r.method || '')} has been marked PAID${paymentReference ? ` (Ref: ${paymentReference})` : ''}.`,
              rejected: `Your withdrawal request was rejected (${reason}). ${diamonds.toLocaleString()} Diamonds have been restored to your Earning Wallet.`,
              cancelled: `Your withdrawal request was cancelled (${reason}). ${diamonds.toLocaleString()} Diamonds have been restored to your Earning Wallet.`,
            };
            tx.set(db.collection('ppUserNotifications').doc(), {
              uid: String(r.uid),
              type: `withdrawal_${transition.nextStatus}`,
              title: `Withdrawal ${transition.nextStatus.replace(/_/g, ' ').toUpperCase()}`,
              message: notifMessages[transition.nextStatus] || `Withdrawal status updated to ${transition.nextStatus}.`,
              relatedId: requestId,
              read: false,
              createdAt: now,
            });
          }

          return {
            prevStatus: transition.prevStatus,
            nextStatus: transition.nextStatus,
            refundedNow,
            notifyUid: String(r.uid || ''),
            notifyTitle: `Withdrawal ${transition.nextStatus.replace(/_/g, ' ').toUpperCase()}`,
            notifyBody:
              transition.nextStatus === 'paid'
                ? `Your withdrawal of Rs. ${pkrAmount.toLocaleString()} via ${String(r.method || '')} has been marked PAID${paymentReference ? ` (Ref: ${paymentReference})` : ''}.`
                : `Your withdrawal request (${diamonds.toLocaleString()} Diamonds / Rs. ${pkrAmount.toLocaleString()}) is now ${transition.nextStatus.replace(/_/g, ' ')}.`,
          };
        });

        if (outcome.notifyUid) {
          void dispatchNotification(db, {
            uid: outcome.notifyUid,
            category: 'walletAndLevel',
            type: 'Coin Load',
            title: outcome.notifyTitle,
            body: outcome.notifyBody,
            actionType: 'wallet',
            relatedId: requestId,
          });
        }

        await logAudit(
          db,
          admin,
          `withdraw_${outcome.nextStatus}`,
          requestId,
          `Withdrawal ${requestId}: ${outcome.prevStatus} → ${outcome.nextStatus}${reason ? ` | reason: ${reason}` : ''}${paymentReference ? ` | ref: ${paymentReference}` : ''}`,
        );
        return json({ ok: true, requestId, ...outcome, status: outcome.nextStatus });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/finance/report': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          period?: 'today' | 'yesterday' | '7d' | '30d' | 'all' | 'custom';
          startDate?: string;
          endDate?: string;
          userId?: string;
          transactionId?: string;
        };
        const period = String(body.period || '30d').trim().toLowerCase();
        const userFilter = String(body.userId || '').trim().toLowerCase();
        const txFilter = String(body.transactionId || '').trim().toLowerCase();

        const now = new Date();
        let startMs = 0;
        let endMs = Number.MAX_SAFE_INTEGER;

        const startOfUtcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
        if (period === 'today') {
          startMs = startOfUtcDay(now);
        } else if (period === 'yesterday') {
          const todayStart = startOfUtcDay(now);
          startMs = todayStart - 86_400_000;
          endMs = todayStart - 1;
        } else if (period === '7d') {
          startMs = Date.now() - 7 * 86_400_000;
        } else if (period === '30d') {
          startMs = Date.now() - 30 * 86_400_000;
        } else if (period === 'custom') {
          if (body.startDate) {
            const parsedStart = Date.parse(body.startDate);
            if (Number.isFinite(parsedStart)) startMs = parsedStart;
          }
          if (body.endDate) {
            const parsedEnd = Date.parse(body.endDate);
            if (Number.isFinite(parsedEnd)) {
              // Include full end day if YYYY-MM-DD provided
              endMs = body.endDate.length <= 10 ? parsedEnd + 86_400_000 - 1 : parsedEnd;
            }
          }
        }

        const { db } = await services();
        const [giftLedgerSnap, walletTxSnap, withdrawSnap] = await Promise.all([
          db.collection('ppAppGiftLedger').limit(2000).get(),
          db.collection('ppWalletTransactions').limit(2000).get(),
          db.collection('ppWithdrawRequests').limit(1000).get(),
        ]);

        const inRange = (iso: string | null) => {
          if (!iso) return period === 'all';
          const ms = Date.parse(iso);
          if (!Number.isFinite(ms)) return false;
          return ms >= startMs && ms <= endMs;
        };

        let totalCoinsSpentOnGifts = 0;
        let totalDiamondsCredited = 0;
        let totalPlatformCommissionCoins = 0;
        let totalGiftTransactions = 0;
        let comboGiftTransactions = 0;
        let multiRecipientTransactions = 0;

        const giftRecords: any[] = [];
        for (const d of giftLedgerSnap.docs) {
          const x = d.data() || {};
          const createdAt = toIso(x.createdAt);
          if (!inRange(createdAt)) continue;
          const txId = String(x.transactionId || d.id);
          const senderUid = String(x.senderUid || '');
          const recipientUids: string[] = Array.isArray(x.recipientUids)
            ? x.recipientUids.map(String)
            : x.recipientUid
            ? [String(x.recipientUid)]
            : [];

          if (txFilter && !txId.toLowerCase().includes(txFilter) && !d.id.toLowerCase().includes(txFilter)) continue;
          if (userFilter) {
            const matchesUser =
              senderUid.toLowerCase().includes(userFilter) ||
              String(x.senderName || '').toLowerCase().includes(userFilter) ||
              recipientUids.some((u) => u.toLowerCase().includes(userFilter));
            if (!matchesUser) continue;
          }

          // Sum exact recorded values from DB — never recalculate historical commission!
          const coins = Math.max(0, Math.floor(Number(x.totalCoins ?? x.coins ?? 0)));
          const recipientDiamonds = Math.max(0, Math.floor(Number(x.recipientDiamonds ?? x.hostDiamonds ?? 0)));
          const platformCommission = Math.max(0, Math.floor(Number(x.platformCommission ?? x.appCoins ?? 0)));
          const comboQuantity = Math.max(1, Math.floor(Number(x.comboQuantity || 1)));
          const recipientCount = Math.max(1, Math.floor(Number(x.recipientCount || recipientUids.length || 1)));

          totalCoinsSpentOnGifts += coins;
          totalDiamondsCredited += recipientDiamonds;
          totalPlatformCommissionCoins += platformCommission;
          totalGiftTransactions += 1;
          if (x.isCombo || comboQuantity > 1) comboGiftTransactions += 1;
          if (x.isMultiRecipient || recipientCount > 1) multiRecipientTransactions += 1;

          giftRecords.push({
            id: d.id,
            transactionId: txId,
            roomType: String(x.roomType || (x.liveId ? 'live' : 'party')),
            senderUid,
            senderName: String(x.senderName || senderUid.slice(0, 8)),
            recipientCount,
            comboQuantity,
            giftName: String(x.giftName || x.giftId || 'Gift'),
            totalCoins: coins,
            recipientDiamonds,
            platformCommission,
            createdAt,
          });
        }
        giftRecords.sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

        let totalDiamondsExchangedToCoins = 0;
        let totalExchangeTransactions = 0;
        for (const d of walletTxSnap.docs) {
          const x = d.data() || {};
          const type = String(x.type || '');
          if (type !== 'diamond_exchange_out' && type !== 'diamond_to_coin') continue;
          const createdAt = toIso(x.createdAt);
          if (!inRange(createdAt)) continue;
          const uid = String(x.uid || '');
          const txId = String(x.transactionId || x.relatedId || d.id);
          if (txFilter && !txId.toLowerCase().includes(txFilter) && !d.id.toLowerCase().includes(txFilter)) continue;
          if (userFilter && !uid.toLowerCase().includes(userFilter)) continue;
          const exchanged = Math.max(0, Math.floor(Math.abs(Number(x.diamondDelta ?? x.amount ?? 0))));
          totalDiamondsExchangedToCoins += exchanged;
          totalExchangeTransactions += 1;
        }

        let totalDiamondsWithdrawnPending = 0;
        let totalDiamondsWithdrawnPaid = 0;
        let totalDiamondsWithdrawnRejected = 0;
        let totalWithdrawPkrPaid = 0;
        let totalWithdrawPkrPending = 0;
        let totalWithdrawRequests = 0;

        for (const d of withdrawSnap.docs) {
          const x = d.data() || {};
          const createdAt = toIso(x.createdAt);
          if (!inRange(createdAt)) continue;
          const uid = String(x.uid || '');
          const publicId = String(x.publicId || '');
          if (txFilter && !d.id.toLowerCase().includes(txFilter)) continue;
          if (userFilter) {
            const hay = `${uid} ${publicId} ${String(x.displayName || '')} ${String(x.email || '')}`.toLowerCase();
            if (!hay.includes(userFilter)) continue;
          }
          const diamonds = Math.max(0, Math.floor(Number(x.diamonds || 0)));
          const pkr = Math.max(0, Math.floor(Number(x.pkrAmount || 0)));
          const status = String(x.status || 'pending').toLowerCase();
          totalWithdrawRequests += 1;
          if (status === 'paid') {
            totalDiamondsWithdrawnPaid += diamonds;
            totalWithdrawPkrPaid += pkr;
          } else if (status === 'rejected' || status === 'cancelled') {
            totalDiamondsWithdrawnRejected += diamonds;
          } else {
            totalDiamondsWithdrawnPending += diamonds;
            totalWithdrawPkrPending += pkr;
          }
        }

        return json({
          period,
          filters: { userId: userFilter, transactionId: txFilter, startDate: body.startDate || null, endDate: body.endDate || null },
          summary: {
            totalCoinsSpentOnGifts,
            totalDiamondsCredited,
            totalPlatformCommissionCoins,
            totalGiftTransactions,
            comboGiftTransactions,
            multiRecipientTransactions,
            totalDiamondsExchangedToCoins,
            totalExchangeTransactions,
            totalDiamondsWithdrawnPending,
            totalDiamondsWithdrawnPaid,
            totalDiamondsWithdrawnRejected,
            totalWithdrawPkrPaid,
            totalWithdrawPkrPending,
            totalWithdrawRequests,
          },
          recentGiftTransactions: giftRecords.slice(0, 60),
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/config/get': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const svc = await services();
        const { db } = svc;
        const [settingsSnap, apisSnap, aboutSnap] = await Promise.all([
          db.collection('ppAdminConfig').doc('appSettings').get(),
          db.collection('ppAdminConfig').doc('apisConfig').get(),
          db.collection('ppAdminConfig').doc('aboutApp').get(),
        ]);

        const maskId = (val: string) => {
          const s = val.trim();
          if (!s) return 'Not configured';
          if (s.length <= 8) return `${s.slice(0, 3)}***`;
          return `${s.slice(0, 6)}••••${s.slice(-4)}`;
        };

        return json({
          appSettings: { ...DEFAULT_APP_SETTINGS, ...(settingsSnap.exists ? settingsSnap.data() || {} : {}) },
          apisConfig: { ...DEFAULT_APIS_CONFIG, ...(apisSnap.exists ? apisSnap.data() || {} : {}) },
          aboutApp: { ...DEFAULT_ABOUT_APP, ...(aboutSnap.exists ? aboutSnap.data() || {} : {}) },
          systemApis: {
            firebaseProject: svc.projectId || 'Connected',
            firestoreDatabase: svc.databaseId || databaseId,
            firestoreMode: svc.isFallback ? 'Local Fallback' : 'Cloud Firestore Live',
            agoraConfigured: Boolean(process.env.AGORA_APP_ID && process.env.AGORA_APP_CERTIFICATE),
            agoraAppIdMasked: maskId(String(process.env.AGORA_APP_ID || '')),
            r2Configured: Boolean((process.env.CLOUDFLARE_R2_ACCOUNT_ID || process.env.R2_ACCOUNT_ID) && (process.env.CLOUDFLARE_R2_BUCKET_NAME || process.env.R2_BUCKET_NAME)),
            r2Bucket: (process.env.CLOUDFLARE_R2_BUCKET_NAME || process.env.R2_BUCKET_NAME) ? maskId(String(process.env.CLOUDFLARE_R2_BUCKET_NAME || process.env.R2_BUCKET_NAME)) : 'Not configured',
            uptimeSeconds: Math.round(process.uptime()),
            nodeVersion: process.version,
          },
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/config/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { section?: 'appSettings' | 'apisConfig' | 'aboutApp'; data?: Record<string, any> };
        const section = String(body.section || '').trim();
        if (!['appSettings', 'apisConfig', 'aboutApp'].includes(section)) {
          return error('Valid config section is required.', 400);
        }
        const raw = body.data || {};
        const { db } = await services();
        const now = new Date();
        let sanitized: Record<string, any> = {};

        if (section === 'appSettings') {
          const rawWhatsapp = String(raw.whatsappChannelUrl || '').trim().slice(0, 320);
          if (rawWhatsapp && !/^https:\/\//i.test(rawWhatsapp)) {
            return error('Official WhatsApp Channel URL must start with https://', 400);
          }
          sanitized = {
            appName: String(raw.appName || 'Pardais Party').trim().slice(0, 60),
            maintenanceMode: Boolean(raw.maintenanceMode),
            maintenanceMessage: String(raw.maintenanceMessage || '').trim().slice(0, 240),
            liveEnabled: raw.liveEnabled !== false,
            partyEnabled: raw.partyEnabled !== false,
            reelsEnabled: raw.reelsEnabled !== false,
            storiesEnabled: raw.storiesEnabled !== false,
            dailyCheckinEnabled: raw.dailyCheckinEnabled !== false,
            vipEntryBannersEnabled: raw.vipEntryBannersEnabled !== false,
            entryAnimationsEnabled: raw.entryAnimationsEnabled !== false,
            profileFlagsEnabled: raw.profileFlagsEnabled !== false,
            customCoinsEnabled: raw.customCoinsEnabled !== false,
            minCustomCoins: Math.max(100, Math.min(1000000, Math.floor(Number(raw.minCustomCoins ?? 1000)))),
            maxCustomCoins: Math.max(1000, Math.min(100000000, Math.floor(Number(raw.maxCustomCoins ?? 5000000)))),
            pkRankingsEnabled: raw.pkRankingsEnabled !== false,
            agencyRankingsEnabled: raw.agencyRankingsEnabled !== false,
            defaultLanguage: normalizeLanguageCode(raw.defaultLanguage || 'en'),
            defaultCountryCode: normalizeCountryCode(raw.defaultCountryCode || 'PK'),
            shareEarnRewardDiamonds: Math.max(0, Math.min(100000, Math.floor(Number(raw.shareEarnRewardDiamonds ?? 500)))),
            minWithdrawDiamonds: Math.max(100, Math.min(100000000, Math.floor(Number(raw.minWithdrawDiamonds ?? 10000)))),
            withdrawDiamondsPerPkr: Math.max(1, Math.min(1000000, Math.floor(Number(raw.withdrawDiamondsPerPkr ?? 10)))),
            withdrawEnabled: raw.withdrawEnabled !== false,
            coinRateLabel: String(raw.coinRateLabel || '100,000 Coins = PKR 10,000').trim().slice(0, 80),
            announcementBanner: String(raw.announcementBanner || '').trim().slice(0, 200),
            whatsappChannelUrl: rawWhatsapp,
            whatsappChannelEnabled: Boolean(raw.whatsappChannelEnabled) && Boolean(rawWhatsapp),
          };
        } else if (section === 'apisConfig') {
          const safeUrl = (v: any) => {
            const s = String(v || '').trim().slice(0, 300);
            return !s || /^https:\/\//i.test(s) ? s : '';
          };
          sanitized = {
            agoraEnabled: raw.agoraEnabled !== false,
            r2MediaEnabled: raw.r2MediaEnabled !== false,
            pwaEnabled: raw.pwaEnabled !== false,
            pushNotificationsEnabled: raw.pushNotificationsEnabled !== false,
            officialWebsite: safeUrl(raw.officialWebsite),
            cdnBaseUrl: safeUrl(raw.cdnBaseUrl),
            webhookUrl: safeUrl(raw.webhookUrl),
          };
        } else {
          const safeUrl = (v: any) => {
            const s = String(v || '').trim().slice(0, 300);
            return !s || /^https:\/\//i.test(s) ? s : '';
          };
          sanitized = {
            version: String(raw.version || '1.5.0').trim().slice(0, 30),
            tagline: String(raw.tagline || 'LIVE · CONNECT · CELEBRATE').trim().slice(0, 80),
            description: String(raw.description || '').trim().slice(0, 600),
            supportEmail: String(raw.supportEmail || '').trim().slice(0, 120),
            supportWhatsapp: String(raw.supportWhatsapp || '').trim().slice(0, 40),
            termsUrl: safeUrl(raw.termsUrl),
            privacyUrl: safeUrl(raw.privacyUrl),
            copyright: String(raw.copyright || '').trim().slice(0, 120),
          };
        }

        await db.collection('ppAdminConfig').doc(section).set(
          { key: section, ...sanitized, updatedBy: String(admin.email || ''), updatedAt: now },
          { merge: true },
        );
        await logAudit(db, admin, `config_save_${section}`, section, `Updated ${section}`);
        return json({ ok: true, section, data: sanitized });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    // ==================== LEVEL PROGRESSION CONFIG ====================
    'POST /api/super-admin/levels/get': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const config = await getLevelConfig(db);
        return json(config);
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/levels/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { levels?: any[]; resetToOfficial?: boolean; eligibilityRules?: any };
        const validated = body.resetToOfficial
          ? ({ ok: true as const, rows: DEFAULT_LEVEL_ROWS })
          : validateAndSanitizeLevelRows(body.levels || []);
        if (!validated.ok) return error(validated.error, 400);
        const { db } = await services();
        const ref = db.collection('ppAdminConfig').doc('levelConfig');
        const snap = await ref.get();
        const prevData = snap.exists ? snap.data() || {} : {};
        const prevVersion = Number(prevData.version || 1);
        const eligibilityRules = body.resetToOfficial
          ? { ...DEFAULT_ELIGIBILITY_RULES }
          : body.eligibilityRules !== undefined
            ? sanitizeEligibilityRules(body.eligibilityRules)
            : sanitizeEligibilityRules(prevData.eligibilityRules);
        const bands = buildLevelBands(validated.rows);
        const milestones = buildMilestoneCheckpoints(validated.rows);
        const maxRow = validated.rows[100] || DEFAULT_LEVEL_ROWS[100];
        const now = new Date();
        const payload = {
          key: 'levelConfig',
          schemaVersion: LEVEL_SCHEMA_VERSION,
          maxLevel: MAX_LEVEL,
          coinsPerPkr: 10,
          pkrPerCoin: PKR_PER_COIN,
          pkrPer100kCoins: 10000,
          level100TotalCoins: maxRow.cumulativeCoins,
          level100PkrValue: maxRow.pkrValue,
          version: prevVersion + 1,
          eligibilityRules,
          bands,
          milestones,
          levels: validated.rows,
          updatedBy: String(admin.email || ''),
          updatedAt: now,
        };
        await ref.set(payload, { merge: true });
        await logAudit(
          db,
          admin,
          'levels_config_save',
          'levelConfig',
          `${body.resetToOfficial ? 'Reset to official' : 'Updated'} 0–100 level progression table (v${prevVersion + 1})`,
        );
        return json({ ok: true, ...payload, updatedAt: now.toISOString() });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    // ==================== PERSISTENT ADS MANAGEMENT (NON-DESTRUCTIVE) ====================
    'POST /api/super-admin/ads/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const snap = await db.collection('ppAds').get();
        const ads = snap.docs
          .map((d: any) => {
            const a = d.data() || {};
            const impressions = Math.max(0, Number(a.impressions || 0));
            const clicks = Math.max(0, Number(a.clicks || 0));
            return {
              id: d.id,
              title: String(a.title || 'Sponsored Campaign'),
              subtitle: String(a.subtitle || ''),
              mediaUrl: String(a.mediaUrl || ''),
              targetUrl: String(a.targetUrl || ''),
              placement: String(a.placement || 'home_banner'),
              active: a.active !== false,
              priority: Number(a.priority || 10),
              startAt: toIso(a.startAt),
              expiresAt: toIso(a.expiresAt),
              impressions,
              clicks,
              ctr: impressions > 0 ? Math.round((clicks / impressions) * 10000) / 100 : 0,
              createdAt: toIso(a.createdAt),
              updatedAt: toIso(a.updatedAt),
            };
          })
          .sort((a: any, b: any) => a.priority - b.priority || Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
        return json({ ads });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/ads/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          id?: string;
          title?: string;
          subtitle?: string;
          mediaUrl?: string;
          targetUrl?: string;
          placement?: string;
          active?: boolean;
          priority?: number;
          startAt?: string | null;
          expiresAt?: string | null;
        };
        const title = String(body.title || '').trim().slice(0, 100);
        if (!title) return error('Ad title is required.', 400);
        const targetUrl = String(body.targetUrl || '').trim().slice(0, 400);
        if (targetUrl && !/^https:\/\//i.test(targetUrl)) {
          return error('Ad target link must start with https://', 400);
        }
        const mediaUrl = String(body.mediaUrl || '').trim().slice(0, 500);
        if (mediaUrl && !/^https:\/\//i.test(mediaUrl) && !mediaUrl.startsWith('/')) {
          return error('Ad media URL must be an https:// URL or local asset path.', 400);
        }
        const allowedPlacements = new Set(['home_banner', 'rooms_top', 'reels_card', 'wallet_banner', 'popup']);
        const placement = allowedPlacements.has(String(body.placement || '')) ? String(body.placement) : 'home_banner';

        const { db } = await services();
        const id = String(body.id || '').trim() || `ad-${randomUUID().slice(0, 8)}`;
        const ref = db.collection('ppAds').doc(id);
        const existingSnap = await ref.get();
        const existing = existingSnap.exists ? existingSnap.data() || {} : null;
        const now = new Date();

        // Non-destructive merge: NEVER reset existing impressions, clicks, or createdAt!
        const payload: Record<string, any> = {
          id,
          title,
          subtitle: String(body.subtitle || '').trim().slice(0, 200),
          mediaUrl,
          targetUrl,
          placement,
          active: body.active !== false,
          priority: Math.max(1, Math.min(999, Math.floor(Number(body.priority || 10)))),
          startAt: body.startAt ? new Date(body.startAt) : null,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          impressions: existing ? Math.max(0, Number(existing.impressions || 0)) : 0,
          clicks: existing ? Math.max(0, Number(existing.clicks || 0)) : 0,
          createdAt: existing?.createdAt || now,
          updatedBy: String(admin.email || ''),
          updatedAt: now,
        };

        await ref.set(payload, { merge: true });
        await logAudit(db, admin, existing ? 'ad_update' : 'ad_create', id, `${existing ? 'Updated' : 'Created'} ad "${title}" (${placement})`);
        return json({ ok: true, ad: { ...payload, startAt: toIso(payload.startAt), expiresAt: toIso(payload.expiresAt) } });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/ads/delete': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const id = String((ctx.body || {}).id || '').trim();
        if (!id) return error('Ad ID is required.', 400);
        const { db } = await services();
        await db.collection('ppAds').doc(id).delete();
        await logAudit(db, admin, 'ad_delete', id, `Deleted ad ${id}`);
        return json({ ok: true, id });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'GET /api/ads/active': [async (ctx) => {
      try {
        const placement = String(ctx.query?.placement || '').trim();
        const { db } = await services();
        const snap = await db.collection('ppAds').where('active', '==', true).limit(50).get();
        const nowMs = Date.now();
        const ads = snap.docs
          .map((d: any) => {
            const a = d.data() || {};
            return {
              id: d.id,
              title: String(a.title || ''),
              subtitle: String(a.subtitle || ''),
              mediaUrl: String(a.mediaUrl || ''),
              targetUrl: String(a.targetUrl || ''),
              placement: String(a.placement || 'home_banner'),
              priority: Number(a.priority || 10),
              startAt: toIso(a.startAt),
              expiresAt: toIso(a.expiresAt),
            };
          })
          .filter((a: any) => {
            if (placement && a.placement !== placement) return false;
            if (a.startAt && Date.parse(a.startAt) > nowMs) return false;
            if (a.expiresAt && Date.parse(a.expiresAt) < nowMs) return false;
            return true;
          })
          .sort((a: any, b: any) => a.priority - b.priority);
        return json({ ads });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not load active ads.', 500);
      }
    }],

    'POST /api/ads/track': [async (ctx) => {
      try {
        const body = (ctx.body || {}) as { adId?: string; event?: 'impression' | 'click' };
        const adId = String(body.adId || '').trim();
        const event = body.event === 'click' ? 'click' : 'impression';
        if (!adId || !/^[a-zA-Z0-9_-]{2,80}$/.test(adId)) return error('Valid adId is required.', 400);
        const { db } = await services();
        const ref = db.collection('ppAds').doc(adId);
        await db.runTransaction(async (tx: any) => {
          const snap = await tx.get(ref);
          if (!snap.exists) return;
          const cur = snap.data() || {};
          if (event === 'click') {
            tx.set(ref, { clicks: Math.max(0, Number(cur.clicks || 0)) + 1 }, { merge: true });
          } else {
            tx.set(ref, { impressions: Math.max(0, Number(cur.impressions || 0)) + 1 }, { merge: true });
          }
        });
        return json({ tracked: true, adId, event });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not track ad event.', 400);
      }
    }],

    'POST /api/super-admin/pk/overview': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const [matchesSnap, boosterEventsSnap, statsSnap, pkConfig] = await Promise.all([
          db.collection('ppPkMatches').limit(120).get().catch(() => ({ docs: [] as any[] })),
          db.collection('ppPkBoosterEvents').limit(150).get().catch(() => ({ docs: [] as any[] })),
          db.collection('ppPkStats').limit(80).get().catch(() => ({ docs: [] as any[] })),
          getPkConfig(db),
        ]);

        const matches = (matchesSnap.docs || [])
          .map((d: any) => {
            const m = d.data() || {};
            const createdAtMs = Number(m.createdAtMs || m.createdAt?.toMillis?.() || 0);
            return {
              id: d.id,
              matchId: String(m.matchId || d.id),
              sessionId: String(m.sessionId || ''),
              status: String(m.status || 'pk_active'),
              leftUid: String(m.leftUid || ''),
              rightUid: String(m.rightUid || ''),
              leftHostName: String(m.leftHost?.displayName || 'Host A'),
              rightHostName: String(m.rightHost?.displayName || 'Host B'),
              leftScore: Number(m.leftScore || 0),
              rightScore: Number(m.rightScore || 0),
              leftGiftCoins: Number(m.leftGiftCoins || 0),
              rightGiftCoins: Number(m.rightGiftCoins || 0),
              leftDoubleTapEvents: Number(m.leftDoubleTapEvents || 0),
              rightDoubleTapEvents: Number(m.rightDoubleTapEvents || 0),
              leftDoubleTapScore: Number(m.leftDoubleTapScore || 0),
              rightDoubleTapScore: Number(m.rightDoubleTapScore || 0),
              leftFloatingHearts: Number(m.leftFloatingHearts || 0),
              rightFloatingHearts: Number(m.rightFloatingHearts || 0),
              leftBonus3xScore: Number(m.leftBonus3xScore || 0),
              rightBonus3xScore: Number(m.rightBonus3xScore || 0),
              winnerSide: m.winnerSide || null,
              hostWinBoosterAwarded: Boolean(m.hostWinBoosterAwarded),
              cancelReason: String(m.cancelReason || ''),
              createdAt: toIso(m.createdAt),
              createdAtMs,
            };
          })
          .sort((a: any, b: any) => b.createdAtMs - a.createdAtMs);

        const boosterEvents = (boosterEventsSnap.docs || [])
          .map((d: any) => {
            const e = d.data() || {};
            return {
              id: d.id,
              uid: String(e.uid || ''),
              displayName: String(e.displayName || 'Member'),
              boosterType: String(e.boosterType || ''),
              action: String(e.action || ''),
              matchId: String(e.matchId || ''),
              targetSide: String(e.targetSide || ''),
              targetHostName: String(e.targetHostName || ''),
              winningBaseGiftCoins: Number(e.winningBaseGiftCoins || 0),
              cumulativeActualCoins: Number(e.cumulativeActualCoins || 0),
              durationSec: Number(e.durationSec || 30),
              createdAt: toIso(e.createdAt),
              createdAtMs: Number(e.createdAtMs || e.createdAt?.toMillis?.() || 0),
            };
          })
          .sort((a: any, b: any) => b.createdAtMs - a.createdAtMs);

        const winningStreaks = (statsSnap.docs || [])
          .map((d: any) => {
            const s = d.data() || {};
            return {
              uid: String(s.uid || d.id),
              displayName: String(s.displayName || 'Host'),
              photoURL: String(s.photoURL || ''),
              currentStreak: Number(s.currentStreak || 0),
              highestStreak: Number(s.highestStreak || 0),
              totalWins: Number(s.totalWins || 0),
              totalLosses: Number(s.totalLosses || 0),
              totalDraws: Number(s.totalDraws || 0),
              totalMatches: Number(s.totalMatches || 0),
              lastOutcome: String(s.lastOutcome || ''),
              updatedAt: toIso(s.updatedAt),
            };
          })
          .sort((a: any, b: any) => (b.currentStreak - a.currentStreak) || (b.highestStreak - a.highestStreak) || (b.totalWins - a.totalWins));

        let activeMatchesCount = 0;
        let completedMatchesCount = 0;
        let cancelledMatchesCount = 0;
        let totalPkGiftCoins = 0;
        let totalDoubleTapScore = 0;
        let totalDoubleTapEvents = 0;
        let total3xBonusScore = 0;

        for (const m of matches) {
          if (m.status === 'pk_active') activeMatchesCount += 1;
          else if (m.status === 'pk_ended') completedMatchesCount += 1;
          else if (m.status === 'cancelled') cancelledMatchesCount += 1;
          totalPkGiftCoins += m.leftGiftCoins + m.rightGiftCoins;
          totalDoubleTapScore += m.leftDoubleTapScore + m.rightDoubleTapScore;
          totalDoubleTapEvents += m.leftDoubleTapEvents + m.rightDoubleTapEvents;
          total3xBonusScore += m.leftBonus3xScore + m.rightBonus3xScore;
        }

        const hostWinBoosterRecords = boosterEvents.filter((e: any) => e.boosterType === 'host_win' && e.action === 'earned');
        const gifterMilestoneRecords = boosterEvents.filter((e: any) => e.boosterType === 'gifter_milestone' && e.action === 'earned');
        const boosterActivations = boosterEvents.filter((e: any) => e.action === 'activated');

        return json({
          kpis: {
            activeMatchesCount,
            completedMatchesCount,
            cancelledMatchesCount,
            totalPkGiftCoins,
            totalDoubleTapScore,
            totalDoubleTapEvents,
            total3xBonusScore,
            boostersIssued: hostWinBoosterRecords.length + gifterMilestoneRecords.length,
            boostersActivated: boosterActivations.length,
          },
          matches: matches.slice(0, 60),
          hostWinBoosterRecords: hostWinBoosterRecords.slice(0, 40),
          gifterMilestoneRecords: gifterMilestoneRecords.slice(0, 40),
          boosterActivations: boosterActivations.slice(0, 40),
          winningStreaks: winningStreaks.slice(0, 40),
          pkConfig,
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/pk/config/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as Record<string, unknown>;
        const sanitized = normalizePkConfig({ ...body, doubleTapConfigVersion: 2 });
        const { db } = await services();
        const now = new Date();
        await db.collection('ppAdminConfig').doc('pkConfig').set({
          ...sanitized,
          doubleTapConfigVersion: 2,
          key: 'pkConfig',
          updatedBy: admin.email,
          updatedAt: now,
        }, { merge: true });
        await logAudit(
          db,
          admin,
          'pk_config_save',
          'pkConfig',
          `Updated PK rules: duration=${sanitized.matchDurationSec}s, auto3xStart=${sanitized.auto3xStartElapsedSec}s, auto3xDur=${sanitized.auto3xDurationSec}s, boosterDur=${sanitized.boosterDurationSec}s, hostWin>${sanitized.hostWinBoosterThresholdCoins}, gifterMilestone>=${sanitized.gifterMilestoneCoins}`
        );
        return json({ ok: true, pkConfig: sanitized });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    // ==================== COIN PACKAGES & MULTI-PROVIDER PAYMENTS STUDIO ====================
    'POST /api/super-admin/coin-packages/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const packages = await getCoinPackagesCatalog(db, { includeInactive: true, forceRefresh: true });
        return json({
          packages,
          googlePlay: getGooglePlayBillingConfigStatus(),
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/coin-packages/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as Record<string, any>;
        const { db } = await services();
        const saved = await saveCoinPackageConfig(
          db,
          {
            productId: String(body.productId || ''),
            googlePlayProductId: body.googlePlayProductId !== undefined ? String(body.googlePlayProductId) : undefined,
            name: body.name !== undefined ? String(body.name) : undefined,
            coins: Number(body.coins),
            pricePkr: Number(body.pricePkr),
            popular: body.popular !== undefined ? Boolean(body.popular) : undefined,
            badgeText: body.badgeText !== undefined ? String(body.badgeText) : undefined,
            active: body.active !== undefined ? Boolean(body.active) : undefined,
            playStoreEnabled: body.playStoreEnabled !== undefined ? Boolean(body.playStoreEnabled) : undefined,
            websiteEnabled: body.websiteEnabled !== undefined ? Boolean(body.websiteEnabled) : undefined,
            displayOrder: body.displayOrder !== undefined ? Number(body.displayOrder) : undefined,
          },
          admin.email,
        );
        await logAudit(
          db,
          admin,
          'coin_package_save',
          saved.productId,
          `Updated coin package ${saved.productId}: ${saved.coins.toLocaleString()} Coins = Rs. ${saved.pricePkr.toLocaleString()} (active=${saved.active}, popular=${saved.popular}, play=${saved.playStoreEnabled})`,
        );
        return json({ ok: true, pkg: saved });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/coin-packages/reset': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const { db } = await services();
        const packages = await resetDefaultCoinPackages(db, admin.email);
        await logAudit(
          db,
          admin,
          'coin_packages_reset',
          'ppCoinPackages',
          'Reset all 11 official coin packages to default PKR pricing (10 Coins = Rs. 1)',
        );
        return json({ ok: true, packages });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/payments/overview': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { provider?: string; status?: string; query?: string; limit?: number };
        const providerFilter = String(body.provider || 'all').trim().toLowerCase();
        const statusFilter = String(body.status || 'all').trim().toLowerCase();
        const q = String(body.query || '').trim().toLowerCase();
        const maxRows = Math.min(250, Math.max(20, Number(body.limit || 120)));

        const { db } = await services();
        const snap = await db.collection('ppPaymentOrders').limit(500).get().catch(() => ({ docs: [] as any[] }));

        const allOrders = snap.docs
          .map((d: any) => {
            const o = d.data() || {};
            const provider = String(o.provider || 'safepay').trim().toLowerCase();
            const status = String(o.status || 'pending').trim().toLowerCase();
            return {
              id: d.id,
              orderId: String(o.orderId || d.id),
              googlePlayOrderId: String(o.googlePlayOrderId || ''),
              uid: String(o.uid || ''),
              userDisplayName: String(o.userDisplayName || ''),
              userPermanentId: String(o.userPermanentId || ''),
              provider,
              environment: String(o.environment || ''),
              packageId: String(o.packageId || ''),
              isCustom: Boolean(o.isCustom),
              coins: Math.max(0, Math.floor(Number(o.coins || 0))),
              amountPkr: Math.max(0, Math.round(Number(o.amountPkr || 0))),
              localizedPrice: String(o.localizedPrice || ''),
              currency: String(o.currency || 'PKR'),
              status,
              credited: Boolean(o.credited),
              isTestPurchase: Boolean(o.isTestPurchase),
              voidedDetected: Boolean(o.voidedDetected),
              refundReason: String(o.refundReason || ''),
              refundDeductedCoins: Number(o.refundDeductedCoins || 0),
              providerReference: String(o.providerReference || o.tracker || ''),
              referenceNote: String(o.referenceNote || ''),
              createdAt: toIso(o.createdAt),
              paidAt: toIso(o.paidAt),
              refundedAt: toIso(o.refundedAt),
              updatedAt: toIso(o.updatedAt),
            };
          })
          .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

        let totalCoinSales = 0;
        let totalPkrRevenue = 0;
        let successfulCount = 0;
        let pendingCount = 0;
        let failedCount = 0;
        let refundedCount = 0;
        let testPurchasesCount = 0;
        let voidedAlertCount = 0;

        const providerSummary: Record<string, { count: number; paidCount: number; coins: number; pkr: number }> = {
          google_play: { count: 0, paidCount: 0, coins: 0, pkr: 0 },
          safepay: { count: 0, paidCount: 0, coins: 0, pkr: 0 },
          jazzcash: { count: 0, paidCount: 0, coins: 0, pkr: 0 },
          easypaisa: { count: 0, paidCount: 0, coins: 0, pkr: 0 },
          bank_transfer: { count: 0, paidCount: 0, coins: 0, pkr: 0 },
        };

        for (const o of allOrders) {
          if (!providerSummary[o.provider]) {
            providerSummary[o.provider] = { count: 0, paidCount: 0, coins: 0, pkr: 0 };
          }
          providerSummary[o.provider].count += 1;
          if (o.isTestPurchase) testPurchasesCount += 1;
          if (o.voidedDetected && o.status !== 'refunded') voidedAlertCount += 1;

          if (o.status === 'paid' || o.status === 'completed') {
            successfulCount += 1;
            if (!o.isTestPurchase) {
              totalCoinSales += o.coins;
              totalPkrRevenue += o.amountPkr;
              providerSummary[o.provider].paidCount += 1;
              providerSummary[o.provider].coins += o.coins;
              providerSummary[o.provider].pkr += o.amountPkr;
            }
          } else if (o.status === 'pending') {
            pendingCount += 1;
          } else if (o.status === 'refunded') {
            refundedCount += 1;
          } else {
            failedCount += 1;
          }
        }

        const filtered = allOrders
          .filter((o: any) => {
            if (providerFilter && providerFilter !== 'all' && o.provider !== providerFilter) return false;
            if (statusFilter && statusFilter !== 'all') {
              if (statusFilter === 'failed' && !['failed', 'cancelled'].includes(o.status)) return false;
              else if (statusFilter !== 'failed' && o.status !== statusFilter) return false;
            }
            if (q) {
              const hay = `${o.orderId} ${o.googlePlayOrderId} ${o.uid} ${o.userDisplayName} ${o.userPermanentId} ${o.packageId} ${o.provider} ${o.providerReference}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          })
          .slice(0, maxRows);

        return json({
          summary: {
            totalOrders: allOrders.length,
            totalCoinSales,
            totalPkrRevenue,
            successfulCount,
            pendingCount,
            failedCount,
            refundedCount,
            testPurchasesCount,
            voidedAlertCount,
          },
          providerSummary,
          googlePlay: getGooglePlayBillingConfigStatus(),
          orders: filtered,
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/payments/approve-manual': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { orderId?: string; referenceNote?: string };
        const orderId = String(body.orderId || '').trim();
        if (!orderId) return error('orderId is required.', 400);
        const note = String(body.referenceNote || '').trim().slice(0, 200);
        const { db } = await services();
        const orderRef = db.collection('ppPaymentOrders').doc(orderId);

        const result = await db.runTransaction(async (tx: any) => {
          const snap = await tx.get(orderRef);
          if (!snap.exists) throw new Error('Payment order not found.');
          const order = snap.data() || {};
          const provider = String(order.provider || '').toLowerCase();
          if (!['jazzcash', 'easypaisa', 'bank_transfer'].includes(provider)) {
            throw new Error('Only manual website orders (JazzCash, Easypaisa, Bank Transfer) can be manually approved.');
          }
          if (order.credited === true || order.status === 'paid') {
            throw new Error('This order has already been credited.');
          }
          if (order.status === 'refunded') {
            throw new Error('Cannot approve a refunded order.');
          }
          const uid = String(order.uid || '').trim();
          const coinsToAdd = Math.max(0, Math.floor(Number(order.coins || 0)));
          const amountPkr = Math.max(0, Math.round(Number(order.amountPkr || 0)));
          if (!uid || coinsToAdd <= 0) throw new Error('Invalid order user or coin amount.');

          const userRef = db.collection('ppUsers').doc(uid);
          const userSnap = await tx.get(userRef);
          const userData = userSnap.exists ? userSnap.data() || {} : {};
          const currentCoins = Math.max(0, Math.floor(Number(userData.coinBalance ?? userData.coinsBalance ?? 0)));
          const nextCoins = currentCoins + coinsToAdd;
          const now = new Date();

          tx.set(userRef, { coinBalance: nextCoins, updatedAt: now }, { merge: true });
          tx.set(
            orderRef,
            {
              status: 'paid',
              credited: true,
              paidAt: now,
              updatedAt: now,
              verifiedVia: 'super_admin_manual_approval',
              approvedBy: admin.email,
              referenceNote: note || String(order.referenceNote || ''),
            },
            { merge: true },
          );

          const walletTxRef = db.collection('ppWalletTransactions').doc(`man_${orderId.slice(0, 32)}`);
          tx.set(walletTxRef, {
            transactionId: walletTxRef.id,
            uid,
            walletType: 'gifting',
            type: `${provider}_purchase`,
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
            provider,
            description: `Purchased +${coinsToAdd.toLocaleString()} Coins via ${provider.toUpperCase()} (Rs. ${amountPkr.toLocaleString()})`,
            note: note || `Verified ${provider} top-up (+${coinsToAdd.toLocaleString()} Coins)`,
            createdAt: now,
          });

          return { uid, coinsToAdd, amountPkr, nextCoins, provider };
        });

        await logAudit(
          db,
          admin,
          'payment_manual_approve',
          orderId,
          `Approved ${result.provider} order ${orderId} (+${result.coinsToAdd.toLocaleString()} Coins, Rs. ${result.amountPkr.toLocaleString()}) for uid=${result.uid}`,
        );
        void dispatchNotification(db, {
          uid: result.uid,
          category: 'official',
          type: 'Wallet',
          title: 'Coins Credited to Your Wallet',
          body: `+${result.coinsToAdd.toLocaleString()} Gifting Coins (Rs. ${result.amountPkr.toLocaleString()}) have been credited to your account.`,
        });
        return json({ ok: true, orderId, ...result });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/payments/refund': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as { orderId?: string; reason?: string; deductCoins?: boolean };
        const orderId = String(body.orderId || '').trim();
        const reason = String(body.reason || 'Refund / chargeback reconciliation').trim().slice(0, 240);
        const shouldDeduct = body.deductCoins !== false;
        if (!orderId) return error('orderId is required.', 400);

        const { db } = await services();
        const orderRef = db.collection('ppPaymentOrders').doc(orderId);

        const result = await db.runTransaction(async (tx: any) => {
          const orderSnap = await tx.get(orderRef);
          if (!orderSnap.exists) throw new Error('Payment order not found.');
          const order = orderSnap.data() || {};
          if (order.status === 'refunded') throw new Error('This order is already marked refunded.');

          const uid = String(order.uid || '').trim();
          const orderCoins = Math.max(0, Math.floor(Number(order.coins || 0)));
          const wasCredited = Boolean(order.credited);
          const now = new Date();
          let deductedCoins = 0;
          let previousBalance = 0;
          let nextBalance = 0;

          if (wasCredited && shouldDeduct && uid && orderCoins > 0) {
            const userRef = db.collection('ppUsers').doc(uid);
            const userSnap = await tx.get(userRef);
            const userData = userSnap.exists ? userSnap.data() || {} : {};
            previousBalance = Math.max(0, Math.floor(Number(userData.coinBalance ?? userData.coinsBalance ?? 0)));
            deductedCoins = Math.min(previousBalance, orderCoins);
            nextBalance = Math.max(0, previousBalance - deductedCoins);

            // Preserve diamonds, levels, and all other balances untouched
            tx.set(userRef, { coinBalance: nextBalance, updatedAt: now }, { merge: true });

            const reversalTxRef = db.collection('ppWalletTransactions').doc(`ref_${orderId.slice(0, 32)}`);
            tx.set(reversalTxRef, {
              transactionId: reversalTxRef.id,
              uid,
              walletType: 'gifting',
              type: 'payment_refund_reversal',
              amount: -deductedCoins,
              coinDelta: -deductedCoins,
              diamondDelta: 0,
              amountPkr: Number(order.amountPkr || 0),
              currency: String(order.currency || 'PKR'),
              previousBalance,
              newBalance: nextBalance,
              status: 'refunded',
              qualifyingSpend: false,
              relatedId: orderId,
              provider: String(order.provider || ''),
              description: `Refund reconciliation for order ${orderId} (-${deductedCoins.toLocaleString()} Coins)`,
              note: reason,
              createdAt: now,
            });
          }

          tx.set(
            orderRef,
            {
              status: 'refunded',
              refundReason: reason,
              refundDeductedCoins: deductedCoins,
              refundedBy: admin.email,
              refundedAt: now,
              updatedAt: now,
            },
            { merge: true },
          );

          if (order.purchaseTokenHash) {
            const gpRef = db.collection('ppGooglePlayPurchases').doc(String(order.purchaseTokenHash));
            tx.set(
              gpRef,
              {
                status: 'refunded',
                refundReason: reason,
                refundDeductedCoins: deductedCoins,
                refundedAt: now,
                updatedAt: now,
              },
              { merge: true },
            );
          }

          return { uid, orderCoins, deductedCoins, previousBalance, nextBalance, wasCredited };
        });

        await logAudit(
          db,
          admin,
          'payment_refund_reconcile',
          orderId,
          `Reconciled refund for ${orderId} (deducted ${result.deductedCoins.toLocaleString()} / ${result.orderCoins.toLocaleString()} Coins). Reason: ${reason}`,
        );
        return json({ ok: true, orderId, ...result });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/payments/reconcile-voided': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const { db } = await services();
        const voided = await fetchGooglePlayVoidedPurchases();
        let matchedCount = 0;
        const flaggedOrders: string[] = [];
        const now = new Date();

        for (const item of voided) {
          if (!item.purchaseTokenHash) continue;
          const orderDocId = `gp_${item.purchaseTokenHash.slice(0, 28)}`;
          const orderRef = db.collection('ppPaymentOrders').doc(orderDocId);
          const snap = await orderRef.get();
          if (snap.exists) {
            matchedCount += 1;
            flaggedOrders.push(orderDocId);
            await orderRef.set(
              {
                voidedDetected: true,
                voidedTimeMillis: item.voidedTimeMillis,
                voidedReason: item.voidedReason,
                voidedSource: item.voidedSource,
                updatedAt: now,
              },
              { merge: true },
            );
          }
        }

        await logAudit(
          db,
          admin,
          'google_play_voided_sync',
          'ppPaymentOrders',
          `Synced Google Play Voided Purchases: ${voided.length} voided upstream, ${matchedCount} matched local orders`,
        );
        return json({
          ok: true,
          upstreamVoidedCount: voided.length,
          matchedCount,
          flaggedOrders,
        });
      } catch (e) {
        return handleAdminError(e);
      }
    }],
  };
}

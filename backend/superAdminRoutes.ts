import { randomUUID } from 'node:crypto';
import { json, error, type RouteContext, type RouteMap } from './httpRouter.ts';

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
  dailyCheckinEnabled: true,
  shareEarnRewardDiamonds: 500,
  minWithdrawDiamonds: 10000,
  coinRateLabel: 'Rs. 10,000 = 100,000 Coins',
  announcementBanner: '',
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

const DEFAULT_AGENCIES = [
  { id: 'pp-ag1024', code: 'PP-AG1024', name: 'Pardais Party Official Agency', initials: 'PP', status: 'ACTIVE', type: 'Coin Seller', whatsapp: '', active: true },
  { id: 'pp-ag1025', code: 'PP-AG1025', name: 'Royal Star Coin Agency', initials: 'RS', status: 'ACTIVE', type: 'Coin Seller', whatsapp: '', active: true },
  { id: 'pp-ag1026', code: 'PP-AG1026', name: 'Elite Coins Agency', initials: 'EC', status: 'ACTIVE', type: 'Coin Seller', whatsapp: '', active: true },
  { id: 'pp-ag1027', code: 'PP-AG1027', name: 'Global Top-up Agency', initials: 'GT', status: 'ACTIVE', type: 'Coin Seller', whatsapp: '', active: true },
  { id: 'pp-ag1028', code: 'PP-AG1028', name: 'Diamond Club Agency', initials: 'DC', status: 'ACTIVE', type: 'Host & Coin Agency', whatsapp: '', active: true },
];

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
  services: () => Promise<{ db: any; projectId?: string; isFallback?: boolean }>;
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

  async function ensureSeededAgencies(db: any) {
    const snap = await db.collection('ppAgencies').limit(100).get();
    if (!snap.empty) {
      return snap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
    }
    const batch = db.batch();
    const now = new Date();
    for (const ag of DEFAULT_AGENCIES) {
      batch.set(db.collection('ppAgencies').doc(ag.id), { ...ag, createdAt: now, updatedAt: now });
    }
    await batch.commit();
    return DEFAULT_AGENCIES;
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
          ensureSeededAgencies(db),
          ensureSeededStore(db),
        ]);
        const appSettings = { ...DEFAULT_APP_SETTINGS, ...(settingsSnap.exists ? settingsSnap.data() || {} : {}) };
        const aboutApp = { ...DEFAULT_ABOUT_APP, ...(aboutSnap.exists ? aboutSnap.data() || {} : {}) };
        const agencies = agenciesList
          .filter((a: any) => a.active !== false && String(a.status || 'ACTIVE') !== 'DELETED')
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

        const [userSnap, ctrlSnap, deviceSnap, settingsSnap] = await Promise.all([
          db.collection('ppUsers').doc(user.uid).get(),
          db.collection('ppUserControls').doc(user.uid).get(),
          deviceId ? db.collection('ppBlockedDevices').doc(deviceId).get() : Promise.resolve(null),
          db.collection('ppAdminConfig').doc('appSettings').get(),
        ]);

        const u = userSnap.exists ? userSnap.data() || {} : {};
        const c = ctrlSnap.exists ? ctrlSnap.data() || {} : {};
        const d = deviceSnap && deviceSnap.exists ? deviceSnap.data() || {} : {};
        const settings = { ...DEFAULT_APP_SETTINGS, ...(settingsSnap.exists ? settingsSnap.data() || {} : {}) };

        const suspendedUntil = toIso(c.suspendedUntil);
        const suspendedActive = Boolean(c.suspended) && (!suspendedUntil || Date.parse(suspendedUntil) > Date.now());

        return json({
          isSuperAdmin: superAdmin,
          deviceId,
          level: Math.max(1, Number(u.level || 1)),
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
          auditSnap,
        ] = await Promise.all([
          db.collection('ppUsers').limit(500).get(),
          db.collection('ppUserControls').limit(500).get(),
          db.collection('ppPartyRooms').where('status', '==', 'active').limit(100).get(),
          db.collection('ppLiveStreams').where('status', '==', 'live').limit(100).get(),
          db.collection('ppReels').limit(300).get(),
          db.collection('ppKycSubmissions').limit(200).get(),
          db.collection('ppWithdrawRequests').limit(200).get(),
          ensureSeededAgencies(db),
          ensureSeededStore(db),
          db.collection('ppGiftCatalog').limit(200).get(),
          db.collection('ppAdminAuditLogs').limit(40).get(),
        ]);

        let totalCoins = 0;
        let totalDiamonds = 0;
        let verifiedUsers = 0;
        usersSnap.docs.forEach((doc: any) => {
          const d = doc.data() || {};
          totalCoins += Number(d.coinBalance ?? 0);
          totalDiamonds += Math.max(0, Number(d.earningDiamonds ?? 0));
          if (d.verifiedTag) verifiedUsers += 1;
        });

        let bannedUsers = 0;
        let suspendedUsers = 0;
        let frozenWallets = 0;
        let blockedDevices = 0;
        controlsSnap.docs.forEach((doc: any) => {
          const c = doc.data() || {};
          if (c.banned) bannedUsers += 1;
          if (c.suspended) suspendedUsers += 1;
          if (c.walletFrozen) frozenWallets += 1;
          if (c.deviceBlocked) blockedDevices += 1;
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
          .slice(0, 25);

        return json({
          stats: {
            totalUsers: usersSnap.size,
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
        const body = (ctx.body || {}) as { query?: string; filter?: string };
        const q = String(body.query || '').trim().toLowerCase();
        const filter = String(body.filter || 'all').trim().toLowerCase();
        const { db } = await services();

        const [usersSnap, controlsSnap] = await Promise.all([
          db.collection('ppUsers').limit(300).get(),
          db.collection('ppUserControls').limit(300).get(),
        ]);

        const ctrlMap = new Map<string, any>();
        controlsSnap.docs.forEach((d: any) => ctrlMap.set(d.id, d.data() || {}));

        let users = usersSnap.docs.map((d: any) => {
          const u = d.data() || {};
          const c = ctrlMap.get(d.id) || {};
          const suspendedUntil = toIso(c.suspendedUntil);
          const suspendedActive = Boolean(c.suspended) && (!suspendedUntil || Date.parse(suspendedUntil) > Date.now());
          return {
            uid: d.id,
            publicId: String(u.publicId || d.id.slice(0, 8).toUpperCase()),
            displayName: String(u.displayName || 'Pardais Member'),
            username: String(u.username || ''),
            email: String(u.email || ''),
            photoURL: String(u.photoURL || ''),
            coinBalance: Number(u.coinBalance ?? 0),
            earningDiamonds: Math.max(0, Number(u.earningDiamonds ?? 0)),
            level: Math.max(1, Number(u.level || 1)),
            vipLevel: Math.max(0, Number(u.vipLevel || 0)),
            vipLabel: String(u.vipLabel || (Number(u.vipLevel || 0) > 0 ? `VIP ${u.vipLevel}` : 'Member')),
            verifiedTag: Boolean(u.verifiedTag),
            kycStatus: String(u.kycStatus || 'none'),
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
            createdAt: toIso(u.createdAt),
          };
        });

        if (q) {
          users = users.filter((u: any) =>
            [u.displayName, u.username, u.email, u.uid, u.publicId, u.lastDeviceId].some((v) =>
              String(v || '').toLowerCase().includes(q),
            ),
          );
        }

        if (filter === 'banned') users = users.filter((u: any) => u.banned);
        else if (filter === 'suspended') users = users.filter((u: any) => u.suspended);
        else if (filter === 'frozen') users = users.filter((u: any) => u.walletFrozen);
        else if (filter === 'device_blocked') users = users.filter((u: any) => u.deviceBlocked);
        else if (filter === 'verified') users = users.filter((u: any) => u.verifiedTag);

        users.sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
        return json({ users });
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
          const level = Math.max(1, Math.min(100, Math.floor(Number(body.level ?? targetData.level ?? 1))));
          const vipLevel = Math.max(0, Math.min(16, Math.floor(Number(body.vipLevel ?? targetData.vipLevel ?? 0))));
          const vipLabel =
            String(body.vipLabel || '').trim().slice(0, 32) ||
            (vipLevel >= 13 ? `Super VIP ${vipLevel - 12}` : vipLevel > 0 ? `VIP ${vipLevel}` : 'Member');
          const patch: Record<string, any> = { level, vipLevel, vipLabel, updatedAt: now };
          if (typeof body.verifiedTag === 'boolean') {
            patch.verifiedTag = body.verifiedTag;
            patch.kycStatus = body.verifiedTag ? 'approved' : String(targetData.kycStatus || 'none');
          }
          await userRef.set(patch, { merge: true });
          await logAudit(db, admin, 'set_level_vip', targetUid, `Set Level ${level}, ${vipLabel}, Verified=${patch.verifiedTag ?? Boolean(targetData.verifiedTag)}`);
          message = `Updated to Level ${level} · ${vipLabel}.`;
        } else if (action === 'freeze_wallet' || action === 'unfreeze_wallet') {
          const frozen = action === 'freeze_wallet';
          await ctrlRef.set({ uid: targetUid, walletFrozen: frozen, updatedAt: now }, { merge: true });
          await logAudit(db, admin, action, targetUid, `${frozen ? 'Frozen' : 'Unfrozen'} wallet for ${targetData.displayName || targetUid}`);
          message = frozen ? 'User wallet frozen.' : 'User wallet unfrozen.';
        } else if (action === 'adjust_coins' || action === 'free_wallet') {
          const rawAmount = Math.trunc(Number(body.amount || 0));
          const mode = body.walletMode || 'grant';
          const allowNegative = Boolean(body.allowNegative);

          const txResult = await db.runTransaction(async (tx: any) => {
            const snap = await tx.get(userRef);
            const cur = snap.exists ? Number(snap.data()?.coinBalance ?? 0) : 0;
            let nextBalance = cur;
            let delta = rawAmount;
            let note = '';

            if (action === 'free_wallet' && mode === 'zero') {
              delta = -cur;
              nextBalance = 0;
              note = 'Super Admin Free/Reset Wallet (balance set to 0 Coins)';
            } else {
              if (!Number.isFinite(rawAmount) || rawAmount === 0) {
                throw new Error('Enter a non-zero coin amount.');
              }
              if (Math.abs(rawAmount) > 500000000) {
                throw new Error('Single adjustment limit is 500,000,000 Coins.');
              }
              nextBalance = allowNegative ? cur + rawAmount : Math.max(0, cur + rawAmount);
              delta = nextBalance - cur;
              note =
                action === 'free_wallet'
                  ? `Super Admin Free Wallet Credit (+${Math.abs(delta).toLocaleString()} Coins)`
                  : delta > 0
                    ? `Super Admin added +${delta.toLocaleString()} Coins`
                    : `Super Admin deducted ${delta.toLocaleString()} Coins${nextBalance < 0 ? ' (Negative balance)' : ''}`;
            }

            tx.set(userRef, { coinBalance: nextBalance, updatedAt: now }, { merge: true });
            tx.set(db.collection('ppWalletTransactions').doc(), {
              uid: targetUid,
              type: action === 'free_wallet' ? 'admin_free_wallet' : delta >= 0 ? 'admin_coin_add' : 'admin_coin_deduct',
              coinDelta: delta,
              diamondDelta: 0,
              adminEmail: String(admin.email || ''),
              note,
              createdAt: now,
            });
            return { nextBalance, delta, note };
          });

          await logAudit(db, admin, action, targetUid, `${txResult.note} -> New Balance: ${txResult.nextBalance.toLocaleString()} Coins`);
          message = `${txResult.note} (Balance: ${txResult.nextBalance.toLocaleString()} Coins).`;
        } else if (action === 'adjust_diamonds') {
          const rawAmount = Math.trunc(Number(body.amount || 0));
          if (!Number.isFinite(rawAmount) || rawAmount === 0) {
            return error('Enter a non-zero Diamond amount.', 400);
          }
          const txResult = await db.runTransaction(async (tx: any) => {
            const snap = await tx.get(userRef);
            const cur = snap.exists ? Math.max(0, Number(snap.data()?.earningDiamonds ?? 0)) : 0;
            const nextDiamonds = Math.max(0, cur + rawAmount);
            const delta = nextDiamonds - cur;
            const note =
              delta >= 0
                ? `Super Admin added +${delta.toLocaleString()} Earning Diamonds`
                : `Super Admin deducted ${delta.toLocaleString()} Earning Diamonds`;
            tx.set(userRef, { earningDiamonds: nextDiamonds, updatedAt: now }, { merge: true });
            tx.set(db.collection('ppWalletTransactions').doc(), {
              uid: targetUid,
              type: delta >= 0 ? 'admin_diamond_add' : 'admin_diamond_deduct',
              coinDelta: 0,
              diamondDelta: delta,
              adminEmail: String(admin.email || ''),
              note,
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

    'POST /api/super-admin/agencies/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const agencies = await ensureSeededAgencies(db);
        return json({ agencies });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/agencies/save': [async (ctx) => {
      try {
        const admin = await requireSuperAdmin(ctx);
        const body = (ctx.body || {}) as {
          id?: string;
          code?: string;
          name?: string;
          initials?: string;
          type?: string;
          whatsapp?: string;
          status?: string;
          active?: boolean;
        };
        const name = String(body.name || '').trim().slice(0, 90);
        if (!name) return error('Agency name is required.', 400);
        const { db } = await services();
        const code =
          String(body.code || '')
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9-]/g, '')
            .slice(0, 24) || `PP-AG${Math.floor(1000 + Math.random() * 9000)}`;
        const id = String(body.id || '').trim() || code.toLowerCase();
        const initials =
          String(body.initials || '')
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
        const status = String(body.status || 'ACTIVE').toUpperCase() === 'PAUSED' ? 'PAUSED' : 'ACTIVE';
        const payload = {
          id,
          code,
          name,
          initials,
          type: String(body.type || 'Coin Seller').trim().slice(0, 40),
          whatsapp: String(body.whatsapp || '').trim().slice(0, 40),
          status,
          active: body.active !== false && status === 'ACTIVE',
          updatedAt: new Date(),
        };
        await db.collection('ppAgencies').doc(id).set(payload, { merge: true });
        await logAudit(db, admin, 'agency_save', id, `Saved agency ${name} (${code}, ${status})`);
        return json({ ok: true, agency: payload });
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
        await db.collection('ppAgencies').doc(id).delete();
        await logAudit(db, admin, 'agency_delete', id, `Deleted agency ${id}`);
        return json({ ok: true, id });
      } catch (e) {
        return handleAdminError(e);
      }
    }],

    'POST /api/super-admin/gifts/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const snap = await db.collection('ppGiftCatalog').limit(200).get();
        const gifts = snap.docs
          .map((d: any) => {
            const g = d.data() || {};
            return {
              id: d.id,
              name: String(g.name || 'Gift'),
              coins: Math.max(1, Number(g.coins || g.coinValue || 100)),
              category: String(g.category || 'Luxury'),
              imageUrl: String(g.imageUrl || ''),
              animationUrl: String(g.animationUrl || ''),
              displayOrder: Number(g.displayOrder || 999),
              active: g.active !== false,
            };
          })
          .sort((a: any, b: any) => a.displayOrder - b.displayOrder || a.coins - b.coins);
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
          displayOrder?: number;
          active?: boolean;
        };
        const name = String(body.name || '').trim().slice(0, 60);
        const coins = Math.max(1, Math.floor(Number(body.coins || 0)));
        if (!name) return error('Gift name is required.', 400);
        const { db } = await services();
        const id =
          String(body.id || '').trim() ||
          `gift-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}-${randomUUID().slice(0, 4)}`;
        const imageUrl = String(body.imageUrl || '').trim().slice(0, 500);
        const safeImg =
          !imageUrl || imageUrl.startsWith('/') || imageUrl.startsWith('https://')
            ? imageUrl
            : '';
        const payload = {
          id,
          name,
          coins,
          category: String(body.category || 'Luxury').trim().slice(0, 32),
          ...(safeImg ? { imageUrl: safeImg } : {}),
          displayOrder: Math.max(1, Math.floor(Number(body.displayOrder || 50))),
          active: body.active !== false,
          updatedAt: new Date(),
        };
        await db.collection('ppGiftCatalog').doc(id).set(payload, { merge: true });
        await logAudit(db, admin, 'gift_save', id, `Saved gift ${name} (${coins} Coins, active=${payload.active})`);
        return json({ ok: true, gift: payload });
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

    'POST /api/super-admin/withdrawals/list': [async (ctx) => {
      try {
        await requireSuperAdmin(ctx);
        const { db } = await services();
        const snap = await db.collection('ppWithdrawRequests').limit(150).get();
        const requests = snap.docs
          .map((d: any) => {
            const x = d.data() || {};
            return {
              id: d.id,
              uid: String(x.uid || ''),
              displayName: String(x.displayName || 'Member'),
              email: String(x.email || ''),
              diamonds: Number(x.diamonds || 0),
              pkrAmount: Number(x.pkrAmount || 0),
              method: String(x.method || ''),
              accountTitle: String(x.accountTitle || ''),
              accountNumber: String(x.accountNumber || ''),
              bankName: String(x.bankName || ''),
              kycStatus: String(x.kycStatus || 'none'),
              status: String(x.status || 'pending'),
              createdAt: toIso(x.createdAt),
            };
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
        const body = (ctx.body || {}) as { requestId?: string; status?: 'approved' | 'paid' | 'rejected' };
        const requestId = String(body.requestId || '').trim();
        const nextStatus = String(body.status || '').trim().toLowerCase();
        if (!requestId || !['approved', 'paid', 'rejected'].includes(nextStatus)) {
          return error('Valid requestId and status (approved/paid/rejected) are required.', 400);
        }
        const { db } = await services();
        const reqRef = db.collection('ppWithdrawRequests').doc(requestId);
        const now = new Date();
        await db.runTransaction(async (tx: any) => {
          const snap = await tx.get(reqRef);
          if (!snap.exists) throw new Error('Withdrawal request not found.');
          const r = snap.data() || {};
          const prevStatus = String(r.status || 'pending');
          tx.set(
            reqRef,
            { status: nextStatus, reviewedBy: String(admin.email || ''), reviewedAt: now, updatedAt: now },
            { merge: true },
          );
          // Refund diamonds back to Earning Wallet if rejecting a non-rejected request
          if (nextStatus === 'rejected' && prevStatus !== 'rejected' && r.uid && Number(r.diamonds || 0) > 0) {
            const uRef = db.collection('ppUsers').doc(String(r.uid));
            const uSnap = await tx.get(uRef);
            const curD = uSnap.exists ? Math.max(0, Number(uSnap.data()?.earningDiamonds ?? 0)) : 0;
            tx.set(uRef, { earningDiamonds: curD + Number(r.diamonds), updatedAt: now }, { merge: true });
            tx.set(db.collection('ppWalletTransactions').doc(), {
              uid: String(r.uid),
              type: 'withdraw_refund',
              coinDelta: 0,
              diamondDelta: Number(r.diamonds),
              note: `Withdrawal rejected — refunded +${Number(r.diamonds).toLocaleString()} Diamonds`,
              createdAt: now,
            });
          }
        });
        await logAudit(db, admin, `withdraw_${nextStatus}`, requestId, `Withdrawal ${requestId} marked ${nextStatus}`);
        return json({ ok: true, requestId, status: nextStatus });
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
            firestoreDatabase: databaseId,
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
          sanitized = {
            appName: String(raw.appName || 'Pardais Party').trim().slice(0, 60),
            maintenanceMode: Boolean(raw.maintenanceMode),
            maintenanceMessage: String(raw.maintenanceMessage || '').trim().slice(0, 240),
            liveEnabled: raw.liveEnabled !== false,
            partyEnabled: raw.partyEnabled !== false,
            reelsEnabled: raw.reelsEnabled !== false,
            dailyCheckinEnabled: raw.dailyCheckinEnabled !== false,
            shareEarnRewardDiamonds: Math.max(0, Math.min(100000, Math.floor(Number(raw.shareEarnRewardDiamonds ?? 500)))),
            minWithdrawDiamonds: Math.max(1000, Math.min(1000000, Math.floor(Number(raw.minWithdrawDiamonds ?? 10000)))),
            coinRateLabel: String(raw.coinRateLabel || 'Rs. 10,000 = 100,000 Coins').trim().slice(0, 80),
            announcementBanner: String(raw.announcementBanner || '').trim().slice(0, 200),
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
  };
}

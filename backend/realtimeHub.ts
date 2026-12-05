import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import * as webpushModule from 'web-push';
const webpush = (webpushModule as any).default ?? webpushModule;

export type NotificationCategory =
  | 'messages'
  | 'gifts'
  | 'followers'
  | 'liveAndParty'
  | 'reels'
  | 'walletAndLevel'
  | 'official';

export interface NotificationPreferences {
  pushEnabled: boolean;
  soundEnabled: boolean;
  messages: boolean;
  gifts: boolean;
  followers: boolean;
  liveAndParty: boolean;
  reels: boolean;
  walletAndLevel: boolean;
  official: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  pushEnabled: true,
  soundEnabled: true,
  messages: true,
  gifts: true,
  followers: true,
  liveAndParty: true,
  reels: true,
  walletAndLevel: true,
  official: true,
};

export const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  'messages',
  'gifts',
  'followers',
  'liveAndParty',
  'reels',
  'walletAndLevel',
  'official',
];

export function normalizeNotificationPreferences(raw: any): NotificationPreferences {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    pushEnabled: src.pushEnabled !== false,
    soundEnabled: src.soundEnabled !== false,
    messages: src.messages !== false,
    gifts: src.gifts !== false,
    followers: src.followers !== false,
    liveAndParty: src.liveAndParty !== false,
    reels: src.reels !== false,
    walletAndLevel: src.walletAndLevel !== false,
    official: src.official !== false,
  };
}

// ==================== REAL-TIME WEBSOCKET HUB ====================

interface AuthedSocket extends WebSocket {
  uid?: string;
  isAlive?: boolean;
}

const userSockets = new Map<string, Set<AuthedSocket>>();
const lastOnlineAtMap = new Map<string, number>();
let wssInstance: WebSocketServer | null = null;
let heartbeatInterval: ReturnType<typeof setInterval> | null = null;

function broadcastPresence(uid: string, online: boolean) {
  const payload = JSON.stringify({
    event: 'presence:update',
    data: {
      uid,
      online,
      lastSeenAtMs: Date.now(),
    },
  });
  userSockets.forEach((sockets) => {
    sockets.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(payload);
        } catch {
          // ignore closed socket
        }
      }
    });
  });
}

function registerSocket(uid: string, ws: AuthedSocket) {
  ws.uid = uid;
  ws.isAlive = true;
  let set = userSockets.get(uid);
  const wasOffline = !set || set.size === 0;
  if (!set) {
    set = new Set<AuthedSocket>();
    userSockets.set(uid, set);
  }
  set.add(ws);
  lastOnlineAtMap.set(uid, Date.now());
  if (wasOffline) {
    broadcastPresence(uid, true);
  }
}

function unregisterSocket(ws: AuthedSocket) {
  const uid = ws.uid;
  if (!uid) return;
  const set = userSockets.get(uid);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) {
    userSockets.delete(uid);
    lastOnlineAtMap.set(uid, Date.now());
    broadcastPresence(uid, false);
  }
}

export function isUserOnline(uid: string): boolean {
  const set = userSockets.get(uid);
  if (!set || set.size === 0) return false;
  for (const s of set) {
    if (s.readyState === WebSocket.OPEN) return true;
  }
  return false;
}

export function getOnlineUsersList(): string[] {
  const out: string[] = [];
  userSockets.forEach((set, uid) => {
    for (const s of set) {
      if (s.readyState === WebSocket.OPEN) {
        out.push(uid);
        break;
      }
    }
  });
  return out;
}

export function emitToUser(uid: string, event: string, data: Record<string, any>): boolean {
  const set = userSockets.get(uid);
  if (!set || set.size === 0) return false;
  const serialized = JSON.stringify({ event, data, ts: Date.now() });
  let sentAny = false;
  set.forEach((ws) => {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(serialized);
        sentAny = true;
      } catch {
        // ignore transient write error
      }
    }
  });
  return sentAny;
}

export function emitToUsers(uids: Iterable<string>, event: string, data: Record<string, any>): number {
  const serialized = JSON.stringify({ event, data, ts: Date.now() });
  let delivered = 0;
  const seen = new Set<string>();
  for (const uid of uids) {
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const set = userSockets.get(uid);
    if (!set) continue;
    let userDelivered = false;
    set.forEach((ws) => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(serialized);
          userDelivered = true;
        } catch {
          // ignore
        }
      }
    });
    if (userDelivered) delivered += 1;
  }
  return delivered;
}

export function attachRealtimeWebSocketServer(
  httpServer: HttpServer,
  verifyToken: (firebaseToken: string) => Promise<{ uid: string } | null>,
) {
  if (wssInstance) return wssInstance;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  wssInstance = wss;

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://localhost');
      if (urlObj.pathname !== '/ws/realtime') {
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      try {
        socket.destroy();
      } catch {
        // ignore
      }
    }
  });

  wss.on('connection', (rawWs: WebSocket, req: IncomingMessage) => {
    const ws = rawWs as AuthedSocket;
    ws.isAlive = true;

    const authenticate = async (token: string) => {
      if (!token) return;
      try {
        const verified = await verifyToken(token);
        if (!verified?.uid || ws.readyState !== WebSocket.OPEN) return;
        registerSocket(verified.uid, ws);
        ws.send(
          JSON.stringify({
            event: 'realtime:ready',
            data: {
              uid: verified.uid,
              onlineUids: getOnlineUsersList(),
              serverTimeMs: Date.now(),
            },
          }),
        );
      } catch {
        try {
          ws.send(JSON.stringify({ event: 'realtime:auth_error', data: { error: 'Invalid auth token' } }));
        } catch {
          // ignore
        }
      }
    };

    try {
      const urlObj = new URL(req.url || '/', 'http://localhost');
      const queryToken = String(urlObj.searchParams.get('token') || '').trim();
      if (queryToken) {
        void authenticate(queryToken);
      }
    } catch {
      // ignore malformed URL
    }

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (rawBuf) => {
      ws.isAlive = true;
      let parsed: any;
      try {
        parsed = JSON.parse(String(rawBuf || ''));
      } catch {
        return;
      }
      const type = String(parsed?.type || parsed?.event || '').trim();
      const data = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;

      if (type === 'auth') {
        const token = String(data?.firebaseToken || data?.token || '').trim();
        if (token) void authenticate(token);
        return;
      }

      if (type === 'ping' || type === 'presence:ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ event: 'pong', ts: Date.now() }));
        }
        return;
      }

      if (!ws.uid) return;

      if (type === 'chat:typing') {
        const targetUid = String(data?.targetUid || '').trim();
        if (targetUid && targetUid !== ws.uid) {
          emitToUser(targetUid, 'chat:typing', {
            fromUid: ws.uid,
            isTyping: Boolean(data?.isTyping),
            ts: Date.now(),
          });
        }
        return;
      }

      if (type === 'call:invite') {
        const targetUid = String(data?.targetUid || '').trim();
        const callId = String(data?.callId || '').trim();
        const channel = String(data?.channel || '').trim();
        if (targetUid && targetUid !== ws.uid && callId && channel) {
          emitToUser(targetUid, 'chat:call_incoming', {
            callId,
            fromUid: ws.uid,
            toUid: targetUid,
            channel,
            callerProfile: data?.callerProfile && typeof data.callerProfile === 'object' ? data.callerProfile : {},
            ts: Date.now(),
          });
        }
        return;
      }

      if (type === 'call:ringing') {
        const targetUid = String(data?.targetUid || '').trim();
        const callId = String(data?.callId || '').trim();
        if (targetUid && targetUid !== ws.uid && callId) {
          emitToUser(targetUid, 'chat:call_ringing', {
            callId,
            fromUid: ws.uid,
            ts: Date.now(),
          });
        }
        return;
      }

      if (type === 'call:accept') {
        const targetUid = String(data?.targetUid || '').trim();
        const callId = String(data?.callId || '').trim();
        const channel = String(data?.channel || '').trim();
        if (targetUid && targetUid !== ws.uid && callId) {
          emitToUser(targetUid, 'chat:call_accepted', {
            callId,
            fromUid: ws.uid,
            channel,
            ts: Date.now(),
          });
        }
        return;
      }

      if (type === 'call:decline' || type === 'call:cancel' || type === 'call:end') {
        const targetUid = String(data?.targetUid || '').trim();
        const callId = String(data?.callId || '').trim();
        const reason =
          type === 'call:decline'
            ? String(data?.reason || 'declined')
            : type === 'call:cancel'
              ? 'missed'
              : 'ended';
        if (targetUid && targetUid !== ws.uid && callId) {
          emitToUser(targetUid, 'chat:call_ended', {
            callId,
            fromUid: ws.uid,
            reason,
            durationSec: Math.max(0, Math.floor(Number(data?.durationSec || 0))),
            ts: Date.now(),
          });
        }
        return;
      }

      if (type === 'call:mute') {
        const targetUid = String(data?.targetUid || '').trim();
        const callId = String(data?.callId || '').trim();
        if (targetUid && targetUid !== ws.uid && callId) {
          emitToUser(targetUid, 'chat:call_peer_state', {
            callId,
            fromUid: ws.uid,
            muted: Boolean(data?.muted),
            ts: Date.now(),
          });
        }
        return;
      }

      if (type === 'presence:query') {
        const requestedUids = Array.isArray(data?.uids) ? data.uids.map((u: any) => String(u || '')).filter(Boolean) : [];
        const status: Record<string, boolean> = {};
        requestedUids.slice(0, 200).forEach((u: string) => {
          status[u] = isUserOnline(u);
        });
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ event: 'presence:snapshot', data: { status } }));
        }
      }
    });

    ws.on('close', () => {
      unregisterSocket(ws);
    });

    ws.on('error', () => {
      unregisterSocket(ws);
    });
  });

  if (heartbeatInterval) clearInterval(heartbeatInterval);
  heartbeatInterval = setInterval(() => {
    wss.clients.forEach((client) => {
      const sock = client as AuthedSocket;
      if (sock.isAlive === false) {
        unregisterSocket(sock);
        try {
          sock.terminate();
        } catch {
          // ignore
        }
        return;
      }
      sock.isAlive = false;
      try {
        sock.ping();
      } catch {
        // ignore
      }
    });
  }, 25_000);

  return wss;
}

export function closeRealtimeWebSocketServer() {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
  if (wssInstance) {
    try {
      wssInstance.close();
    } catch {
      // ignore
    }
    wssInstance = null;
  }
}

// ==================== WEB PUSH (VAPID) + FIRESTORE PREFERENCES ====================

let cachedVapidKeys: { publicKey: string; privateKey: string; subject: string } | null = null;
let vapidInitPromise: Promise<{ publicKey: string; privateKey: string; subject: string } | null> | null = null;

export async function getOrCreateVapidKeys(db: any): Promise<{ publicKey: string; privateKey: string; subject: string } | null> {
  if (cachedVapidKeys) return cachedVapidKeys;
  if (vapidInitPromise) return vapidInitPromise;

  vapidInitPromise = (async () => {
    try {
      const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
      const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
      const subject = String(process.env.VAPID_SUBJECT || 'mailto:support@pardaisparty.soulverseapps.com').trim();
      if (envPub && envPriv) {
        cachedVapidKeys = { publicKey: envPub, privateKey: envPriv, subject };
        webpush.setVapidDetails(subject, envPub, envPriv);
        return cachedVapidKeys;
      }

      const ref = db.collection('ppAdminConfig').doc('webPushVapid');
      const snap = await ref.get().catch(() => null);
      if (snap?.exists) {
        const d = snap.data() || {};
        const publicKey = String(d.publicKey || '').trim();
        const privateKey = String(d.privateKey || '').trim();
        if (publicKey && privateKey) {
          cachedVapidKeys = { publicKey, privateKey, subject };
          webpush.setVapidDetails(subject, publicKey, privateKey);
          return cachedVapidKeys;
        }
      }

      const generated = webpush.generateVAPIDKeys();
      await ref
        .set(
          {
            publicKey: generated.publicKey,
            privateKey: generated.privateKey,
            subject,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          { merge: true },
        )
        .catch(() => undefined);
      cachedVapidKeys = {
        publicKey: generated.publicKey,
        privateKey: generated.privateKey,
        subject,
      };
      webpush.setVapidDetails(subject, generated.publicKey, generated.privateKey);
      return cachedVapidKeys;
    } catch (err) {
      console.warn('[WebPush] Could not initialize VAPID keys:', err instanceof Error ? err.message : err);
      return null;
    } finally {
      vapidInitPromise = null;
    }
  })();

  return vapidInitPromise;
}

export async function getUserNotificationPreferences(db: any, uid: string): Promise<NotificationPreferences> {
  if (!uid) return { ...DEFAULT_NOTIFICATION_PREFS };
  try {
    const snap = await db.collection('ppNotificationPrefs').doc(uid).get();
    if (!snap.exists) return { ...DEFAULT_NOTIFICATION_PREFS };
    return normalizeNotificationPreferences(snap.data());
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFS };
  }
}

export async function saveUserNotificationPreferences(
  db: any,
  uid: string,
  incoming: Partial<NotificationPreferences>,
): Promise<NotificationPreferences> {
  const current = await getUserNotificationPreferences(db, uid);
  const next = normalizeNotificationPreferences({ ...current, ...incoming });
  await db
    .collection('ppNotificationPrefs')
    .doc(uid)
    .set(
      {
        uid,
        ...next,
        updatedAt: new Date(),
      },
      { merge: true },
    );
  emitToUser(uid, 'notification:prefs_updated', { preferences: next });
  return next;
}

export function hashSubscriptionEndpoint(endpoint: string): string {
  return createHash('sha256').update(String(endpoint || '')).digest('hex').slice(0, 32);
}

export async function savePushSubscription(
  db: any,
  uid: string,
  subscription: { endpoint: string; keys?: { p256dh?: string; auth?: string } },
  userAgent = '',
) {
  const endpoint = String(subscription?.endpoint || '').trim();
  const p256dh = String(subscription?.keys?.p256dh || '').trim();
  const authKey = String(subscription?.keys?.auth || '').trim();
  if (!endpoint || !p256dh || !authKey) {
    throw new Error('Invalid push subscription payload.');
  }
  const subId = `${uid}_${hashSubscriptionEndpoint(endpoint)}`;
  await db
    .collection('ppPushSubscriptions')
    .doc(subId)
    .set(
      {
        uid,
        endpoint,
        keys: { p256dh, auth: authKey },
        userAgent: String(userAgent || '').slice(0, 200),
        active: true,
        updatedAt: new Date(),
        createdAt: new Date(),
      },
      { merge: true },
    );
  return { subId, saved: true };
}

export async function removePushSubscription(db: any, uid: string, endpoint?: string) {
  if (endpoint) {
    const subId = `${uid}_${hashSubscriptionEndpoint(endpoint)}`;
    await db.collection('ppPushSubscriptions').doc(subId).delete().catch(() => undefined);
    return;
  }
  const snap = await db.collection('ppPushSubscriptions').where('uid', '==', uid).limit(20).get().catch(() => ({ docs: [] }));
  await Promise.all((snap.docs || []).map((d: any) => d.ref.delete().catch(() => undefined)));
}

export interface DispatchNotificationParams {
  uid: string;
  category: NotificationCategory;
  type: string;
  title: string;
  body: string;
  actorUid?: string;
  actorName?: string;
  actorPhoto?: string;
  actionType?: 'chat' | 'profile' | 'live' | 'party' | 'reels' | 'wallet' | 'notifications';
  actionTarget?: string;
  relatedId?: string;
  tag?: string;
  forceDeliver?: boolean;
}

export async function dispatchNotification(
  db: any,
  params: DispatchNotificationParams,
): Promise<{ delivered: boolean; skippedByPreference?: boolean; id?: string }> {
  const uid = String(params.uid || '').trim();
  if (!uid) return { delivered: false };

  const prefs = await getUserNotificationPreferences(db, uid);
  if (!params.forceDeliver && prefs[params.category] === false) {
    return { delivered: false, skippedByPreference: true };
  }

  const now = new Date();
  const nowMs = now.getTime();
  const id = `ntf_${nowMs.toString(36)}_${randomUUID().replace(/-/g, '').slice(0, 8)}`;

  const record = {
    id,
    uid,
    category: params.category,
    type: String(params.type || 'Official').slice(0, 48),
    title: String(params.title || 'Pardais Party').slice(0, 140),
    body: String(params.body || '').slice(0, 320),
    message: String(params.body || '').slice(0, 320),
    actorUid: String(params.actorUid || ''),
    actorName: String(params.actorName || '').slice(0, 80),
    actorPhoto: String(params.actorPhoto || '').slice(0, 600),
    actionType: params.actionType || 'notifications',
    actionTarget: String(params.actionTarget || ''),
    relatedId: String(params.relatedId || ''),
    read: false,
    createdAt: now,
    createdAtMs: nowMs,
  };

  try {
    await db.collection('ppUserNotifications').doc(id).set(record);
  } catch (err) {
    console.warn('[Notifications] Could not persist notification:', err instanceof Error ? err.message : err);
  }

  const clientPayload = {
    ...record,
    createdAt: nowMs,
    createdAtIso: now.toISOString(),
  };

  // 1) Instant WebSocket delivery to all open tabs/devices of this user
  emitToUser(uid, 'notification:new', {
    notification: clientPayload,
    soundEnabled: prefs.soundEnabled,
    pushEnabled: prefs.pushEnabled,
  });

  // 2) Real Web Push delivery (works even when app/tab is minimized or closed!)
  if (prefs.pushEnabled !== false) {
    let unreadCount = 1;
    try {
      const unreadSnap = await db
        .collection('ppUserNotifications')
        .where('uid', '==', uid)
        .where('read', '==', false)
        .limit(50)
        .get();
      unreadCount = Math.max(1, unreadSnap.size || 1);
    } catch {
      unreadCount = 1;
    }
    void sendWebPushToUser(db, uid, {
      id,
      title: record.title,
      body: record.body,
      category: record.category,
      type: record.type,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: params.tag || `${params.category}_${params.relatedId || id}`,
      actionType: record.actionType,
      actionTarget: record.actionTarget,
      actorUid: record.actorUid,
      actorName: record.actorName,
      actorPhoto: record.actorPhoto,
      unreadCount,
    });
  }

  return { delivered: true, id };
}

async function sendWebPushToUser(db: any, uid: string, payload: Record<string, any>) {
  try {
    const vapid = await getOrCreateVapidKeys(db);
    if (!vapid) return;
    const snap = await db
      .collection('ppPushSubscriptions')
      .where('uid', '==', uid)
      .limit(15)
      .get()
      .catch(() => ({ docs: [] }));
    if (!snap.docs || snap.docs.length === 0) return;

    const jsonPayload = JSON.stringify(payload);
    await Promise.all(
      snap.docs.map(async (docSnap: any) => {
        const subData = docSnap.data() || {};
        if (!subData.endpoint || !subData.keys?.p256dh || !subData.keys?.auth) return;
        try {
          await webpush.sendNotification(
            {
              endpoint: String(subData.endpoint),
              keys: {
                p256dh: String(subData.keys.p256dh),
                auth: String(subData.keys.auth),
              },
            },
            jsonPayload,
            {
              TTL: 3600,
              headers: {
                Urgency: 'high',
              },
            },
          );
        } catch (err: any) {
          const status = Number(err?.statusCode || 0);
          if (status === 404 || status === 410) {
            await docSnap.ref.delete().catch(() => undefined);
          }
        }
      }),
    );
  } catch {
    // Non-fatal: WebSocket + in-app center still delivered
  }
}

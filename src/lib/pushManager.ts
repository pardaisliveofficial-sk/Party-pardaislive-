import { api } from './apiClient';
import { auth } from '../firebase';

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

export interface NotificationCategoryMeta {
  key: NotificationCategory;
  label: string;
  description: string;
}

export const NOTIFICATION_CATEGORY_LIST: NotificationCategoryMeta[] = [
  {
    key: 'messages',
    label: 'Direct Messages & Requests',
    description: 'New chat messages, message requests & accepted chats',
  },
  {
    key: 'gifts',
    label: 'Gifts & Rewards',
    description: 'Gifts received in Party Rooms, Solo Live & PK battles',
  },
  {
    key: 'followers',
    label: 'Followers & Couple Space',
    description: 'New followers, mutual friends & Couple Space invites',
  },
  {
    key: 'liveAndParty',
    label: 'Live & Party Room Alerts',
    description: 'Followed hosts going Live, Party Rooms & 1v1 PK invites',
  },
  {
    key: 'reels',
    label: 'Videos & Reels Activity',
    description: 'Likes and comments on your uploaded Reels',
  },
  {
    key: 'walletAndLevel',
    label: 'Wallet, Coins & Level-Ups',
    description: 'Coin credits, withdrawal updates & level milestones',
  },
  {
    key: 'official',
    label: 'Official & Security Alerts',
    description: 'KYC approval, account alerts & Pardais Party announcements',
  },
];

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function subscribeToDevicePush(): Promise<{
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  message: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { ok: false, permission: 'unsupported', message: 'Push notifications are not supported on this device browser.' };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      return { ok: false, permission: 'denied', message: 'Could not request notification permission.' };
    }
  }

  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      message: 'Notifications are blocked in browser settings. Enable them in site permissions to receive push alerts.',
    };
  }

  const firebaseToken = await auth.currentUser?.getIdToken().catch(() => '');
  if (!firebaseToken) {
    return { ok: false, permission, message: 'Sign in first to activate push notifications.' };
  }

  // Try full Service Worker Web Push (works in background / closed tab)
  if ('serviceWorker' in navigator && 'PushManager' in window) {
    try {
      const vapidRes = await api.get('/api/push/vapid-public-key');
      const publicKey = String(vapidRes.data?.publicKey || '').trim();
      if (publicKey) {
        const registration = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4000)),
        ]);
        if (registration && registration.pushManager) {
          let subscription = await registration.pushManager.getSubscription();
          if (!subscription) {
            subscription = await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(publicKey),
            });
          }
          const subJson = subscription.toJSON();
          await api.post('/api/notifications/push/subscribe', {
            firebaseToken,
            subscription: subJson,
            userAgent: navigator.userAgent,
          });
          return { ok: true, permission: 'granted', message: 'Device push notifications enabled!' };
        }
      }
    } catch (err) {
      console.warn('Web Push SW subscribe fallback to live OS notifications:', err);
    }
  }

  // Fallback: save preference so live WebSocket + Browser Notification API delivers OS alerts
  await api.post('/api/notifications/preferences/save', {
    firebaseToken,
    preferences: { pushEnabled: true },
  }).catch(() => undefined);

  return { ok: true, permission: 'granted', message: 'Real-time notifications enabled!' };
}

export async function unsubscribeFromDevicePush(): Promise<void> {
  const firebaseToken = await auth.currentUser?.getIdToken().catch(() => '');
  let endpoint = '';
  try {
    if ('serviceWorker' in navigator && 'PushManager' in window) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => undefined);
      }
    }
  } catch {
    // ignore
  }
  if (firebaseToken) {
    await api
      .post('/api/notifications/push/unsubscribe', { firebaseToken, endpoint })
      .catch(() => undefined);
  }
}

export function showNativeBrowserNotification(title: string, body: string, tag?: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  // Only fire direct OS notification if the tab is in the background or hidden (avoids double noise if SW didn't handle it)
  if (!document.hidden) return;
  try {
    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: tag || 'pardais-realtime',
    });
  } catch {
    // Some mobile browsers require ServiceWorkerRegistration.showNotification
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) =>
          reg.showNotification(title, {
            body,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: tag || 'pardais-realtime',
          }),
        )
        .catch(() => undefined);
    }
  }
}

let audioCtxRef: AudioContext | null = null;
export function playNotificationChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtxRef) audioCtxRef = new AudioCtx();
    const ctx = audioCtxRef;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(784, now);
    osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.11);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  } catch {
    // Ignore autoplay restriction until user interacts
  }
}

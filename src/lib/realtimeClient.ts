import { Capacitor } from '@capacitor/core';
import { auth } from '../firebase';

type EventHandler = (data: any) => void;

function resolveWebSocketUrl(): string {
  const explicit = String(import.meta.env?.VITE_API_BASE_URL || '').trim().replace(/\/$/, '');
  if (explicit) {
    return explicit.replace(/^http/i, 'ws') + '/ws/realtime';
  }
  try {
    if (Capacitor.isNativePlatform()) {
      return 'wss://api.pardaisparty.soulverseapps.com/ws/realtime';
    }
    if (typeof window !== 'undefined') {
      const host = String(window.location.hostname || '').toLowerCase();
      if (host.endsWith('pardaisparty.soulverseapps.com')) {
        return 'wss://api.pardaisparty.soulverseapps.com/ws/realtime';
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${window.location.host}/ws/realtime`;
    }
  } catch {
    // Fallback
  }
  return 'ws://localhost:3000/ws/realtime';
}

class PardaisRealtimeClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<EventHandler>>();
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private reconnectAttempts = 0;
  private shouldConnect = false;
  private connectedUid = '';
  private onlineUsers = new Set<string>();
  private isConnecting = false;

  on(event: string, handler: EventHandler): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set<EventHandler>();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  private emitLocal(event: string, data: any) {
    const set = this.listeners.get(event);
    if (!set) return;
    set.forEach((fn) => {
      try {
        fn(data);
      } catch {
        // isolate subscriber errors
      }
    });
  }

  isUserOnline(uid: string): boolean {
    return this.onlineUsers.has(uid);
  }

  getOnlineUsers(): Set<string> {
    return new Set(this.onlineUsers);
  }

  isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  connect(uid: string) {
    if (!uid) return;
    this.shouldConnect = true;
    if (this.connectedUid === uid && (this.isConnecting || (this.ws && this.ws.readyState === WebSocket.OPEN))) {
      return;
    }
    this.connectedUid = uid;
    void this.openSocket();
  }

  disconnect() {
    this.shouldConnect = false;
    this.connectedUid = '';
    this.isConnecting = false;
    this.onlineUsers.clear();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'user_logout');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  send(type: string, data: Record<string, any> = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify({ type, data }));
      return true;
    } catch {
      return false;
    }
  }

  sendTyping(targetUid: string, isTyping: boolean) {
    if (!targetUid) return;
    this.send('chat:typing', { targetUid, isTyping });
  }

  private async openSocket() {
    if (!this.shouldConnect || !auth.currentUser) return;
    if (this.isConnecting) return;
    this.isConnecting = true;

    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    let token = '';
    try {
      token = (await auth.currentUser.getIdToken()) || '';
    } catch {
      this.isConnecting = false;
      this.scheduleReconnect();
      return;
    }

    if (!token || !this.shouldConnect) {
      this.isConnecting = false;
      return;
    }

    try {
      const wsUrl = resolveWebSocketUrl();
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        this.isConnecting = false;
        this.reconnectAttempts = 0;
        try {
          ws.send(JSON.stringify({ type: 'auth', data: { firebaseToken: token } }));
        } catch {
          // ignore
        }
        if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
        this.pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'ping' }));
            } catch {
              // ignore
            }
          }
        }, 20_000);
        this.emitLocal('realtime:connected', { uid: this.connectedUid });
      };

      ws.onmessage = (ev) => {
        let parsed: any;
        try {
          parsed = JSON.parse(String(ev.data || ''));
        } catch {
          return;
        }
        const eventName = String(parsed?.event || '');
        const payload = parsed?.data ?? {};

        if (eventName === 'realtime:ready') {
          this.onlineUsers.clear();
          if (Array.isArray(payload.onlineUids)) {
            payload.onlineUids.forEach((u: string) => {
              if (u) this.onlineUsers.add(String(u));
            });
          }
          this.emitLocal('presence:snapshot', { onlineUids: Array.from(this.onlineUsers) });
        } else if (eventName === 'presence:update') {
          const uid = String(payload.uid || '');
          if (uid) {
            if (payload.online) this.onlineUsers.add(uid);
            else this.onlineUsers.delete(uid);
          }
        }
        if (eventName) {
          this.emitLocal(eventName, payload);
        }
      };

      ws.onclose = () => {
        this.isConnecting = false;
        if (this.pingTimer !== null) {
          window.clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        this.emitLocal('realtime:disconnected', {});
        if (this.shouldConnect) {
          this.scheduleReconnect();
        }
      };

      ws.onerror = () => {
        this.isConnecting = false;
      };
    } catch {
      this.isConnecting = false;
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (!this.shouldConnect) return;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    const delay = Math.min(15_000, 1000 * Math.pow(1.6, Math.min(this.reconnectAttempts, 6)));
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.openSocket();
    }, delay);
  }
}

export const realtimeClient = new PardaisRealtimeClient();

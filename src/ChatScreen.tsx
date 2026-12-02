import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  ChevronRight,
  Clock3,
  Crown,
  MessageCircle,
  Search,
  Send,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { api, resolveMediaUrl } from './lib/apiClient';
import { auth } from './firebase';
import { VerifiedBadge } from './components/VerifiedBadge';
import { realtimeClient } from './lib/realtimeClient';

export type ChatPerson = {
  uid: string;
  displayName: string;
  username: string;
  photoURL: string;
  publicId: string;
  level: number;
  vipLabel: string;
  verifiedTag?: boolean;
  isFollowing?: boolean;
  followsMe?: boolean;
  isFriend?: boolean;
  relationship?: 'none' | 'following' | 'friends';
  chatStatus?: 'none' | 'chat' | 'pending_outgoing' | 'pending_incoming';
  lastMessage?: string;
  lastMessageAt?: string;
  lastMessageAtMs?: number;
  unreadCount?: number;
  otherLastReadAtMs?: number;
  online?: boolean;
  requestId?: string;
  direction?: 'incoming' | 'outgoing';
};

type Message = {
  id: string;
  clientMsgId?: string;
  fromUid: string;
  text: string;
  createdAt: string;
  createdAtMs?: number;
  optimistic?: boolean;
};

type VisitProfilePayload = {
  id: string;
  uid: string;
  username: string;
  name: string;
  level: number;
  vip: string;
  dp: string;
  verifiedTag?: boolean;
  relationship?: 'none' | 'following' | 'friends';
};

type Props = {
  notify: (message: string) => void;
  onVisitProfile?: (member: VisitProfilePayload) => void;
  initialTarget?: ChatPerson | null;
  onClearInitialTarget?: () => void;
  onUnreadCountChange?: (totalUnread: number) => void;
};

function formatCompactTime(isoOrMs?: string | number): string {
  if (!isoOrMs) return '';
  const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export default function ChatScreen({
  notify,
  onVisitProfile,
  initialTarget,
  onClearInitialTarget,
  onUnreadCountChange,
}: Props) {
  const [tab, setTab] = useState<'Chats' | 'Requests'>('Chats');
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [directory, setDirectory] = useState<ChatPerson[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [chats, setChats] = useState<ChatPerson[]>([]);
  const [requests, setRequests] = useState<ChatPerson[]>([]);
  const [active, setActive] = useState<ChatPerson | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [requestTarget, setRequestTarget] = useState<ChatPerson | null>(null);
  const [requestText, setRequestText] = useState('');
  const [onlineSet, setOnlineSet] = useState<Set<string>>(() => realtimeClient.getOnlineUsers());
  const [typingByUid, setTypingByUid] = useState<Record<string, boolean>>({});
  const [activeOtherReadAtMs, setActiveOtherReadAtMs] = useState<number>(0);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const threadBodyRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<ChatPerson | null>(null);
  const typingTimersRef = useRef<Record<string, number>>({});
  const ownTypingTimerRef = useRef<number | null>(null);
  const ownTypingActiveRef = useRef(false);
  const ownTypingTargetRef = useRef('');

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const token = async () => {
    if (!auth.currentUser) throw new Error('Please sign in first.');
    return auth.currentUser.getIdToken();
  };

  // Report total unread messages + incoming message requests up to App shell badge
  useEffect(() => {
    if (!onUnreadCountChange) return;
    const unreadMsgs = chats.reduce((acc, c) => acc + Math.max(0, Number(c.unreadCount || 0)), 0);
    const incomingReqs = requests.filter((r) => r.direction === 'incoming').length;
    onUnreadCountChange(unreadMsgs + incomingReqs);
  }, [chats, requests, onUnreadCountChange]);

  const loadInbox = useCallback(async () => {
    try {
      const firebaseToken = await token();
      const r = await api.post('/api/chat/inbox', { firebaseToken });
      const nextChats: ChatPerson[] = Array.isArray(r.data?.chats) ? r.data.chats : [];
      const nextRequests: ChatPerson[] = Array.isArray(r.data?.requests) ? r.data.requests : [];
      setChats(nextChats);
      setRequests(nextRequests);
      setOnlineSet((prev) => {
        const merged = new Set(prev);
        nextChats.forEach((c) => {
          if (c.online) merged.add(c.uid);
        });
        return merged;
      });
      setErrorText('');
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not load chats.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDirectory = useCallback(async () => {
    if (!auth.currentUser) return;
    setDirectoryLoading(true);
    try {
      const firebaseToken = await token();
      const r = await api.post('/api/people/search', {
        firebaseToken,
        query: '',
        limit: 500,
      });
      setDirectory(Array.isArray(r.data?.users) ? r.data.users : []);
    } catch {
      setDirectory([]);
    } finally {
      setDirectoryLoading(false);
    }
  }, []);

  const markThreadRead = useCallback(async (targetUid: string) => {
    if (!targetUid) return;
    setChats((prev) =>
      prev.map((c) => (c.uid === targetUid ? { ...c, unreadCount: 0 } : c))
    );
    try {
      const firebaseToken = await token();
      await api.post('/api/chat/read', { firebaseToken, targetUid });
    } catch {
      // ignore transient error
    }
  }, []);

  const loadMessages = useCallback(
    async (person: ChatPerson, silent = false) => {
      setActive(person);
      if (!silent) {
        setMessages([]);
        setActiveOtherReadAtMs(Number(person.otherLastReadAtMs || 0));
      }
      setChats((prev) =>
        prev.map((c) => (c.uid === person.uid ? { ...c, unreadCount: 0 } : c))
      );
      try {
        const firebaseToken = await token();
        const r = await api.post('/api/chat/messages', {
          firebaseToken,
          targetUid: person.uid,
        });
        const list: Message[] = Array.isArray(r.data?.messages) ? r.data.messages : [];
        setMessages(list);
        if (typeof r.data?.otherLastReadAtMs === 'number') {
          setActiveOtherReadAtMs(r.data.otherLastReadAtMs);
        }
        if (typeof r.data?.online === 'boolean') {
          setOnlineSet((prev) => {
            const next = new Set(prev);
            if (r.data.online) next.add(person.uid);
            else next.delete(person.uid);
            return next;
          });
        }
      } catch (e) {
        if (!silent) notify(e instanceof Error ? e.message : 'Could not load messages.');
      }
    },
    [notify]
  );

  // Stop outgoing typing indicator cleanly
  const stopOwnTyping = useCallback(() => {
    if (ownTypingTimerRef.current !== null) {
      window.clearTimeout(ownTypingTimerRef.current);
      ownTypingTimerRef.current = null;
    }
    if (ownTypingActiveRef.current && ownTypingTargetRef.current) {
      realtimeClient.sendTyping(ownTypingTargetRef.current, false);
      ownTypingActiveRef.current = false;
      ownTypingTargetRef.current = '';
    }
  }, []);

  // Real-time WebSocket event subscriptions
  useEffect(() => {
    const myUid = auth.currentUser?.uid || '';

    const offMessage = realtimeClient.on('chat:message', (payload: any) => {
      if (!payload || !payload.id) return;
      const fromUid = String(payload.fromUid || '');
      const toUid = String(payload.toUid || '');
      const peerUid = fromUid === myUid ? toUid : fromUid;
      if (!peerUid) return;

      const msgTimeMs = Number(payload.createdAtMs || Date.now());
      const incomingMsg: Message = {
        id: String(payload.id),
        clientMsgId: payload.clientMsgId ? String(payload.clientMsgId) : undefined,
        fromUid,
        text: String(payload.text || ''),
        createdAt: String(payload.createdAt || new Date(msgTimeMs).toISOString()),
        createdAtMs: msgTimeMs,
        optimistic: false,
      };

      const isCurrentThread = activeRef.current?.uid === peerUid;
      if (isCurrentThread) {
        setMessages((prev) => {
          // Idempotent reconciliation: match by server id or optimistic clientMsgId
          const byIdIdx = prev.findIndex((m) => m.id === incomingMsg.id);
          if (byIdIdx >= 0) {
            const copy = prev.slice();
            copy[byIdIdx] = incomingMsg;
            return copy;
          }
          if (incomingMsg.clientMsgId) {
            const byClientIdx = prev.findIndex((m) => m.clientMsgId === incomingMsg.clientMsgId);
            if (byClientIdx >= 0) {
              const copy = prev.slice();
              copy[byClientIdx] = incomingMsg;
              return copy;
            }
          }
          return [...prev, incomingMsg];
        });
        if (fromUid === peerUid) {
          setTypingByUid((prev) => (prev[peerUid] ? { ...prev, [peerUid]: false } : prev));
          void markThreadRead(peerUid);
        }
      }

      // Update inbox list preview, move conversation to top, increment unread if not open
      setChats((prev) => {
        const idx = prev.findIndex((c) => c.uid === peerUid);
        if (idx < 0) {
          // Brand new conversation — fetch full inbox metadata
          void loadInbox();
          return prev;
        }
        const existing = prev[idx];
        const nextUnread =
          fromUid === myUid || isCurrentThread ? 0 : Number(existing.unreadCount || 0) + 1;
        const updated: ChatPerson = {
          ...existing,
          lastMessage: incomingMsg.text,
          lastMessageAt: incomingMsg.createdAt,
          lastMessageAtMs: msgTimeMs,
          unreadCount: nextUnread,
        };
        const rest = prev.filter((_, i) => i !== idx);
        return [updated, ...rest];
      });
    });

    const offRequest = realtimeClient.on('chat:request', () => {
      void loadInbox();
    });

    const offRequestUpdated = realtimeClient.on('chat:request_updated', () => {
      void loadInbox();
    });

    const offTyping = realtimeClient.on('chat:typing', (payload: any) => {
      const fromUid = String(payload?.fromUid || '');
      if (!fromUid) return;
      const isTyping = Boolean(payload?.isTyping);
      if (typingTimersRef.current[fromUid]) {
        window.clearTimeout(typingTimersRef.current[fromUid]);
        delete typingTimersRef.current[fromUid];
      }
      setTypingByUid((prev) => ({ ...prev, [fromUid]: isTyping }));
      if (isTyping) {
        typingTimersRef.current[fromUid] = window.setTimeout(() => {
          setTypingByUid((prev) => ({ ...prev, [fromUid]: false }));
          delete typingTimersRef.current[fromUid];
        }, 3500);
      }
    });

    const offRead = realtimeClient.on('chat:read', (payload: any) => {
      const byUid = String(payload?.byUid || '');
      const readAtMs = Number(payload?.readAtMs || Date.now());
      if (!byUid) return;
      if (activeRef.current?.uid === byUid) {
        setActiveOtherReadAtMs((prev) => Math.max(prev, readAtMs));
      }
      setChats((prev) =>
        prev.map((c) =>
          c.uid === byUid
            ? { ...c, otherLastReadAtMs: Math.max(Number(c.otherLastReadAtMs || 0), readAtMs) }
            : c
        )
      );
    });

    const offPresenceSnap = realtimeClient.on('presence:snapshot', (payload: any) => {
      if (Array.isArray(payload?.onlineUids)) {
        setOnlineSet(new Set(payload.onlineUids.map((u: any) => String(u))));
      }
    });

    const offPresenceUpdate = realtimeClient.on('presence:update', (payload: any) => {
      const uid = String(payload?.uid || '');
      if (!uid) return;
      setOnlineSet((prev) => {
        const next = new Set(prev);
        if (payload.online) next.add(uid);
        else next.delete(uid);
        return next;
      });
    });

    const offReady = realtimeClient.on('realtime:ready', () => {
      // Sync state on WebSocket reconnect so zero messages are ever missed
      void loadInbox();
      if (activeRef.current) {
        void loadMessages(activeRef.current, true);
      }
    });

    return () => {
      offMessage();
      offRequest();
      offRequestUpdated();
      offTyping();
      offRead();
      offPresenceSnap();
      offPresenceUpdate();
      offReady();
      Object.values(typingTimersRef.current).forEach((t) => window.clearTimeout(t));
      typingTimersRef.current = {};
      stopOwnTyping();
    };
  }, [loadInbox, loadMessages, markThreadRead, stopOwnTyping]);

  // Initial load + gentle fallback sync ONLY when WebSocket is disconnected
  useEffect(() => {
    void loadInbox();
    const t = window.setInterval(() => {
      if (!realtimeClient.isConnected()) {
        void loadInbox();
        if (activeRef.current) {
          void loadMessages(activeRef.current, true);
        }
      }
    }, 20000);
    return () => window.clearInterval(t);
  }, [loadInbox, loadMessages]);

  // Auto-scroll to latest message or typing bubble
  useEffect(() => {
    const el = threadBodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, active?.uid, active ? typingByUid[active.uid] : false]);

  // Clear outgoing typing signal when switching threads
  useEffect(() => {
    return () => {
      stopOwnTyping();
    };
  }, [active?.uid, stopOwnTyping]);

  useEffect(() => {
    if (!searchExpanded && !query.trim()) return;
    if (directory.length === 0) {
      void loadDirectory();
    }
  }, [searchExpanded, query, directory.length, loadDirectory]);

  // Handle opening a chat or message request directly from Global Search / Visited Profile / Push Notification
  useEffect(() => {
    if (!initialTarget || !initialTarget.uid) return;
    const existingChat = chats.find((c) => c.uid === initialTarget.uid);
    if (existingChat || initialTarget.chatStatus === 'chat') {
      void loadMessages(existingChat || initialTarget);
    } else if (initialTarget.chatStatus === 'pending_incoming') {
      setTab('Requests');
      notify(`${initialTarget.displayName} sent you a message request. Tap Accept to start chatting.`);
    } else if (initialTarget.chatStatus === 'pending_outgoing') {
      setTab('Requests');
      notify(`Waiting for ${initialTarget.displayName} to accept your message request.`);
    } else {
      setRequestTarget(initialTarget);
      setRequestText('');
    }
    onClearInitialTarget?.();
  }, [initialTarget, chats, loadMessages, notify, onClearInitialTarget]);

  const chatUidSet = useMemo(() => new Set(chats.map((c) => c.uid)), [chats]);
  const incomingByUid = useMemo(() => {
    const m = new Map<string, ChatPerson>();
    requests.forEach((r) => {
      if (r.direction === 'incoming') m.set(r.uid, r);
    });
    return m;
  }, [requests]);
  const outgoingUidSet = useMemo(
    () => new Set(requests.filter((r) => r.direction === 'outgoing').map((r) => r.uid)),
    [requests]
  );

  const filteredDirectory = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = directory.filter((p) => {
      if (!q) return true;
      return [p.displayName, p.username, p.publicId, p.uid].some((v) =>
        String(v || '').toLowerCase().includes(q)
      );
    });
    return list;
  }, [directory, query]);

  const submitMessageRequest = async (person: ChatPerson, customText?: string) => {
    setBusy(true);
    try {
      const firebaseToken = await token();
      const text =
        (customText || '').trim() ||
        'Hi! I would like to connect with you on Pardais Party.';
      const res = await api.post('/api/chat/request', {
        firebaseToken,
        targetUid: person.uid,
        text,
      });
      setRequestTarget(null);
      setRequestText('');
      await loadInbox();
      if (searchExpanded) void loadDirectory();
      if (res.data?.chat) {
        notify('Chat opened!');
        await loadMessages(person);
      } else {
        notify(`Message request sent to ${person.displayName}. Chat begins once accepted.`);
        setTab('Requests');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send request.');
    } finally {
      setBusy(false);
    }
  };

  const respond = async (person: ChatPerson, action: 'accept' | 'decline') => {
    if (!person.requestId) return;
    setBusy(true);
    try {
      const firebaseToken = await token();
      await api.post('/api/chat/respond', {
        firebaseToken,
        requestId: person.requestId,
        action,
      });
      notify(action === 'accept' ? 'Request accepted! Chat started.' : 'Request declined.');
      await loadInbox();
      if (searchExpanded) void loadDirectory();
      if (action === 'accept') await loadMessages(person);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update request.');
    } finally {
      setBusy(false);
    }
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    if (!active) return;
    const hasText = value.trim().length > 0;
    if (hasText) {
      if (!ownTypingActiveRef.current || ownTypingTargetRef.current !== active.uid) {
        realtimeClient.sendTyping(active.uid, true);
        ownTypingActiveRef.current = true;
        ownTypingTargetRef.current = active.uid;
      }
      if (ownTypingTimerRef.current !== null) {
        window.clearTimeout(ownTypingTimerRef.current);
      }
      ownTypingTimerRef.current = window.setTimeout(() => {
        stopOwnTyping();
      }, 2200);
    } else {
      stopOwnTyping();
    }
  };

  const send = async () => {
    const trimmed = draft.trim();
    if (!active || !trimmed) return;
    const myUid = auth.currentUser?.uid || '';
    const targetUid = active.uid;
    const clientMsgId = `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();

    stopOwnTyping();
    setDraft('');

    const optimisticMsg: Message = {
      id: clientMsgId,
      clientMsgId,
      fromUid: myUid,
      text: trimmed,
      createdAt: nowIso,
      createdAtMs: nowMs,
      optimistic: true,
    };

    // Optimistic append
    setMessages((prev) => [...prev, optimisticMsg]);
    setChats((prev) => {
      const idx = prev.findIndex((c) => c.uid === targetUid);
      if (idx < 0) return prev;
      const updated: ChatPerson = {
        ...prev[idx],
        lastMessage: trimmed,
        lastMessageAt: nowIso,
        lastMessageAtMs: nowMs,
        unreadCount: 0,
      };
      return [updated, ...prev.filter((_, i) => i !== idx)];
    });

    try {
      const firebaseToken = await token();
      const res = await api.post('/api/chat/send', {
        firebaseToken,
        targetUid,
        text: trimmed,
        clientMsgId,
      });
      const confirmed = res.data?.message;
      if (confirmed?.id) {
        setMessages((prev) => {
          const alreadyHasServerId = prev.some((m) => m.id === confirmed.id);
          if (alreadyHasServerId) {
            // WS already delivered it; remove any leftover optimistic duplicate
            return prev.filter((m) => !(m.optimistic && m.clientMsgId === clientMsgId));
          }
          return prev.map((m) =>
            m.clientMsgId === clientMsgId
              ? {
                  id: String(confirmed.id),
                  clientMsgId,
                  fromUid: String(confirmed.fromUid || myUid),
                  text: String(confirmed.text || trimmed),
                  createdAt: String(confirmed.createdAt || nowIso),
                  createdAtMs: Number(confirmed.createdAtMs || nowMs),
                  optimistic: false,
                }
              : m
          );
        });
      }
    } catch (e) {
      // Roll back optimistic message on failure
      setMessages((prev) => prev.filter((m) => m.clientMsgId !== clientMsgId));
      setDraft(trimmed);
      notify(e instanceof Error ? e.message : 'Message could not be sent.');
    }
  };

  const visitUser = (p: ChatPerson) => {
    if (!onVisitProfile) return;
    const avatarSrc = p.photoURL ? resolveMediaUrl(p.photoURL) : '';
    onVisitProfile({
      id: p.publicId || p.uid.slice(0, 8),
      uid: p.uid,
      username: p.username || 'member',
      name: p.displayName || 'Pardais Member',
      level: Number(p.level ?? 0),
      vip: p.vipLabel || '',
      dp: avatarSrc,
      verifiedTag: Boolean(p.verifiedTag),
      relationship: p.relationship,
    });
  };

  const isOnline = (p: ChatPerson) => onlineSet.has(p.uid) || Boolean(p.online);

  const avatar = (p: ChatPerson, clickable = true) => {
    const src = p.photoURL ? resolveMediaUrl(p.photoURL) : '';
    const online = isOnline(p);
    const inner = (
      <>
        {src ? (
          <img src={src} alt={p.displayName || 'Member'} referrerPolicy="no-referrer" />
        ) : (
          <UserRound />
        )}
        {online && <span className="pp-online-dot" aria-label="Online" />}
      </>
    );
    if (clickable && onVisitProfile) {
      return (
        <span
          role="button"
          tabIndex={0}
          className="chat-avatar chat-avatar-clickable"
          title={`Visit ${p.displayName}'s profile`}
          onClick={(e) => {
            e.stopPropagation();
            visitUser(p);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.stopPropagation();
              visitUser(p);
            }
          }}
        >
          {inner}
        </span>
      );
    }
    return <span className="chat-avatar">{inner}</span>;
  };

  const personLine = (p: ChatPerson, showPresenceSubtitle = false) => {
    const online = isOnline(p);
    const typing = Boolean(typingByUid[p.uid]);
    return (
      <span className="chat-person-label">
        <b style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          <span>{p.displayName || 'Pardais Member'}</span>
          <VerifiedBadge verified={p.verifiedTag} size="xs" />
          <span className="pp-lvl-chip">Lv.{Number(p.level ?? 0)}</span>
          {p.vipLabel && (
            <span className="pp-vip-chip has-vip">
              <Crown size={9} /> {p.vipLabel}
            </span>
          )}
        </b>
        {showPresenceSubtitle ? (
          typing ? (
            <small className="pp-typing-text">typing…</small>
          ) : online ? (
            <small className="pp-online-text">Active now</small>
          ) : (
            <small>
              @{p.username || 'member'} · ID {p.publicId || p.uid.slice(0, 8)}
            </small>
          )
        ) : (
          <small>
            @{p.username || 'member'} · ID {p.publicId || p.uid.slice(0, 8)}
            {p.relationship === 'friends'
              ? ' · Friends'
              : p.relationship === 'following'
                ? ' · Following'
                : ''}
          </small>
        )}
      </span>
    );
  };

  if (active) {
    const isPeerTyping = Boolean(typingByUid[active.uid]);
    return (
      <section className="chat-page chat-thread">
        <div className="chat-thread-head">
          <button
            type="button"
            className="chat-back"
            onClick={() => {
              stopOwnTyping();
              setActive(null);
            }}
          >
            ‹
          </button>
          <div
            className="chat-thread-person"
            role="button"
            tabIndex={0}
            onClick={() => visitUser(active)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') visitUser(active);
            }}
          >
            {avatar(active, false)}
            {personLine(active, true)}
          </div>
        </div>
        <div className="chat-thread-body" ref={threadBodyRef}>
          {messages.length ? (
            messages.map((m) => {
              const isMine = m.fromUid === auth.currentUser?.uid;
              const msgTimeMs = Number(
                m.createdAtMs || (m.createdAt ? new Date(m.createdAt).getTime() : 0)
              );
              const isSeen = isMine && !m.optimistic && activeOtherReadAtMs >= msgTimeMs && msgTimeMs > 0;
              return (
                <div key={m.id} className={'chat-bubble-row ' + (isMine ? 'mine' : '')}>
                  <div className={`chat-bubble ${m.optimistic ? 'is-sending' : ''}`}>
                    {m.text}
                    <small className="pp-bubble-meta">
                      <span>
                        {m.createdAt
                          ? new Date(m.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : ''}
                      </span>
                      {isMine && (
                        <span
                          className={`pp-read-ticks ${isSeen ? 'seen' : ''}`}
                          aria-label={m.optimistic ? 'Sending' : isSeen ? 'Seen' : 'Delivered'}
                        >
                          {m.optimistic ? (
                            <Clock3 size={11} />
                          ) : isSeen ? (
                            <CheckCheck size={12} />
                          ) : (
                            <Check size={12} />
                          )}
                        </span>
                      )}
                    </small>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="video-empty-card">
              <MessageCircle />
              <b>No messages yet</b>
              <small>Start the conversation.</small>
            </div>
          )}
          {isPeerTyping && (
            <div className="chat-bubble-row">
              <div className="chat-bubble pp-typing-bubble" aria-label="Typing">
                <span />
                <span />
                <span />
              </div>
            </div>
          )}
        </div>
        <div className="chat-composer">
          <input
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="Write a message…"
          />
          <button
            type="button"
            className="chat-send-btn"
            disabled={!draft.trim()}
            onClick={() => void send()}
          >
            <Send />
          </button>
        </div>
      </section>
    );
  }

  const showDirectory = searchExpanded || query.trim().length > 0;
  const totalUnreadMsgs = chats.reduce((acc, c) => acc + Math.max(0, Number(c.unreadCount || 0)), 0);

  return (
    <section className="chat-page">
      <div className="chat-page-heading">
        <div>
          <span className="eyebrow">PARDAIS PARTY</span>
          <h1>Messages</h1>
          <p>Real-time messaging with instant delivery, typing status &amp; read receipts.</p>
        </div>
        <button
          type="button"
          className={`chat-global-search-toggle ${showDirectory ? 'active' : ''}`}
          aria-label="Global Member Search"
          onClick={() => {
            const next = !showDirectory;
            setSearchExpanded(next);
            if (next) {
              void loadDirectory();
              window.setTimeout(() => searchInputRef.current?.focus(), 60);
            } else {
              setQuery('');
            }
          }}
        >
          <Search size={17} />
          <span>{showDirectory ? 'Close' : 'Search All'}</span>
        </button>
      </div>

      <div className="chat-search-wrap">
        <Search />
        <input
          ref={searchInputRef}
          value={query}
          onFocus={() => {
            setSearchExpanded(true);
            if (directory.length === 0) void loadDirectory();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!searchExpanded) setSearchExpanded(true);
          }}
          placeholder="Search all users by name, @username or ID…"
        />
        {(query || searchExpanded) && (
          <button
            type="button"
            aria-label="Close search"
            onClick={() => {
              setQuery('');
              setSearchExpanded(false);
            }}
          >
            <X />
          </button>
        )}
      </div>

      {requestTarget && (
        <div className="pp-inbox-req-card">
          <div className="pp-inbox-req-head">
            <div className="pp-inbox-req-user">
              {avatar(requestTarget)}
              {personLine(requestTarget)}
            </div>
            <button
              type="button"
              className="pp-inbox-req-close"
              aria-label="Cancel message request"
              onClick={() => setRequestTarget(null)}
            >
              <X size={15} />
            </button>
          </div>
          <small>
            Send a message request. Once <b>{requestTarget.displayName}</b> accepts, your chat
            will start automatically.
          </small>
          <div className="pp-inbox-req-row">
            <input
              autoFocus
              value={requestText}
              onChange={(e) => setRequestText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitMessageRequest(requestTarget, requestText);
              }}
              placeholder="Write your first message…"
              maxLength={400}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void submitMessageRequest(requestTarget, requestText)}
            >
              <Send size={14} />
              <span>{busy ? 'Sending…' : 'Send Request'}</span>
            </button>
          </div>
        </div>
      )}

      {showDirectory && (
        <div className="chat-directory">
          <div className="chat-section-label">
            <span>
              {query.trim()
                ? `MATCHING MEMBERS · ${filteredDirectory.length}`
                : `ALL REGISTERED MEMBERS · ${filteredDirectory.length}`}
            </span>
            <small>Tap photo to visit profile</small>
          </div>
          {directoryLoading && !directory.length ? (
            <small className="chat-dir-note">Loading all Pardais Party accounts…</small>
          ) : filteredDirectory.length === 0 ? (
            <small className="chat-dir-note">No matching members found.</small>
          ) : (
            <div className="chat-directory-scroll">
              {filteredDirectory.map((p) => {
                const isChat = chatUidSet.has(p.uid) || p.chatStatus === 'chat';
                const incomingReq = incomingByUid.get(p.uid);
                const isIncoming =
                  Boolean(incomingReq) || p.chatStatus === 'pending_incoming';
                const isOutgoing =
                  outgoingUidSet.has(p.uid) || p.chatStatus === 'pending_outgoing';

                return (
                  <div className="chat-person-row" key={p.uid}>
                    {avatar(p)}
                    <div
                      className="chat-person-click-area"
                      role="button"
                      tabIndex={0}
                      onClick={() => visitUser(p)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') visitUser(p);
                      }}
                    >
                      {personLine(p)}
                    </div>
                    {isChat ? (
                      <button
                        type="button"
                        className="chat-mini-action is-chat"
                        disabled={busy}
                        onClick={() => void loadMessages(p)}
                      >
                        Open Chat
                      </button>
                    ) : isIncoming ? (
                      <button
                        type="button"
                        className="chat-mini-action is-accept"
                        disabled={busy}
                        onClick={() =>
                          void respond(
                            incomingReq || { ...p, requestId: p.requestId },
                            'accept'
                          )
                        }
                      >
                        Accept
                      </button>
                    ) : isOutgoing ? (
                      <span className="chat-mini-pill">Requested</span>
                    ) : (
                      <button
                        type="button"
                        className="chat-mini-action"
                        disabled={busy}
                        onClick={() => {
                          setRequestTarget(p);
                          setRequestText('');
                        }}
                      >
                        Message Request
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="chat-tabs">
        <button
          type="button"
          className={tab === 'Chats' ? 'active' : ''}
          onClick={() => setTab('Chats')}
        >
          Chats <span>{totalUnreadMsgs > 0 ? totalUnreadMsgs : chats.length}</span>
        </button>
        <button
          type="button"
          className={tab === 'Requests' ? 'active' : ''}
          onClick={() => setTab('Requests')}
        >
          Requests <span>{requests.length}</span>
        </button>
      </div>

      {loading ? (
        <p>Loading messages…</p>
      ) : errorText ? (
        <p>{errorText}</p>
      ) : tab === 'Chats' ? (
        <div className="chat-list">
          {chats.map((p) => {
            const unread = Math.max(0, Number(p.unreadCount || 0));
            const isTyping = Boolean(typingByUid[p.uid]);
            const timeLabel = formatCompactTime(p.lastMessageAtMs || p.lastMessageAt);
            return (
              <button
                type="button"
                className={`chat-list-row ${unread > 0 ? 'has-unread' : ''}`}
                key={p.uid}
                onClick={() => void loadMessages(p)}
              >
                {avatar(p)}
                {personLine(p)}
                <div className="pp-chat-row-right">
                  {timeLabel && <span className="pp-chat-time">{timeLabel}</span>}
                  {isTyping ? (
                    <small className="chat-last-preview pp-typing-text">typing…</small>
                  ) : (
                    <small className="chat-last-preview">{p.lastMessage || 'Open chat'}</small>
                  )}
                </div>
                {unread > 0 ? (
                  <span className="pp-chat-unread-badge">{unread > 99 ? '99+' : unread}</span>
                ) : (
                  <ChevronRight />
                )}
              </button>
            );
          })}
          {!chats.length && (
            <div className="video-empty-card">
              <MessageCircle />
              <b>No chats yet</b>
              <small>Tap Search All above to find any member and send a message request.</small>
            </div>
          )}
        </div>
      ) : (
        <div className="chat-list">
          {requests.map((p) => (
            <article className="chat-request-card" key={p.requestId}>
              {avatar(p)}
              <div className="chat-request-meta">
                {personLine(p)}
                <small>
                  {p.direction === 'incoming'
                    ? p.lastMessage || 'Wants to message you'
                    : p.lastMessage || 'Waiting for acceptance'}
                </small>
              </div>
              {p.direction === 'incoming' ? (
                <div className="chat-request-actions">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void respond(p, 'accept')}
                  >
                    <Check /> Accept
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void respond(p, 'decline')}
                  >
                    Decline
                  </button>
                </div>
              ) : (
                <span className="chat-request-pending">
                  <Clock3 size={14} /> Pending
                </span>
              )}
            </article>
          ))}
          {!requests.length && (
            <div className="video-empty-card">
              <Users />
              <b>No message requests</b>
              <small>Incoming and sent message requests will appear here.</small>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
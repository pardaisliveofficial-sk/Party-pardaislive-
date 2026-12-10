import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCheck,
  ChevronRight,
  Clock3,
  Copy,
  Crown,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Link2,
  Maximize2,
  MessageCircle,
  Mic,
  Paperclip,
  Phone,
  PhoneCall,
  PhoneMissed,
  Search,
  Send,
  Square,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { api, resolveMediaUrl } from './lib/apiClient';
import { auth } from './firebase';
import { VerifiedBadge } from './components/VerifiedBadge';
import { realtimeClient } from './lib/realtimeClient';
import { useKeyboardOffset } from './lib/useKeyboardOffset';
import {
  ChatCameraModal,
  ChatLinkShareModal,
  VoiceNoteBubblePlayer,
  compressImageBlobForChat,
  extractDomainLabel,
  extractVideoInfo,
  formatMmSs,
  normalizeSafeHttpUrl,
  renderTextWithLinks,
} from './components/ChatMediaHelpers';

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

export type MessageType = 'text' | 'image' | 'voice' | 'video' | 'link' | 'call';

type Message = {
  id: string;
  clientMsgId?: string;
  fromUid: string;
  messageType?: MessageType;
  text: string;
  mediaUrl?: string;
  mediaThumbUrl?: string;
  mediaMime?: string;
  mediaSize?: number;
  mediaDurationSec?: number;
  mediaWaveform?: number[];
  linkUrl?: string;
  linkTitle?: string;
  callId?: string;
  callStatus?: 'completed' | 'missed' | 'declined' | '';
  callDurationSec?: number;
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
  onActiveThreadChange?: (isOpen: boolean) => void;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
  onStartVoiceCall?: (person: ChatPerson) => void;
  activeCallPeerUid?: string;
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

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read recorded media.'));
    reader.onload = () => {
      const str = String(reader.result || '');
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.readAsDataURL(blob);
  });
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function resampleWaveform(samples: number[], targetCount = 28): number[] {
  if (!samples.length) {
    return Array.from({ length: targetCount }, (_, i) => 24 + ((i * 17) % 52));
  }
  const out: number[] = [];
  for (let i = 0; i < targetCount; i += 1) {
    const start = Math.floor((i * samples.length) / targetCount);
    const end = Math.max(start + 1, Math.floor(((i + 1) * samples.length) / targetCount));
    let maxVal = 0;
    for (let j = start; j < end && j < samples.length; j += 1) {
      if (samples[j] > maxVal) maxVal = samples[j];
    }
    out.push(Math.max(14, Math.min(100, Math.round(maxVal))));
  }
  return out;
}

export default function ChatScreen({
  notify,
  onVisitProfile,
  initialTarget,
  onClearInitialTarget,
  onUnreadCountChange,
  onActiveThreadChange,
  onRegisterBackHandler,
  onStartVoiceCall,
  activeCallPeerUid,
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

  // Rich Chat Media & Voice Note states
  const [attachOpen, setAttachOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [galleryPreview, setGalleryPreview] = useState<{
    blob: Blob;
    previewUrl: string;
    caption: string;
  } | null>(null);
  const [mediaViewer, setMediaViewer] = useState<{
    kind: 'image' | 'video';
    url: string;
    caption?: string;
  } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    label: string;
    percent: number;
  } | null>(null);

  // Voice Note Recorder state
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'preview'>('idle');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingBars, setRecordingBars] = useState<number[]>(() => Array(20).fill(18));
  const [recordedVoice, setRecordedVoice] = useState<{
    blob: Blob;
    previewUrl: string;
    mime: string;
    durationSec: number;
    waveform: number[];
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const composerInputRef = useRef<HTMLInputElement>(null);
  const composerBlurTimerRef = useRef<number | null>(null);
  const [composerFocused, setComposerFocused] = useState(false);
  const { keyboardOffset: chatKbOffset } = useKeyboardOffset(Boolean(active));
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const threadBodyRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<ChatPerson | null>(null);
  const typingTimersRef = useRef<Record<string, number>>({});
  const ownTypingTimerRef = useRef<number | null>(null);
  const ownTypingActiveRef = useRef(false);
  const ownTypingTargetRef = useRef('');

  // Voice recording refs
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const recorderStartMsRef = useRef<number>(0);
  const recorderTimerRef = useRef<number | null>(null);
  const recorderAudioCtxRef = useRef<AudioContext | null>(null);
  const recorderSamplesRef = useRef<number[]>([]);
  const recorderSendImmediatelyRef = useRef(false);
  const recorderCanceledRef = useRef(false);
  const recorderMimeRef = useRef('audio/webm');

  useEffect(() => {
    activeRef.current = active;
    onActiveThreadChange?.(Boolean(active));
    setAttachOpen(false);
  }, [active, onActiveThreadChange]);

  useEffect(() => {
    return () => {
      onActiveThreadChange?.(false);
    };
  }, [onActiveThreadChange]);

  const cleanupRecorderResources = useCallback(() => {
    if (recorderTimerRef.current !== null) {
      window.clearInterval(recorderTimerRef.current);
      recorderTimerRef.current = null;
    }
    if (recorderAudioCtxRef.current) {
      try {
        void recorderAudioCtxRef.current.close();
      } catch {
        // ignore
      }
      recorderAudioCtxRef.current = null;
    }
    if (recorderStreamRef.current) {
      recorderStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      recorderStreamRef.current = null;
    }
    recorderRef.current = null;
  }, []);

  const cancelVoiceRecording = useCallback(() => {
    recorderCanceledRef.current = true;
    recorderSendImmediatelyRef.current = false;
    try {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    cleanupRecorderResources();
    setRecordedVoice((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    setRecordingState('idle');
    setRecordingSeconds(0);
    setRecordingBars(Array(20).fill(18));
  }, [cleanupRecorderResources]);

  useEffect(() => {
    return () => {
      cancelVoiceRecording();
    };
  }, [cancelVoiceRecording]);

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (mediaViewer) {
        setMediaViewer(null);
        return true;
      }
      if (cameraOpen) {
        setCameraOpen(false);
        return true;
      }
      if (linkModalOpen) {
        setLinkModalOpen(false);
        return true;
      }
      if (galleryPreview) {
        URL.revokeObjectURL(galleryPreview.previewUrl);
        setGalleryPreview(null);
        return true;
      }
      if (recordingState !== 'idle') {
        cancelVoiceRecording();
        return true;
      }
      if (attachOpen) {
        setAttachOpen(false);
        return true;
      }
      if (activeRef.current) {
        setActive(null);
        return true;
      }
      if (requestTarget) {
        setRequestTarget(null);
        return true;
      }
      if (searchExpanded || query.trim()) {
        setSearchExpanded(false);
        setQuery('');
        return true;
      }
      return false;
    });
    return () => {
      onRegisterBackHandler(null);
    };
  }, [
    onRegisterBackHandler,
    mediaViewer,
    cameraOpen,
    linkModalOpen,
    galleryPreview,
    recordingState,
    attachOpen,
    requestTarget,
    searchExpanded,
    query,
    cancelVoiceRecording,
  ]);

  const token = async () => {
    if (!auth.currentUser) throw new Error('Please sign in first.');
    return auth.currentUser.getIdToken();
  };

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
      prev.map((c) => (c.uid === targetUid ? { ...c, unreadCount: 0 } : c)),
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
        prev.map((c) => (c.uid === person.uid ? { ...c, unreadCount: 0 } : c)),
      );
      try {
        const firebaseToken = await token();
        const [r, cacheRes] = await Promise.all([
          api.post('/api/chat/messages', {
            firebaseToken,
            targetUid: person.uid,
          }),
          api
            .post('/api/chat/rich-cache/list', {
              firebaseToken,
              targetUid: person.uid,
            })
            .catch(() => ({ data: { items: [] } })),
        ]);

        const rawList: Message[] = Array.isArray(r.data?.messages) ? r.data.messages : [];
        const cacheItems: Array<{ id?: string; clientMsgId?: string; data?: Record<string, any> }> =
          Array.isArray(cacheRes?.data?.items) ? cacheRes.data.items : [];
        const cacheById = new Map<string, Record<string, any>>();
        cacheItems.forEach((item) => {
          if (item.id && item.data) cacheById.set(item.id, item.data);
          if (item.clientMsgId && item.data) cacheById.set(item.clientMsgId, item.data);
        });

        const mergedList = rawList.map((m) => {
          if (m.messageType && m.messageType !== 'text') return m;
          const cached = cacheById.get(m.id) || (m.clientMsgId ? cacheById.get(m.clientMsgId) : undefined);
          return cached ? { ...m, ...cached } : m;
        });

        setMessages(mergedList);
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
    [notify],
  );

  useEffect(() => {
    const onPullRefresh = () => {
      void loadInbox();
      if (activeRef.current) {
        void loadMessages(activeRef.current, true);
      } else {
        void loadDirectory();
      }
    };
    window.addEventListener('pardais:pull-refresh', onPullRefresh);
    return () => window.removeEventListener('pardais:pull-refresh', onPullRefresh);
  }, [loadInbox, loadMessages, loadDirectory]);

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
        messageType: payload.messageType || 'text',
        text: String(payload.text || ''),
        mediaUrl: payload.mediaUrl,
        mediaThumbUrl: payload.mediaThumbUrl,
        mediaMime: payload.mediaMime,
        mediaSize: payload.mediaSize,
        mediaDurationSec: payload.mediaDurationSec,
        mediaWaveform: payload.mediaWaveform,
        linkUrl: payload.linkUrl,
        linkTitle: payload.linkTitle,
        callId: payload.callId,
        callStatus: payload.callStatus,
        callDurationSec: payload.callDurationSec,
        createdAt: String(payload.createdAt || new Date(msgTimeMs).toISOString()),
        createdAtMs: msgTimeMs,
        optimistic: false,
      };

      const isCurrentThread = activeRef.current?.uid === peerUid;
      if (isCurrentThread) {
        setMessages((prev) => {
          const byIdIdx = prev.findIndex((m) => m.id === incomingMsg.id);
          if (byIdIdx >= 0) {
            const copy = prev.slice();
            copy[byIdIdx] = { ...prev[byIdIdx], ...incomingMsg };
            return copy;
          }
          if (incomingMsg.clientMsgId) {
            const byClientIdx = prev.findIndex((m) => m.clientMsgId === incomingMsg.clientMsgId);
            if (byClientIdx >= 0) {
              const copy = prev.slice();
              const existing = prev[byClientIdx];
              copy[byClientIdx] =
                incomingMsg.messageType === 'text' && existing.messageType && existing.messageType !== 'text'
                  ? { ...existing, id: incomingMsg.id, optimistic: false }
                  : incomingMsg;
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

      setChats((prev) => {
        const idx = prev.findIndex((c) => c.uid === peerUid);
        if (idx < 0) {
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
            : c,
        ),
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

  useEffect(() => {
    const el = threadBodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, active?.uid, active ? typingByUid[active.uid] : false]);

  useEffect(() => {
    return () => {
      stopOwnTyping();
      cancelVoiceRecording();
    };
  }, [active?.uid, stopOwnTyping, cancelVoiceRecording]);

  useEffect(() => {
    if (!searchExpanded && !query.trim()) return;
    if (directory.length === 0) {
      void loadDirectory();
    }
  }, [searchExpanded, query, directory.length, loadDirectory]);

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
    [requests],
  );

  const filteredDirectory = useMemo(() => {
    const q = query.trim().toLowerCase();
    return directory.filter((p) => {
      if (!q) return true;
      return [p.displayName, p.username, p.publicId, p.uid].some((v) =>
        String(v || '').toLowerCase().includes(q),
      );
    });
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

  const sendRichPayload = useCallback(
    async (
      payload: Omit<Message, 'id' | 'fromUid' | 'createdAt' | 'createdAtMs' | 'optimistic'>,
      opts?: { restoreDraftOnError?: string },
    ) => {
      if (!activeRef.current) return;
      const targetUid = activeRef.current.uid;
      const myUid = auth.currentUser?.uid || '';
      const clientMsgId = `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const nowIso = new Date().toISOString();
      const nowMs = Date.now();

      const optimisticMsg: Message = {
        id: clientMsgId,
        clientMsgId,
        fromUid: myUid,
        ...payload,
        createdAt: nowIso,
        createdAtMs: nowMs,
        optimistic: true,
      };

      setMessages((prev) => [...prev, optimisticMsg]);
      setChats((prev) => {
        const idx = prev.findIndex((c) => c.uid === targetUid);
        if (idx < 0) return prev;
        const updated: ChatPerson = {
          ...prev[idx],
          lastMessage: payload.text,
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
          clientMsgId,
          ...payload,
        });
        const confirmed = res.data?.message;
        const serverHasRich = Boolean(confirmed?.messageType && confirmed.messageType !== 'text');
        if (!serverHasRich && payload.messageType && payload.messageType !== 'text') {
          void api
            .post('/api/chat/rich-cache', {
              firebaseToken,
              targetUid,
              clientMsgId,
              id: confirmed?.id || '',
              payload,
            })
            .catch(() => undefined);
        }
        if (confirmed?.id) {
          setMessages((prev) => {
            const alreadyHasServerId = prev.some((m) => m.id === confirmed.id);
            if (alreadyHasServerId) {
              return prev.filter((m) => !(m.optimistic && m.clientMsgId === clientMsgId));
            }
            return prev.map((m) =>
              m.clientMsgId === clientMsgId
                ? {
                    ...m,
                    id: String(confirmed.id),
                    createdAt: String(confirmed.createdAt || nowIso),
                    createdAtMs: Number(confirmed.createdAtMs || nowMs),
                    optimistic: false,
                  }
                : m,
            );
          });
        }
      } catch (e) {
        setMessages((prev) => prev.filter((m) => m.clientMsgId !== clientMsgId));
        if (opts?.restoreDraftOnError) setDraft(opts.restoreDraftOnError);
        notify(e instanceof Error ? e.message : 'Message could not be sent.');
      }
    },
    [notify],
  );

  const send = async () => {
    const trimmed = draft.trim();
    if (!active || !trimmed) return;
    if (composerBlurTimerRef.current) window.clearTimeout(composerBlurTimerRef.current);
    composerInputRef.current?.blur();
    setComposerFocused(false);
    stopOwnTyping();
    setDraft('');
    setAttachOpen(false);
    await sendRichPayload(
      {
        messageType: 'text',
        text: trimmed,
      },
      { restoreDraftOnError: trimmed },
    );
  };

  const uploadAndSendPhoto = async (blob: Blob, caption: string) => {
    if (!active) return;
    setAttachOpen(false);
    setUploadProgress({ label: 'Preparing photo…', percent: 25 });
    try {
      const compressed = await compressImageBlobForChat(blob);
      const firebaseToken = await token();
      setUploadProgress({ label: 'Uploading photo…', percent: 65 });
      const res = await api.post('/api/chat/upload-media', {
        firebaseToken,
        kind: 'image',
        contentType: compressed.contentType,
        dataBase64: compressed.dataBase64,
        fileName: `photo_${Date.now()}.jpg`,
      });
      const mediaUrl = String(res.data?.mediaUrl || '');
      if (!mediaUrl) throw new Error('Photo upload did not return a URL.');
      setUploadProgress(null);
      await sendRichPayload({
        messageType: 'image',
        text: caption || '📷 Photo',
        mediaUrl,
        mediaMime: compressed.contentType,
        mediaSize: compressed.size,
      });
    } catch (e) {
      setUploadProgress(null);
      notify(e instanceof Error ? e.message : 'Could not send photo.');
    }
  };

  const handleGalleryFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notify('Please select an image file.');
      return;
    }
    setAttachOpen(false);
    setGalleryPreview((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return {
        blob: file,
        previewUrl: URL.createObjectURL(file),
        caption: '',
      };
    });
  };

  const handleVideoFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !active) return;
    const cleanMime = String(file.type || 'video/mp4').split(';')[0].trim().toLowerCase();
    if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(cleanMime)) {
      notify('Please pick an MP4, WebM, or MOV video.');
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      notify('Video must be 50 MB or smaller.');
      return;
    }

    setAttachOpen(false);
    setUploadProgress({ label: 'Preparing video…', percent: 5 });
    try {
      const firebaseToken = await token();
      const { durationSec, thumbBlob } = await extractVideoInfo(file);

      let thumbUrl = '';
      if (thumbBlob) {
        try {
          const thumbComp = await compressImageBlobForChat(thumbBlob, 480, 0.72);
          const thumbRes = await api.post('/api/chat/upload-media', {
            firebaseToken,
            kind: 'image',
            contentType: thumbComp.contentType,
            dataBase64: thumbComp.dataBase64,
            fileName: `vthumb_${Date.now()}.jpg`,
          });
          thumbUrl = String(thumbRes.data?.mediaUrl || '');
        } catch {
          thumbUrl = '';
        }
      }

      setUploadProgress({ label: 'Uploading video…', percent: 15 });
      const uploadRes = await api.uploadBinaryWithProgress(
        `/api/chat/upload-binary?kind=video&filename=${encodeURIComponent(file.name)}`,
        file,
        {
          Authorization: `Bearer ${firebaseToken}`,
          'Content-Type': cleanMime,
          'X-Chat-Kind': 'video',
          'X-Chat-Filename': encodeURIComponent(file.name),
        },
        (pct) => {
          setUploadProgress({ label: `Uploading video (${pct}%)…`, percent: pct });
        },
      );
      const mediaUrl = String(uploadRes.data?.mediaUrl || '');
      if (!mediaUrl) throw new Error('Video upload did not return a URL.');
      setUploadProgress(null);

      await sendRichPayload({
        messageType: 'video',
        text: durationSec ? `🎬 Video (${formatMmSs(durationSec)})` : '🎬 Video',
        mediaUrl,
        mediaThumbUrl: thumbUrl || undefined,
        mediaMime: cleanMime,
        mediaSize: file.size,
        mediaDurationSec: durationSec,
      });
    } catch (err) {
      setUploadProgress(null);
      notify(err instanceof Error ? err.message : 'Could not send video.');
    }
  };

  const uploadAndSendVoiceBlob = useCallback(
    async (voiceData: {
      blob: Blob;
      mime: string;
      durationSec: number;
      waveform: number[];
    }) => {
      if (!activeRef.current) return;
      setUploadProgress({ label: 'Sending voice note…', percent: 45 });
      try {
        const firebaseToken = await token();
        const b64 = await blobToBase64(voiceData.blob);
        const res = await api.post('/api/chat/upload-media', {
          firebaseToken,
          kind: 'voice',
          contentType: voiceData.mime,
          dataBase64: b64,
          fileName: `voice_${Date.now()}.webm`,
        });
        const mediaUrl = String(res.data?.mediaUrl || '');
        if (!mediaUrl) throw new Error('Voice note upload failed.');
        setUploadProgress(null);
        await sendRichPayload({
          messageType: 'voice',
          text: `🎤 Voice note (${formatMmSs(voiceData.durationSec)})`,
          mediaUrl,
          mediaMime: voiceData.mime,
          mediaSize: voiceData.blob.size,
          mediaDurationSec: voiceData.durationSec,
          mediaWaveform: voiceData.waveform,
        });
      } catch (err) {
        setUploadProgress(null);
        notify(err instanceof Error ? err.message : 'Could not send voice note.');
      }
    },
    [notify, sendRichPayload],
  );

  const startVoiceRecording = async () => {
    if (!active || recordingState !== 'idle') return;
    setAttachOpen(false);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      notify('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      recorderStreamRef.current = stream;
      recorderChunksRef.current = [];
      recorderSamplesRef.current = [];
      recorderCanceledRef.current = false;
      recorderSendImmediatelyRef.current = false;

      const mime = pickSupportedAudioMime();
      recorderMimeRef.current = mime ? mime.split(';')[0] : 'audio/webm';
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recorderRef.current = recorder;

      // Setup live waveform analyzer
      let analyser: AnalyserNode | null = null;
      let freqBuf: Uint8Array<ArrayBuffer> | null = null;
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const actx = new AudioCtx();
          recorderAudioCtxRef.current = actx;
          if (actx.state === 'suspended') void actx.resume().catch(() => undefined);
          const source = actx.createMediaStreamSource(stream);
          analyser = actx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);
          freqBuf = new Uint8Array(analyser.frequencyBinCount);
        }
      } catch {
        analyser = null;
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recorderChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const wasCanceled = recorderCanceledRef.current;
        const sendNow = recorderSendImmediatelyRef.current;
        const durationSec = Math.max(1, Math.round((Date.now() - recorderStartMsRef.current) / 1000));
        const finalMime = recorder.mimeType ? recorder.mimeType.split(';')[0] : recorderMimeRef.current;
        const chunks = recorderChunksRef.current.slice();
        const waveform = resampleWaveform(recorderSamplesRef.current, 28);
        cleanupRecorderResources();

        if (wasCanceled || !chunks.length) {
          setRecordingState('idle');
          setRecordingSeconds(0);
          return;
        }

        const blob = new Blob(chunks, { type: finalMime || 'audio/webm' });
        if (blob.size < 256) {
          notify('Voice note was too short.');
          setRecordingState('idle');
          setRecordingSeconds(0);
          return;
        }

        if (sendNow) {
          setRecordingState('idle');
          setRecordingSeconds(0);
          void uploadAndSendVoiceBlob({
            blob,
            mime: finalMime || 'audio/webm',
            durationSec,
            waveform,
          });
        } else {
          const previewUrl = URL.createObjectURL(blob);
          setRecordedVoice({
            blob,
            previewUrl,
            mime: finalMime || 'audio/webm',
            durationSec,
            waveform,
          });
          setRecordingState('preview');
        }
      };

      recorderStartMsRef.current = Date.now();
      setRecordingSeconds(0);
      setRecordingBars(Array(20).fill(18));
      setRecordingState('recording');
      recorder.start(250);

      recorderTimerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - recorderStartMsRef.current) / 1000);
        setRecordingSeconds(elapsed);

        let levelPct = 28 + Math.round(Math.random() * 24);
        if (analyser && freqBuf) {
          analyser.getByteFrequencyData(freqBuf);
          let sum = 0;
          for (let i = 0; i < freqBuf.length; i += 1) sum += freqBuf[i];
          const avg = sum / Math.max(1, freqBuf.length);
          levelPct = Math.max(14, Math.min(100, Math.round((avg / 140) * 100)));
        }
        recorderSamplesRef.current.push(levelPct);
        setRecordingBars((prev) => [...prev.slice(1), levelPct]);

        if (elapsed >= 120) {
          recorderSendImmediatelyRef.current = false;
          try {
            if (recorder.state !== 'inactive') recorder.stop();
          } catch {
            // ignore
          }
        }
      }, 150);
    } catch {
      cleanupRecorderResources();
      setRecordingState('idle');
      notify('Please allow microphone permission to record voice notes.');
    }
  };

  const stopVoiceRecording = (sendImmediately: boolean) => {
    recorderSendImmediatelyRef.current = sendImmediately;
    try {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
    } catch {
      cancelVoiceRecording();
    }
  };

  const sendRecordedPreview = async () => {
    if (!recordedVoice) return;
    const payload = recordedVoice;
    setRecordedVoice(null);
    setRecordingState('idle');
    setRecordingSeconds(0);
    URL.revokeObjectURL(payload.previewUrl);
    await uploadAndSendVoiceBlob(payload);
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
    const inCallWithPeer = activeCallPeerUid === active.uid;

    return (
      <section className="chat-page chat-thread">
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={handleGalleryFilePicked}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/*"
          hidden
          onChange={(e) => void handleVideoFilePicked(e)}
        />

        <ChatCameraModal
          open={cameraOpen}
          onClose={() => setCameraOpen(false)}
          onSendPhoto={uploadAndSendPhoto}
        />

        <ChatLinkShareModal
          open={linkModalOpen}
          onClose={() => setLinkModalOpen(false)}
          onSendLink={async (url, title) => {
            await sendRichPayload({
              messageType: 'link',
              text: title ? `${title} · ${url}` : url,
              linkUrl: url,
              linkTitle: title || extractDomainLabel(url),
            });
          }}
        />

        {galleryPreview && (
          <div
            className="pp-chat-modal-backdrop"
            onClick={() => {
              URL.revokeObjectURL(galleryPreview.previewUrl);
              setGalleryPreview(null);
            }}
          >
            <section className="pp-chat-camera-modal" onClick={(e) => e.stopPropagation()}>
              <header className="pp-chat-camera-head">
                <b><ImageIcon size={16} /> Send Photo</b>
                <button
                  type="button"
                  aria-label="Cancel"
                  onClick={() => {
                    URL.revokeObjectURL(galleryPreview.previewUrl);
                    setGalleryPreview(null);
                  }}
                >
                  <X size={18} />
                </button>
              </header>
              <div className="pp-camera-preview-stage">
                <img src={galleryPreview.previewUrl} alt="Selected gallery photo" />
                <div className="pp-camera-caption-bar">
                  <input
                    value={galleryPreview.caption}
                    onChange={(e) =>
                      setGalleryPreview((prev) => (prev ? { ...prev, caption: e.target.value } : null))
                    }
                    placeholder="Add a caption (optional)…"
                    maxLength={240}
                  />
                </div>
                <div className="pp-camera-preview-actions">
                  <button
                    type="button"
                    className="pp-cam-sec-btn"
                    onClick={() => {
                      URL.revokeObjectURL(galleryPreview.previewUrl);
                      setGalleryPreview(null);
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="pp-cam-send-btn"
                    onClick={() => {
                      const { blob, caption, previewUrl } = galleryPreview;
                      setGalleryPreview(null);
                      URL.revokeObjectURL(previewUrl);
                      void uploadAndSendPhoto(blob, caption.trim());
                    }}
                  >
                    <Send size={15} /> Send Photo
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}

        {mediaViewer && (
          <div className="pp-media-lightbox" onClick={() => setMediaViewer(null)}>
            <button
              type="button"
              className="pp-lightbox-close"
              aria-label="Close viewer"
              onClick={() => setMediaViewer(null)}
            >
              <X size={20} />
            </button>
            <div className="pp-lightbox-stage" onClick={(e) => e.stopPropagation()}>
              {mediaViewer.kind === 'image' ? (
                <img src={mediaViewer.url} alt={mediaViewer.caption || 'Chat photo'} />
              ) : (
                <video src={mediaViewer.url} controls autoPlay playsInline />
              )}
              {mediaViewer.caption && <p>{mediaViewer.caption}</p>}
            </div>
          </div>
        )}

        <div className="chat-thread-head">
          <button
            type="button"
            className="chat-back"
            onClick={() => {
              stopOwnTyping();
              cancelVoiceRecording();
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
          {onStartVoiceCall && (
            <button
              type="button"
              className={`pp-chat-voice-call-btn ${inCallWithPeer ? 'in-call' : ''}`}
              title={inCallWithPeer ? 'Active voice call' : `Voice call ${active.displayName}`}
              aria-label={`Voice call ${active.displayName}`}
              onClick={() => onStartVoiceCall(active)}
            >
              <Phone size={17} />
              {inCallWithPeer && <span>Live</span>}
            </button>
          )}
        </div>

        <div className="chat-thread-body" ref={threadBodyRef}>
          {messages.length ? (
            messages.map((m) => {
              const isMine = m.fromUid === auth.currentUser?.uid;
              const msgTimeMs = Number(
                m.createdAtMs || (m.createdAt ? new Date(m.createdAt).getTime() : 0),
              );
              const isSeen = isMine && !m.optimistic && activeOtherReadAtMs >= msgTimeMs && msgTimeMs > 0;
              const mType: MessageType = m.messageType || 'text';
              const safeLink = m.linkUrl ? normalizeSafeHttpUrl(m.linkUrl) : null;

              return (
                <div key={m.id} className={'chat-bubble-row ' + (isMine ? 'mine' : '')}>
                  <div className={`chat-bubble pp-rich-bubble type-${mType} ${m.optimistic ? 'is-sending' : ''}`}>
                    {mType === 'image' && m.mediaUrl ? (
                      <div className="pp-bubble-media-wrap">
                        <img
                          src={resolveMediaUrl(m.mediaUrl)}
                          alt={m.text || 'Shared photo'}
                          className="pp-bubble-photo"
                          loading="lazy"
                          onClick={() =>
                            setMediaViewer({
                              kind: 'image',
                              url: resolveMediaUrl(m.mediaUrl!),
                              caption: m.text && m.text !== '📷 Photo' ? m.text : undefined,
                            })
                          }
                        />
                        {m.text && m.text !== '📷 Photo' && (
                          <div className="pp-bubble-caption">{renderTextWithLinks(m.text)}</div>
                        )}
                      </div>
                    ) : mType === 'voice' && m.mediaUrl ? (
                      <VoiceNoteBubblePlayer
                        id={m.id}
                        src={m.mediaUrl}
                        durationSec={m.mediaDurationSec}
                        waveform={m.mediaWaveform}
                        isMine={isMine}
                      />
                    ) : mType === 'video' && m.mediaUrl ? (
                      <div className="pp-bubble-media-wrap">
                        <div className="pp-bubble-video-box">
                          <video
                            src={resolveMediaUrl(m.mediaUrl)}
                            poster={m.mediaThumbUrl ? resolveMediaUrl(m.mediaThumbUrl) : undefined}
                            controls
                            playsInline
                            preload="metadata"
                          />
                          <button
                            type="button"
                            className="pp-video-expand-btn"
                            aria-label="Open video fullscreen"
                            onClick={() =>
                              setMediaViewer({
                                kind: 'video',
                                url: resolveMediaUrl(m.mediaUrl!),
                              })
                            }
                          >
                            <Maximize2 size={14} />
                          </button>
                        </div>
                      </div>
                    ) : mType === 'link' && safeLink ? (
                      <div className="pp-bubble-link-card">
                        <a
                          href={safeLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="pp-bubble-link-anchor"
                        >
                          <span className="pp-bubble-link-ico">
                            <Link2 size={16} />
                          </span>
                          <div className="pp-bubble-link-copy">
                            <b>{m.linkTitle || extractDomainLabel(safeLink)}</b>
                            <small>{safeLink}</small>
                          </div>
                          <ExternalLink size={14} />
                        </a>
                        <button
                          type="button"
                          className="pp-bubble-link-copybtn"
                          onClick={() => {
                            navigator.clipboard
                              ?.writeText(safeLink)
                              .then(() => notify('Link copied!'))
                              .catch(() => notify('Copy unavailable.'));
                          }}
                        >
                          <Copy size={12} /> Copy link
                        </button>
                      </div>
                    ) : mType === 'call' ? (
                      <div className="pp-bubble-call-card">
                        <span className={`pp-bubble-call-ico ${m.callStatus === 'completed' ? 'ok' : 'missed'}`}>
                          {m.callStatus === 'completed' ? <PhoneCall size={15} /> : <PhoneMissed size={15} />}
                        </span>
                        <div>
                          <b>{m.text || 'Voice call'}</b>
                          {onStartVoiceCall && (
                            <button
                              type="button"
                              className="pp-call-back-link"
                              onClick={() => onStartVoiceCall(active)}
                            >
                              Call back
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="pp-bubble-text">{renderTextWithLinks(m.text)}</div>
                    )}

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
              <small>Send a message, photo, voice note, video, link, or start a voice call.</small>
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

        {uploadProgress && (
          <div className="pp-chat-upload-bar">
            <small>{uploadProgress.label}</small>
            <div>
              <span style={{ width: `${uploadProgress.percent}%` }} />
            </div>
          </div>
        )}

        {attachOpen && (
          <div className="pp-chat-attach-tray" role="menu" aria-label="Chat attachments">
            <button
              type="button"
              onClick={() => {
                setAttachOpen(false);
                setCameraOpen(true);
              }}
            >
              <span className="pp-att-ico cam"><Camera size={18} /></span>
              <small>Camera</small>
            </button>
            <button
              type="button"
              onClick={() => {
                setAttachOpen(false);
                galleryInputRef.current?.click();
              }}
            >
              <span className="pp-att-ico gal"><ImageIcon size={18} /></span>
              <small>Gallery</small>
            </button>
            <button
              type="button"
              onClick={() => {
                setAttachOpen(false);
                videoInputRef.current?.click();
              }}
            >
              <span className="pp-att-ico vid"><Film size={18} /></span>
              <small>Video</small>
            </button>
            <button
              type="button"
              onClick={() => void startVoiceRecording()}
            >
              <span className="pp-att-ico mic"><Mic size={18} /></span>
              <small>Voice Note</small>
            </button>
            <button
              type="button"
              onClick={() => {
                setAttachOpen(false);
                setLinkModalOpen(true);
              }}
            >
              <span className="pp-att-ico lnk"><Link2 size={18} /></span>
              <small>Share Link</small>
            </button>
          </div>
        )}

        {recordingState === 'recording' ? (
          <div className="chat-composer pp-voice-recorder-bar">
            <button
              type="button"
              className="pp-rec-cancel-btn"
              aria-label="Discard voice recording"
              onClick={cancelVoiceRecording}
            >
              <Trash2 size={16} />
            </button>
            <span className="pp-rec-dot" />
            <b className="pp-rec-timer">{formatMmSs(recordingSeconds)}</b>
            <div className="pp-rec-wave" aria-hidden="true">
              {recordingBars.map((h, i) => (
                <span key={i} style={{ height: `${Math.max(18, h)}%` }} />
              ))}
            </div>
            <button
              type="button"
              className="pp-rec-stop-btn"
              title="Preview before sending"
              aria-label="Stop recording to preview"
              onClick={() => stopVoiceRecording(false)}
            >
              <Square size={14} />
            </button>
            <button
              type="button"
              className="chat-send-btn"
              aria-label="Send voice note"
              onClick={() => stopVoiceRecording(true)}
            >
              <Send size={16} />
            </button>
          </div>
        ) : recordingState === 'preview' && recordedVoice ? (
          <div className="chat-composer pp-voice-preview-bar">
            <button
              type="button"
              className="pp-rec-cancel-btn"
              aria-label="Delete voice note"
              onClick={cancelVoiceRecording}
            >
              <Trash2 size={16} />
            </button>
            <div className="pp-rec-preview-player">
              <VoiceNoteBubblePlayer
                id="recorder_preview"
                src={recordedVoice.previewUrl}
                durationSec={recordedVoice.durationSec}
                waveform={recordedVoice.waveform}
              />
            </div>
            <button
              type="button"
              className="chat-send-btn"
              aria-label="Send voice note"
              onClick={() => void sendRecordedPreview()}
            >
              <Send size={16} />
            </button>
          </div>
        ) : (
          <>
            {composerFocused && chatKbOffset > 0 && <div className="pp-chat-composer-spacer" aria-hidden="true" />}
            <div
              className={`chat-composer ${composerFocused && chatKbOffset > 0 ? 'is-kb-floating' : ''}`}
              style={composerFocused && chatKbOffset > 0 ? { bottom: `${chatKbOffset}px` } : undefined}
            >
              <button
                type="button"
                className={`pp-composer-icon-btn ${attachOpen ? 'active' : ''}`}
                aria-label="Attachments"
                onClick={() => setAttachOpen((o) => !o)}
              >
                <Paperclip size={18} />
              </button>
              <input
                ref={composerInputRef}
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                onFocus={() => {
                  if (composerBlurTimerRef.current) window.clearTimeout(composerBlurTimerRef.current);
                  setAttachOpen(false);
                  setComposerFocused(true);
                }}
                onBlur={() => {
                  if (composerBlurTimerRef.current) window.clearTimeout(composerBlurTimerRef.current);
                  composerBlurTimerRef.current = window.setTimeout(() => setComposerFocused(false), 120);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder="Message, link, or voice note…"
              />
              {!draft.trim() && (
                <button
                  type="button"
                  className="pp-composer-icon-btn"
                  aria-label="Take photo with camera"
                  onClick={() => {
                    setAttachOpen(false);
                    setCameraOpen(true);
                  }}
                >
                  <Camera size={18} />
                </button>
              )}
              {draft.trim() ? (
                <button
                  type="button"
                  className="chat-send-btn"
                  aria-label="Send message"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void send()}
                >
                  <Send size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  className="chat-send-btn pp-mic-btn"
                  aria-label="Record voice note"
                  onClick={() => void startVoiceRecording()}
                >
                  <Mic size={16} />
                </button>
              )}
            </div>
          </>
        )}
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
          <p>Voice notes, calls, photos, videos &amp; instant real-time chat.</p>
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
                            'accept',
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
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import AgoraRTC, { type IAgoraRTCClient, type IRemoteAudioTrack, type IRemoteVideoTrack } from 'agora-rtc-sdk-ng';
import {
  createLiveAgoraClient,
  joinAgoraChannelSafely,
  registerRemoteAudioTrack,
  safeLeaveAgoraClient,
  unlockAgoraAudioPlayback,
  unregisterRemoteAudioTrack,
  type AgoraJoinCreds,
} from './lib/agoraClient';
import { api, resolveMediaUrl } from './lib/apiClient';
import { auth } from './firebase';
import { useScreenWakeLock } from './lib/wakeLock';
import { useKeyboardOffset } from './lib/useKeyboardOffset';
import VipEntryOverlay, { shouldShowVipEntryBanner } from './components/VipEntryOverlay';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Coins,
  Eye,
  Gift,
  Heart,
  MicOff,
  Music2,
  Pencil,
  Plus,
  Reply,
  Send,
  Share2,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  VideoOff,
  Volume2,
  VolumeX,
  X,
  Zap,
  Minimize2,
  Smile,
  Laugh,
} from 'lucide-react';
import LivePkStage, {
  shouldPlayPkGiftAnimation,
  type PkGiftAnimItem,
  type PkLatestGift,
  type PkMvpItem,
  type PkSessionData,
} from './components/LivePkStage';
import LiveMemberSheets, { type LiveViewerPerson } from './components/LiveMemberSheets';
import GiftAnimationPlayer from './components/GiftAnimationPlayer';
import type { SharedMusicTrack } from './components/RoomMusicDrawer';
import RoomReactionDock, { type ReactionDockTab } from './components/RoomReactionDock';
import {
  playFunnySoundReaction,
  type FunnySoundRecord,
  type LiveDpEmojiItem,
} from './lib/funnySoundPlayer';

type LiveItem = { id: string; hostName?: string; title?: string; ownerUid?: string; host?: any };
type Props = {
  live: LiveItem;
  onMinimize?: () => void;
  onClose: () => void;
  onOpenWallet?: () => void;
  notify: (message: string) => void;
  onVisitProfile?: (user: { uid: string; displayName?: string; photoURL?: string; username?: string }) => void;
  onOpenChat?: () => void;
};
type LiveGiftItem = {
  id?: string;
  name: string;
  coins: number;
  imageUrl?: string;
  animationUrl?: string;
  animationType?: 'webm' | 'svga';
  opacity?: number;
  volume?: number;
};

const FALLBACK_LIVE_GIFTS: LiveGiftItem[] = [
  { id: 'gift-rose', name: 'Rose', coins: 100 },
  { name: 'Heart', coins: 250 },
  { id: 'gift-butterfly', name: 'Butterfly', coins: 500 },
  { id: 'gift-fireworks', name: 'Fireworks', coins: 600 },
  { name: 'Diamond', coins: 1000 },
  { name: 'Crown', coins: 5000 },
];

const COMBO_OPTIONS = [1, 2, 3, 5, 10, 20] as const;

export default function LiveViewerConnected({ live, onMinimize, onClose, onOpenWallet, notify, onVisitProfile, onOpenChat }: Props) {
  useScreenWakeLock(true);
  const { keyboardOffset, stableHeight } = useKeyboardOffset(true);
  const commentInputRef = useRef<HTMLInputElement>(null);
  const commentsListRef = useRef<HTMLDivElement>(null);
  const commentBlurTimerRef = useRef<number | null>(null);
  const [commentFocused, setCommentFocused] = useState(false);
  const soloVideoRef = useRef<HTMLDivElement>(null);
  const leftVideoRef = useRef<HTMLDivElement>(null);
  const rightVideoRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const remoteVideoMapRef = useRef<Map<number, IRemoteVideoTrack>>(new Map());
  const remoteAudioMapRef = useRef<Map<number, IRemoteAudioTrack>>(new Map());
  const roomHostUidRef = useRef<string>(String(live.ownerUid || ''));
  const activeChannelRef = useRef('');
  const switchingChannelRef = useRef(false);
  const cachedTokenRef = useRef('');
  const hasLeftRef = useRef(false);

  const [errorText, setErrorText] = useState('');
  const [viewers, setViewers] = useState(0);
  const [viewersList, setViewersList] = useState<LiveViewerPerson[]>([]);
  const [moderatorUids, setModeratorUids] = useState<string[]>([]);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [inspectedUser, setInspectedUser] = useState<LiveViewerPerson | null>(null);
  const [host, setHost] = useState<any>(live.host || {});
  const [comments, setComments] = useState<any[]>([]);
  const [comment, setComment] = useState('');
  const [following, setFollowing] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftClosing, setGiftClosing] = useState(false);
  const [giftSort, setGiftSort] = useState<'asc' | 'desc'>('asc');
  const closeGiftSheet = () => {
    if (giftClosing) return;
    setGiftClosing(true);
    window.setTimeout(() => {
      setGiftOpen(false);
      setGiftClosing(false);
    }, 220);
  };
  const [coinBalance, setCoinBalance] = useState(0);
  const [giftCatalog, setGiftCatalog] = useState<LiveGiftItem[]>(FALLBACK_LIVE_GIFTS);
  const [selectedGift, setSelectedGift] = useState<LiveGiftItem | null>(FALLBACK_LIVE_GIFTS[0] || null);
  const [selectedCombo, setSelectedCombo] = useState<(typeof COMBO_OPTIONS)[number]>(1);
  const [giftTargetUid, setGiftTargetUid] = useState<string>(live.ownerUid || '');
  const [giftBusy, setGiftBusy] = useState(false);
  const [activeGiftAnim, setActiveGiftAnim] = useState<PkGiftAnimItem | null>(null);
  const activeGiftAnimRef = useRef<PkGiftAnimItem | null>(null);
  activeGiftAnimRef.current = activeGiftAnim;
  const seenGiftAnimIdsRef = useRef<Set<string>>(new Set());
  const giftAnimQueueRef = useRef<PkGiftAnimItem[]>([]);
  const [reactionDockOpen, setReactionDockOpen] = useState(false);
  const [reactionDockTab, setReactionDockTab] = useState<ReactionDockTab>('emoji');
  const [hostLiveEmoji, setHostLiveEmoji] = useState<{ id: string; emoji: string; anim: string } | null>(null);
  const [liveEmojiBurst, setLiveEmojiBurst] = useState<{ id: string; emoji: string; anim: string; senderName: string; senderPhoto?: string } | null>(null);
  const [funnySoundToast, setFunnySoundToast] = useState<{ id: string; emoji: string; soundName: string; senderName: string } | null>(null);
  const seenReactionIdsRef = useRef<Set<string>>(new Set());
  const hostEmojiTimerRef = useRef<number | null>(null);
  const burstEmojiTimerRef = useRef<number | null>(null);
  const soundToastTimerRef = useRef<number | null>(null);

  const showLiveEmojiLocal = (id: string, emoji: string, anim: string, senderUid: string, senderName: string, senderPhoto?: string) => {
    const isHostSender = Boolean(senderUid && roomHostUidRef.current && senderUid === roomHostUidRef.current);
    if (isHostSender) {
      if (hostEmojiTimerRef.current) window.clearTimeout(hostEmojiTimerRef.current);
      setHostLiveEmoji({ id, emoji, anim });
      hostEmojiTimerRef.current = window.setTimeout(() => {
        setHostLiveEmoji((curr) => (curr?.id === id ? null : curr));
      }, 4600);
    }
    if (burstEmojiTimerRef.current) window.clearTimeout(burstEmojiTimerRef.current);
    setLiveEmojiBurst({ id, emoji, anim, senderName, senderPhoto });
    burstEmojiTimerRef.current = window.setTimeout(() => {
      setLiveEmojiBurst((curr) => (curr?.id === id ? null : curr));
    }, 4200);
  };

  const showLiveSoundLocal = (id: string, emoji: string, soundName: string, senderName: string, audioUrl?: string, synthPreset?: string, volume?: number, playAudio = true) => {
    if (playAudio) {
      playFunnySoundReaction({ audioUrl, synthPreset, volume });
    }
    if (soundToastTimerRef.current) window.clearTimeout(soundToastTimerRef.current);
    setFunnySoundToast({ id, emoji, soundName, senderName });
    soundToastTimerRef.current = window.setTimeout(() => {
      setFunnySoundToast((curr) => (curr?.id === id ? null : curr));
    }, 3400);
  };

  const sendLiveEmoji = async (item: LiveDpEmojiItem) => {
    const u = auth.currentUser;
    const tempId = `local-vem-${Date.now()}`;
    showLiveEmojiLocal(tempId, item.emoji, item.anim, u?.uid || '', u?.displayName || 'You', u?.photoURL || '');
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return;
      const res = await api.post('/api/live/reaction', {
        firebaseToken: token,
        liveId: live.id,
        reactionType: 'emoji',
        emoji: item.emoji,
        emojiAnim: item.anim,
      });
      if (res.data?.reaction?.id) seenReactionIdsRef.current.add(String(res.data.reaction.id));
    } catch {
      // keep optimistic overlay
    }
  };

  const sendLiveFunnySound = async (sound: FunnySoundRecord) => {
    const u = auth.currentUser;
    const tempId = `local-vsnd-${Date.now()}`;
    showLiveSoundLocal(tempId, sound.emoji || '😂', sound.name, u?.displayName || 'You', sound.audioUrl, sound.synthPreset, sound.volume, true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return;
      const res = await api.post('/api/live/reaction', {
        firebaseToken: token,
        liveId: live.id,
        reactionType: 'sound',
        soundId: sound.id,
        soundName: sound.name,
        emoji: sound.emoji || '😂',
        audioUrl: sound.audioUrl || '',
        synthPreset: sound.synthPreset || 'laugh',
        volume: sound.volume ?? 0.9,
      });
      if (res.data?.reaction?.id) seenReactionIdsRef.current.add(String(res.data.reaction.id));
    } catch {
      // keep optimistic sound
    }
  };
  const joinedAtMsRef = useRef<number>(Date.now());
  const giftCatalogRef = useRef<LiveGiftItem[]>(FALLBACK_LIVE_GIFTS);
  giftCatalogRef.current = giftCatalog;
  const giftBusyRef = useRef<boolean>(false);
  giftBusyRef.current = giftBusy;
  const [elapsed, setElapsed] = useState(0);
  const [cameraOn, setCameraOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [heartCount, setHeartCount] = useState(0);
  const [hearts, setHearts] = useState<number[]>([]);
  const [streamEnded, setStreamEnded] = useState(false);
  const [entry, setEntry] = useState<any>(null);
  const [levelUpBanner, setLevelUpBanner] = useState<any>(null);
  const seenLevelUpIds = useRef<Set<string>>(new Set());
  const [replyTo, setReplyTo] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [liveMusic, setLiveMusic] = useState<SharedMusicTrack | null>(null);
  const [musicMuted, setMusicMuted] = useState(false);
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);

  // 1v1 Co-Host & PK Viewer State
  const [cohostSession, setCohostSession] = useState<PkSessionData | null>(null);
  const [mvps, setMvps] = useState<PkMvpItem[]>([]);
  const [remoteTick, setRemoteTick] = useState(0);

  // Viewer Gifter Milestone Booster & Gift Drawer Tab State
  const [drawerTab, setDrawerTab] = useState<'gifts' | 'boosters'>('gifts');
  const [gifterBoosters, setGifterBoosters] = useState(0);
  const [boosterTargetSide, setBoosterTargetSide] = useState<'left' | 'right'>('left');
  const [boosterConfirming, setBoosterConfirming] = useState(false);
  const [boosterBusy, setBoosterBusy] = useState(false);

  // Side-specific Double Tap Heart PK Scoring Batch Buffer (Zero Coin Deduction)
  const pendingDoubleTapsRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const pendingDoubleTapPtsRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const optimisticTapDeltaRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const dtFlushTimerRef = useRef<number | null>(null);

  const enqueueGiftAnim = useCallback((item: Omit<PkGiftAnimItem, 'playKey'>) => {
    if (hasLeftRef.current || !item.animationUrl) return;
    const entry: PkGiftAnimItem = {
      ...item,
      playKey: Date.now() + Math.random(),
    };
    if (!activeGiftAnimRef.current) {
      activeGiftAnimRef.current = entry;
      setActiveGiftAnim(entry);
    } else {
      giftAnimQueueRef.current = [...giftAnimQueueRef.current.slice(-9), entry];
    }
  }, []);

  const finishActiveGiftAnim = useCallback(() => {
    const next = giftAnimQueueRef.current.shift() || null;
    activeGiftAnimRef.current = next;
    setActiveGiftAnim(next);
  }, []);

  const cohostSessionRef = useRef<PkSessionData | null>(null);
  cohostSessionRef.current = cohostSession;

  const exitTimer = useRef<number | undefined>(undefined);
  const started = useRef(Date.now());
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const isCohost = Boolean(cohostSession && cohostSession.status !== 'ended');
  const roomPrimaryHostUid = String(host.uid || live.ownerUid || '');
  roomHostUidRef.current = roomPrimaryHostUid;
  const firebaseToken = () => auth.currentUser?.getIdToken();

  const getViewerOpponentMuteState = useCallback((session: PkSessionData | null) => {
    if (!session || session.status === 'ended') {
      return { muted: false, opponentAgoraUid: 0 };
    }
    const rHostUid = roomHostUidRef.current;
    if (rHostUid && String(session.rightUid || '') === rHostUid) {
      return {
        muted: Boolean(session.rightMutedLeft),
        opponentAgoraUid: Number(session.leftAgoraUid || 0),
      };
    }
    if (rHostUid && String(session.leftUid || '') === rHostUid) {
      return {
        muted: Boolean(session.leftMutedRight),
        opponentAgoraUid: Number(session.rightAgoraUid || 0),
      };
    }
    return { muted: false, opponentAgoraUid: 0 };
  }, []);

  const syncViewerRemoteAudioMute = useCallback(
    (sessionOverride?: PkSessionData | null) => {
      const session = sessionOverride !== undefined ? sessionOverride : cohostSessionRef.current;
      const { muted, opponentAgoraUid } = getViewerOpponentMuteState(session);
      for (const [rUid, audioTrack] of remoteAudioMapRef.current.entries()) {
        try {
          const shouldSilence = Boolean(muted && opponentAgoraUid > 0 && rUid === opponentAgoraUid);
          audioTrack.setVolume(shouldSilence ? 0 : 100);
        } catch {
          // ignore transient track volume error
        }
      }
    },
    [getViewerOpponentMuteState]
  );

  const playRemoteVideos = useCallback(() => {
    const session = cohostSessionRef.current;
    const tracks = Array.from(remoteVideoMapRef.current.entries());
    if (!session || session.status === 'ended') {
      const firstTrack = tracks[0]?.[1];
      if (firstTrack && soloVideoRef.current) {
        try {
          firstTrack.play(soloVideoRef.current);
        } catch {
          // ignore transient play errors
        }
      }
      return;
    }
    const rHostUid = roomHostUidRef.current;
    const isSwapped = Boolean(rHostUid && String(session.rightUid || '') === rHostUid);
    const vLeftAgoraUid = Number(isSwapped ? session.rightAgoraUid : session.leftAgoraUid);
    const vRightAgoraUid = Number(isSwapped ? session.leftAgoraUid : session.rightAgoraUid);
    const leftTrack = remoteVideoMapRef.current.get(vLeftAgoraUid);
    const rightTrack = remoteVideoMapRef.current.get(vRightAgoraUid);
    if (leftTrack && leftVideoRef.current) {
      try {
        leftTrack.play(leftVideoRef.current);
      } catch {}
    }
    if (rightTrack && rightVideoRef.current) {
      try {
        rightTrack.play(rightVideoRef.current);
      } catch {}
    }
  }, []);

  const attachViewerListeners = useCallback(
    (client: IAgoraRTCClient) => {
      client.on('user-published', async (remote, media) => {
        try {
          await client.subscribe(remote, media);
          const rUid = Number(remote.uid);
          if (media === 'video' && remote.videoTrack) {
            remoteVideoMapRef.current.set(rUid, remote.videoTrack as IRemoteVideoTrack);
            setRemoteTick((t) => t + 1);
          }
          if (media === 'audio' && remote.audioTrack) {
            remoteAudioMapRef.current.set(rUid, remote.audioTrack);
            registerRemoteAudioTrack(remote.audioTrack);
            unlockAgoraAudioPlayback();
            const { muted, opponentAgoraUid } = getViewerOpponentMuteState(cohostSessionRef.current);
            const shouldSilence = Boolean(muted && opponentAgoraUid > 0 && rUid === opponentAgoraUid);
            remote.audioTrack.setVolume(shouldSilence ? 0 : 100);
            remote.audioTrack.play();
            setRemoteTick((t) => t + 1);
          }
        } catch {
          /* ignore transient subscribe errors */
        }
      });
      client.on('user-unpublished', (remote, media) => {
        const rUid = Number(remote.uid);
        if (media === 'video') {
          remoteVideoMapRef.current.delete(rUid);
          setRemoteTick((t) => t + 1);
        }
        if (media === 'audio') {
          unregisterRemoteAudioTrack(remoteAudioMapRef.current.get(rUid));
          remoteAudioMapRef.current.delete(rUid);
        }
      });
      client.on('user-left', (remote) => {
        const rUid = Number(remote.uid);
        unregisterRemoteAudioTrack(remoteAudioMapRef.current.get(rUid));
        remoteVideoMapRef.current.delete(rUid);
        remoteAudioMapRef.current.delete(rUid);
        setRemoteTick((t) => t + 1);
      });
    },
    [getViewerOpponentMuteState]
  );

  const subscribeExistingRemoteUsers = useCallback(
    async (client: IAgoraRTCClient) => {
      for (const ru of client.remoteUsers || []) {
        const rUid = Number(ru.uid);
        if (ru.hasVideo) {
          if (!ru.videoTrack) {
            await client.subscribe(ru, 'video').catch(() => undefined);
          }
          if (ru.videoTrack) {
            remoteVideoMapRef.current.set(rUid, ru.videoTrack as IRemoteVideoTrack);
          }
        }
        if (ru.hasAudio) {
          if (!ru.audioTrack) {
            await client.subscribe(ru, 'audio').catch(() => undefined);
          }
          if (ru.audioTrack) {
            remoteAudioMapRef.current.set(rUid, ru.audioTrack);
            registerRemoteAudioTrack(ru.audioTrack);
            const { muted, opponentAgoraUid } = getViewerOpponentMuteState(cohostSessionRef.current);
            const shouldSilence = Boolean(muted && opponentAgoraUid > 0 && rUid === opponentAgoraUid);
            ru.audioTrack.setVolume(shouldSilence ? 0 : 100);
            try {
              ru.audioTrack.play();
            } catch {
              // ignore autoplay block until next gesture
            }
          }
        }
      }
    },
    [getViewerOpponentMuteState]
  );

  const switchViewerChannel = useCallback(
    async (rtc: AgoraJoinCreds) => {
      if (!rtc.channel || rtc.channel === activeChannelRef.current || switchingChannelRef.current) return;
      switchingChannelRef.current = true;
      try {
        const oldClient = clientRef.current;
        remoteVideoMapRef.current.clear();
        remoteAudioMapRef.current.clear();
        if (oldClient) {
          clientRef.current = null;
          await safeLeaveAgoraClient(oldClient);
        }
        const nextClient = createLiveAgoraClient();
        clientRef.current = nextClient;
        attachViewerListeners(nextClient);
        await nextClient.setClientRole('audience');
        const joinOutcome = await joinAgoraChannelSafely(nextClient, rtc, { role: 'audience' });
        if (!joinOutcome.ok) {
          throw new Error(joinOutcome.message);
        }
        activeChannelRef.current = rtc.channel;
        await subscribeExistingRemoteUsers(nextClient);
        setRemoteTick((t) => t + 1);
      } catch {
        // ignore transient reconnect failure
      } finally {
        switchingChannelRef.current = false;
      }
    },
    [attachViewerListeners, subscribeExistingRemoteUsers]
  );

  useEffect(() => {
    syncViewerRemoteAudioMute(cohostSession);
  }, [
    isCohost,
    cohostSession,
    cohostSession?.leftMutedRight,
    cohostSession?.rightMutedLeft,
    roomPrimaryHostUid,
    remoteTick,
    syncViewerRemoteAudioMute,
  ]);

  useEffect(() => {
    const id = window.setTimeout(() => playRemoteVideos(), 60);
    return () => window.clearTimeout(id);
  }, [isCohost, cohostSession?.status, cohostSession?.id, roomPrimaryHostUid, remoteTick, playRemoteVideos]);

  const refreshLiveGiftWallet = async () => {
    try {
      const token = await firebaseToken();
      if (!token) return;
      const [walletRes, catalogRes, boosterRes] = await Promise.all([
        api.post('/api/party/wallet', { firebaseToken: token }),
        api.post('/api/party/gifts/catalog', { firebaseToken: token }).catch(() => null),
        api.post('/api/live/pk/boosters/inventory', { firebaseToken: token }).catch(() => null),
      ]);
      if (typeof walletRes.data?.coinBalance === 'number') {
        setCoinBalance(Math.max(0, Math.floor(walletRes.data.coinBalance)));
      }
      if (typeof boosterRes?.data?.gifterMilestoneBoosters === 'number') {
        setGifterBoosters(Math.max(0, Math.floor(boosterRes.data.gifterMilestoneBoosters)));
      }
      if (Array.isArray(catalogRes?.data?.gifts) && catalogRes.data.gifts.length > 0) {
        setGiftCatalog(
          catalogRes.data.gifts.map((g: any) => ({
            id: String(g.id || ''),
            name: String(g.name || 'Gift'),
            coins: Math.max(1, Math.floor(Number(g.coins || 0))),
            imageUrl: String(g.imageUrl || ''),
            animationUrl: String(g.animationUrl || ''),
            animationType: g.animationType === 'svga' ? 'svga' : 'webm',
            opacity: Number.isFinite(Number(g.opacity)) ? Number(g.opacity) : 0.9,
            volume: Number.isFinite(Number(g.volume)) ? Number(g.volume) : 1,
          }))
        );
      }
    } catch {
      // ignore transient wallet sync error
    }
  };

  useEffect(() => {
    const t = window.setInterval(() => setElapsed(Math.floor((Date.now() - started.current) / 1000)), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    void refreshLiveGiftWallet();
  }, [live.id]);

  useEffect(() => {
    const el = commentsListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [comments.length]);

  useEffect(() => {
    return () => {
      if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
      if (musicAudioRef.current) {
        musicAudioRef.current.pause();
        musicAudioRef.current.removeAttribute('src');
      }
    };
  }, []);

  // Fallback full-song playback on viewer side ONLY when host is not already streaming music over Agora RTC
  useEffect(() => {
    const audio = musicAudioRef.current;
    if (!audio) return;
    const songUrl = liveMusic?.fullUrl || liveMusic?.previewUrl || '';
    const shouldPlayFallback = Boolean(
      liveMusic &&
        liveMusic.playing !== false &&
        liveMusic.sourceType === 'catalog' &&
        !liveMusic.rtcPublished &&
        songUrl &&
        !musicMuted,
    );
    audio.volume = 0.55;
    audio.muted = musicMuted || Boolean(liveMusic?.rtcPublished);
    if (!shouldPlayFallback) {
      audio.pause();
      if (!songUrl && audio.src) audio.removeAttribute('src');
      return;
    }
    if (audio.src !== songUrl) {
      audio.src = songUrl;
    }
    void audio.play().catch(() => undefined);
  }, [
    liveMusic?.id,
    liveMusic?.fullUrl,
    liveMusic?.previewUrl,
    liveMusic?.playing,
    liveMusic?.sourceType,
    liveMusic?.rtcPublished,
    liveMusic?.version,
    musicMuted,
  ]);

  useEffect(() => {
    if (giftOpen) {
      void refreshLiveGiftWallet();
      if (cohostSession && !giftTargetUid) {
        setGiftTargetUid(host.uid || cohostSession.leftUid);
      }
      if (!selectedGift && giftCatalog.length > 0) {
        setSelectedGift(giftCatalog[0]);
      }
    }
  }, [giftOpen, cohostSession, host.uid, giftTargetUid, selectedGift, giftCatalog]);

  useEffect(() => {
    if (cohostSession?.status === 'pk_pending') {
      void (async () => {
        try {
          const token = await firebaseToken();
          if (!token) return;
          const r = await api.post('/api/live/pk/mvp', { firebaseToken: token });
          if (Array.isArray(r.data?.mvps)) setMvps(r.data.mvps);
        } catch {}
      })();
    }
  }, [cohostSession?.status]);

  useEffect(() => {
    let cancelled = false;
    async function join() {
      let client: IAgoraRTCClient | null = null;
      try {
        const user = auth.currentUser;
        if (!user) throw new Error('Please sign in to watch this live.');
        const token = await user.getIdToken();
        if (token) cachedTokenRef.current = token;
        const response = await api.post('/api/live/join', { firebaseToken: token, liveId: live.id });
        const data = response.data;
        if (cancelled) return;
        setHost(data.host || {});
        setCameraOn(data.cameraOn !== false && data.host?.cameraOn !== false);
        setMicOn(data.micOn !== false && data.host?.micOn !== false);
        setGiftTargetUid(String(data.host?.uid || live.ownerUid || ''));
        setViewers(data.viewers || 0);
        setFollowing(Boolean(data.following));
        setHeartCount(Number(data.heartCount || 0));
        if (data.music !== undefined) setLiveMusic(data.music || null);
        if (data.cohostSession) setCohostSession(data.cohostSession);
        if (data.startedAt) {
          const startedAt = Date.parse(data.startedAt);
          if (Number.isFinite(startedAt)) started.current = startedAt;
        }
        client = createLiveAgoraClient();
        clientRef.current = client;
        attachViewerListeners(client);
        await client.setClientRole('audience');
        if (cancelled) {
          clientRef.current = null;
          await safeLeaveAgoraClient(client);
          return;
        }
        const joinOutcome = await joinAgoraChannelSafely(
          client,
          {
            appId: data.appId,
            channel: data.channel,
            token: data.token,
            uid: data.uid,
            fallbackRtc: data.fallbackRtc || null,
          },
          { role: 'audience' },
        );
        if (!joinOutcome.ok) {
          throw new Error(joinOutcome.message);
        }
        activeChannelRef.current = data.channel;
        await subscribeExistingRemoteUsers(client);
        setRemoteTick((t) => t + 1);
        if (cancelled) {
          clientRef.current = null;
          await safeLeaveAgoraClient(client);
          return;
        }
      } catch (e) {
        const m = e instanceof Error ? e.message : 'Could not join this live.';
        if (!cancelled) {
          setErrorText(m);
          notify(m);
        }
      }
    }
    void join();
    return () => {
      cancelled = true;
      remoteVideoMapRef.current.clear();
      remoteAudioMapRef.current.clear();
      if (exitTimer.current) window.clearTimeout(exitTimer.current);
      if (dtFlushTimerRef.current) window.clearTimeout(dtFlushTimerRef.current);
      const activeClient = clientRef.current;
      clientRef.current = null;
      void safeLeaveAgoraClient(activeClient);
    };
  }, [live.id, live.ownerUid, attachViewerListeners, subscribeExistingRemoteUsers, notify]);

  // Keep cached auth token fresh and immediately decrement viewership if viewer closes app/tab
  useEffect(() => {
    let alive = true;
    const refreshToken = () => {
      void auth.currentUser
        ?.getIdToken()
        .then((t) => {
          if (alive && t) cachedTokenRef.current = t;
        })
        .catch(() => undefined);
    };
    refreshToken();
    const timer = window.setInterval(refreshToken, 10 * 60 * 1000);
    const sendViewerLeave = () => {
      if (hasLeftRef.current || !cachedTokenRef.current) return;
      hasLeftRef.current = true;
      api.postKeepalive('/api/live/leave', {
        firebaseToken: cachedTokenRef.current,
        liveId: live.id,
      });
    };
    window.addEventListener('pagehide', sendViewerLeave);
    window.addEventListener('beforeunload', sendViewerLeave);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('pagehide', sendViewerLeave);
      window.removeEventListener('beforeunload', sendViewerLeave);
    };
  }, [live.id]);

  const leaveLive = useCallback(async () => {
    giftAnimQueueRef.current = [];
    activeGiftAnimRef.current = null;
    setActiveGiftAnim(null);
    if (!hasLeftRef.current) {
      hasLeftRef.current = true;
      const t = (await auth.currentUser?.getIdToken().catch(() => undefined)) || cachedTokenRef.current;
      if (t) {
        api.postKeepalive('/api/live/leave', { firebaseToken: t, liveId: live.id });
      }
    }
    const activeClient = clientRef.current;
    clientRef.current = null;
    await safeLeaveAgoraClient(activeClient);
    onCloseRef.current();
  }, [live.id]);

  useEffect(() => {
    let alive = true;
    let exitStarted = false;
    let lastEntry = '';
    const load = () =>
      api
        .get('/api/live/comments/' + live.id)
        .then((r) => {
          if (alive) setComments(r.data?.comments || []);
        })
        .catch(() => {});
    const checkStatus = async () => {
      try {
        const uidParam = auth.currentUser?.uid ? '?uid=' + encodeURIComponent(auth.currentUser.uid) : '';
        const r = await api.get('/api/live/status/' + live.id + uidParam);
        if (!alive) return;
        const d = r.data || {};
        setCameraOn(d.cameraOn !== false);
        setMicOn(d.micOn !== false);
        setViewers(Number(d.viewers || 0));
        if (Array.isArray(d.viewersList)) setViewersList(d.viewersList);
        if (Array.isArray(d.moderatorUids)) setModeratorUids(d.moderatorUids);
        setHeartCount(Number(d.heartCount || 0));

        const nextSession: PkSessionData | null = d.cohostSession || null;
        if (nextSession) {
          const optL = optimisticTapDeltaRef.current.left;
          const optR = optimisticTapDeltaRef.current.right;
          setCohostSession(
            optL > 0 || optR > 0
              ? {
                  ...nextSession,
                  leftScore: Math.max(0, Number(nextSession.leftScore || 0)) + optL,
                  rightScore: Math.max(0, Number(nextSession.rightScore || 0)) + optR,
                }
              : nextSession
          );
        } else {
          setCohostSession(null);
        }

        const myUidNowForGift = auth.currentUser?.uid || '';
        const resolveGiftAnimMeta = (g: Partial<PkLatestGift>) => {
          const matched = giftCatalogRef.current.find(
            (item) =>
              (g.giftId && item.id && String(item.id) === String(g.giftId)) ||
              (g.giftName && item.name && item.name.toLowerCase() === String(g.giftName).toLowerCase())
          );
          const url = String(g.animationUrl || matched?.animationUrl || '').trim();
          return {
            animationUrl: url,
            animationType: (g.animationType || matched?.animationType || 'auto') as 'webm' | 'svga' | 'auto',
            opacity: typeof g.opacity === 'number' ? g.opacity : matched?.opacity ?? 0.9,
            volume: typeof g.volume === 'number' ? g.volume : matched?.volume ?? 1,
          };
        };

        if (nextSession && nextSession.status !== 'ended') {
          const pkGifts: PkLatestGift[] =
            Array.isArray(nextSession.recentGifts) && nextSession.recentGifts.length > 0
              ? nextSession.recentGifts
              : nextSession.latestGift
                ? [nextSession.latestGift]
                : [];
          for (const g of pkGifts) {
            const gid = String(g?.id || '');
            if (!gid || seenGiftAnimIdsRef.current.has(gid)) continue;
            if (myUidNowForGift && g.senderUid === myUidNowForGift && giftBusyRef.current) continue;
            const createdMs = Number(g.createdAtMs || 0);
            if (createdMs > 0 && (createdMs < joinedAtMsRef.current - 5000 || Date.now() - createdMs > 25_000)) {
              seenGiftAnimIdsRef.current.add(gid);
              continue;
            }
            seenGiftAnimIdsRef.current.add(gid);
            if (
              shouldPlayPkGiftAnimation({
                gift: g,
                session: nextSession,
                roomPrimaryHostUid: roomHostUidRef.current,
                currentUid: myUidNowForGift,
              })
            ) {
              const meta = resolveGiftAnimMeta(g);
              if (meta.animationUrl) {
                enqueueGiftAnim({
                  id: gid,
                  giftId: g.giftId,
                  giftName: g.giftName || 'Gift',
                  animationUrl: meta.animationUrl,
                  animationType: meta.animationType,
                  opacity: meta.opacity,
                  volume: meta.volume,
                });
              }
            }
          }
        } else if (Array.isArray(d.recentGifts) && d.recentGifts.length > 0) {
          for (const g of d.recentGifts) {
            const gid = String(g?.id || '');
            if (!gid || seenGiftAnimIdsRef.current.has(gid)) continue;
            if (myUidNowForGift && g.senderUid === myUidNowForGift && giftBusyRef.current) continue;
            const createdMs = Number(g.createdAtMs || 0);
            if (createdMs > 0 && (createdMs < joinedAtMsRef.current - 5000 || Date.now() - createdMs > 25_000)) {
              seenGiftAnimIdsRef.current.add(gid);
              continue;
            }
            seenGiftAnimIdsRef.current.add(gid);
            const meta = resolveGiftAnimMeta(g);
            if (meta.animationUrl) {
              enqueueGiftAnim({
                id: gid,
                giftId: g.giftId,
                giftName: g.giftName || 'Gift',
                animationUrl: meta.animationUrl,
                animationType: meta.animationType,
                opacity: meta.opacity,
                volume: meta.volume,
              });
            }
          }
        }

        if (d.music !== undefined) setLiveMusic(d.music || null);
        if (d.startedAt) {
          const start = Date.parse(d.startedAt);
          if (Number.isFinite(start)) started.current = start;
        }

        // Real-time Kick / Ban / Block Enforcement!
        const myUidNow = auth.currentUser?.uid || '';
        const kickedUids: string[] = Array.isArray(d.kickedUids) ? d.kickedUids : [];
        if (myUidNow && !exitStarted && (d.callerBlocked || kickedUids.includes(myUidNow))) {
          exitStarted = true;
          const activeClient = clientRef.current;
          clientRef.current = null;
          void safeLeaveAgoraClient(activeClient);
          notify(d.callerBlocked?.message || 'You were removed from this live broadcast by moderation.');
          onCloseRef.current();
          return;
        }

        // Switch Agora audience channel seamlessly when host enters or exits 1v1 co-host
        const effectiveChannel = String(d.effectiveChannel || '');
        if (effectiveChannel && activeChannelRef.current && effectiveChannel !== activeChannelRef.current && !switchingChannelRef.current && d.status === 'live') {
          const token = await firebaseToken();
          if (token) {
            const sw = await api.post('/api/live/rtc-switch', { firebaseToken: token, liveId: live.id });
            if (sw.data?.channel) {
              await switchViewerChannel(sw.data);
            }
          }
        }

        if (d.latestEntry && d.latestEntry.id !== lastEntry) {
          lastEntry = d.latestEntry.id;
          const nextEntry = d.latestEntry;
          setEntry(nextEntry);
          const entryDurationMs = shouldShowVipEntryBanner(nextEntry) || nextEntry?.entryEffect?.animationUrl
            ? Math.max(5400, Math.min(18000, Math.round(Number(nextEntry?.entryEffect?.durationSec || 6.2) * 1000)))
            : 4200;
          window.setTimeout(() => setEntry((curr: any) => (curr?.id === nextEntry.id ? null : curr)), entryDurationMs);
        }
        const lvlEvents = Array.isArray(d.recentLevelUps) ? d.recentLevelUps : [];
        for (const ev of lvlEvents) {
          if (!ev?.id || seenLevelUpIds.current.has(ev.id)) continue;
          seenLevelUpIds.current.add(ev.id);
          const age = Date.now() - Number(ev.createdAtMs || Date.parse(ev.createdAt || '') || 0);
          if (age < 20000) {
            setLevelUpBanner(ev);
            window.setTimeout(() => setLevelUpBanner((curr: any) => (curr?.id === ev.id ? null : curr)), 6000);
            break;
          }
        }

        const rxEvents = Array.isArray(d.recentReactions) ? d.recentReactions : [];
        for (const rx of [...rxEvents].reverse()) {
          const rxId = String(rx?.id || '');
          if (!rxId || seenReactionIdsRef.current.has(rxId)) continue;
          seenReactionIdsRef.current.add(rxId);
          const createdMs = Number(rx.createdAtMs || 0);
          if (createdMs > 0 && (createdMs < joinedAtMsRef.current - 2500 || Date.now() - createdMs > 12_000)) {
            continue;
          }
          if (rx.reactionType === 'emoji') {
            showLiveEmojiLocal(
              rxId,
              String(rx.emoji || '😂'),
              String(rx.emojiAnim || 'pop'),
              String(rx.senderUid || ''),
              String(rx.senderName || 'Member'),
              String(rx.senderPhoto || ''),
            );
          } else if (rx.reactionType === 'sound') {
            const isSelf = myUidNow && String(rx.senderUid || '') === myUidNow;
            showLiveSoundLocal(
              rxId,
              String(rx.emoji || '😂'),
              String(rx.soundName || 'Funny Sound'),
              String(rx.senderName || 'Member'),
              String(rx.audioUrl || ''),
              String(rx.synthPreset || 'laugh'),
              Number(rx.volume ?? 0.9),
              !isSelf,
            );
          }
        }
        if (d.status !== 'live' && !exitStarted) {
          exitStarted = true;
          setStreamEnded(true);
          notify('This live has ended. You will leave in 3 seconds.');
          exitTimer.current = window.setTimeout(() => onCloseRef.current(), 3000);
        }
      } catch {
        // ignore transient error
      }
    };
    void load();
    void checkStatus();
    const t = window.setInterval(() => {
      void load();
      void checkStatus();
    }, 1800);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [live.id, notify, switchViewerChannel]);

  const sendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const textToSend = comment.trim();
    if (!textToSend || streamEnded) return;
    const activeEditing = editing;
    const activeReply = replyTo;
    if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
    commentInputRef.current?.blur();
    setCommentFocused(false);
    setComment('');
    setEditing(null);
    setReplyTo(null);
    try {
      const token = await firebaseToken();
      if (activeEditing) {
        await api.post('/api/live/comment/update', { firebaseToken: token, liveId: live.id, commentId: activeEditing.id, text: textToSend });
      } else {
        await api.post('/api/live/comment', {
          firebaseToken: token,
          liveId: live.id,
          text: textToSend,
          replyTo: activeReply ? { id: activeReply.id, name: activeReply.name, text: activeReply.text } : null,
        });
      }
      const r = await api.get('/api/live/comments/' + live.id);
      setComments(r.data.comments || []);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Comment failed.');
    }
  };

  const deleteComment = async (c: any) => {
    try {
      const token = await firebaseToken();
      await api.post('/api/live/comment/delete', { firebaseToken: token, liveId: live.id, commentId: c.id });
      setComments((v) => v.filter((x) => x.id !== c.id));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not delete comment.');
    }
  };

  const toggleFollow = async (targetUid?: string) => {
    try {
      const token = await firebaseToken();
      const uid = targetUid || host.uid || live.ownerUid;
      const r = await api.post('/api/live/follow', { firebaseToken: token, ownerUid: uid });
      if (!targetUid || targetUid === (host.uid || live.ownerUid)) {
        setFollowing(Boolean(r.data.following));
      } else {
        notify(r.data.following ? 'Following co-host!' : 'Unfollowed co-host.');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Follow failed.');
    }
  };

  const sendSelectedGift = async () => {
    if (!selectedGift || giftBusy || streamEnded) return;
    const totalCost = selectedGift.coins * selectedCombo;
    if (totalCost > coinBalance) {
      notify(`Insufficient Gifting Wallet balance. Required: ${totalCost.toLocaleString()} Coins.`);
      return;
    }
    setGiftBusy(true);
    try {
      const token = await firebaseToken();
      const idempotencyKey = 'lg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
      const resolvedTargetUid = isCohost && giftTargetUid ? giftTargetUid : host.uid || live.ownerUid;
      const r = await api.post('/api/live/gift', {
        firebaseToken: token,
        liveId: live.id,
        giftId: selectedGift.id || undefined,
        giftName: selectedGift.name,
        quantity: selectedCombo,
        targetHostUid: resolvedTargetUid,
        idempotencyKey,
      });
      if (typeof r.data?.coinBalance === 'number') {
        setCoinBalance(r.data.coinBalance);
      } else {
        setCoinBalance((prev) => Math.max(0, prev - totalCost));
      }
      if (r.data?.id) {
        seenGiftAnimIdsRef.current.add(String(r.data.id));
      }
      if (selectedGift.animationUrl && !hasLeftRef.current) {
        enqueueGiftAnim({
          id: String(r.data?.id || `local_${Date.now()}`),
          giftId: selectedGift.id,
          giftName: selectedGift.name,
          animationUrl: selectedGift.animationUrl,
          animationType: selectedGift.animationType || 'auto',
          opacity: selectedGift.opacity ?? 0.9,
          volume: selectedGift.volume ?? 1,
        });
      }
      if (
        typeof r.data?.newLevel === 'number' ||
        (r.data?.levelProgress && typeof r.data.levelProgress === 'object') ||
        typeof r.data?.coinBalance === 'number'
      ) {
        window.dispatchEvent(
          new CustomEvent('pardais:level-progress-updated', {
            detail: {
              level: typeof r.data?.newLevel === 'number' ? r.data.newLevel : undefined,
              levelProgress: r.data?.levelProgress || null,
              coinBalance: typeof r.data?.coinBalance === 'number' ? r.data.coinBalance : undefined,
            },
          }),
        );
      }
      if (r.data?.gifterBoosterAwarded) {
        notify('🥊⚡ 50,000 Coins PK Milestone! You unlocked a 30s 3X Gifter Booster in PK Boosters!');
        void refreshLiveGiftWallet();
      } else if (r.data?.leveledUp && r.data?.newLevel) {
        notify('🎉 You have reached Level ' + r.data.newLevel + '!');
        const ev = r.data.levelUpEvent;
        if (ev?.id && !seenLevelUpIds.current.has(ev.id)) {
          seenLevelUpIds.current.add(ev.id);
          setLevelUpBanner(ev);
          window.setTimeout(() => setLevelUpBanner((curr: any) => (curr?.id === ev.id ? null : curr)), 6000);
        }
      } else {
        const targetLabel = r.data?.recipientName ? ` to ${r.data.recipientName}` : '';
        const multTag = Number(r.data?.pkMultiplier || 1) > 1 ? ` · ⚡${r.data.pkMultiplier}X (+${Number(r.data.pkScoreAdded || 0).toLocaleString()} PK pts)` : '';
        notify(`Sent ${selectedGift.name} x${selectedCombo}${targetLabel} (-${totalCost.toLocaleString()} Coins)${multTag}!`);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Gift could not be sent.');
      void refreshLiveGiftWallet();
    } finally {
      setGiftBusy(false);
    }
  };

  const activateGifterBooster = async () => {
    if (!cohostSession?.id || cohostSession.status !== 'pk_active' || boosterBusy) return;
    setBoosterBusy(true);
    try {
      const token = await firebaseToken();
      const idempotencyKey = `gb_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const r = await api.post('/api/live/pk/boosters/activate', {
        firebaseToken: token,
        sessionId: cohostSession.id,
        boosterType: 'gifter_milestone',
        targetSide: boosterTargetSide,
        idempotencyKey,
      });
      if (r.data?.session) setCohostSession(r.data.session);
      if (typeof r.data?.inventory?.gifterMilestoneBoosters === 'number') {
        setGifterBoosters(r.data.inventory.gifterMilestoneBoosters);
      }
      setBoosterConfirming(false);
      setGiftOpen(false);
      notify(`🥊⚡ 30-Second 3X Booster activated for ${r.data?.targetHostName || 'Host'}!`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not activate Gifter Booster.');
      void refreshLiveGiftWallet();
    } finally {
      setBoosterBusy(false);
    }
  };

  const flushPkDoubleTaps = useCallback(async () => {
    dtFlushTimerRef.current = null;
    const session = cohostSessionRef.current;
    const leftCount = pendingDoubleTapsRef.current.left;
    const rightCount = pendingDoubleTapsRef.current.right;
    const leftPtsBatch = pendingDoubleTapPtsRef.current.left;
    const rightPtsBatch = pendingDoubleTapPtsRef.current.right;
    pendingDoubleTapsRef.current = { left: 0, right: 0 };
    pendingDoubleTapPtsRef.current = { left: 0, right: 0 };

    if (!session || session.status !== 'pk_active') {
      optimisticTapDeltaRef.current = { left: 0, right: 0 };
      return;
    }

    const sides: Array<{ side: 'left' | 'right'; count: number; ptsBatch: number }> = [];
    if (leftCount > 0) sides.push({ side: 'left', count: Math.min(5, leftCount), ptsBatch: leftPtsBatch });
    if (rightCount > 0) sides.push({ side: 'right', count: Math.min(5, rightCount), ptsBatch: rightPtsBatch });
    if (sides.length === 0) return;

    try {
      const token = await firebaseToken();
      if (!token) {
        optimisticTapDeltaRef.current.left = Math.max(0, optimisticTapDeltaRef.current.left - leftPtsBatch);
        optimisticTapDeltaRef.current.right = Math.max(0, optimisticTapDeltaRef.current.right - rightPtsBatch);
        return;
      }
      for (const item of sides) {
        const idempotencyKey = `dt_${item.side}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        try {
          const r = await api.post('/api/live/pk/double-tap', {
            firebaseToken: token,
            sessionId: session.id,
            side: item.side,
            eventsCount: item.count,
            heartsAdded: item.count,
            idempotencyKey,
          });
          optimisticTapDeltaRef.current[item.side] = Math.max(
            0,
            optimisticTapDeltaRef.current[item.side] - item.ptsBatch
          );
          if (r.data?.accepted && typeof r.data?.leftScore === 'number' && typeof r.data?.rightScore === 'number') {
            const remL = optimisticTapDeltaRef.current.left;
            const remR = optimisticTapDeltaRef.current.right;
            setCohostSession((prev) =>
              prev
                ? {
                    ...prev,
                    leftScore: Number(r.data.leftScore) + remL,
                    rightScore: Number(r.data.rightScore) + remR,
                    leftFloatingHearts: r.data.leftFloatingHearts ?? prev.leftFloatingHearts,
                    rightFloatingHearts: r.data.rightFloatingHearts ?? prev.rightFloatingHearts,
                  }
                : prev
            );
          }
        } catch {
          optimisticTapDeltaRef.current[item.side] = Math.max(
            0,
            optimisticTapDeltaRef.current[item.side] - item.ptsBatch
          );
        }
      }
    } catch {
      optimisticTapDeltaRef.current.left = Math.max(0, optimisticTapDeltaRef.current.left - leftPtsBatch);
      optimisticTapDeltaRef.current.right = Math.max(0, optimisticTapDeltaRef.current.right - rightPtsBatch);
    }
  }, []);

  const handlePkSideDoubleTap = useCallback(
    (side: 'left' | 'right', pointsAdded: number = 1) => {
      if (streamEnded) return;
      const pts = Math.max(1, Math.floor(Number(pointsAdded || 1)));
      setHearts((v) => [...v.slice(-18), Date.now() + Math.random()]);
      pendingDoubleTapsRef.current[side] = Math.min(5, pendingDoubleTapsRef.current[side] + 1);
      pendingDoubleTapPtsRef.current[side] += pts;
      optimisticTapDeltaRef.current[side] += pts;
      // Immediately reflect double-tap score increase on the PK score bar
      setCohostSession((prev) => {
        if (!prev || prev.status !== 'pk_active') return prev;
        return side === 'left'
          ? { ...prev, leftScore: Math.max(0, Math.floor(Number(prev.leftScore || 0))) + pts }
          : { ...prev, rightScore: Math.max(0, Math.floor(Number(prev.rightScore || 0))) + pts };
      });
      if (!dtFlushTimerRef.current) {
        dtFlushTimerRef.current = window.setTimeout(() => {
          void flushPkDoubleTaps();
        }, 260);
      }
    },
    [flushPkDoubleTaps, streamEnded]
  );

  const sendHeart = async () => {
    if (streamEnded) return;
    setHearts((v) => [...v, Date.now() + Math.random()]);
    try {
      const token = await firebaseToken();
      const r = await api.post('/api/live/heart', { firebaseToken: token, liveId: live.id });
      setHeartCount(Number(r.data.heartCount || 0));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send heart.');
    }
  };

  const handleDoubleTap = (e: React.MouseEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (el.closest('button,input,form,a')) return;
    // During an active 1 vs 1 PK, side-specific double-tap scoring is handled directly by LivePkStage halves
    if (cohostSession?.status === 'pk_active' && el.closest('.pp-pk-half')) return;
    void sendHeart();
  };

  const share = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: host.displayName || 'Pardais Party Live', url });
      } catch {}
    } else {
      await navigator.clipboard?.writeText(url);
      notify('Live link copied.');
    }
  };

  const time = String(Math.floor(elapsed / 60)).padStart(2, '0') + ':' + String(elapsed % 60).padStart(2, '0');
  const selectedTotal = selectedGift ? selectedGift.coins * selectedCombo : 0;
  const canAffordLiveGift = Boolean(selectedGift && selectedTotal > 0 && selectedTotal <= coinBalance && !giftBusy);
  const remainingLiveBalance = coinBalance - selectedTotal;
  const currentUid = auth.currentUser?.uid || '';

  const sortedGiftCatalog = [...giftCatalog].sort((a, b) =>
    giftSort === 'asc' ? a.coins - b.coins : b.coins - a.coins
  );

  return (
    <section
      className={`live-experience solo-experience solo-viewer-broadcast pp-live-active ${isCohost ? 'is-cohost-mode' : ''} ${commentFocused ? 'is-comment-typing' : ''}`}
      style={{ height: `${stableHeight}px`, minHeight: `${stableHeight}px`, maxHeight: `${stableHeight}px` }}
      onPointerDownCapture={() => unlockAgoraAudioPlayback()}
      onDoubleClick={handleDoubleTap}
    >
      <audio ref={musicAudioRef} playsInline />

      {/* Video Background: Full-screen Solo OR 50/50 1v1 Split-Screen + PK Stage */}
      {!isCohost ? (
        <div className="solo-camera-backdrop pp-live-video" ref={soloVideoRef}>
          {!cameraOn && (
            <div className="pp-camera-off pp-camera-off-fullscreen">
              <img
                src={resolveMediaUrl(host.photoURL || '') || '/resources/pardais-party-app-icon.png'}
                alt="Host"
                referrerPolicy="no-referrer"
              />
            </div>
          )}
          {(!cameraOn || !micOn) && (
            <div className="pp-solo-media-badges">
              {!cameraOn && (
                <span className="pp-media-status-pill"><VideoOff size={12} /> Cam Off</span>
              )}
              {!micOn && (
                <span className="pp-media-status-pill is-mic"><MicOff size={12} /> Mic Off</span>
              )}
            </div>
          )}
          <div className="solo-camera-shade" />
        </div>
      ) : (
        <div className="pp-pk-backdrop">
          <LivePkStage
            session={cohostSession!}
            isHost={false}
            currentUid={currentUid}
            primaryHostUid={roomPrimaryHostUid}
            leftVideoRef={leftVideoRef}
            rightVideoRef={rightVideoRef}
            mvps={mvps}
            onFollowHost={(uid) => void toggleFollow(uid)}
            onSideDoubleTap={handlePkSideDoubleTap}
          />
        </div>
      )}

      {hearts.map((id) => (
        <span key={id} className="pp-floating-heart" onAnimationEnd={() => setHearts((v) => v.filter((x) => x !== id))}>
          ♥
        </span>
      ))}

      {levelUpBanner && (
        <div className="pr-levelup-banner" role="status">
          <span className="pr-levelup-avatar">
            {levelUpBanner.photoURL ? (
              <img src={levelUpBanner.photoURL} alt={levelUpBanner.displayName} referrerPolicy="no-referrer" />
            ) : (
              (levelUpBanner.displayName || 'P').slice(0, 1).toUpperCase()
            )}
          </span>
          <div className="pr-levelup-copy">
            <strong><Sparkles size={13} /><span>LEVEL {levelUpBanner.newLevel} UNLOCKED!</span></strong>
            <p>{levelUpBanner.message || `Congratulations! ${levelUpBanner.displayName} has reached Level ${levelUpBanner.newLevel}!`}</p>
          </div>
          <em className="pr-levelup-chip">LV.{levelUpBanner.newLevel}</em>
        </div>
      )}

      {/* Proper Full-Viewport Entry Banner: Standard strip for normal users, Luxury Winged Banner + Lower-30% Animation for VIP/SVIP */}
      {entry && !shouldShowVipEntryBanner(entry) && (
        <button
          type="button"
          className={'pr-rich-entry-banner pp-live-rich-entry ' + (Number(entry.level ?? 0) > 10 || entry.vipLabel ? 'premium' : '')}
          onClick={() => {
            if (!entry.uid) return;
            setInspectedUser({
              uid: entry.uid,
              name: entry.name || 'Member',
              username: entry.username || '',
              publicId: entry.publicId || '',
              photoURL: entry.photoURL || '',
              level: Number(entry.level ?? 0),
              vipLabel: entry.vipLabel || '',
              isModerator: Boolean(entry.isModerator),
            });
          }}
        >
          <span className="pr-entry-dp">
            {entry.photoURL ? (
              <img src={resolveMediaUrl(entry.photoURL)} alt={entry.name || 'Member'} referrerPolicy="no-referrer" />
            ) : (
              (entry.name || 'M').slice(0, 1).toUpperCase()
            )}
          </span>
          <div className="pr-entry-copy">
            <b>
              Welcome {entry.name || 'Member'}
              {entry.isModerator && <em className="pr-badge-mod">MOD</em>}
              <em className="pr-top-lv">LV.{Number(entry.level ?? 0)}</em>
              {entry.vipLabel && String(entry.vipLabel).toLowerCase() !== 'member' && (
                <em className="pr-top-vip">
                  {String(entry.vipLabel).toUpperCase().startsWith('VIP')
                    ? String(entry.vipLabel).toUpperCase()
                    : `VIP ${String(entry.vipLabel).toUpperCase()}`}
                </em>
              )}
            </b>
            <small>
              joined the live{entry.publicId ? ` · ID ${entry.publicId}` : ''}
            </small>
          </div>
        </button>
      )}
      {entry && (shouldShowVipEntryBanner(entry) || entry.entryEffect?.animationUrl) && (
        <VipEntryOverlay
          entry={entry}
          animationOnly={!shouldShowVipEntryBanner(entry)}
          onInspectUser={(ev) => {
            if (!ev.uid) return;
            setInspectedUser({
              uid: ev.uid,
              name: ev.name || 'Member',
              username: ev.username || '',
              publicId: ev.publicId || '',
              photoURL: ev.photoURL || '',
              level: Number(ev.level ?? 0),
              vipLabel: ev.vipLabel || '',
              isModerator: Boolean(ev.isModerator),
            });
          }}
        />
      )}

      <header className="experience-top solo-host-top">
        <div className="pp-live-top-left">
          <div
            className="solo-host-identity pp-live-host"
            role="button"
            tabIndex={0}
            onClick={() => {
              const hUid = String(host.uid || live.ownerUid || '');
              if (!hUid) return;
              setInspectedUser({
                uid: hUid,
                name: host.displayName || host.username || live.hostName || 'Host',
                username: host.username || '',
                publicId: host.publicId || '',
                photoURL: host.photoURL || '',
                level: Number(host.level ?? 0),
                vipLabel: host.vipLabel || host.vipLevel || '',
                isHost: true,
              });
            }}
          >
            <span className="pp-live-host-dp-wrap">
              <img src={resolveMediaUrl(host.photoURL || '') || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
              {hostLiveEmoji && (
                <span className={`pp-seat-live-emoji is-${hostLiveEmoji.anim || 'pop'}`}>
                  <span>{hostLiveEmoji.emoji}</span>
                </span>
              )}
            </span>
            <div>
              <b>{host.displayName || host.username || live.hostName || 'Host'} <i>VIP {host.vipLabel || host.vipLevel || '—'}</i></b>
              <small>ID: {host.publicId || host.username || '—'} · Lv.{Number(host.level ?? 0)}</small>
            </div>
            <button
              className="pp-follow"
              onClick={(e) => {
                e.stopPropagation();
                void toggleFollow();
              }}
            >
              <Heart fill={following ? 'currentColor' : 'none'} />{following ? 'Following' : '+'}
            </button>
          </div>
          {isCohost && (
            <span className={`pp-top-pk-pill ${cohostSession?.status === 'pk_active' ? 'is-live' : ''}`}>
              <Swords size={12} /> {cohostSession?.status === 'pk_active' ? 'PK' : '1v1'}
            </span>
          )}
        </div>
        <div className="pp-live-top-right">
          {onMinimize && (
            <button
              type="button"
              className="solo-minimize-button"
              onClick={onMinimize}
              aria-label="Minimize live stream"
              title="Minimize (audio stays live)"
            >
              <Minimize2 size={16} />
            </button>
          )}
          <button className="solo-exit-button" onClick={() => void leaveLive()} aria-label="Close live"><X /></button>
        </div>
      </header>

      <div className="solo-live-meta">
        <span className="live-pill-red">● {isCohost ? (cohostSession?.status === 'pk_active' ? 'PK LIVE' : '1v1 LIVE') : 'LIVE'}</span>
        <span className="live-hd"><Clock /> {time}</span>
        <button type="button" className="live-viewers live-viewers-btn" onClick={() => setViewersOpen(true)} aria-label="View live viewers">
          <Eye size={14} /> {viewers}
        </button>
        <span className="pp-heart-total"><Heart fill="currentColor" /> {heartCount.toLocaleString()}</span>
        <button className="solo-rank-button"><Trophy /> Ranking</button>
        <button onClick={() => void share()} aria-label="Share"><Share2 /></button>
      </div>

      {!isCohost && (
        <div className="solo-live-title-chip"><b>{live.title || 'Pardais Party Live'}</b></div>
      )}

      {liveMusic && (
        <button
          type="button"
          className="pr-now-playing-pill pp-live-now-playing"
          onClick={() => setMusicMuted((m) => !m)}
          aria-label={musicMuted ? 'Unmute live music' : 'Mute live music'}
        >
          <span className={'pr-np-art' + (liveMusic.playing === false ? ' is-paused' : '')}>
            {liveMusic.artwork ? (
              <img src={liveMusic.artwork} alt="" referrerPolicy="no-referrer" />
            ) : (
              <Music2 size={12} />
            )}
          </span>
          <span className="pr-np-text">{liveMusic.title}</span>
          {!liveMusic.rtcPublished && (
            musicMuted ? <VolumeX size={13} /> : <Volume2 size={13} />
          )}
          {liveMusic.playing !== false && !musicMuted && (
            <span className="pr-eq-bars" aria-hidden="true"><i /><i /><i /></span>
          )}
        </button>
      )}

      {/* Unified Party-Style Transparent Live Comments (DP, Name, LV, VIP + Far-Right Actions) */}
      <div className={`pp-live-comments ${isCohost ? 'is-pk-comments' : ''}`} ref={commentsListRef}>
        {comments.slice(-30).map((c) => {
          const isOwn = c.uid === currentUid;
          const amMod = Boolean(currentUid && moderatorUids.includes(currentUid));
          const cIsHost = Boolean(c.isHost || c.uid === String(host.uid || live.ownerUid || ''));
          const cIsMod = Boolean(!cIsHost && (c.isModerator || moderatorUids.includes(c.uid)));
          const cVip = String(c.vipLabel || '').trim();
          const openMember = () => {
            if (!c.uid) return;
            setInspectedUser({
              uid: c.uid,
              name: c.name || 'Member',
              username: c.username || '',
              publicId: c.publicId || '',
              photoURL: c.photoURL || '',
              level: Number(c.level ?? 0),
              vipLabel: cVip,
              isHost: cIsHost,
              isModerator: cIsMod,
            });
          };
          return (
            <div className="pp-live-comment-row" key={c.id}>
              <button
                type="button"
                className="pp-live-comment-avatar"
                onClick={openMember}
                aria-label={`Open ${c.name || 'Member'}'s profile`}
              >
                {c.photoURL ? (
                  <img src={resolveMediaUrl(c.photoURL)} alt={c.name || 'Member'} referrerPolicy="no-referrer" />
                ) : (
                  (c.name || 'M').slice(0, 1).toUpperCase()
                )}
              </button>
              <div className="pp-live-comment-body">
                <div className="pp-live-comment-meta">
                  {cIsHost && <em className="pr-badge-host">HOST</em>}
                  {cIsMod && <em className="pr-badge-mod">MOD</em>}
                  <em className="pr-top-lv">LV.{Number(c.level ?? 0)}</em>
                  {cVip && <em className="pr-top-vip">{cVip.toUpperCase().startsWith('VIP') ? cVip.toUpperCase() : `VIP ${cVip}`}</em>}
                  <button type="button" className="pp-live-comment-name" onClick={openMember}>
                    {c.name || 'Member'}
                  </button>
                </div>
                <div className="pp-live-comment-text">
                  {c.replyTo && <em className="pp-comment-reply-tag">↳ @{c.replyTo.name} </em>}
                  <span>{c.text}</span>
                  {c.edited && <small className="pr-chat-edited"> (edited)</small>}
                </div>
              </div>
              <span className="pp-live-comment-actions">
                {isOwn && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(c);
                      setComment(c.text);
                      setReplyTo(null);
                      window.setTimeout(() => commentInputRef.current?.focus(), 30);
                    }}
                    aria-label="Edit"
                  >
                    <Pencil />
                  </button>
                )}
                {(isOwn || amMod) && (
                  <button type="button" onClick={() => void deleteComment(c)} aria-label="Delete">
                    <Trash2 />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(c);
                    setEditing(null);
                    window.setTimeout(() => commentInputRef.current?.focus(), 30);
                  }}
                  aria-label="Reply"
                >
                  <Reply />
                </button>
              </span>
            </div>
          );
        })}
      </div>

      {/* Portaled 50%-Height 100vw Edge-to-Edge Gift Bottom Sheet (Identical to Party Room) */}
      {giftOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={`party-gift-backdrop pp-live-gifts-backdrop ${giftClosing ? 'is-closing' : ''}`}
            onClick={closeGiftSheet}
          >
            <section
              className={`party-gift-drawer pp-live-gifts ${giftClosing ? 'is-closing' : ''}`}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-label="Send a Gift"
            >
              <div className="party-gift-handle" aria-hidden="true" />
              <div className="party-gift-header-wallet">
                <div className="party-gift-title-inline">
                  <Gift size={15} />
                  <b>{drawerTab === 'boosters' ? 'PK Boosters' : 'Send a Gift'}</b>
                </div>
                <div className="party-gift-wallet-inline">
                  <span>
                    <Coins size={13} />
                    <b>{coinBalance.toLocaleString()}</b>
                  </span>
                  {onOpenWallet && (
                    <button
                      type="button"
                      className="party-gift-add-btn"
                      onClick={() => {
                        setGiftOpen(false);
                        setGiftClosing(false);
                        onOpenWallet();
                      }}
                    >
                      <Plus size={12} /> Add Coins
                    </button>
                  )}
                  <button
                    type="button"
                    className="party-gift-close-btn"
                    aria-label="Close gifts"
                    onClick={closeGiftSheet}
                  >
                    <X size={17} />
                  </button>
                </div>
              </div>

              {/* Separate Gifts vs PK Boosters Tabs during 1v1 / PK */}
              {isCohost && cohostSession && (
                <div className="pp-gift-drawer-tabs">
                  <button
                    type="button"
                    className={drawerTab === 'gifts' ? 'active' : ''}
                    onClick={() => { setDrawerTab('gifts'); setBoosterConfirming(false); }}
                  >
                    <Gift size={13} /> Gifts
                  </button>
                  <button
                    type="button"
                    className={drawerTab === 'boosters' ? 'active' : ''}
                    onClick={() => { setDrawerTab('boosters'); setBoosterConfirming(false); void refreshLiveGiftWallet(); }}
                  >
                    <Zap size={13} /> PK Boosters
                    {gifterBoosters > 0 && <em className="pp-tab-count">{gifterBoosters}</em>}
                  </button>
                </div>
              )}

              {drawerTab === 'boosters' && isCohost && cohostSession ? (
                <div className="pp-viewer-booster-panel">
                  {(() => {
                    const isSwapped = Boolean(roomPrimaryHostUid && String(cohostSession.rightUid || '') === roomPrimaryHostUid);
                    const vLeftSide: 'left' | 'right' = isSwapped ? 'right' : 'left';
                    const vRightSide: 'left' | 'right' = isSwapped ? 'left' : 'right';
                    const vLeftHost = isSwapped ? cohostSession.rightHost : cohostSession.leftHost;
                    const vRightHost = isSwapped ? cohostSession.leftHost : cohostSession.rightHost;
                    const milestoneTarget = Number(cohostSession.pkConfig?.gifterMilestoneCoins ?? 50000);
                    const myMatchCoins = Number(cohostSession.gifterMatchCoins?.[currentUid] || 0);
                    const pct = Math.min(100, Math.round((myMatchCoins / Math.max(1, milestoneTarget)) * 100));
                    const chosenHost = boosterTargetSide === 'left' ? cohostSession.leftHost : cohostSession.rightHost;
                    return (
                      <>
                        <div className="pp-milestone-bar-card">
                          <div className="pp-mb-row">
                            <span>Match Gift Milestone ({milestoneTarget.toLocaleString()} Coins)</span>
                            <b>{myMatchCoins.toLocaleString()} / {milestoneTarget.toLocaleString()}</b>
                          </div>
                          <div className="pp-mb-track"><i style={{ width: `${pct}%` }} /></div>
                          <small>Gift {milestoneTarget.toLocaleString()} actual Coins in a single PK match to earn +1 30s 3X Glove Booster!</small>
                        </div>

                        <div className="pp-booster-card compact">
                          <div className="pp-booster-glove-icon">🥊⚡</div>
                          <div className="pp-booster-card-body">
                            <div className="pp-booster-card-title">
                              <b>Gifter Milestone 3X Glove</b>
                              <span className="pp-booster-count-pill">{gifterBoosters} Available</span>
                            </div>
                            <p>Select a host below to grant <b>3X PK Score</b> for <b>30 seconds</b>. Wallet costs remain unchanged.</p>
                          </div>
                        </div>

                        <div className="pp-pk-gift-target-bar">
                          <span>Boost Host:</span>
                          <button
                            type="button"
                            className={`pp-pk-target-btn is-left ${boosterTargetSide === vLeftSide ? 'selected' : ''}`}
                            onClick={() => { setBoosterTargetSide(vLeftSide); setBoosterConfirming(false); }}
                          >
                            <img src={resolveMediaUrl(vLeftHost?.photoURL || '') || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                            <b>{vLeftHost?.displayName}</b>
                          </button>
                          <button
                            type="button"
                            className={`pp-pk-target-btn is-right ${boosterTargetSide === vRightSide ? 'selected' : ''}`}
                            onClick={() => { setBoosterTargetSide(vRightSide); setBoosterConfirming(false); }}
                          >
                            <img src={resolveMediaUrl(vRightHost?.photoURL || '') || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                            <b>{vRightHost?.displayName}</b>
                          </button>
                        </div>

                        {boosterConfirming && (
                          <div className="pp-booster-confirm-box">
                            <small>
                              Confirm Booster: Target <b>{chosenHost?.displayName}</b> · Duration <b>30s</b> · Benefit <b>3X PK Score</b>
                            </small>
                            <div className="pp-booster-confirm-btns">
                              <button type="button" className="pp-pk-btn-cancel compact" onClick={() => setBoosterConfirming(false)} disabled={boosterBusy}>
                                Cancel
                              </button>
                              <button type="button" className="pp-pk-btn-send compact" onClick={() => void activateGifterBooster()} disabled={boosterBusy}>
                                {boosterBusy ? 'Activating…' : 'Confirm & Activate 3X'}
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="pp-live-gift-footer">
                          <button type="button" className="pp-live-gift-close" onClick={closeGiftSheet}>Close</button>
                          <button
                            type="button"
                            className="pp-live-gift-send"
                            disabled={gifterBoosters < 1 || cohostSession.status !== 'pk_active' || boosterBusy || boosterConfirming}
                            onClick={() => setBoosterConfirming(true)}
                          >
                            {cohostSession.status !== 'pk_active'
                              ? 'Active PK Required'
                              : gifterBoosters < 1
                                ? '0 Boosters Available'
                                : `Use 3X Booster on ${chosenHost?.displayName || 'Host'}`}
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </div>
              ) : (
                <>
                  <div className="party-gift-top-controls">
                    {/* Compact Recipient DPs Row (Host DP in Solo, or Left/Right Host DPs in 1v1 PK) */}
                    <div className="party-gift-recipient-strip">
                      <div className="party-gift-recipients">
                        {isCohost && cohostSession ? (
                          (() => {
                            const isSwapped = Boolean(roomPrimaryHostUid && String(cohostSession.rightUid || '') === roomPrimaryHostUid);
                            const vLeftUid = isSwapped ? cohostSession.rightUid : cohostSession.leftUid;
                            const vRightUid = isSwapped ? cohostSession.leftUid : cohostSession.rightUid;
                            const vLeftHost = isSwapped ? cohostSession.rightHost : cohostSession.leftHost;
                            const vRightHost = isSwapped ? cohostSession.leftHost : cohostSession.rightHost;
                            return (
                              <>
                                <button
                                  type="button"
                                  className={giftTargetUid === vLeftUid ? 'selected' : ''}
                                  onClick={() => setGiftTargetUid(vLeftUid)}
                                  title={vLeftHost?.displayName || 'Host 1'}
                                >
                                  <span>
                                    <img
                                      src={resolveMediaUrl(vLeftHost?.photoURL || '') || '/resources/pardais-party-app-icon.png'}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                    />
                                  </span>
                                  {giftTargetUid === vLeftUid && <i>✓</i>}
                                </button>
                                <button
                                  type="button"
                                  className={giftTargetUid === vRightUid ? 'selected' : ''}
                                  onClick={() => setGiftTargetUid(vRightUid)}
                                  title={vRightHost?.displayName || 'Host 2'}
                                >
                                  <span>
                                    <img
                                      src={resolveMediaUrl(vRightHost?.photoURL || '') || '/resources/pardais-party-app-icon.png'}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                    />
                                  </span>
                                  {giftTargetUid === vRightUid && <i>✓</i>}
                                </button>
                              </>
                            );
                          })()
                        ) : (
                          <button
                            type="button"
                            className="selected"
                            onClick={() => setGiftTargetUid(String(host.uid || live.ownerUid || ''))}
                            title={host.displayName || live.hostName || 'Host'}
                          >
                            <span>
                              <img
                                src={resolveMediaUrl(host.photoURL || '') || '/resources/pardais-party-app-icon.png'}
                                alt=""
                                referrerPolicy="no-referrer"
                              />
                            </span>
                            <i>✓</i>
                          </button>
                        )}
                      </div>
                      <span className="pp-live-gift-target-label">
                        {isCohost && cohostSession
                          ? (giftTargetUid === cohostSession.rightUid
                              ? cohostSession.rightHost?.displayName
                              : cohostSession.leftHost?.displayName) || 'Host'
                          : host.displayName || host.username || live.hostName || 'Host'}
                      </span>
                    </div>

                    {/* Single Compact Tools Row: Combo Pills + Low/High Sort + Send Gift CTA */}
                    <div className="party-gift-tools-row">
                      <div className="party-gift-combo-inline" aria-label="Gift combo multiplier">
                        {COMBO_OPTIONS.map((qty) => (
                          <button
                            type="button"
                            key={qty}
                            className={`pp-combo-pill ${selectedCombo === qty ? 'selected' : ''}`}
                            onClick={() => setSelectedCombo(qty)}
                          >
                            ×{qty}
                          </button>
                        ))}
                      </div>
                      <div className="party-gift-sort-row">
                        <button
                          type="button"
                          className={giftSort === 'asc' ? 'selected' : ''}
                          onClick={() => setGiftSort('asc')}
                          title="Low to High"
                        >
                          <ArrowUp size={11} /> Low
                        </button>
                        <button
                          type="button"
                          className={giftSort === 'desc' ? 'selected' : ''}
                          onClick={() => setGiftSort('desc')}
                          title="High to Low"
                        >
                          <ArrowDown size={11} /> High
                        </button>
                      </div>
                      <button
                        type="button"
                        className={`party-gift-send-cta ${!canAffordLiveGift ? 'is-dimmed' : ''}`}
                        disabled={giftBusy}
                        onClick={() => {
                          if (!selectedGift) {
                            notify('Select a gift first.');
                            return;
                          }
                          if (coinBalance <= 0 || selectedTotal > coinBalance) {
                            notify('Insufficient coins. Please add coins to send this gift.');
                            return;
                          }
                          void sendSelectedGift();
                        }}
                      >
                        {giftBusy
                          ? 'Sending…'
                          : selectedGift
                            ? `Send${selectedCombo > 1 ? ` ×${selectedCombo}` : ''}`
                            : 'Send'}
                      </button>
                    </div>
                  </div>

                  {/* Spacious 30%+ Height Internally Scrollable Gift Catalog Grid */}
                  <div className="party-gift-grid">
                    {sortedGiftCatalog.map((g) => {
                      const costForCombo = g.coins * selectedCombo;
                      const unaffordable = costForCombo > coinBalance;
                      const isSelected = selectedGift?.name === g.name && (selectedGift?.id || '') === (g.id || '');
                      return (
                        <button
                          type="button"
                          key={g.id || g.name}
                          className={`${isSelected ? 'selected' : ''} ${unaffordable ? 'is-unaffordable' : ''}`}
                          onClick={() => setSelectedGift(g)}
                        >
                          <span className="party-gift-thumb">
                            {g.imageUrl ? (
                              <img src={resolveMediaUrl(g.imageUrl)} alt={g.name} referrerPolicy="no-referrer" />
                            ) : (
                              '🎁'
                            )}
                          </span>
                          <b>{g.name}</b>
                          <small>{g.coins.toLocaleString()} 🪙</small>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </section>
          </div>,
          document.body
        )}

      {activeGiftAnim?.animationUrl && (
        <div
          className={`party-gift-animation ${isCohost ? 'party-gift-animation--pk-lower' : ''}`}
          key={activeGiftAnim.playKey}
        >
          <GiftAnimationPlayer
            animationUrl={activeGiftAnim.animationUrl}
            animationType={activeGiftAnim.animationType || 'auto'}
            opacity={activeGiftAnim.opacity ?? 0.9}
            volume={activeGiftAnim.volume ?? 1}
            muted={false}
            onEnded={finishActiveGiftAnim}
            onError={finishActiveGiftAnim}
          />
        </div>
      )}

      {/* Shared Viewer List & Member Action Sheet */}
      <LiveMemberSheets
        liveId={live.id}
        hostUid={String(host.uid || live.ownerUid || '')}
        isHost={false}
        isModerator={Boolean(currentUid && moderatorUids.includes(currentUid))}
        moderatorUids={moderatorUids}
        viewers={viewersList}
        viewersOpen={viewersOpen}
        onCloseViewers={() => setViewersOpen(false)}
        inspectedUser={inspectedUser}
        onSelectUser={setInspectedUser}
        onVisitProfile={onVisitProfile}
        onOpenChat={onOpenChat}
        notify={notify}
      />

      {errorText && <div className="solo-host-chat-locked">{errorText}</div>}
      {streamEnded && (
        <div className="pp-ended-overlay" role="status" aria-live="assertive">
          <div className="pp-ended-card">
            <span className="pp-ended-badge">LIVE ENDED</span>
            <h3>This live is off</h3>
            <p>The host has ended this live broadcast. Returning you to the home feed…</p>
            <button type="button" className="pp-ended-btn" onClick={onClose}>
              Back to Home
            </button>
          </div>
        </div>
      )}

      {/* Single Flush-Bottom Transparent Viewer Bar (Floats cleanly above soft keyboard when typing while video stage stays locked) */}
      <div
        className={`solo-viewer-control-panel pp-live-single-bar ${commentFocused ? 'is-kb-floating' : ''}`}
        style={commentFocused ? { bottom: `${keyboardOffset}px` } : undefined}
      >
        {(replyTo || editing) && (
          <div className="pp-live-reply-inline">
            <span>{editing ? 'Editing your comment' : `Replying to @${replyTo.name}`}</span>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setReplyTo(null);
                setEditing(null);
                setComment('');
              }}
              aria-label="Cancel"
            >
              <X size={13} />
            </button>
          </div>
        )}
        <div className="pp-live-single-bar-row">
          <form className="pp-live-composer pp-live-composer-inline" onSubmit={sendComment}>
            <input
              ref={commentInputRef}
              disabled={streamEnded}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              onFocus={() => {
                if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
                setCommentFocused(true);
              }}
              onBlur={() => {
                if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
                commentBlurTimerRef.current = window.setTimeout(() => setCommentFocused(false), 120);
              }}
              placeholder={editing ? 'Edit comment…' : replyTo ? 'Reply to ' + replyTo.name + '…' : 'Say something…'}
            />
            <button
              type="submit"
              disabled={!comment.trim() || streamEnded}
              aria-label="Send comment"
              onMouseDown={(e) => e.preventDefault()}
            >
              <Send />
            </button>
          </form>
          {!commentFocused && (
            <div className="pp-live-inline-tools">
              <button
                type="button"
                className="pp-live-icon-btn"
                onClick={() => {
                  setReactionDockTab('emoji');
                  setReactionDockOpen(true);
                }}
                disabled={streamEnded}
                aria-label="Live DP Emojis"
                title="Live DP Emojis"
              >
                <Smile size={18} />
              </button>
              <button
                type="button"
                className="pp-live-icon-btn is-funny"
                onClick={() => {
                  setReactionDockTab('sound');
                  setReactionDockOpen(true);
                }}
                disabled={streamEnded}
                aria-label="Funny Sound Reactions"
                title="Funny Sounds"
              >
                <Laugh size={18} />
              </button>
              <button
                type="button"
                className="pp-live-icon-btn is-heart"
                onClick={() => void sendHeart()}
                disabled={streamEnded}
                aria-label="Send heart"
              >
                <Heart size={18} fill="currentColor" />
              </button>
              <button
                type="button"
                className="pp-live-icon-btn is-gift"
                onClick={() => {
                  setGiftClosing(false);
                  setGiftOpen((v) => !v);
                }}
                disabled={streamEnded}
                aria-label="Send gift"
              >
                <Gift size={18} />
              </button>
              <button
                type="button"
                className="pp-live-icon-btn"
                onClick={() => void share()}
                aria-label="Share live"
              >
                <Share2 size={17} />
              </button>
            </div>
          )}
        </div>
      </div>

      {funnySoundToast && (
        <div className="pp-funny-sound-toast" role="status" aria-live="polite">
          <span className="pp-fst-emoji">{funnySoundToast.emoji}</span>
          <span className="pp-fst-text">
            <b>{funnySoundToast.senderName}</b> played <em>{funnySoundToast.soundName}</em>
          </span>
        </div>
      )}
      {liveEmojiBurst && (
        <div className="pp-live-emoji-burst" role="status" aria-live="polite">
          <span className="pp-leb-avatar">
            {liveEmojiBurst.senderPhoto ? (
              <img src={resolveMediaUrl(liveEmojiBurst.senderPhoto)} alt="" referrerPolicy="no-referrer" />
            ) : (
              liveEmojiBurst.senderName.slice(0, 1).toUpperCase()
            )}
            <span className={`pp-seat-live-emoji is-${liveEmojiBurst.anim || 'pop'}`}>
              <span>{liveEmojiBurst.emoji}</span>
            </span>
          </span>
          <b>{liveEmojiBurst.senderName}</b>
        </div>
      )}

      <RoomReactionDock
        open={reactionDockOpen}
        initialTab={reactionDockTab}
        onClose={() => setReactionDockOpen(false)}
        onPickEmoji={(item) => void sendLiveEmoji(item)}
        onPickSound={(sound) => void sendLiveFunnySound(sound)}
        dpHint="Animates live with your DP for the host & everyone!"
      />
    </section>
  );
}

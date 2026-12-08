import { useCallback, useEffect, useRef, useState } from 'react';
import AgoraRTC, {
  type IAgoraRTCClient,
  type IBufferSourceAudioTrack,
  type ICameraVideoTrack,
  type ILocalAudioTrack,
  type IRemoteAudioTrack,
  type IRemoteVideoTrack,
} from 'agora-rtc-sdk-ng';
import {
  createLiveAgoraClient,
  createProductionMicTrack,
  isMicPermissionDeniedError,
  joinAgoraChannelSafely,
  registerRemoteAudioTrack,
  safeLeaveAgoraClient,
  startSharedRtcMusicTrack,
  stopSharedRtcMusicTrack,
  unlockAgoraAudioPlayback,
  unregisterRemoteAudioTrack,
  type AgoraJoinCreds,
} from './lib/agoraClient';
import VipEntryOverlay, { shouldShowVipEntryBanner } from './components/VipEntryOverlay';
import {
  Camera,
  Eye,
  Heart,
  Mic,
  MicOff,
  Music2,
  Pencil,
  RefreshCw,
  Reply,
  Send,
  Share2,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  Video,
  VideoOff,
  X,
  Zap,
  Minimize2,
  Smile,
  Laugh,
} from 'lucide-react';
import { api, resolveMediaUrl } from './lib/apiClient';
import { auth } from './firebase';
import { useScreenWakeLock } from './lib/wakeLock';
import { useKeyboardOffset } from './lib/useKeyboardOffset';
import LivePkStage, {
  shouldPlayPkGiftAnimation,
  type PkGiftAnimItem,
  type PkLatestGift,
  type PkMvpItem,
  type PkSessionData,
} from './components/LivePkStage';
import LiveMemberSheets, { type LiveViewerPerson } from './components/LiveMemberSheets';
import GiftAnimationPlayer from './components/GiftAnimationPlayer';
import RoomMusicDrawer, {
  type MusicPlaybackMode,
  type SharedMusicTrack,
} from './components/RoomMusicDrawer';
import RoomReactionDock, { type ReactionDockTab } from './components/RoomReactionDock';
import {
  playFunnySoundReaction,
  type FunnySoundRecord,
  type LiveDpEmojiItem,
} from './lib/funnySoundPlayer';

type Props = {
  title: string;
  onMinimize?: () => void;
  onClose: () => void;
  notify: (message: string) => void;
  onVisitProfile?: (user: { uid: string; displayName?: string; photoURL?: string; username?: string }) => void;
  onOpenChat?: () => void;
};

type SoloCandidate = {
  liveId: string;
  uid: string;
  displayName: string;
  photoURL?: string;
  level: number;
  vipLabel?: string;
  publicId?: string;
  title?: string;
  viewers: number;
  invited?: boolean;
  inviteId?: string | null;
};

type CohostInvite = {
  id: string;
  fromLiveId: string;
  fromUid: string;
  fromHost?: { uid: string; displayName: string; photoURL?: string; level?: number };
  toLiveId: string;
  toUid: string;
  toHost?: { uid: string; displayName: string; photoURL?: string; level?: number };
  status: string;
};

export default function LiveBroadcast({ title, onMinimize, onClose, notify, onVisitProfile, onOpenChat }: Props) {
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
  const tracksRef = useRef<(ILocalAudioTrack | ICameraVideoTrack | null)[]>([]);
  const remoteVideoMapRef = useRef<Map<number, IRemoteVideoTrack>>(new Map());
  const remoteAudioMapRef = useRef<Map<number, IRemoteAudioTrack>>(new Map());
  const activeChannelRef = useRef('');
  const switchingChannelRef = useRef(false);
  const liveIdRef = useRef('');
  const currentUidRef = useRef('');
  const cachedTokenRef = useRef('');
  const hasEndedRef = useRef(false);
  const micOnRef = useRef(true);
  const cameraOnRef = useRef(true);

  const [profile, setProfile] = useState<any>({});
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [muteOpponentBusy, setMuteOpponentBusy] = useState(false);
  const [localOpponentMuted, setLocalOpponentMuted] = useState(false);
  const [busy, setBusy] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [viewers, setViewers] = useState(0);
  const [viewersList, setViewersList] = useState<LiveViewerPerson[]>([]);
  const [moderatorUids, setModeratorUids] = useState<string[]>([]);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [inspectedUser, setInspectedUser] = useState<LiveViewerPerson | null>(null);
  const [heartCount, setHeartCount] = useState(0);
  const [hearts, setHearts] = useState<number[]>([]);
  const [comments, setComments] = useState<any[]>([]);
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
    const isHostSender = Boolean(senderUid && currentUidRef.current && senderUid === currentUidRef.current);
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
    const uid = currentUidRef.current || auth.currentUser?.uid || '';
    const senderName = profile?.displayName || profile?.username || 'Host';
    const senderPhoto = profile?.photoURL || '';
    const tempId = `local-lem-${Date.now()}`;
    showLiveEmojiLocal(tempId, item.emoji, item.anim, uid, senderName, senderPhoto);
    if (!liveIdRef.current) return;
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) return;
      const res = await api.post('/api/live/reaction', {
        firebaseToken,
        liveId: liveIdRef.current,
        reactionType: 'emoji',
        emoji: item.emoji,
        emojiAnim: item.anim,
      });
      if (res.data?.reaction?.id) seenReactionIdsRef.current.add(String(res.data.reaction.id));
    } catch {
      // keep optimistic display
    }
  };

  const sendLiveFunnySound = async (sound: FunnySoundRecord) => {
    const senderName = profile?.displayName || profile?.username || 'Host';
    const tempId = `local-lsnd-${Date.now()}`;
    showLiveSoundLocal(tempId, sound.emoji || '😂', sound.name, senderName, sound.audioUrl, sound.synthPreset, sound.volume, true);
    if (!liveIdRef.current) return;
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) return;
      const res = await api.post('/api/live/reaction', {
        firebaseToken,
        liveId: liveIdRef.current,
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
      // keep optimistic audio
    }
  };
  const [comment, setComment] = useState('');
  const [replyTo, setReplyTo] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [entry, setEntry] = useState<any>(null);
  const seenEntryIds = useRef<Set<string>>(new Set());
  const [exitConfirmMode, setExitConfirmMode] = useState<'pk' | 'cohost' | 'solo' | null>(null);
  const [errorText, setErrorText] = useState('');
  const [cameraIndex, setCameraIndex] = useState(0);
  const [ranking, setRanking] = useState(false);
  const [levelUpBanner, setLevelUpBanner] = useState<any>(null);
  const seenLevelUpIds = useRef<Set<string>>(new Set());
  const startedRef = useRef(Date.now());

  // 1 vs 1 Co-Host & PK State
  const [cohostSession, setCohostSession] = useState<PkSessionData | null>(null);
  const [inviteSheetOpen, setInviteSheetOpen] = useState(false);
  const [candidates, setCandidates] = useState<SoloCandidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [invitingLiveId, setInvitingLiveId] = useState('');
  const [incomingInvite, setIncomingInvite] = useState<CohostInvite | null>(null);
  const [outgoingInvite, setOutgoingInvite] = useState<CohostInvite | null>(null);
  const [inviteActionBusy, setInviteActionBusy] = useState(false);
  const [showPreMatchCard, setShowPreMatchCard] = useState(false);
  const [pkBusy, setPkBusy] = useState(false);
  const [mvps, setMvps] = useState<PkMvpItem[]>([]);
  const [remoteTick, setRemoteTick] = useState(0);

  // Host PK Boosters & Streak Inventory
  const [boosterDrawerOpen, setBoosterDrawerOpen] = useState(false);
  const [hostWinBoosters, setHostWinBoosters] = useState(0);
  const [boosterHistory, setBoosterHistory] = useState<any[]>([]);
  const [pkStats, setPkStats] = useState({ currentStreak: 0, highestStreak: 0, totalWins: 0, totalLosses: 0, totalDraws: 0 });
  const [boosterConfirmOpen, setBoosterConfirmOpen] = useState(false);
  const [activatingBooster, setActivatingBooster] = useState(false);

  // Solo Live Host Full-Song Music Player (Broadcasts via Agora RTC + Firestore Sync)
  const rtcMusicTrackRef = useRef<IBufferSourceAudioTrack | null>(null);
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);
  const rtcEndHandledRef = useRef<string>('');
  const [musicOpen, setMusicOpen] = useState(false);
  const [musicQuery, setMusicQuery] = useState('');
  const [musicResults, setMusicResults] = useState<SharedMusicTrack[]>([]);
  const [musicLoading, setMusicLoading] = useState(false);
  const [musicError, setMusicError] = useState('');
  const [activeMusicTrack, setActiveMusicTrack] = useState<SharedMusicTrack | null>(null);
  const [rtcMusicPublishing, setRtcMusicPublishing] = useState(false);
  const [musicVolume, setMusicVolume] = useState(0.55);
  const [musicPlaybackMode, setMusicPlaybackMode] = useState<MusicPlaybackMode>('full');
  const [musicCurrentSec, setMusicCurrentSec] = useState(0);
  const [musicDurationSec, setMusicDurationSec] = useState(0);
  const [musicBusyTrackId, setMusicBusyTrackId] = useState<string | null>(null);

  const [activeGiftAnim, setActiveGiftAnim] = useState<PkGiftAnimItem | null>(null);
  const activeGiftAnimRef = useRef<PkGiftAnimItem | null>(null);
  activeGiftAnimRef.current = activeGiftAnim;
  const seenGiftAnimIdsRef = useRef<Set<string>>(new Set());
  const giftAnimQueueRef = useRef<PkGiftAnimItem[]>([]);
  const joinedAtMsRef = useRef<number>(Date.now());

  const pendingDoubleTapsRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const pendingDoubleTapPtsRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const optimisticTapDeltaRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const dtFlushTimerRef = useRef<number | null>(null);

  const enqueueGiftAnim = useCallback((item: Omit<PkGiftAnimItem, 'playKey'>) => {
    if (hasEndedRef.current || !item.animationUrl) return;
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

  const isCohost = Boolean(cohostSession && cohostSession.status !== 'ended');
  const myUid = currentUidRef.current || auth.currentUser?.uid || '';

  const isOpponentMutedForSession = useCallback((session: PkSessionData | null) => {
    if (!session || session.status === 'ended') return false;
    const uid = currentUidRef.current || auth.currentUser?.uid || '';
    const amLeft = String(session.leftUid || '') === uid;
    return amLeft ? Boolean(session.leftMutedRight) : Boolean(session.rightMutedLeft);
  }, []);

  const syncRemoteAudioMute = useCallback(
    (sessionOverride?: PkSessionData | null) => {
      const session = sessionOverride !== undefined ? sessionOverride : cohostSessionRef.current;
      const shouldMute = isOpponentMutedForSession(session);
      for (const audioTrack of remoteAudioMapRef.current.values()) {
        try {
          audioTrack.setVolume(shouldMute ? 0 : 100);
        } catch {
          // ignore transient track state errors
        }
      }
    },
    [isOpponentMutedForSession]
  );

  const playVideoStreams = useCallback(() => {
    const camTrack = tracksRef.current[1] as ICameraVideoTrack | undefined;
    const session = cohostSessionRef.current;
    if (!session || session.status === 'ended') {
      if (camTrack && soloVideoRef.current) {
        try {
          camTrack.play(soloVideoRef.current);
        } catch {
          // ignore transient play errors
        }
      }
      return;
    }
    const uid = currentUidRef.current || auth.currentUser?.uid || '';
    const amLeft = session.leftUid === uid;
    // Perspective rule: current host is ALWAYS on LEFT, opponent is ALWAYS on RIGHT
    const myContainer = leftVideoRef.current;
    const partnerContainer = rightVideoRef.current;
    const partnerAgoraUid = Number(amLeft ? session.rightAgoraUid : session.leftAgoraUid);

    if (camTrack && myContainer) {
      try {
        camTrack.play(myContainer);
      } catch {
        // ignore transient play errors
      }
    }
    const partnerTrack =
      remoteVideoMapRef.current.get(partnerAgoraUid) ||
      Array.from(remoteVideoMapRef.current.values())[0];
    if (partnerTrack && partnerContainer) {
      try {
        partnerTrack.play(partnerContainer);
      } catch {
        // ignore transient play errors
      }
    }
  }, []);

  const attachClientListeners = useCallback(
    (client: IAgoraRTCClient) => {
      client.on('user-left', (remote) => {
        const rUid = Number(remote.uid);
        const prevAudio = remoteAudioMapRef.current.get(rUid);
        unregisterRemoteAudioTrack(prevAudio);
        remoteVideoMapRef.current.delete(rUid);
        remoteAudioMapRef.current.delete(rUid);
        setRemoteTick((t) => t + 1);
      });
      client.on('user-published', async (remote, mediaType) => {
        try {
          await client.subscribe(remote, mediaType);
          const rUid = Number(remote.uid);
          if (mediaType === 'video' && remote.videoTrack) {
            remoteVideoMapRef.current.set(rUid, remote.videoTrack as IRemoteVideoTrack);
            setRemoteTick((t) => t + 1);
          }
          if (mediaType === 'audio' && remote.audioTrack) {
            remoteAudioMapRef.current.set(rUid, remote.audioTrack);
            registerRemoteAudioTrack(remote.audioTrack);
            unlockAgoraAudioPlayback();
            const shouldMute = isOpponentMutedForSession(cohostSessionRef.current);
            remote.audioTrack.setVolume(shouldMute ? 0 : 100);
            remote.audioTrack.play();
            setRemoteTick((t) => t + 1);
          }
        } catch {
          // ignore transient subscribe errors
        }
      });
      client.on('user-unpublished', (remote, mediaType) => {
        const rUid = Number(remote.uid);
        if (mediaType === 'video') {
          remoteVideoMapRef.current.delete(rUid);
          setRemoteTick((t) => t + 1);
        }
        if (mediaType === 'audio') {
          unregisterRemoteAudioTrack(remoteAudioMapRef.current.get(rUid));
          remoteAudioMapRef.current.delete(rUid);
        }
      });
    },
    [isOpponentMutedForSession]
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
            const shouldMute = isOpponentMutedForSession(cohostSessionRef.current);
            ru.audioTrack.setVolume(shouldMute ? 0 : 100);
            try {
              ru.audioTrack.play();
            } catch {
              // ignore autoplay block until next gesture
            }
          }
        }
      }
    },
    [isOpponentMutedForSession]
  );

  const switchAgoraChannel = useCallback(
    async (rtc: AgoraJoinCreds) => {
      if (!rtc.channel || rtc.channel === activeChannelRef.current || switchingChannelRef.current) return;
      switchingChannelRef.current = true;
      try {
        try {
          const rtcAny = AgoraRTC as any;
          if (typeof rtcAny.resumeAudioContext === 'function') {
            void rtcAny.resumeAudioContext();
          }
        } catch {
          // ignore
        }
        const oldClient = clientRef.current;
        remoteVideoMapRef.current.clear();
        remoteAudioMapRef.current.clear();
        const activeTracks = tracksRef.current.filter(Boolean) as (ILocalAudioTrack | ICameraVideoTrack)[];
        if (oldClient) {
          if (oldClient.connectionState === 'CONNECTED' && activeTracks.length > 0) {
            await oldClient.unpublish(activeTracks).catch(() => undefined);
          }
          clientRef.current = null;
          await safeLeaveAgoraClient(oldClient);
        }
        const nextClient = createLiveAgoraClient();
        clientRef.current = nextClient;
        attachClientListeners(nextClient);
        await nextClient.setClientRole('host');
        const joinOutcome = await joinAgoraChannelSafely(nextClient, rtc, { role: 'host' });
        if (!joinOutcome.ok) {
          throw new Error(joinOutcome.message);
        }

        // Ensure microphone track is healthy & re-created if ended during teardown
        const currentMic = tracksRef.current[0] as ILocalAudioTrack | null | undefined;
        const micReadyState = currentMic?.getMediaStreamTrack?.()?.readyState;
        if (!currentMic || micReadyState === 'ended') {
          try {
            const freshMic = await createProductionMicTrack();
            await freshMic.setEnabled(micOnRef.current);
            tracksRef.current[0] = freshMic;
          } catch {
            // keep whatever exists if browser blocks mic re-acquire
          }
        }

        // Publish each ENABLED track individually so disabled Cam Off NEVER prevents Mic audio from publishing!
        for (const tr of tracksRef.current) {
          if (!tr) continue;
          if (tr.enabled && !nextClient.localTracks.includes(tr)) {
            await nextClient.publish(tr).catch(() => undefined);
          }
        }
        activeChannelRef.current = rtc.channel;
        await subscribeExistingRemoteUsers(nextClient);
        setRemoteTick((t) => t + 1);
      } catch (e) {
        activeChannelRef.current = '';
        notify(e instanceof Error ? e.message : 'Could not switch live channel.');
      } finally {
        switchingChannelRef.current = false;
      }
    },
    [attachClientListeners, notify, subscribeExistingRemoteUsers]
  );

  // Sync opponent mute state to remote audio tracks immediately
  useEffect(() => {
    setLocalOpponentMuted(isOpponentMutedForSession(cohostSession));
    syncRemoteAudioMute(cohostSession);
  }, [
    isCohost,
    cohostSession,
    cohostSession?.leftMutedRight,
    cohostSession?.rightMutedLeft,
    remoteTick,
    isOpponentMutedForSession,
    syncRemoteAudioMute,
  ]);

  // Re-bind local + partner video containers whenever 1v1 mode or remote tracks change
  useEffect(() => {
    const id = window.setTimeout(() => playVideoStreams(), 60);
    return () => window.clearTimeout(id);
  }, [isCohost, cohostSession?.status, cohostSession?.id, cameraOn, remoteTick, playVideoStreams]);

  useEffect(() => {
    const t = window.setInterval(() => setElapsed(Math.floor((Date.now() - startedRef.current) / 1000)), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function start() {
      let client: IAgoraRTCClient | null = null;
      try {
        const user = auth.currentUser;
        if (!user) throw new Error('Please sign in again.');
        currentUidRef.current = user.uid;
        const firebaseToken = await user.getIdToken();
        if (firebaseToken) cachedTokenRef.current = firebaseToken;
        const result = await api.post('/api/live/start', { firebaseToken, title });
        const data = result.data;
        if (cancelled) return;
        liveIdRef.current = data.liveId;
        activeChannelRef.current = data.channel;
        setProfile(data.host || {});
        client = createLiveAgoraClient();
        clientRef.current = client;
        attachClientListeners(client);
        await client.setClientRole('host');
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
          { role: 'host' },
        );
        if (!joinOutcome.ok) {
          throw new Error(joinOutcome.message);
        }
        if (cancelled) {
          clientRef.current = null;
          await safeLeaveAgoraClient(client);
          return;
        }
        let micTrack: ILocalAudioTrack | null = null;
        let camTrack: ICameraVideoTrack | null = null;
        try {
          const [a, v] = await AgoraRTC.createMicrophoneAndCameraTracks({
            AEC: true,
            ANS: true,
            AGC: true,
            encoderConfig: 'speech_standard',
          });
          micTrack = a;
          camTrack = v;
        } catch {
          // Acquire microphone & camera independently so a camera failure/permission block NEVER kills live voice!
          try {
            micTrack = await createProductionMicTrack();
          } catch (micErr) {
            micOnRef.current = false;
            setMicOn(false);
            notify(
              isMicPermissionDeniedError(micErr)
                ? 'Microphone permission is blocked. Tap the Mic button after allowing microphone access.'
                : 'Could not start microphone right away — tap the Mic button to retry.',
            );
          }
          try {
            camTrack = await AgoraRTC.createCameraVideoTrack();
          } catch {
            cameraOnRef.current = false;
            setCameraOn(false);
          }
        }
        const tracks: (ILocalAudioTrack | ICameraVideoTrack | null)[] = [micTrack, camTrack];
        if (cancelled) {
          tracks.forEach((t) => {
            try { t?.stop(); } catch { /* ignore */ }
            try { t?.close(); } catch { /* ignore */ }
          });
          clientRef.current = null;
          await safeLeaveAgoraClient(client);
          return;
        }
        tracksRef.current = tracks;
        if (camTrack && soloVideoRef.current) camTrack.play(soloVideoRef.current);
        const publishable = tracks.filter(Boolean) as (ILocalAudioTrack | ICameraVideoTrack)[];
        for (const tr of publishable) {
          await client.publish(tr).catch(() => undefined);
        }
        await subscribeExistingRemoteUsers(client);
        unlockAgoraAudioPlayback();
        setBusy(false);
      } catch (e) {
        if (!cancelled) {
          const m = e instanceof Error ? e.message : 'Live connection failed.';
          setErrorText(m);
          setBusy(false);
          notify(m);
        }
      }
    }
    void start();
    return () => {
      cancelled = true;
      remoteAudioMapRef.current.forEach((tr) => unregisterRemoteAudioTrack(tr));
      remoteVideoMapRef.current.clear();
      remoteAudioMapRef.current.clear();
      try { rtcMusicTrackRef.current?.stopProcessAudioBuffer(); } catch { /* ignore */ }
      try { rtcMusicTrackRef.current?.stop(); } catch { /* ignore */ }
      try { rtcMusicTrackRef.current?.close(); } catch { /* ignore */ }
      rtcMusicTrackRef.current = null;
      if (musicAudioRef.current) {
        musicAudioRef.current.pause();
        musicAudioRef.current.removeAttribute('src');
      }
      tracksRef.current.forEach((t) => {
        try { t?.stop(); } catch { /* ignore */ }
        try { t?.close(); } catch { /* ignore */ }
      });
      tracksRef.current = [];
      const activeClient = clientRef.current;
      clientRef.current = null;
      void safeLeaveAgoraClient(activeClient);
    };
  }, [title, attachClientListeners, subscribeExistingRemoteUsers, notify]);

  const loadPkMvps = useCallback(async () => {
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) return;
      const r = await api.post('/api/live/pk/mvp', { firebaseToken });
      if (Array.isArray(r.data?.mvps)) setMvps(r.data.mvps);
    } catch {
      // ignore transient error
    }
  }, []);

  const loadHostBoosterInventory = useCallback(async () => {
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) return;
      const r = await api.post('/api/live/pk/boosters/inventory', { firebaseToken });
      setHostWinBoosters(Math.max(0, Number(r.data?.hostWinBoosters || 0)));
      setBoosterHistory(Array.isArray(r.data?.history) ? r.data.history : []);
      if (r.data?.stats) {
        setPkStats({
          currentStreak: Number(r.data.stats.currentStreak || 0),
          highestStreak: Number(r.data.stats.highestStreak || 0),
          totalWins: Number(r.data.stats.totalWins || 0),
          totalLosses: Number(r.data.stats.totalLosses || 0),
          totalDraws: Number(r.data.stats.totalDraws || 0),
        });
      }
    } catch {
      // ignore transient inventory error
    }
  }, []);

  useEffect(() => {
    void loadHostBoosterInventory();
  }, [loadHostBoosterInventory, cohostSession?.status, cohostSession?.matchId]);

  useEffect(() => {
    if (showPreMatchCard || cohostSession?.status === 'pk_pending') {
      void loadPkMvps();
    }
  }, [showPreMatchCard, cohostSession?.status, loadPkMvps]);

  useEffect(() => {
    if (!liveIdRef.current) return;
    let alive = true;
    const load = () =>
      api
        .get('/api/live/comments/' + liveIdRef.current)
        .then((r) => {
          if (alive) setComments(r.data?.comments || []);
        })
        .catch(() => {});
    void load();
    const t = window.setInterval(load, 1800);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [busy]);

  // Refresh cached auth token and send graceful leave beacon if host closes tab/app abruptly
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
    const sendGracefulLeave = () => {
      if (hasEndedRef.current || !liveIdRef.current || !cachedTokenRef.current) return;
      hasEndedRef.current = true;
      api.postKeepalive('/api/live/leave', {
        firebaseToken: cachedTokenRef.current,
        liveId: liveIdRef.current,
        graceful: true,
      });
    };
    window.addEventListener('pagehide', sendGracefulLeave);
    window.addEventListener('beforeunload', sendGracefulLeave);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('pagehide', sendGracefulLeave);
      window.removeEventListener('beforeunload', sendGracefulLeave);
    };
  }, []);

  useEffect(() => {
    if (!liveIdRef.current) return;
    let alive = true;
    const load = async () => {
      try {
        const hostUid = currentUidRef.current || auth.currentUser?.uid || '';
        const uidQuery = hostUid ? '?uid=' + encodeURIComponent(hostUid) : '';
        const r = await api.get('/api/live/status/' + liveIdRef.current + uidQuery);
        if (!alive) return;
        const d = r.data || {};
        if (d.status === 'ended' && !hasEndedRef.current && !busy) {
          hasEndedRef.current = true;
          onClose();
          return;
        }
        setHeartCount(Number(d.heartCount || 0));
        setViewers(Number(d.viewers || 0));
        if (Array.isArray(d.viewersList)) setViewersList(d.viewersList);
        if (Array.isArray(d.moderatorUids)) setModeratorUids(d.moderatorUids);
        setIncomingInvite(d.incomingInvite || null);
        setOutgoingInvite(d.outgoingInvite || null);

        if (d.latestEntry?.id && !seenEntryIds.current.has(d.latestEntry.id)) {
          seenEntryIds.current.add(d.latestEntry.id);
          const nextEntry = d.latestEntry;
          setEntry(nextEntry);
          const entryDurationMs = shouldShowVipEntryBanner(nextEntry) || nextEntry?.entryEffect?.animationUrl
            ? Math.max(5400, Math.min(18000, Math.round(Number(nextEntry?.entryEffect?.durationSec || 6.2) * 1000)))
            : 4500;
          window.setTimeout(() => setEntry((curr: any) => (curr?.id === nextEntry.id ? null : curr)), entryDurationMs);
        }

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
        if (!nextSession || nextSession.status === 'pk_active') {
          setShowPreMatchCard(false);
        }

        // Play gift animation for gifts sent to this host's side (opposite side keeps gift strip only)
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
            const createdMs = Number(g.createdAtMs || 0);
            if (createdMs > 0 && (createdMs < joinedAtMsRef.current - 5000 || Date.now() - createdMs > 25_000)) {
              seenGiftAnimIdsRef.current.add(gid);
              continue;
            }
            seenGiftAnimIdsRef.current.add(gid);
            if (
              g.animationUrl &&
              shouldPlayPkGiftAnimation({
                gift: g,
                session: nextSession,
                roomPrimaryHostUid: hostUid,
                currentUid: hostUid,
              })
            ) {
              enqueueGiftAnim({
                id: gid,
                giftId: g.giftId,
                giftName: g.giftName || 'Gift',
                animationUrl: String(g.animationUrl),
                animationType: (g.animationType || 'auto') as 'webm' | 'svga' | 'auto',
                opacity: typeof g.opacity === 'number' ? g.opacity : 0.9,
                volume: typeof g.volume === 'number' ? g.volume : 1,
              });
            }
          }
        } else if (Array.isArray(d.recentGifts) && d.recentGifts.length > 0) {
          for (const g of d.recentGifts) {
            const gid = String(g?.id || '');
            if (!gid || seenGiftAnimIdsRef.current.has(gid)) continue;
            const createdMs = Number(g.createdAtMs || 0);
            if (createdMs > 0 && (createdMs < joinedAtMsRef.current - 5000 || Date.now() - createdMs > 25_000)) {
              seenGiftAnimIdsRef.current.add(gid);
              continue;
            }
            seenGiftAnimIdsRef.current.add(gid);
            if (g.animationUrl) {
              enqueueGiftAnim({
                id: gid,
                giftId: g.giftId,
                giftName: g.giftName || 'Gift',
                animationUrl: String(g.animationUrl),
                animationType: (g.animationType || 'auto') as 'webm' | 'svga' | 'auto',
                opacity: typeof g.opacity === 'number' ? g.opacity : 0.9,
                volume: typeof g.volume === 'number' ? g.volume : 1,
              });
            }
          }
        }

        // If our effective Agora channel changed (e.g. partner disconnected us back to our own solo channel), auto-switch cleanly
        const effectiveChannel = String(d.effectiveChannel || '');
        if (effectiveChannel && activeChannelRef.current && effectiveChannel !== activeChannelRef.current && !switchingChannelRef.current) {
          const firebaseToken = await auth.currentUser?.getIdToken();
          if (firebaseToken && liveIdRef.current) {
            const sw = await api.post('/api/live/rtc-switch', { firebaseToken, liveId: liveIdRef.current });
            if (sw.data?.channel) {
              await switchAgoraChannel(sw.data);
            }
          }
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
            const isSelf = currentUidRef.current && String(rx.senderUid || '') === currentUidRef.current;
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
      } catch {
        // ignore transient polling failure
      }
    };
    void load();
    const t = window.setInterval(() => void load(), 1800);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [busy, switchAgoraChannel]);

  const fetchCandidates = useCallback(async () => {
    if (!liveIdRef.current) return;
    setLoadingCandidates(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      const r = await api.post('/api/live/cohost/candidates', { firebaseToken, liveId: liveIdRef.current });
      setCandidates(Array.isArray(r.data?.candidates) ? r.data.candidates : []);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not load solo hosts.');
    } finally {
      setLoadingCandidates(false);
    }
  }, [notify]);

  const openInviteSheet = () => {
    setInviteSheetOpen(true);
    if (!isCohost) void fetchCandidates();
  };

  const sendCohostInvite = async (targetLiveId: string, targetName: string) => {
    if (!liveIdRef.current || invitingLiveId) return;
    setInvitingLiveId(targetLiveId);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      await api.post('/api/live/cohost/invite', { firebaseToken, liveId: liveIdRef.current, targetLiveId });
      notify(`1 vs 1 invite sent to ${targetName}!`);
      await fetchCandidates();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send 1v1 invite.');
    } finally {
      setInvitingLiveId('');
    }
  };

  const cancelCohostInvite = async (inviteId: string) => {
    if (!inviteId || inviteActionBusy) return;
    setInviteActionBusy(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      await api.post('/api/live/cohost/cancel', { firebaseToken, inviteId });
      setOutgoingInvite(null);
      notify('1 vs 1 invite cancelled.');
      if (inviteSheetOpen) await fetchCandidates();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not cancel invite.');
    } finally {
      setInviteActionBusy(false);
    }
  };

  const respondToCohostInvite = async (inviteId: string, decision: 'accept' | 'decline') => {
    if (!inviteId || inviteActionBusy) return;
    setInviteActionBusy(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      const r = await api.post('/api/live/cohost/respond', { firebaseToken, inviteId, decision });
      setIncomingInvite(null);
      if (decision === 'accept' && r.data?.session) {
        setCohostSession(r.data.session);
        setInviteSheetOpen(false);
        if (r.data?.rtc?.channel) {
          await switchAgoraChannel(r.data.rtc);
        }
        notify('Connected in 1 vs 1 Live! Tap PK at the top to challenge.');
      } else {
        notify('Invite declined.');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not respond to invite.');
    } finally {
      setInviteActionBusy(false);
    }
  };

  const leaveCohost = async () => {
    if (!liveIdRef.current || inviteActionBusy) return;
    setInviteActionBusy(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      const r = await api.post('/api/live/cohost/leave', { firebaseToken, liveId: liveIdRef.current });
      setCohostSession(null);
      setShowPreMatchCard(false);
      setInviteSheetOpen(false);
      if (r.data?.rtc?.channel) {
        await switchAgoraChannel(r.data.rtc);
      }
      notify('Returned to Solo Live.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not leave 1 vs 1.');
    } finally {
      setInviteActionBusy(false);
    }
  };

  const handleHeaderPkClick = () => {
    if (!cohostSession) return;
    if (cohostSession.status === 'pk_active') {
      notify('1 vs 1 PK Match is currently live!');
      return;
    }
    if (cohostSession.status === 'pk_pending') {
      return;
    }
    setShowPreMatchCard((v) => !v);
  };

  const sendPkChallenge = async () => {
    if (!liveIdRef.current || pkBusy) return;
    setPkBusy(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      const r = await api.post('/api/live/pk/request', { firebaseToken, liveId: liveIdRef.current });
      if (r.data?.session) setCohostSession(r.data.session);
      setShowPreMatchCard(false);
      notify('1 vs 1 PK challenge sent! Waiting for opponent…');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send PK request.');
    } finally {
      setPkBusy(false);
    }
  };

  const respondPkChallenge = async (decision: 'accept' | 'decline' | 'cancel') => {
    if (!cohostSession?.id || pkBusy) return;
    setPkBusy(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      const r = await api.post('/api/live/pk/respond', { firebaseToken, sessionId: cohostSession.id, decision });
      if (r.data?.session) setCohostSession(r.data.session);
      if (decision === 'accept') notify('⚔️ 5-Minute 1 vs 1 PK Match Started!');
      else if (decision === 'decline') notify('PK challenge declined.');
      else notify('PK request cancelled.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update PK match.');
    } finally {
      setPkBusy(false);
    }
  };

  const returnToCohostOnly = async () => {
    if (!cohostSession?.id || pkBusy) return;
    setPkBusy(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      await api.post('/api/live/pk/end', { firebaseToken, sessionId: cohostSession.id });
      setCohostSession((prev) => (prev ? { ...prev, status: 'cohost', winnerSide: null } : null));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not return to 1v1.');
    } finally {
      setPkBusy(false);
    }
  };

  const activateHostWinBooster = async () => {
    if (!cohostSession?.id || cohostSession.status !== 'pk_active' || activatingBooster) return;
    const mySide: 'left' | 'right' = cohostSession.leftUid === myUid ? 'left' : 'right';
    setActivatingBooster(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      const idempotencyKey = `hb_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const r = await api.post('/api/live/pk/boosters/activate', {
        firebaseToken,
        sessionId: cohostSession.id,
        boosterType: 'host_win',
        targetSide: mySide,
        idempotencyKey,
      });
      if (r.data?.session) setCohostSession(r.data.session);
      if (typeof r.data?.inventory?.hostWinBoosters === 'number') {
        setHostWinBoosters(r.data.inventory.hostWinBoosters);
      }
      setBoosterConfirmOpen(false);
      setBoosterDrawerOpen(false);
      notify('🥊⚡ 30-Second 3X Lightning Glove Booster Activated for your side!');
      void loadHostBoosterInventory();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not activate Host Booster.');
    } finally {
      setActivatingBooster(false);
    }
  };

  const toggleMuteOpponent = async () => {
    if (!cohostSession?.id || muteOpponentBusy) return;
    const nextMuted = !localOpponentMuted;
    const uid = currentUidRef.current || auth.currentUser?.uid || '';
    const amLeft = String(cohostSession.leftUid || '') === uid;
    const field = amLeft ? 'leftMutedRight' : 'rightMutedLeft';
    const optimisticSession: PkSessionData = { ...cohostSession, [field]: nextMuted };
    setLocalOpponentMuted(nextMuted);
    setCohostSession(optimisticSession);
    syncRemoteAudioMute(optimisticSession);
    setMuteOpponentBusy(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (firebaseToken) {
        const r = await api.post('/api/live/pk/mute-opponent', {
          firebaseToken,
          sessionId: cohostSession.id,
          muted: nextMuted,
        });
        if (r.data?.session) {
          setCohostSession(r.data.session);
          syncRemoteAudioMute(r.data.session);
        }
      }
      notify(nextMuted ? 'Opponent muted for you & your viewers.' : 'Opponent audio unmuted.');
    } catch (e) {
      // Revert on API error
      const revertedSession: PkSessionData = { ...cohostSession, [field]: !nextMuted };
      setLocalOpponentMuted(!nextMuted);
      setCohostSession(revertedSession);
      syncRemoteAudioMute(revertedSession);
      notify(e instanceof Error ? e.message : 'Could not update mute state.');
    } finally {
      setMuteOpponentBusy(false);
    }
  };

  const toggleMic = async () => {
    unlockAgoraAudioPlayback();
    let t = tracksRef.current[0] as ILocalAudioTrack | null | undefined;
    const next = !micOn;
    const isEnded = t?.getMediaStreamTrack?.()?.readyState === 'ended';
    if ((!t || isEnded) && next) {
      if (t) {
        try { t.stop(); } catch { /* ignore */ }
        try { t.close(); } catch { /* ignore */ }
        tracksRef.current[0] = null;
      }
      try {
        t = await createProductionMicTrack();
        tracksRef.current[0] = t;
      } catch (err) {
        micOnRef.current = false;
        setMicOn(false);
        notify(
          isMicPermissionDeniedError(err)
            ? 'Microphone access is blocked. Please allow microphone permission in browser/device settings.'
            : 'Could not activate microphone. Please tap Mic again.',
        );
        return;
      }
    }
    micOnRef.current = next;
    if (t) {
      await t.setEnabled(next);
      if (next && clientRef.current?.connectionState === 'CONNECTED' && !clientRef.current.localTracks.includes(t)) {
        await clientRef.current.publish(t).catch(() => undefined);
      }
    }
    setMicOn(next);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (liveIdRef.current && firebaseToken) {
        await api.post('/api/live/camera', { firebaseToken, liveId: liveIdRef.current, micOn: next });
      }
    } catch {
      // ignore transient sync failure
    }
  };

  const toggleCamera = async () => {
    const t = tracksRef.current[1] as ICameraVideoTrack | undefined;
    const next = !cameraOn;
    cameraOnRef.current = next;
    if (t) {
      await t.setEnabled(next);
      if (next && clientRef.current?.connectionState === 'CONNECTED' && !clientRef.current.localTracks.includes(t)) {
        await clientRef.current.publish(t).catch(() => undefined);
      }
    }
    setCameraOn(next);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (liveIdRef.current && firebaseToken) {
        await api.post('/api/live/camera', { firebaseToken, liveId: liveIdRef.current, cameraOn: next });
      }
    } catch {
      // ignore transient sync failure
    }
  };

  const rotateCamera = async () => {
    try {
      const list = await AgoraRTC.getCameras();
      if (list.length < 2) {
        notify('No second camera is available on this device.');
        return;
      }
      const next = (cameraIndex + 1) % list.length;
      const camTrack = tracksRef.current[1] as ICameraVideoTrack | null | undefined;
      await camTrack?.setDevice(list[next].deviceId);
      setCameraIndex(next);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not switch camera.');
    }
  };

  useEffect(() => {
    const el = commentsListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [comments.length]);

  useEffect(() => {
    return () => {
      if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
    };
  }, []);

  const sendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const textToSend = comment.trim();
    if (!textToSend || !liveIdRef.current) return;
    const activeEditing = editing;
    const activeReply = replyTo;
    if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
    commentInputRef.current?.blur();
    setCommentFocused(false);
    setComment('');
    setReplyTo(null);
    setEditing(null);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (activeEditing) {
        await api.post('/api/live/comment/update', {
          firebaseToken,
          liveId: liveIdRef.current,
          commentId: activeEditing.id,
          text: textToSend,
        });
      } else {
        await api.post('/api/live/comment', {
          firebaseToken,
          liveId: liveIdRef.current,
          text: textToSend,
          replyTo: activeReply ? { id: activeReply.id, name: activeReply.name, text: activeReply.text } : null,
        });
      }
      const r = await api.get('/api/live/comments/' + liveIdRef.current);
      setComments(r.data?.comments || []);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Comment failed.');
    }
  };

  const deleteComment = async (c: any) => {
    if (!liveIdRef.current) return;
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      await api.post('/api/live/comment/delete', { firebaseToken, liveId: liveIdRef.current, commentId: c.id });
      setComments((prev) => prev.filter((item) => item.id !== c.id));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not delete comment.');
    }
  };

  const handleExitButtonTap = () => {
    if (cohostSession?.status === 'pk_active') {
      setExitConfirmMode('pk');
    } else if (isCohost) {
      setExitConfirmMode('cohost');
    } else {
      setExitConfirmMode('solo');
    }
  };

  const sendHeart = async () => {
    if (!liveIdRef.current) return;
    setHearts((v) => [...v, Date.now() + Math.random()]);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      const r = await api.post('/api/live/heart', { firebaseToken, liveId: liveIdRef.current });
      setHeartCount(Number(r.data.heartCount || 0));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send heart.');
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
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) {
        optimisticTapDeltaRef.current.left = Math.max(0, optimisticTapDeltaRef.current.left - leftPtsBatch);
        optimisticTapDeltaRef.current.right = Math.max(0, optimisticTapDeltaRef.current.right - rightPtsBatch);
        return;
      }
      for (const item of sides) {
        const idempotencyKey = `dt_${item.side}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        try {
          const r = await api.post('/api/live/pk/double-tap', {
            firebaseToken,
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
      if (hasEndedRef.current) return;
      const pts = Math.max(1, Math.floor(Number(pointsAdded || 1)));
      setHearts((v) => [...v.slice(-18), Date.now() + Math.random()]);
      pendingDoubleTapsRef.current[side] = Math.min(5, pendingDoubleTapsRef.current[side] + 1);
      pendingDoubleTapPtsRef.current[side] += pts;
      optimisticTapDeltaRef.current[side] += pts;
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
    [flushPkDoubleTaps]
  );

  const handleDoubleTap = (e: React.MouseEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (el.closest('button,input,form,a')) return;
    if (cohostSession?.status === 'pk_active' && el.closest('.pp-pk-half')) return;
    void sendHeart();
  };

  const stopLocalRtcMusic = async () => {
    const existing = rtcMusicTrackRef.current;
    rtcMusicTrackRef.current = null;
    setRtcMusicPublishing(false);
    if (existing) {
      await stopSharedRtcMusicTrack(clientRef.current, existing);
    }
  };

  useEffect(() => {
    if (rtcMusicTrackRef.current) {
      try {
        rtcMusicTrackRef.current.setVolume(Math.max(12, Math.round(musicVolume * 70)));
      } catch { /* ignore */ }
    }
    if (musicAudioRef.current) {
      musicAudioRef.current.volume = musicVolume;
    }
  }, [musicVolume]);

  // Fallback <audio> playback when host music is not published through Agora RTC buffer
  useEffect(() => {
    const audio = musicAudioRef.current;
    if (!audio) return;
    audio.volume = musicVolume;
    const songUrl = activeMusicTrack?.fullUrl || activeMusicTrack?.previewUrl || '';
    if (!activeMusicTrack || !songUrl || activeMusicTrack.sourceType === 'local' || rtcMusicPublishing) {
      audio.pause();
      if (audio.src) audio.removeAttribute('src');
      return;
    }
    if (audio.src !== songUrl) {
      audio.src = songUrl;
      setMusicCurrentSec(0);
      setMusicDurationSec(activeMusicTrack.durationMs ? Math.floor(activeMusicTrack.durationMs / 1000) : 0);
    }
    if (activeMusicTrack.playing !== false) {
      void audio.play().catch(() => undefined);
    } else {
      audio.pause();
    }
  }, [
    activeMusicTrack?.id,
    activeMusicTrack?.fullUrl,
    activeMusicTrack?.previewUrl,
    activeMusicTrack?.playing,
    activeMusicTrack?.sourceType,
    activeMusicTrack?.version,
    musicVolume,
    rtcMusicPublishing,
  ]);

  // Track RTC full-song playback progress & handle Full Song / Repeat / Auto Next end behavior
  useEffect(() => {
    if (!rtcMusicPublishing || !rtcMusicTrackRef.current || !activeMusicTrack) return;
    const timer = window.setInterval(() => {
      const rtcTrack = rtcMusicTrackRef.current;
      if (!rtcTrack) return;
      try {
        const cur = Number(rtcTrack.getCurrentTime?.() || 0);
        const dur = Number(rtcTrack.duration || (activeMusicTrack.durationMs ? activeMusicTrack.durationMs / 1000 : 0));
        if (Number.isFinite(cur)) setMusicCurrentSec(cur);
        if (Number.isFinite(dur) && dur > 0) setMusicDurationSec(dur);
        const trackKey = `${activeMusicTrack.id}:${activeMusicTrack.version || 0}`;
        if (
          dur > 1 &&
          cur >= dur - 0.35 &&
          activeMusicTrack.playing !== false &&
          rtcEndHandledRef.current !== trackKey
        ) {
          rtcEndHandledRef.current = trackKey;
          if (musicPlaybackMode === 'loop') {
            try {
              rtcTrack.seekAudioBuffer(0);
              rtcEndHandledRef.current = '';
            } catch { /* ignore */ }
          } else if (musicPlaybackMode === 'autonext') {
            const idx = musicResults.findIndex((t) => t.id === activeMusicTrack.id);
            if (idx >= 0 && musicResults.length > 1) {
              const nextTrack = musicResults[(idx + 1) % musicResults.length];
              void handlePlayTrack(nextTrack);
            }
          } else {
            try { rtcTrack.pauseProcessAudioBuffer(); } catch { /* ignore */ }
            setActiveMusicTrack((prev) => (prev ? { ...prev, playing: false } : prev));
          }
        }
      } catch { /* ignore */ }
    }, 500);
    return () => window.clearInterval(timer);
  }, [rtcMusicPublishing, activeMusicTrack?.id, activeMusicTrack?.version, activeMusicTrack?.playing, musicPlaybackMode, musicResults]);

  const searchMusic = async (queryText?: string) => {
    const q = (queryText ?? musicQuery).trim() || 'Atif Aslam';
    setMusicLoading(true);
    setMusicError('');
    try {
      const res = await api.get('/api/party/music/search?q=' + encodeURIComponent(q));
      const tracks = Array.isArray(res.data?.tracks) ? res.data.tracks : [];
      setMusicResults(tracks);
      if (!tracks.length) setMusicError('No full songs found for "' + q + '". Try another artist or song name.');
    } catch (e) {
      setMusicError(e instanceof Error ? e.message : 'Could not search songs right now.');
    } finally {
      setMusicLoading(false);
    }
  };

  useEffect(() => {
    if (musicOpen && !musicResults.length && !musicLoading) {
      void searchMusic('Atif Aslam');
    }
  }, [musicOpen]);

  const handlePlayTrack = async (track: SharedMusicTrack) => {
    if (!liveIdRef.current) {
      notify('Wait a moment for your live stream to finish connecting.');
      return;
    }
    setMusicBusyTrackId(track.id);
    rtcEndHandledRef.current = '';
    await stopLocalRtcMusic();
    const songUrl = track.fullUrl || track.previewUrl;
    let publishedViaRtc = false;
    try {
      if (clientRef.current && clientRef.current.connectionState === 'CONNECTED' && songUrl) {
        const published = await startSharedRtcMusicTrack(
          clientRef.current,
          songUrl,
          Math.max(12, Math.round(musicVolume * 70)),
          musicPlaybackMode === 'loop',
        );
        if (published) {
          rtcMusicTrackRef.current = published;
          setRtcMusicPublishing(true);
          publishedViaRtc = true;
        }
      }
      setMusicCurrentSec(0);
      setMusicDurationSec(track.durationMs ? Math.floor(track.durationMs / 1000) : 0);
      const firebaseToken = await auth.currentUser?.getIdToken();
      const res = await api.post('/api/live/music', {
        firebaseToken,
        liveId: liveIdRef.current,
        action: 'play',
        sourceType: 'catalog',
        rtcPublished: publishedViaRtc,
        track: { ...track, fullUrl: songUrl, previewUrl: songUrl, playing: true },
      });
      setActiveMusicTrack(
        res.data?.music || {
          ...track,
          fullUrl: songUrl,
          previewUrl: songUrl,
          playing: true,
          sourceType: 'catalog',
          rtcPublished: publishedViaRtc,
        },
      );
      notify(`Playing full song "${track.title}" live`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not start live music.');
    } finally {
      setMusicBusyTrackId(null);
    }
  };

  const handlePickLocalMusicFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 35 * 1024 * 1024) {
      notify('Audio file must be 35 MB or smaller.');
      return;
    }
    if (!clientRef.current || clientRef.current.connectionState !== 'CONNECTED' || !liveIdRef.current) {
      notify('Wait for live stream to connect before playing a local audio file.');
      return;
    }
    rtcEndHandledRef.current = '';
    await stopLocalRtcMusic();
    try {
      const published = await startSharedRtcMusicTrack(
        clientRef.current,
        file,
        Math.max(12, Math.round(musicVolume * 70)),
        musicPlaybackMode === 'loop',
      );
      if (!published) {
        notify('Could not decode that audio file. Please try an MP3, WAV, or M4A track.');
        return;
      }
      rtcMusicTrackRef.current = published;
      setRtcMusicPublishing(true);
      setMusicCurrentSec(0);
      const durSec = Number(published.duration || 0);
      setMusicDurationSec(durSec > 0 ? Math.floor(durSec) : 0);
      const cleanTitle = file.name.replace(/\.[^/.]+$/, '').slice(0, 90) || 'Local Track';
      const firebaseToken = await auth.currentUser?.getIdToken();
      const res = await api.post('/api/live/music', {
        firebaseToken,
        liveId: liveIdRef.current,
        action: 'play',
        sourceType: 'local',
        rtcPublished: true,
        track: {
          id: 'local_' + Date.now(),
          title: cleanTitle,
          artist: profile.displayName || profile.username || 'Host',
          previewUrl: '',
          durationMs: durSec > 0 ? Math.round(durSec * 1000) : 0,
          isFullSong: true,
        },
      });
      setActiveMusicTrack(res.data?.music || null);
      notify(`Broadcasting "${cleanTitle}" live to all viewers`);
    } catch (e) {
      await stopLocalRtcMusic();
      notify(e instanceof Error ? e.message : 'Could not play local audio.');
    }
  };

  const handleTogglePlayPauseMusic = async () => {
    if (!activeMusicTrack || !liveIdRef.current) return;
    const nextPlaying = activeMusicTrack.playing === false;
    if (rtcMusicTrackRef.current) {
      try {
        if (nextPlaying) {
          if (musicDurationSec > 1 && musicCurrentSec >= musicDurationSec - 0.5) {
            rtcMusicTrackRef.current.seekAudioBuffer(0);
            setMusicCurrentSec(0);
            rtcEndHandledRef.current = '';
          }
          rtcMusicTrackRef.current.resumeProcessAudioBuffer();
        } else {
          rtcMusicTrackRef.current.pauseProcessAudioBuffer();
        }
      } catch { /* ignore */ }
    } else if (musicAudioRef.current) {
      if (nextPlaying) {
        if (musicAudioRef.current.ended) musicAudioRef.current.currentTime = 0;
        void musicAudioRef.current.play().catch(() => undefined);
      } else {
        musicAudioRef.current.pause();
      }
    }
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      const res = await api.post('/api/live/music', {
        firebaseToken,
        liveId: liveIdRef.current,
        action: nextPlaying ? 'play' : 'pause',
        sourceType: activeMusicTrack.sourceType || 'catalog',
        rtcPublished: rtcMusicPublishing || Boolean(activeMusicTrack.rtcPublished),
        track: activeMusicTrack,
      });
      if (res.data?.music !== undefined) setActiveMusicTrack(res.data.music);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update live music.');
    }
  };

  const handleStopMusic = async () => {
    await stopLocalRtcMusic();
    setMusicCurrentSec(0);
    setMusicDurationSec(0);
    setActiveMusicTrack(null);
    if (!liveIdRef.current) return;
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      await api.post('/api/live/music', { firebaseToken, liveId: liveIdRef.current, action: 'stop' });
      notify('Live music stopped.');
    } catch { /* ignore */ }
  };

  const handleSeekMusic = (sec: number) => {
    const target = Math.max(0, Math.floor(sec));
    setMusicCurrentSec(target);
    rtcEndHandledRef.current = '';
    if (rtcMusicTrackRef.current) {
      try { rtcMusicTrackRef.current.seekAudioBuffer(target); } catch { /* ignore */ }
    }
    if (musicAudioRef.current && musicAudioRef.current.src) {
      try { musicAudioRef.current.currentTime = target; } catch { /* ignore */ }
    }
  };

  const handleTrackEnded = () => {
    if (!activeMusicTrack) return;
    if (musicPlaybackMode === 'loop') {
      if (musicAudioRef.current && activeMusicTrack.playing !== false) {
        musicAudioRef.current.currentTime = 0;
        setMusicCurrentSec(0);
        void musicAudioRef.current.play().catch(() => undefined);
      }
      return;
    }
    if (musicPlaybackMode === 'autonext') {
      const idx = musicResults.findIndex((t) => t.id === activeMusicTrack.id);
      if (idx >= 0 && musicResults.length > 1) {
        const nextTrack = musicResults[(idx + 1) % musicResults.length];
        void handlePlayTrack(nextTrack);
        return;
      }
    }
    if (musicAudioRef.current) {
      musicAudioRef.current.pause();
      musicAudioRef.current.currentTime = 0;
    }
    setMusicCurrentSec(0);
    setActiveMusicTrack((prev) => (prev ? { ...prev, playing: false } : prev));
    if (liveIdRef.current) {
      void auth.currentUser
        ?.getIdToken()
        .then((firebaseToken) =>
          api.post('/api/live/music', {
            firebaseToken,
            liveId: liveIdRef.current,
            action: 'pause',
            sourceType: activeMusicTrack.sourceType || 'catalog',
            rtcPublished: false,
            track: activeMusicTrack,
          }),
        )
        .catch(() => undefined);
    }
  };

  const endLive = async () => {
    hasEndedRef.current = true;
    try {
      await stopLocalRtcMusic();
      if (musicAudioRef.current) {
        musicAudioRef.current.pause();
        musicAudioRef.current.removeAttribute('src');
      }
      tracksRef.current.forEach((t) => {
        try { t?.stop(); } catch { /* ignore */ }
        try { t?.close(); } catch { /* ignore */ }
      });
      tracksRef.current = [];
      const activeClient = clientRef.current;
      clientRef.current = null;
      await safeLeaveAgoraClient(activeClient);
      if (liveIdRef.current) {
        const firebaseToken = (await auth.currentUser?.getIdToken()) || cachedTokenRef.current;
        await api.post('/api/live/end', { firebaseToken, liveId: liveIdRef.current }).catch(() => undefined);
      }
    } finally {
      onClose();
    }
  };

  const share = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Pardais Party Live', url });
      } catch {}
    } else {
      await navigator.clipboard?.writeText(url);
      notify('Live link copied.');
    }
  };

  const time = String(Math.floor(elapsed / 60)).padStart(2, '0') + ':' + String(elapsed % 60).padStart(2, '0');

  return (
    <section
      className={`live-experience solo-experience solo-host-broadcast pp-live-active ${isCohost ? 'is-cohost-mode' : ''} ${commentFocused ? 'is-comment-typing' : ''}`}
      style={{ height: `${stableHeight}px`, minHeight: `${stableHeight}px`, maxHeight: `${stableHeight}px` }}
      onDoubleClick={handleDoubleTap}
    >
      {/* Hidden Real Audio Element for Solo Live Full-Song Fallback Playback */}
      <audio
        ref={musicAudioRef}
        playsInline
        onTimeUpdate={(e) => {
          if (!rtcMusicPublishing) setMusicCurrentSec(e.currentTarget.currentTime || 0);
        }}
        onLoadedMetadata={(e) => {
          if (!rtcMusicPublishing && Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setMusicDurationSec(e.currentTarget.duration);
          }
        }}
        onEnded={handleTrackEnded}
      />

      {/* Video Background: Full-screen Solo OR 50/50 1v1 Split-Screen + PK Stage */}
      {!isCohost ? (
        <div className="solo-camera-backdrop pp-live-video" ref={soloVideoRef}>
          {!cameraOn && (
            <div className="pp-camera-off pp-camera-off-fullscreen">
              <img
                src={resolveMediaUrl(profile.photoURL || '') || '/resources/pardais-party-app-icon.png'}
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
            isHost={true}
            currentUid={myUid}
            primaryHostUid={myUid}
            leftVideoRef={leftVideoRef}
            rightVideoRef={rightVideoRef}
            showPreMatchInviteCard={showPreMatchCard}
            pkBusy={pkBusy}
            opponentMuted={localOpponentMuted}
            muteBusy={muteOpponentBusy}
            mvps={mvps}
            onSendPkRequest={() => void sendPkChallenge()}
            onCancelPreMatchCard={() => setShowPreMatchCard(false)}
            onRespondPk={(decision) => void respondPkChallenge(decision)}
            onReturnToCohost={() => void returnToCohostOnly()}
            onSideDoubleTap={handlePkSideDoubleTap}
            onToggleMuteOpponent={() => void toggleMuteOpponent()}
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

      {/* Top Header: Host Identity + (When in 1v1: Glowing PK Button) + Music Button right next to Close X */}
      <header className="experience-top solo-host-top">
        <div className="pp-live-top-left">
          <div className="solo-host-identity pp-live-host">
            <span className="pp-live-host-dp-wrap">
              <img src={resolveMediaUrl(profile.photoURL || '') || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
              {hostLiveEmoji && (
                <span className={`pp-seat-live-emoji is-${hostLiveEmoji.anim || 'pop'}`}>
                  <span>{hostLiveEmoji.emoji}</span>
                </span>
              )}
            </span>
            <div>
              <b>{profile.displayName || profile.username || 'Host'} <i>VIP {profile.vipLabel || profile.vipLevel || '—'}</i></b>
              <small>ID: {profile.publicId || profile.username || '—'} · Lv.{Number(profile.level ?? 0)}</small>
            </div>
          </div>
          {isCohost && (
            <button
              type="button"
              className={`pp-top-pk-btn ${cohostSession?.status === 'pk_active' ? 'is-live' : ''} ${cohostSession?.status === 'pk_pending' ? 'is-pending' : ''}`}
              onClick={handleHeaderPkClick}
              title="Start 1 vs 1 PK Match"
            >
              <Swords size={13} />
              <span>{cohostSession?.status === 'pk_active' ? 'PK LIVE' : 'PK'}</span>
            </button>
          )}
        </div>
        <div className="pp-live-top-right">
          <button
            type="button"
            className={`solo-music-button ${activeMusicTrack?.playing !== false && activeMusicTrack ? 'is-live' : ''}`}
            onClick={() => setMusicOpen(true)}
            aria-label="Live Music Player"
            title="Play Full-Song Live Music"
          >
            <Music2 size={17} />
          </button>
          {onMinimize && (
            <button
              type="button"
              className="solo-minimize-button"
              onClick={onMinimize}
              aria-label="Minimize live broadcast"
              title="Minimize (broadcast stays live)"
            >
              <Minimize2 size={16} />
            </button>
          )}
          <button className="solo-exit-button" onClick={handleExitButtonTap} aria-label="Exit">
            <X />
          </button>
        </div>
      </header>

      {/* Meta Strip */}
      <div className="solo-live-meta">
        <span className="live-pill-red">● {busy ? 'CONNECTING' : isCohost ? '1v1 LIVE' : 'LIVE'}</span>
        <span className="live-hd">HD · {time}</span>
        <button type="button" className="live-viewers live-viewers-btn" onClick={() => setViewersOpen(true)} aria-label="View live viewers">
          <Eye size={14} /> {viewers}
        </button>
        <span className="pp-heart-total"><Heart fill="currentColor" /> {heartCount.toLocaleString()}</span>
        <button className="solo-rank-button" onClick={() => setRanking((v) => !v)}><Trophy /> Ranking</button>
        <button onClick={() => void share()} aria-label="Share"><Share2 /></button>
      </div>

      {!isCohost && (
        <div className="solo-live-title-chip">
          <b>{title}</b>
        </div>
      )}

      {activeMusicTrack && (
        <button
          type="button"
          className="pr-now-playing-pill pp-live-now-playing"
          onClick={() => setMusicOpen(true)}
        >
          <span className={'pr-np-art' + (activeMusicTrack.playing === false ? ' is-paused' : '')}>
            {activeMusicTrack.artwork ? (
              <img src={activeMusicTrack.artwork} alt="" referrerPolicy="no-referrer" />
            ) : (
              <Music2 size={12} />
            )}
          </span>
          <span className="pr-np-text">{activeMusicTrack.title}</span>
          {activeMusicTrack.playing !== false && (
            <span className="pr-eq-bars" aria-hidden="true"><i /><i /><i /></span>
          )}
        </button>
      )}

      {/* Outgoing 1v1 Invite Pill (while waiting in Solo) */}
      {!isCohost && outgoingInvite && (
        <div className="pp-outgoing-invite-pill">
          <span>Waiting for <b>{outgoingInvite.toHost?.displayName || 'Host'}</b> to accept 1v1…</span>
          <button type="button" onClick={() => void cancelCohostInvite(outgoingInvite.id)} disabled={inviteActionBusy}>
            Cancel
          </button>
        </div>
      )}

      {/* Live Comments Stream (Unified Party-Style Transparent Rows: DP, Name, LV, VIP + Far-Right Actions) */}
      <div className={`pp-live-comments ${isCohost ? 'is-pk-comments' : ''}`} ref={commentsListRef}>
        {comments.slice(-30).map((c) => {
          const isOwn = c.uid === myUid;
          const cIsHost = Boolean(c.isHost || c.uid === myUid);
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
                    aria-label="Edit"
                    onClick={() => {
                      setEditing(c);
                      setComment(c.text);
                      setReplyTo(null);
                      window.setTimeout(() => commentInputRef.current?.focus(), 30);
                    }}
                  >
                    <Pencil />
                  </button>
                )}
                <button type="button" aria-label="Delete" onClick={() => void deleteComment(c)}>
                  <Trash2 />
                </button>
                <button
                  type="button"
                  aria-label="Reply"
                  onClick={() => {
                    setReplyTo(c);
                    setEditing(null);
                    window.setTimeout(() => commentInputRef.current?.focus(), 30);
                  }}
                >
                  <Reply />
                </button>
              </span>
            </div>
          );
        })}
      </div>

      {ranking && (
        <div className="pp-live-ranking">
          <b><Trophy /> Live ranking</b>
          <small>Gifts received during this live will appear here.</small>
        </div>
      )}

      {errorText && <div className="solo-host-chat-locked">{errorText}</div>}

      {/* Incoming 1v1 Co-Host Invite Modal */}
      {incomingInvite && !isCohost && (
        <div className="pp-cohost-modal-backdrop">
          <div className="pp-cohost-incoming-card">
            <div className="pp-cohost-incoming-badge"><Users size={15} /> 1 vs 1 Co-Host Invite</div>
            <img
              src={incomingInvite.fromHost?.photoURL || '/resources/pardais-party-app-icon.png'}
              alt={incomingInvite.fromHost?.displayName || 'Host'}
              className="pp-cohost-incoming-avatar"
              referrerPolicy="no-referrer"
            />
            <h4>{incomingInvite.fromHost?.displayName || 'Solo Host'}</h4>
            <p>Level {Number(incomingInvite.fromHost?.level ?? 0)} · Invited you to join 1 vs 1 Live</p>
            <div className="pp-cohost-incoming-actions">
              <button
                type="button"
                className="pp-pk-btn-cancel"
                disabled={inviteActionBusy}
                onClick={() => void respondToCohostInvite(incomingInvite.id, 'decline')}
              >
                Decline
              </button>
              <button
                type="button"
                className="pp-pk-btn-send"
                disabled={inviteActionBusy}
                onClick={() => void respondToCohostInvite(incomingInvite.id, 'accept')}
              >
                {inviteActionBusy ? 'Joining…' : 'Accept 1v1'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Solo Live Hosts Invite Sheet (Two-Heads Icon Drawer) */}
      {inviteSheetOpen && (
        <div className="pp-cohost-sheet-backdrop" onClick={() => setInviteSheetOpen(false)}>
          <div className="pp-cohost-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="pp-cohost-sheet-head">
              <div>
                <b><Users size={16} /> {isCohost ? '1 vs 1 Co-Host Controls' : 'Invite Solo Host (1 vs 1)'}</b>
                <small>
                  {isCohost
                    ? 'You are connected in 1 vs 1 split screen.'
                    : 'Only active Solo live hosts are shown. Busy PK hosts are hidden.'}
                </small>
              </div>
              <div className="pp-cohost-sheet-head-btns">
                {!isCohost && (
                  <button type="button" className="pp-cohost-refresh" onClick={() => void fetchCandidates()} disabled={loadingCandidates} aria-label="Refresh">
                    <RefreshCw size={14} className={loadingCandidates ? 'spin' : ''} />
                  </button>
                )}
                <button type="button" className="pp-cohost-close" onClick={() => setInviteSheetOpen(false)} aria-label="Close">
                  <X size={16} />
                </button>
              </div>
            </div>

            {isCohost ? (
              <div className="pp-cohost-active-box">
                {(() => {
                  const amLeftHost = cohostSession?.leftUid === myUid;
                  const selfHost = amLeftHost ? cohostSession?.leftHost : cohostSession?.rightHost;
                  const oppHost = amLeftHost ? cohostSession?.rightHost : cohostSession?.leftHost;
                  return (
                    <div className="pp-cohost-pair-preview">
                      <div>
                        <img src={selfHost?.photoURL || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                        <b>{selfHost?.displayName}</b>
                        <small>LV.{Number(selfHost?.level ?? 0)}</small>
                      </div>
                      <span className="pp-cohost-pair-vs">1v1</span>
                      <div>
                        <img src={oppHost?.photoURL || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                        <b>{oppHost?.displayName}</b>
                        <small>LV.{Number(oppHost?.level ?? 0)}</small>
                      </div>
                    </div>
                  );
                })()}
                <div className="pp-cohost-active-actions">
                  {cohostSession?.status === 'cohost' && (
                    <button
                      type="button"
                      className="pp-pk-btn-send"
                      onClick={() => {
                        setInviteSheetOpen(false);
                        setShowPreMatchCard(true);
                      }}
                    >
                      <Swords size={14} /> Start 5:00 PK
                    </button>
                  )}
                  <button type="button" className="pp-cohost-leave-btn" onClick={() => void leaveCohost()} disabled={inviteActionBusy}>
                    {inviteActionBusy ? 'Leaving…' : 'Disconnect 1 vs 1'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="pp-cohost-candidate-list">
                {loadingCandidates ? (
                  <p className="pp-cohost-empty">Loading online solo live hosts…</p>
                ) : candidates.length === 0 ? (
                  <p className="pp-cohost-empty">No other solo hosts are live right now. Tap refresh when another host goes live.</p>
                ) : (
                  candidates.map((c) => (
                    <div key={c.liveId} className="pp-cohost-candidate-row">
                      <img src={c.photoURL || '/resources/pardais-party-app-icon.png'} alt={c.displayName} referrerPolicy="no-referrer" />
                      <div className="pp-cohost-candidate-info">
                        <b>{c.displayName}</b>
                        <small>
                          <span className="pp-cand-lv">LV.{Number(c.level ?? 0)}</span>
                          <span>· {c.viewers} watching</span>
                        </small>
                      </div>
                      {c.invited && c.inviteId ? (
                        <button
                          type="button"
                          className="pp-cohost-inv-btn is-pending"
                          onClick={() => void cancelCohostInvite(c.inviteId!)}
                          disabled={inviteActionBusy}
                        >
                          Invited
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="pp-cohost-inv-btn"
                          onClick={() => void sendCohostInvite(c.liveId, c.displayName)}
                          disabled={invitingLiveId === c.liveId}
                        >
                          <UserPlus size={13} /> {invitingLiveId === c.liveId ? '…' : 'Invite'}
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Host "My PK Boosters" Drawer (30s 3X Lightning Glove Inventory & History) */}
      {boosterDrawerOpen && (
        <div className="pp-cohost-sheet-backdrop" onClick={() => { setBoosterDrawerOpen(false); setBoosterConfirmOpen(false); }}>
          <div className="pp-cohost-sheet pp-booster-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="pp-cohost-sheet-head">
              <div>
                <b><Zap size={16} /> My PK Boosters</b>
                <small>Win PK matches with &gt; 10,000 gift Coins to earn 30s 3X Lightning Gloves.</small>
              </div>
              <button
                type="button"
                className="pp-cohost-close"
                onClick={() => { setBoosterDrawerOpen(false); setBoosterConfirmOpen(false); }}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="pp-booster-streak-strip">
              <div><span>Current Streak</span><strong>🔥 {pkStats.currentStreak}</strong></div>
              <div><span>Highest Streak</span><strong>🏆 {pkStats.highestStreak}</strong></div>
              <div><span>Record</span><strong>{pkStats.totalWins}W · {pkStats.totalLosses}L</strong></div>
            </div>

            <div className="pp-booster-card">
              <div className="pp-booster-glove-icon">🥊⚡</div>
              <div className="pp-booster-card-body">
                <div className="pp-booster-card-title">
                  <b>Host Win 3X Glove Booster</b>
                  <span className="pp-booster-count-pill">{hostWinBoosters} Available</span>
                </div>
                <p>Activates <b>3X PK Score</b> on your side for <b>30 seconds</b> (Gifts &amp; Double Taps). Does not stack past 3X.</p>
                {boosterConfirmOpen ? (
                  <div className="pp-booster-confirm-box">
                    <small>Confirm activation for <b>Your Side</b> · Duration: <b>30s</b> · Benefit: <b>3X Score</b></small>
                    <div className="pp-booster-confirm-btns">
                      <button type="button" className="pp-pk-btn-cancel compact" onClick={() => setBoosterConfirmOpen(false)} disabled={activatingBooster}>
                        Cancel
                      </button>
                      <button type="button" className="pp-pk-btn-send compact" onClick={() => void activateHostWinBooster()} disabled={activatingBooster}>
                        {activatingBooster ? 'Activating…' : 'Confirm 3X'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="pp-pk-btn-send compact"
                    disabled={hostWinBoosters < 1 || cohostSession?.status !== 'pk_active'}
                    onClick={() => setBoosterConfirmOpen(true)}
                  >
                    <Zap size={13} fill="currentColor" />{' '}
                    {cohostSession?.status !== 'pk_active'
                      ? 'Available During Active PK'
                      : hostWinBoosters < 1
                        ? 'No Boosters Available'
                        : 'Activate 3X Booster (30s)'}
                  </button>
                )}
              </div>
            </div>

            {boosterHistory.filter((h) => h.boosterType === 'host_win').length > 0 && (
              <div className="pp-booster-history">
                <h4>Booster History</h4>
                {boosterHistory
                  .filter((h) => h.boosterType === 'host_win')
                  .slice(0, 6)
                  .map((h) => (
                    <div key={h.id} className="pp-booster-hist-row">
                      <span className={`pp-bh-tag is-${h.action}`}>{h.action === 'earned' ? '+1 Earned' : 'Used'}</span>
                      <p>{h.detail}</p>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Multi-Step Exit Confirmation Modal (PK -> 1v1 -> Solo Live) */}
      {exitConfirmMode && (
        <div className="pp-exit-confirm-backdrop" onClick={() => setExitConfirmMode(null)}>
          <div className="pp-exit-confirm-card" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true">
            <h3>
              {exitConfirmMode === 'pk'
                ? 'End PK Match?'
                : exitConfirmMode === 'cohost'
                  ? 'Leave 1 vs 1 Co-Host?'
                  : 'End Live Broadcast?'}
            </h3>
            <p>
              {exitConfirmMode === 'pk'
                ? 'Do you want to end this PK match? Both hosts will stay connected in 1 vs 1 Live.'
                : exitConfirmMode === 'cohost'
                  ? 'Do you want to end 1 vs 1 and return to your Solo Live broadcast?'
                  : 'Do you want to end your live? All viewers will see that this live has ended.'}
            </p>
            <div className="pp-exit-confirm-actions">
              <button
                type="button"
                className="pp-exit-cancel-btn"
                onClick={() => setExitConfirmMode(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="pp-exit-danger-btn"
                onClick={() => {
                  const mode = exitConfirmMode;
                  setExitConfirmMode(null);
                  if (mode === 'pk') void returnToCohostOnly();
                  else if (mode === 'cohost') void leaveCohost();
                  else void endLive();
                }}
              >
                {exitConfirmMode === 'pk'
                  ? 'Yes, End PK'
                  : exitConfirmMode === 'cohost'
                    ? 'Return to Solo'
                    : 'Yes, End Live'}
              </button>
            </div>
          </div>
        </div>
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

      {/* Shared Viewer List & Party-Style Host Moderation Sheet */}
      <LiveMemberSheets
        liveId={liveIdRef.current}
        hostUid={myUid}
        isHost={true}
        isModerator={false}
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

      {/* Single Flush-Bottom Transparent Host Bar (Floats cleanly above soft keyboard when typing while video stage stays locked) */}
      <div
        className={`solo-host-control-panel pp-live-single-bar ${commentFocused ? 'is-kb-floating' : ''}`}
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
              placeholder={editing ? 'Edit comment…' : replyTo ? `Reply to @${replyTo.name}…` : 'Comment as host…'}
            />
            <button
              type="submit"
              disabled={!comment.trim()}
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
                className={`pp-live-icon-btn ${isCohost ? 'is-cohost-on' : ''} ${outgoingInvite ? 'is-pending-dot' : ''}`}
                onClick={openInviteSheet}
                aria-label="Invite solo host for 1 vs 1"
                title={isCohost ? '1 vs 1 Co-Host' : 'Invite Solo Host'}
              >
                <Users size={18} />
              </button>
          {isCohost && (
            <button
              type="button"
              className={`pp-live-icon-btn is-booster ${hostWinBoosters > 0 ? 'has-stock' : ''}`}
              onClick={() => {
                setBoosterDrawerOpen(true);
                void loadHostBoosterInventory();
              }}
              aria-label="My PK Boosters"
              title="My PK Boosters (3X Glove)"
            >
              <Zap size={17} />
              {hostWinBoosters > 0 && <em className="pp-live-btn-badge">{hostWinBoosters}</em>}
            </button>
          )}
          <button
            type="button"
            className={`pp-live-icon-btn ${!micOn ? 'control-off' : ''}`}
            onClick={() => void toggleMic()}
            aria-label={micOn ? 'Mute mic' : 'Unmute mic'}
            title={micOn ? 'Mic On' : 'Mic Off'}
          >
            {micOn ? <Mic size={18} /> : <MicOff size={18} />}
          </button>
          <button
            type="button"
            className={`pp-live-icon-btn ${!cameraOn ? 'control-off' : ''}`}
            onClick={() => void toggleCamera()}
            aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
            title={cameraOn ? 'Camera On' : 'Camera Off'}
          >
            {cameraOn ? <Video size={18} /> : <VideoOff size={18} />}
          </button>
          <button
            type="button"
            className="pp-live-icon-btn"
            onClick={() => {
              setReactionDockTab('emoji');
              setReactionDockOpen(true);
            }}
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
            aria-label="Funny Sound Reactions"
            title="Funny Sounds"
          >
            <Laugh size={18} />
          </button>
          <button
            type="button"
            className="pp-live-icon-btn"
            onClick={() => void rotateCamera()}
            aria-label="Flip camera"
            title="Flip Camera"
          >
            <Camera size={18} />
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
        dpHint="Animates live over your Host DP & for all viewers!"
      />

      {/* Solo Live Host Full-Song Music Drawer */}
      <RoomMusicDrawer
        open={musicOpen}
        onClose={() => setMusicOpen(false)}
        title="Solo Live Full-Song Music"
        subtitle="Host DJ · Play complete full-length songs or upload MP3 live for all viewers."
        activeTrack={activeMusicTrack}
        musicQuery={musicQuery}
        onMusicQueryChange={setMusicQuery}
        musicResults={musicResults}
        musicLoading={musicLoading}
        musicError={musicError}
        musicVolume={musicVolume}
        onMusicVolumeChange={setMusicVolume}
        playbackMode={musicPlaybackMode}
        onPlaybackModeChange={setMusicPlaybackMode}
        currentTimeSec={musicCurrentSec}
        durationSec={musicDurationSec}
        onSeek={handleSeekMusic}
        canStop={Boolean(activeMusicTrack)}
        busyTrackId={musicBusyTrackId}
        onSearch={(q) => void searchMusic(q)}
        onPlayTrack={(t) => void handlePlayTrack(t)}
        onTogglePlayPause={() => void handleTogglePlayPauseMusic()}
        onStop={() => void handleStopMusic()}
        onPickLocalFile={(e) => void handlePickLocalMusicFile(e)}
      />
    </section>
  );
}
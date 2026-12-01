import { useCallback, useEffect, useRef, useState } from 'react';
import AgoraRTC, {
  type IAgoraRTCClient,
  type ICameraVideoTrack,
  type IMicrophoneAudioTrack,
  type IRemoteVideoTrack,
} from 'agora-rtc-sdk-ng';
import { createLiveAgoraClient, safeLeaveAgoraClient } from './lib/agoraClient';
import {
  Camera,
  Heart,
  Mic,
  MicOff,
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
} from 'lucide-react';
import { api, resolveMediaUrl } from './lib/apiClient';
import { auth } from './firebase';
import { useScreenWakeLock } from './lib/wakeLock';
import LivePkStage, { type PkMvpItem, type PkSessionData } from './components/LivePkStage';
import LiveMemberSheets, { type LiveViewerPerson } from './components/LiveMemberSheets';

type Props = {
  title: string;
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

export default function LiveBroadcast({ title, onClose, notify, onVisitProfile, onOpenChat }: Props) {
  useScreenWakeLock(true);
  const soloVideoRef = useRef<HTMLDivElement>(null);
  const leftVideoRef = useRef<HTMLDivElement>(null);
  const rightVideoRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const tracksRef = useRef<(IMicrophoneAudioTrack | ICameraVideoTrack)[]>([]);
  const remoteVideoMapRef = useRef<Map<number, IRemoteVideoTrack>>(new Map());
  const activeChannelRef = useRef('');
  const switchingChannelRef = useRef(false);
  const liveIdRef = useRef('');
  const currentUidRef = useRef('');

  const [profile, setProfile] = useState<any>({});
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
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

  const cohostSessionRef = useRef<PkSessionData | null>(null);
  cohostSessionRef.current = cohostSession;

  const isCohost = Boolean(cohostSession && cohostSession.status !== 'ended');
  const myUid = currentUidRef.current || auth.currentUser?.uid || '';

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
    const myContainer = amLeft ? leftVideoRef.current : rightVideoRef.current;
    const partnerContainer = amLeft ? rightVideoRef.current : leftVideoRef.current;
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
      client.on('user-joined', () => setViewers((v) => v + 1));
      client.on('user-left', (remote) => {
        const rUid = Number(remote.uid);
        remoteVideoMapRef.current.delete(rUid);
        setRemoteTick((t) => t + 1);
        setViewers((v) => Math.max(0, v - 1));
      });
      client.on('user-published', async (remote, mediaType) => {
        try {
          await client.subscribe(remote, mediaType);
          const rUid = Number(remote.uid);
          if (mediaType === 'video' && remote.videoTrack) {
            remoteVideoMapRef.current.set(rUid, remote.videoTrack as IRemoteVideoTrack);
            setRemoteTick((t) => t + 1);
          }
          if (mediaType === 'audio') {
            remote.audioTrack?.play();
          }
        } catch {
          // ignore transient subscribe errors
        }
      });
      client.on('user-unpublished', (remote, mediaType) => {
        if (mediaType === 'video') {
          remoteVideoMapRef.current.delete(Number(remote.uid));
          setRemoteTick((t) => t + 1);
        }
      });
    },
    []
  );

  const switchAgoraChannel = useCallback(
    async (rtc: { appId: string; channel: string; token: string; uid: number }) => {
      if (!rtc.channel || rtc.channel === activeChannelRef.current || switchingChannelRef.current) return;
      switchingChannelRef.current = true;
      try {
        const oldClient = clientRef.current;
        remoteVideoMapRef.current.clear();
        if (oldClient) {
          clientRef.current = null;
          await safeLeaveAgoraClient(oldClient);
        }
        const nextClient = createLiveAgoraClient();
        clientRef.current = nextClient;
        attachClientListeners(nextClient);
        await nextClient.setClientRole('host');
        await nextClient.join(rtc.appId, rtc.channel, rtc.token, rtc.uid);
        activeChannelRef.current = rtc.channel;
        if (tracksRef.current.length > 0) {
          await nextClient.publish(tracksRef.current);
        }
        setRemoteTick((t) => t + 1);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not switch live channel.');
      } finally {
        switchingChannelRef.current = false;
      }
    },
    [attachClientListeners, notify]
  );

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
        await client.join(data.appId, data.channel, data.token, data.uid);
        if (cancelled) {
          clientRef.current = null;
          await safeLeaveAgoraClient(client);
          return;
        }
        const tracks = await AgoraRTC.createMicrophoneAndCameraTracks();
        if (cancelled) {
          tracks.forEach((t) => {
            t.stop();
            t.close();
          });
          clientRef.current = null;
          await safeLeaveAgoraClient(client);
          return;
        }
        tracksRef.current = tracks;
        if (soloVideoRef.current) tracks[1].play(soloVideoRef.current);
        await client.publish(tracks);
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
      remoteVideoMapRef.current.clear();
      tracksRef.current.forEach((t) => {
        t.stop();
        t.close();
      });
      tracksRef.current = [];
      const activeClient = clientRef.current;
      clientRef.current = null;
      void safeLeaveAgoraClient(activeClient);
    };
  }, [title, attachClientListeners, notify]);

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

  useEffect(() => {
    if (!liveIdRef.current) return;
    let alive = true;
    const load = async () => {
      try {
        const r = await api.get('/api/live/status/' + liveIdRef.current);
        if (!alive) return;
        const d = r.data || {};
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
          window.setTimeout(() => setEntry((curr: any) => (curr?.id === nextEntry.id ? null : curr)), 4500);
        }

        const nextSession: PkSessionData | null = d.cohostSession || null;
        setCohostSession(nextSession);
        if (!nextSession || nextSession.status === 'pk_active') {
          setShowPreMatchCard(false);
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

  const toggleMic = async () => {
    const t = tracksRef.current[0];
    const next = !micOn;
    if (t) {
      await t.setEnabled(next);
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
    const t = tracksRef.current[1];
    const next = !cameraOn;
    if (t) {
      await t.setEnabled(next);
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
      await tracksRef.current[1]?.setDevice(list[next].deviceId);
      setCameraIndex(next);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not switch camera.');
    }
  };

  const sendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comment.trim() || !liveIdRef.current) return;
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (editing) {
        await api.post('/api/live/comment/update', {
          firebaseToken,
          liveId: liveIdRef.current,
          commentId: editing.id,
          text: comment.trim(),
        });
      } else {
        await api.post('/api/live/comment', {
          firebaseToken,
          liveId: liveIdRef.current,
          text: comment.trim(),
          replyTo: replyTo ? { id: replyTo.id, name: replyTo.name, text: replyTo.text } : null,
        });
      }
      setComment('');
      setReplyTo(null);
      setEditing(null);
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

  const handleDoubleTap = (e: React.MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button,input,form,a')) return;
    void sendHeart();
  };

  const endLive = async () => {
    try {
      tracksRef.current.forEach((t) => {
        t.stop();
        t.close();
      });
      tracksRef.current = [];
      const activeClient = clientRef.current;
      clientRef.current = null;
      await safeLeaveAgoraClient(activeClient);
      if (liveIdRef.current) {
        const firebaseToken = await auth.currentUser?.getIdToken();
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
      className={`live-experience solo-experience solo-host-broadcast pp-live-active ${isCohost ? 'is-cohost-mode' : ''}`}
      onDoubleClick={handleDoubleTap}
    >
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
            leftVideoRef={leftVideoRef}
            rightVideoRef={rightVideoRef}
            showPreMatchInviteCard={showPreMatchCard}
            pkBusy={pkBusy}
            mvps={mvps}
            onSendPkRequest={() => void sendPkChallenge()}
            onCancelPreMatchCard={() => setShowPreMatchCard(false)}
            onRespondPk={(decision) => void respondPkChallenge(decision)}
            onReturnToCohost={() => void returnToCohostOnly()}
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

      {/* Lower-50% Party-Style Joining Entry Banner */}
      {entry && (
        <div className={`party-entry-banner pp-live-entry-lower ${Number(entry.level || 1) > 10 ? 'premium' : 'normal'}`}>
          <span>👋</span>
          <div><b>{entry.name}</b><small>joined the live · LV.{entry.level || 1}</small></div>
          <i>JOINED</i>
        </div>
      )}

      {/* Top Header: Host Identity + (When in 1v1: Glowing PK Button right beside Host Name) + Multi-Function Close X */}
      <header className="experience-top solo-host-top">
        <div className="pp-live-top-left">
          <div className="solo-host-identity pp-live-host">
            <img src={resolveMediaUrl(profile.photoURL || '') || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
            <div>
              <b>{profile.displayName || profile.username || 'Host'} <i>VIP {profile.vipLabel || profile.vipLevel || '—'}</i></b>
              <small>ID: {profile.publicId || profile.username || '—'} · Lv.{profile.level || 1}</small>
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
        <button className="solo-exit-button" onClick={handleExitButtonTap} aria-label="Exit">
          <X />
        </button>
      </header>

      {/* Meta Strip */}
      <div className="solo-live-meta">
        <span className="live-pill-red">● {busy ? 'CONNECTING' : isCohost ? '1v1 LIVE' : 'LIVE'}</span>
        <span className="live-hd">HD · {time}</span>
        <button type="button" className="live-viewers live-viewers-btn" onClick={() => setViewersOpen(true)} aria-label="View live viewers">
          <Users /> {viewers}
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

      {/* Outgoing 1v1 Invite Pill (while waiting in Solo) */}
      {!isCohost && outgoingInvite && (
        <div className="pp-outgoing-invite-pill">
          <span>Waiting for <b>{outgoingInvite.toHost?.displayName || 'Host'}</b> to accept 1v1…</span>
          <button type="button" onClick={() => void cancelCohostInvite(outgoingInvite.id)} disabled={inviteActionBusy}>
            Cancel
          </button>
        </div>
      )}

      {/* Live Comments Stream (Party-Style: Tap Name for Host Controls, @Tag Reply, Edit, Delete) */}
      <div className={`pp-live-comments ${isCohost ? 'is-pk-comments' : ''}`}>
        {comments.slice(-6).map((c) => {
          const isOwn = c.uid === myUid;
          return (
            <p key={c.id}>
              <button
                type="button"
                className="pp-comment-author-btn"
                onClick={() => {
                  if (!c.uid) return;
                  setInspectedUser({
                    uid: c.uid,
                    name: c.name || 'Member',
                    photoURL: c.photoURL || '',
                    level: c.level || 1,
                    isHost: c.uid === myUid,
                    isModerator: moderatorUids.includes(c.uid),
                  });
                }}
              >
                {c.name || 'Member'}
              </button>{' '}
              {c.replyTo && <em className="pp-comment-reply-tag">↳ @{c.replyTo.name} </em>}
              <span>{c.text}</span>
              <span className="pp-comment-actions">
                <button
                  type="button"
                  aria-label="Reply"
                  onClick={() => {
                    setReplyTo(c);
                    setEditing(null);
                  }}
                >
                  <Reply />
                </button>
                {isOwn && (
                  <button
                    type="button"
                    aria-label="Edit"
                    onClick={() => {
                      setEditing(c);
                      setComment(c.text);
                      setReplyTo(null);
                    }}
                  >
                    <Pencil />
                  </button>
                )}
                <button type="button" aria-label="Delete" onClick={() => void deleteComment(c)}>
                  <Trash2 />
                </button>
              </span>
            </p>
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
            <p>Level {incomingInvite.fromHost?.level || 1} · Invited you to join 1 vs 1 Live</p>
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
                <div className="pp-cohost-pair-preview">
                  <div>
                    <img src={cohostSession?.leftHost?.photoURL || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                    <b>{cohostSession?.leftHost?.displayName}</b>
                    <small>LV.{cohostSession?.leftHost?.level || 1}</small>
                  </div>
                  <span className="pp-cohost-pair-vs">1v1</span>
                  <div>
                    <img src={cohostSession?.rightHost?.photoURL || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                    <b>{cohostSession?.rightHost?.displayName}</b>
                    <small>LV.{cohostSession?.rightHost?.level || 1}</small>
                  </div>
                </div>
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
                          <span className="pp-cand-lv">LV.{c.level || 1}</span>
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

      {/* Reply / Edit Context Bar */}
      {(replyTo || editing) && (
        <div className="pp-live-reply-bar">
          <span>{editing ? 'Editing your comment' : `Replying to @${replyTo.name}`}</span>
          <button
            type="button"
            onClick={() => {
              setReplyTo(null);
              setEditing(null);
              setComment('');
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Single Flush-Bottom Transparent Host Bar: Comment Input + Invite (2 Heads) + Boosters (when 1v1) + Mic + Cam + Flip */}
      <div className="solo-host-control-panel pp-live-single-bar">
        <form className="pp-live-composer pp-live-composer-inline" onSubmit={sendComment}>
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={editing ? 'Edit comment…' : replyTo ? `Reply to @${replyTo.name}…` : 'Comment as host…'}
          />
          <button type="submit" disabled={!comment.trim()} aria-label="Send comment">
            <Send />
          </button>
        </form>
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
            onClick={() => void rotateCamera()}
            aria-label="Flip camera"
            title="Flip Camera"
          >
            <Camera size={18} />
          </button>
        </div>
      </div>
    </section>
  );
}
import { useCallback, useEffect, useRef, useState } from 'react';
import type { IAgoraRTCClient, IRemoteVideoTrack } from 'agora-rtc-sdk-ng';
import { createLiveAgoraClient, safeLeaveAgoraClient } from './lib/agoraClient';
import { api, resolveMediaUrl } from './lib/apiClient';
import { auth } from './firebase';
import { useScreenWakeLock } from './lib/wakeLock';
import {
  Clock,
  Coins,
  Gift,
  Heart,
  MicOff,
  Pencil,
  Reply,
  Send,
  Share2,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  Users,
  VideoOff,
  X,
  Zap,
} from 'lucide-react';
import LivePkStage, { type PkMvpItem, type PkSessionData } from './components/LivePkStage';
import LiveMemberSheets, { type LiveViewerPerson } from './components/LiveMemberSheets';

type LiveItem = { id: string; hostName?: string; title?: string; ownerUid?: string; host?: any };
type Props = {
  live: LiveItem;
  onClose: () => void;
  notify: (message: string) => void;
  onVisitProfile?: (user: { uid: string; displayName?: string; photoURL?: string; username?: string }) => void;
  onOpenChat?: () => void;
};
type LiveGiftItem = { id?: string; name: string; coins: number; imageUrl?: string };

const FALLBACK_LIVE_GIFTS: LiveGiftItem[] = [
  { id: 'gift-rose', name: 'Rose', coins: 100 },
  { name: 'Heart', coins: 250 },
  { id: 'gift-butterfly', name: 'Butterfly', coins: 500 },
  { id: 'gift-fireworks', name: 'Fireworks', coins: 600 },
  { name: 'Diamond', coins: 1000 },
  { name: 'Crown', coins: 5000 },
];

const COMBO_OPTIONS = [1, 2, 3, 5, 10, 20] as const;

export default function LiveViewerConnected({ live, onClose, notify, onVisitProfile, onOpenChat }: Props) {
  useScreenWakeLock(true);
  const soloVideoRef = useRef<HTMLDivElement>(null);
  const leftVideoRef = useRef<HTMLDivElement>(null);
  const rightVideoRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const remoteVideoMapRef = useRef<Map<number, IRemoteVideoTrack>>(new Map());
  const activeChannelRef = useRef('');
  const switchingChannelRef = useRef(false);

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
  const [selectedGift, setSelectedGift] = useState<LiveGiftItem | null>(null);
  const [selectedCombo, setSelectedCombo] = useState<(typeof COMBO_OPTIONS)[number]>(1);
  const [giftTargetUid, setGiftTargetUid] = useState<string>(live.ownerUid || '');
  const [giftBusy, setGiftBusy] = useState(false);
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
  const dtFlushTimerRef = useRef<number | null>(null);

  const cohostSessionRef = useRef<PkSessionData | null>(null);
  cohostSessionRef.current = cohostSession;

  const exitTimer = useRef<number | undefined>(undefined);
  const started = useRef(Date.now());
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const isCohost = Boolean(cohostSession && cohostSession.status !== 'ended');
  const firebaseToken = () => auth.currentUser?.getIdToken();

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
    const leftTrack = remoteVideoMapRef.current.get(Number(session.leftAgoraUid));
    const rightTrack = remoteVideoMapRef.current.get(Number(session.rightAgoraUid));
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

  const attachViewerListeners = useCallback((client: IAgoraRTCClient) => {
    client.on('user-published', async (remote, media) => {
      try {
        await client.subscribe(remote, media);
        const rUid = Number(remote.uid);
        if (media === 'video' && remote.videoTrack) {
          remoteVideoMapRef.current.set(rUid, remote.videoTrack as IRemoteVideoTrack);
          setRemoteTick((t) => t + 1);
        }
        if (media === 'audio') remote.audioTrack?.play();
      } catch {
        /* ignore transient subscribe errors */
      }
    });
    client.on('user-unpublished', (remote, media) => {
      if (media === 'video') {
        remoteVideoMapRef.current.delete(Number(remote.uid));
        setRemoteTick((t) => t + 1);
      }
    });
    client.on('user-joined', () => setViewers((v) => v + 1));
    client.on('user-left', (remote) => {
      remoteVideoMapRef.current.delete(Number(remote.uid));
      setRemoteTick((t) => t + 1);
      setViewers((v) => Math.max(0, v - 1));
    });
  }, []);

  const switchViewerChannel = useCallback(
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
        attachViewerListeners(nextClient);
        await nextClient.setClientRole('audience');
        await nextClient.join(rtc.appId, rtc.channel, rtc.token, rtc.uid);
        activeChannelRef.current = rtc.channel;
        setRemoteTick((t) => t + 1);
      } catch {
        // ignore transient reconnect failure
      } finally {
        switchingChannelRef.current = false;
      }
    },
    [attachViewerListeners]
  );

  useEffect(() => {
    const id = window.setTimeout(() => playRemoteVideos(), 60);
    return () => window.clearTimeout(id);
  }, [isCohost, cohostSession?.status, cohostSession?.id, remoteTick, playRemoteVideos]);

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
    if (giftOpen) {
      void refreshLiveGiftWallet();
      if (cohostSession && !giftTargetUid) {
        setGiftTargetUid(host.uid || cohostSession.leftUid);
      }
    }
  }, [giftOpen, cohostSession, host.uid, giftTargetUid]);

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
        await client.join(data.appId, data.channel, data.token, data.uid);
        activeChannelRef.current = data.channel;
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
      if (exitTimer.current) window.clearTimeout(exitTimer.current);
      if (dtFlushTimerRef.current) window.clearTimeout(dtFlushTimerRef.current);
      const activeClient = clientRef.current;
      clientRef.current = null;
      void safeLeaveAgoraClient(activeClient);
    };
  }, [live.id, live.ownerUid, attachViewerListeners, notify]);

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
        setCohostSession(d.cohostSession || null);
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
          setEntry(d.latestEntry);
          window.setTimeout(() => setEntry(null), 4200);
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
    if (!comment.trim() || streamEnded) return;
    try {
      const token = await firebaseToken();
      if (editing) {
        await api.post('/api/live/comment/update', { firebaseToken: token, liveId: live.id, commentId: editing.id, text: comment.trim() });
      } else {
        await api.post('/api/live/comment', {
          firebaseToken: token,
          liveId: live.id,
          text: comment.trim(),
          replyTo: replyTo ? { id: replyTo.id, name: replyTo.name, text: replyTo.text } : null,
        });
      }
      setComment('');
      setEditing(null);
      setReplyTo(null);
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
    if (!session || session.status !== 'pk_active') {
      pendingDoubleTapsRef.current = { left: 0, right: 0 };
      return;
    }
    const leftCount = pendingDoubleTapsRef.current.left;
    const rightCount = pendingDoubleTapsRef.current.right;
    pendingDoubleTapsRef.current = { left: 0, right: 0 };

    const sides: Array<{ side: 'left' | 'right'; count: number }> = [];
    if (leftCount > 0) sides.push({ side: 'left', count: Math.min(5, leftCount) });
    if (rightCount > 0) sides.push({ side: 'right', count: Math.min(5, rightCount) });
    if (sides.length === 0) return;

    try {
      const token = await firebaseToken();
      if (!token) return;
      for (const item of sides) {
        const idempotencyKey = `dt_${item.side}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const r = await api.post('/api/live/pk/double-tap', {
          firebaseToken: token,
          sessionId: session.id,
          side: item.side,
          eventsCount: item.count,
          heartsAdded: item.count,
          idempotencyKey,
        });
        if (r.data?.accepted && typeof r.data?.leftScore === 'number' && typeof r.data?.rightScore === 'number') {
          setCohostSession((prev) =>
            prev
              ? {
                  ...prev,
                  leftScore: r.data.leftScore,
                  rightScore: r.data.rightScore,
                  leftFloatingHearts: r.data.leftFloatingHearts ?? prev.leftFloatingHearts,
                  rightFloatingHearts: r.data.rightFloatingHearts ?? prev.rightFloatingHearts,
                }
              : prev
          );
        }
      }
    } catch {
      // Ignore transient rate-limit or match-ended rejection
    }
  }, []);

  const handlePkSideDoubleTap = useCallback(
    (side: 'left' | 'right') => {
      if (streamEnded) return;
      setHearts((v) => [...v.slice(-18), Date.now() + Math.random()]);
      pendingDoubleTapsRef.current[side] = Math.min(5, pendingDoubleTapsRef.current[side] + 1);
      if (!dtFlushTimerRef.current) {
        dtFlushTimerRef.current = window.setTimeout(() => {
          void flushPkDoubleTaps();
        }, 420);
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

  return (
    <section
      className={`live-experience solo-experience solo-viewer-broadcast pp-live-active ${isCohost ? 'is-cohost-mode' : ''}`}
      onDoubleClick={handleDoubleTap}
    >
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

      {/* Lower-50% Party-Style Joining Entry Banner */}
      {entry && (
        <div className={`party-entry-banner pp-live-entry-lower ${Number(entry.level || 1) > 10 ? 'premium' : 'normal'}`}>
          <span>👋</span>
          <div><b>{entry.name}</b><small>joined the live · LV.{entry.level || 1}</small></div>
          <i>JOINED</i>
        </div>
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
                level: Number(host.level || 1),
                vipLabel: host.vipLabel || host.vipLevel || '',
                isHost: true,
              });
            }}
          >
            <img src={resolveMediaUrl(host.photoURL || '') || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
            <div>
              <b>{host.displayName || host.username || live.hostName || 'Host'} <i>VIP {host.vipLabel || host.vipLevel || '—'}</i></b>
              <small>ID: {host.publicId || host.username || '—'} · Lv.{host.level || 1}</small>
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
        <button className="solo-exit-button" onClick={onClose} aria-label="Close live"><X /></button>
      </header>

      <div className="solo-live-meta">
        <span className="live-pill-red">● {isCohost ? (cohostSession?.status === 'pk_active' ? 'PK LIVE' : '1v1 LIVE') : 'LIVE'}</span>
        <span className="live-hd"><Clock /> {time}</span>
        <button type="button" className="live-viewers live-viewers-btn" onClick={() => setViewersOpen(true)} aria-label="View live viewers">
          <Users /> {viewers}
        </button>
        <span className="pp-heart-total"><Heart fill="currentColor" /> {heartCount.toLocaleString()}</span>
        <button className="solo-rank-button"><Trophy /> Ranking</button>
        <button onClick={() => void share()} aria-label="Share"><Share2 /></button>
      </div>

      {!isCohost && (
        <div className="solo-live-title-chip"><b>{live.title || 'Pardais Party Live'}</b></div>
      )}

      <div className={`pp-live-comments ${isCohost ? 'is-pk-comments' : ''}`}>
        {comments.slice(-6).map((c) => {
          const isOwn = c.uid === currentUid;
          const amMod = Boolean(currentUid && moderatorUids.includes(currentUid));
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
                    isHost: c.uid === String(host.uid || live.ownerUid || ''),
                    isModerator: moderatorUids.includes(c.uid),
                  });
                }}
              >
                {c.name}
              </button>{' '}
              {c.replyTo && <em className="pp-comment-reply-tag">↳ @{c.replyTo.name} </em>}
              <span>{c.text}</span>
              <span className="pp-comment-actions">
                <button type="button" onClick={() => { setReplyTo(c); setEditing(null); }} aria-label="Reply"><Reply /></button>
                {isOwn && (
                  <button type="button" onClick={() => { setEditing(c); setComment(c.text); setReplyTo(null); }} aria-label="Edit"><Pencil /></button>
                )}
                {(isOwn || amMod) && (
                  <button type="button" onClick={() => void deleteComment(c)} aria-label="Delete"><Trash2 /></button>
                )}
              </span>
            </p>
          );
        })}
      </div>

      {giftOpen && (
        <div
          className={`pp-live-gifts-backdrop ${giftClosing ? 'is-closing' : ''}`}
          onClick={closeGiftSheet}
        >
          <div
            className={`pp-live-gifts ${giftClosing ? 'is-closing' : ''}`}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Send a Gift"
          >
            <div className="party-gift-handle" aria-hidden="true" />
            <div className="pp-live-gifts-head">
              <b>{drawerTab === 'boosters' ? 'PK Boosters · 30s 3X Glove' : 'Send a Gift'}</b>
              <div className="pp-live-gifts-head-right">
                <span className="pp-live-gift-bal"><Coins size={13} /> {coinBalance.toLocaleString()} Coins</span>
                <button type="button" className="pp-live-gifts-x" aria-label="Close gifts" onClick={closeGiftSheet}>
                  <X size={16} />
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
                        className={`pp-pk-target-btn is-left ${boosterTargetSide === 'left' ? 'selected' : ''}`}
                        onClick={() => { setBoosterTargetSide('left'); setBoosterConfirming(false); }}
                      >
                        <img src={cohostSession.leftHost?.photoURL || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                        <b>{cohostSession.leftHost?.displayName}</b>
                      </button>
                      <button
                        type="button"
                        className={`pp-pk-target-btn is-right ${boosterTargetSide === 'right' ? 'selected' : ''}`}
                        onClick={() => { setBoosterTargetSide('right'); setBoosterConfirming(false); }}
                      >
                        <img src={cohostSession.rightHost?.photoURL || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                        <b>{cohostSession.rightHost?.displayName}</b>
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
              {/* During 1v1 / PK, let viewer choose which host receives their gift & PK points */}
              {isCohost && cohostSession && (
                <div className="pp-pk-gift-target-bar">
                  <span>Support Host:</span>
                  <button
                    type="button"
                    className={`pp-pk-target-btn is-left ${giftTargetUid === cohostSession.leftUid ? 'selected' : ''}`}
                    onClick={() => setGiftTargetUid(cohostSession.leftUid)}
                  >
                    <img src={cohostSession.leftHost?.photoURL || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                    <b>{cohostSession.leftHost?.displayName}</b>
                  </button>
                  <button
                    type="button"
                    className={`pp-pk-target-btn is-right ${giftTargetUid === cohostSession.rightUid ? 'selected' : ''}`}
                    onClick={() => setGiftTargetUid(cohostSession.rightUid)}
                  >
                    <img src={cohostSession.rightHost?.photoURL || '/resources/pardais-party-app-icon.png'} alt="" referrerPolicy="no-referrer" />
                    <b>{cohostSession.rightHost?.displayName}</b>
                  </button>
                </div>
              )}

              <div className="pp-combo-pills">
                {COMBO_OPTIONS.map((qty) => (
                  <button
                    type="button"
                    key={qty}
                    className={`pp-combo-pill ${selectedCombo === qty ? 'selected' : ''}`}
                    onClick={() => setSelectedCombo(qty)}
                  >
                    x{qty}
                  </button>
                ))}
              </div>
              <div className="pp-live-gifts-grid">
                {giftCatalog.slice(0, 16).map((g) => {
                  const costForCombo = g.coins * selectedCombo;
                  const unaffordable = costForCombo > coinBalance;
                  return (
                    <button
                      type="button"
                      key={g.id || g.name}
                      className={`${selectedGift?.name === g.name ? 'selected' : ''} ${unaffordable ? 'is-unaffordable' : ''}`}
                      onClick={() => setSelectedGift(g)}
                    >
                      {g.imageUrl ? <img src={g.imageUrl} alt={g.name} className="pp-live-gift-img" referrerPolicy="no-referrer" /> : <Gift />}
                      <span>{g.name}</span>
                      <small>{g.coins.toLocaleString()} Coins</small>
                    </button>
                  );
                })}
              </div>
              <div className="pp-live-gift-footer">
                <button type="button" className="pp-live-gift-close" onClick={closeGiftSheet}>Close</button>
                <button
                  type="button"
                  className={`pp-live-gift-send ${!canAffordLiveGift ? 'is-dimmed' : ''}`}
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
                  {giftBusy ? 'Sending…' : selectedGift ? `SEND GIFT${selectedCombo > 1 ? ` ×${selectedCombo}` : ''}` : 'Select a Gift'}
                </button>
              </div>
            </>
          )}
          </div>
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

      {/* Single Flush-Bottom Transparent Viewer Bar (Matches Mockup Screen 4) */}
      <div className="solo-viewer-control-panel pp-live-single-bar">
        <form className="pp-live-composer pp-live-composer-inline" onSubmit={sendComment}>
          <input
            disabled={streamEnded}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={editing ? 'Edit comment…' : replyTo ? 'Reply to ' + replyTo.name + '…' : 'Say something…'}
          />
          <button type="submit" disabled={!comment.trim() || streamEnded} aria-label="Send comment">
            <Send />
          </button>
        </form>
        <div className="pp-live-inline-tools">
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
            onClick={() => setGiftOpen((v) => !v)}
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
      </div>
    </section>
  );
}

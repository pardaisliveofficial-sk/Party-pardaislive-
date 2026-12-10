import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  X,
  Video,
  Play,
  UserRound,
  Heart,
  Bookmark,
  Download,
  Gift,
  Crown,
  Plus,
  Check,
  Music2,
  Search,
  ArrowLeft,
  Link2,
  Send,
  Share2,
  ChevronUp,
  ChevronDown,
  Volume2,
  VolumeX,
  Flag,
} from 'lucide-react';
import { api } from './lib/apiClient';
import { auth } from './firebase';
import { useKeyboardOffset } from './lib/useKeyboardOffset';

type Reel = {
  id: string;
  videoUrl: string;
  soundUrl?: string;
  caption?: string;
  hashtags?: string[];
  sound?: string;
  ownerName?: string;
  ownerUid?: string;
  ownerUsername?: string;
  ownerPhoto?: string;
  ownerVip?: string;
  likesCount?: number;
  commentsCount?: number;
  createdAt?: string;
};

type ReelComment = {
  id: string;
  uid?: string;
  name?: string;
  text: string;
  replyTo?: string;
  mentions?: string[];
  createdAt?: string;
};

type FeedTab = 'community' | 'following' | 'for-you';

function formatCount(value?: number): string {
  const n = Math.max(0, Number(value || 0));
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

/** Authentic TikTok-style solid comment bubble icon with three dots */
function TikTokCommentIcon() {
  return (
    <svg viewBox="0 0 24 24" width="31" height="31" aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 3C6.48 3 2 6.92 2 11.75c0 2.58 1.29 4.9 3.35 6.5-.19 1.15-.74 2.28-1.45 3.12-.19.22-.03.57.26.55 1.87-.14 3.63-.77 4.92-1.57.93.26 1.91.4 2.92.4 5.52 0 10-3.92 10-8.75S17.52 3 12 3z"
      />
      <circle cx="8.2" cy="11.8" r="1.35" fill="#111" />
      <circle cx="12" cy="11.8" r="1.35" fill="#111" />
      <circle cx="15.8" cy="11.8" r="1.35" fill="#111" />
    </svg>
  );
}

/** Authentic TikTok-style solid curved share arrow icon */
function TikTokShareIcon() {
  return (
    <svg viewBox="0 0 24 24" width="31" height="31" aria-hidden="true">
      <path
        fill="currentColor"
        d="M13.5 5.2v4.12c-5.95.44-9.85 3.74-11.2 9.48 2.4-2.85 5.75-4.24 11.2-4.24v4.24l8.2-6.8-8.2-6.8z"
      />
    </svg>
  );
}

export default function ReelsScreen({
  notify,
  onBack,
  onVisitProfile,
  onOpenGlobalSearch,
  initialReelId,
  onConsumedInitialReel,
}: {
  notify: (message: string) => void;
  onBack: () => void;
  onVisitProfile?: (profile: any) => void;
  onOpenGlobalSearch?: () => void;
  initialReelId?: string | null;
  onConsumedInitialReel?: () => void;
}) {
  const [reels, setReels] = useState<Reel[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [feedError, setFeedError] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState('');
  const [caption, setCaption] = useState('');
  const [hashtags, setHashtags] = useState('');
  const [privacy, setPrivacy] = useState<'Public' | 'Private'>('Public');
  const [uploadState, setUploadState] = useState<
    'idle' | 'preparing' | 'uploading' | 'publishing' | 'success' | 'error'
  >('idle');
  const [uploadError, setUploadError] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [pausedIds, setPausedIds] = useState<string[]>([]);
  const [feedMode, setFeedMode] = useState<FeedTab>('for-you');
  const [activeReelIndex, setActiveReelIndex] = useState(0);
  const [profileReel, setProfileReel] = useState<Reel | null>(null);
  const [creatorProfile, setCreatorProfile] = useState<any>(null);
  const [soundReel, setSoundReel] = useState<Reel | null>(null);
  const [shareSheetReel, setShareSheetReel] = useState<Reel | null>(null);
  const [selectedSound, setSelectedSound] = useState<{
    name: string;
    sourceReelId: string;
  } | null>(null);
  const [heartBurst, setHeartBurst] = useState<string | null>(null);
  const [likePopId, setLikePopId] = useState<string | null>(null);
  const [expandedCaptions, setExpandedCaptions] = useState<Record<string, boolean>>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [videoProgress, setVideoProgress] = useState<Record<string, number>>({});
  const [mutedAll, setMutedAll] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const lastTap = useRef<{ id: string; at: number }>({ id: '', at: 0 });
  const singleTapTimer = useRef<number | null>(null);

  const [followingUids, setFollowingUids] = useState<string[]>([]);
  const [, setAudioUnlocked] = useState(false);
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [following, setFollowing] = useState<Record<string, boolean>>({});
  const [commentReel, setCommentReel] = useState<Reel | null>(null);
  const [comments, setComments] = useState<ReelComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [replyTo, setReplyTo] = useState<ReelComment | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(false);

  const reelCommentInputRef = useRef<HTMLInputElement>(null);
  const reelCommentBlurRef = useRef<number | null>(null);
  const [reelCommentFocused, setReelCommentFocused] = useState(false);
  const { keyboardOffset: reelKbOffset } = useKeyboardOffset(Boolean(commentReel));

  const loadFeed = async (mode: FeedTab = feedMode) => {
    setLoadingFeed(true);
    setFeedError('');
    try {
      let loadedList: Reel[] = [];
      if (mode === 'following') {
        if (!auth.currentUser) {
          throw new Error('Sign in to see videos from creators you follow.');
        }
        const firebaseToken = await auth.currentUser.getIdToken();
        const response = await api.post('/api/reels/following-feed', { firebaseToken });
        loadedList = Array.isArray(response.data?.reels) ? response.data.reels : [];
        setFollowingUids(
          Array.isArray(response.data?.followedUids) ? response.data.followedUids : [],
        );
      } else {
        const response = await api.get('/api/reels/feed');
        const list: Reel[] = Array.isArray(response.data?.reels) ? response.data.reels : [];
        if (mode === 'community') {
          list.sort(
            (a, b) =>
              Number(b.likesCount || 0) +
              Number(b.commentsCount || 0) * 2 -
              (Number(a.likesCount || 0) + Number(a.commentsCount || 0) * 2),
          );
        }
        loadedList = list;
      }

      // If opened via a deep link (?reel=...) or Profile video tap, ensure that exact reel appears first
      if (initialReelId && mode === 'for-you') {
        const existingIdx = loadedList.findIndex((r) => r.id === initialReelId);
        if (existingIdx > 0) {
          const [picked] = loadedList.splice(existingIdx, 1);
          loadedList.unshift(picked);
        } else if (existingIdx === -1) {
          try {
            const single = await api.get(`/api/reels/item/${encodeURIComponent(initialReelId)}`);
            if (single.data?.reel?.id) {
              loadedList = [single.data.reel, ...loadedList];
            }
          } catch {
            // Keep default feed if linked reel is private/deleted
          }
        }
        onConsumedInitialReel?.();
      }

      setReels(loadedList);
      setActiveReelIndex(0);
      setPausedIds([]);
      if (feedRef.current) feedRef.current.scrollTo({ top: 0 });

      // Hydrate user's real liked / saved / following state for loaded reels
      if (auth.currentUser && loadedList.length > 0) {
        void auth.currentUser
          .getIdToken()
          .then((firebaseToken) =>
            api.post('/api/reels/state', {
              firebaseToken,
              reelIds: loadedList.slice(0, 40).map((r) => r.id),
            }),
          )
          .then((st) => {
            const likedIds: string[] = Array.isArray(st.data?.likedIds) ? st.data.likedIds : [];
            const savedIds: string[] = Array.isArray(st.data?.savedIds) ? st.data.savedIds : [];
            const followed: string[] = Array.isArray(st.data?.followedUids) ? st.data.followedUids : [];
            if (likedIds.length) {
              setLiked((prev) => {
                const next = { ...prev };
                likedIds.forEach((id) => { next[id] = true; });
                return next;
              });
            }
            if (savedIds.length) {
              setSaved((prev) => {
                const next = { ...prev };
                savedIds.forEach((id) => { next[id] = true; });
                return next;
              });
            }
            if (followed.length) {
              setFollowingUids(followed);
            }
          })
          .catch(() => undefined);
      }
    } catch (e) {
      setFeedError(e instanceof Error ? e.message : 'Could not load reels.');
    } finally {
      setLoadingFeed(false);
    }
  };

  useEffect(() => {
    void loadFeed('for-you');
    return () => {
      if (singleTapTimer.current) window.clearTimeout(singleTapTimer.current);
    };
  }, [initialReelId]);

  useEffect(() => {
    const onPullRefresh = () => {
      void loadFeed(feedMode);
    };
    window.addEventListener('pardais:pull-refresh', onPullRefresh);
    return () => window.removeEventListener('pardais:pull-refresh', onPullRefresh);
  }, [feedMode]);

  const visibleReels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return reels;
    return reels.filter((r) => {
      const hay = [
        r.caption || '',
        r.ownerName || '',
        r.ownerUsername || '',
        r.sound || '',
        ...(r.hashtags || []).map((t) => `#${t}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [reels, searchQuery]);

  useEffect(() => {
    const root = feedRef.current;
    if (!root) return;
    const videos = Array.from(root.querySelectorAll('video[data-reel-index]'));
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          const video = entry.target as HTMLVideoElement;
          const index = Number(video.dataset.reelIndex || 0);
          const item = visibleReels[index];
          const audio = root.querySelector(
            `audio[data-reel-index="${index}"]`,
          ) as HTMLAudioElement | null;
          if (entry.isIntersecting && entry.intersectionRatio >= 0.7) {
            setActiveReelIndex(index);
            setPausedIds((prev) => (item ? prev.filter((x) => x !== item.id) : prev));
            root.querySelectorAll('audio').forEach((track) => {
              if (track !== audio) track.pause();
            });
            video.muted = mutedAll || Boolean(item?.soundUrl);
            if (item?.soundUrl && audio) {
              audio.muted = mutedAll;
              audio.currentTime = 0;
              void audio
                .play()
                .then(() => setAudioUnlocked(true))
                .catch(() => setAudioUnlocked(false));
            }
            void video
              .play()
              .then(() => setAudioUnlocked(true))
              .catch(() => setAudioUnlocked(false));
          } else {
            video.pause();
            audio?.pause();
          }
        }),
      { root, threshold: [0, 0.7, 1] },
    );
    videos.forEach((video) => observer.observe(video));
    return () => observer.disconnect();
  }, [visibleReels, mutedAll]);

  useEffect(() => {
    const startAudio = () => {
      setAudioUnlocked(true);
      const root = feedRef.current;
      const current = root?.querySelector(
        `video[data-reel-index="${activeReelIndex}"]`,
      ) as HTMLVideoElement | null;
      if (current) {
        const item = visibleReels[activeReelIndex];
        current.muted = mutedAll || Boolean(item?.soundUrl);
        if (!pausedIds.includes(item?.id || '')) {
          void current.play().catch(() => undefined);
          const track = root?.querySelector(
            `audio[data-reel-index="${activeReelIndex}"]`,
          ) as HTMLAudioElement | null;
          if (item?.soundUrl && track) {
            track.muted = mutedAll;
            void track.play().catch(() => undefined);
          }
        }
      }
    };
    window.addEventListener('pointerdown', startAudio, { once: true });
    window.addEventListener('touchstart', startAudio, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', startAudio);
      window.removeEventListener('touchstart', startAudio);
    };
  }, [activeReelIndex, visibleReels, mutedAll, pausedIds]);

  useEffect(() => {
    const root = feedRef.current;
    if (!root || !visibleReels.length) return;
    // Network-aware tiered preloading for next 5-6 videos:
    // +1..+2 buffer video data (`auto`) for zero-lag swipe; +3..+6 warm headers/keyframes (`metadata`)
    // without saturating 3G/4G bandwidth or stalling the active video.
    const conn = (navigator as any)?.connection;
    const isConstrainedNetwork = Boolean(
      conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '3g',
    );
    const autoCount = isConstrainedNetwork ? 1 : 2;
    const totalPreloadCount = isConstrainedNetwork ? 4 : 6;

    const preloaders: HTMLVideoElement[] = [];
    for (
      let i = activeReelIndex + 1;
      i <= Math.min(activeReelIndex + totalPreloadCount, visibleReels.length - 1);
      i++
    ) {
      const item = visibleReels[i];
      if (!item?.videoUrl) continue;
      const offset = i - activeReelIndex;
      const video = document.createElement('video');
      video.preload = offset <= autoCount ? 'auto' : 'metadata';
      video.muted = true;
      video.playsInline = true;
      video.src = item.videoUrl;
      video.setAttribute('aria-hidden', 'true');
      video.style.position = 'absolute';
      video.style.width = '1px';
      video.style.height = '1px';
      video.style.opacity = '0';
      video.style.pointerEvents = 'none';
      root.appendChild(video);
      video.load();
      preloaders.push(video);
    }
    return () =>
      preloaders.forEach((video) => {
        video.pause();
        video.removeAttribute('src');
        video.load();
        video.remove();
      });
  }, [visibleReels, activeReelIndex]);

  const toggleMuteAll = () => {
    const next = !mutedAll;
    setMutedAll(next);
    const root = feedRef.current;
    if (!root) return;
    const item = visibleReels[activeReelIndex];
    const current = root.querySelector(
      `video[data-reel-index="${activeReelIndex}"]`,
    ) as HTMLVideoElement | null;
    const track = root.querySelector(
      `audio[data-reel-index="${activeReelIndex}"]`,
    ) as HTMLAudioElement | null;
    if (current) current.muted = next || Boolean(item?.soundUrl);
    if (track) track.muted = next;
  };

  const scrollByIndex = (delta: number) => {
    const root = feedRef.current;
    if (!root) return;
    const nextIndex = Math.max(0, Math.min(visibleReels.length - 1, activeReelIndex + delta));
    const target = root.querySelector(`[data-slide-index="${nextIndex}"]`) as HTMLElement | null;
    if (target) target.scrollIntoView({ behavior: 'smooth' });
  };

  const selectFile = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setUploadError('Please choose a video file.');
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      setUploadError('Video must be 100 MB or smaller.');
      return;
    }
    setVideoFile(file);
    if (videoPreview) URL.revokeObjectURL(videoPreview);
    setVideoPreview(URL.createObjectURL(file));
    setUploadError('');
    setUploadState('idle');
  };

  const closeUpload = () => {
    if (['preparing', 'uploading', 'publishing'].includes(uploadState)) return;
    setUploadOpen(false);
  };

  const submitUpload = async () => {
    if (!videoFile) {
      setUploadError('Choose a video before uploading.');
      return;
    }
    if (!auth.currentUser) {
      setUploadError('Please sign in again to upload a reel.');
      return;
    }
    const contentType = ['video/mp4', 'video/webm', 'video/quicktime'].includes(videoFile.type)
      ? videoFile.type
      : '';
    if (!contentType) {
      setUploadError('Use an MP4, WebM or MOV video.');
      return;
    }
    setUploadError('');
    try {
      setUploadState('preparing');
      const firebaseToken = await auth.currentUser.getIdToken();
      const prepared = await api.post('/api/reels/upload-url', {
        firebaseToken,
        contentType,
        size: videoFile.size,
      });
      const { uploadUrl, key, publicUrl } = prepared.data;
      if (!uploadUrl || !key || !publicUrl) {
        throw new Error('The storage service returned an incomplete upload response.');
      }
      setUploadState('uploading');
      setUploadProgress(0);
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/reels/upload-proxy', true);
        xhr.setRequestHeader('Authorization', `Bearer ${firebaseToken}`);
        xhr.setRequestHeader('Content-Type', contentType);
        xhr.setRequestHeader('X-Reel-Key', key);
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            setUploadProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            setUploadProgress(100);
            resolve();
          } else {
            let errMsg = `Video upload failed (${xhr.status})`;
            try {
              const parsed = JSON.parse(xhr.responseText || '{}');
              if (parsed?.error) errMsg = String(parsed.error);
            } catch {
              if (xhr.responseText) errMsg = xhr.responseText.slice(0, 180);
            }
            reject(new Error(errMsg));
          }
        };
        xhr.onerror = () =>
          reject(new Error('Network interrupted while uploading video. Please check your internet connection and retry.'));
        xhr.ontimeout = () =>
          reject(new Error('Video upload timed out. Please try again on a stable connection.'));
        xhr.timeout = 240000;
        xhr.send(videoFile);
      });
      setUploadState('publishing');
      await api.post('/api/reels/publish', {
        firebaseToken,
        key,
        publicUrl,
        caption,
        hashtags: hashtags
          .split(/[ ,#]+/)
          .filter(Boolean)
          .slice(0, 12),
        privacy,
        sound: selectedSound?.name || '',
        soundSourceReelId: selectedSound?.sourceReelId || '',
      });
      setUploadState('success');
      notify('Reel uploaded and published successfully.');
      await loadFeed();
      setVideoFile(null);
      if (videoPreview) URL.revokeObjectURL(videoPreview);
      setVideoPreview('');
      setCaption('');
      setHashtags('');
      setSelectedSound(null);
      setUploadOpen(false);
      setUploadState('idle');
    } catch (e) {
      setUploadError(
        e instanceof Error ? e.message : 'Reel upload failed. Please try again.',
      );
      setUploadState('error');
    }
  };

  const tokenBody = async () => {
    if (!auth.currentUser) throw new Error('Please sign in to use this feature.');
    return { firebaseToken: await auth.currentUser.getIdToken() };
  };

  const toggleLike = async (reel: Reel) => {
    try {
      const response = await api.post('/api/reels/like', {
        ...(await tokenBody()),
        reelId: reel.id,
      });
      setLiked((v) => ({ ...v, [reel.id]: response.data.liked }));
      if (response.data.liked) {
        setLikePopId(reel.id);
        window.setTimeout(() => setLikePopId((cur) => (cur === reel.id ? null : cur)), 380);
      }
      setReels((v) =>
        v.map((item) =>
          item.id === reel.id ? { ...item, likesCount: response.data.likesCount } : item,
        ),
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not like reel.');
    }
  };

  const toggleSave = async (reel: Reel) => {
    try {
      const response = await api.post('/api/reels/save', {
        ...(await tokenBody()),
        reelId: reel.id,
      });
      setSaved((v) => ({ ...v, [reel.id]: response.data.saved }));
      notify(response.data.saved ? 'Saved to favorites.' : 'Removed from favorites.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save reel.');
    }
  };

  const isCreatorFollowed = (ownerUid?: string) => {
    if (!ownerUid) return false;
    if (typeof following[ownerUid] === 'boolean') return following[ownerUid];
    return followingUids.includes(ownerUid);
  };

  const toggleFollow = async (reel: Reel) => {
    try {
      const response = await api.post('/api/reels/follow', {
        ...(await tokenBody()),
        ownerUid: reel.ownerUid,
      });
      const next = Boolean(response.data.following);
      setFollowing((v) => ({ ...v, [reel.ownerUid || '']: next }));
      setFollowingUids((prev) =>
        next
          ? prev.includes(reel.ownerUid || '')
            ? prev
            : [...prev, reel.ownerUid || '']
          : prev.filter((id) => id !== reel.ownerUid),
      );
      notify(next ? 'Following creator.' : 'Unfollowed creator.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not follow creator.');
    }
  };

  const togglePause = (id: string, video: HTMLVideoElement, index: number) => {
    const audio = feedRef.current?.querySelector(
      `audio[data-reel-index="${index}"]`,
    ) as HTMLAudioElement | null;
    if (video.paused) {
      void video.play().catch(() => undefined);
      if (audio) void audio.play().catch(() => undefined);
      setPausedIds((v) => v.filter((x) => x !== id));
    } else {
      video.pause();
      audio?.pause();
      setPausedIds((v) => (v.includes(id) ? v : [...v, id]));
    }
  };

  const handleVideoSurfaceClick = (reel: Reel, video: HTMLVideoElement, index: number) => {
    const now = Date.now();
    if (lastTap.current.id === reel.id && now - lastTap.current.at < 280) {
      if (singleTapTimer.current) {
        window.clearTimeout(singleTapTimer.current);
        singleTapTimer.current = null;
      }
      if (!liked[reel.id]) void toggleLike(reel);
      setHeartBurst(reel.id);
      window.setTimeout(
        () => setHeartBurst((current) => (current === reel.id ? null : current)),
        800,
      );
      lastTap.current = { id: '', at: 0 };
    } else {
      lastTap.current = { id: reel.id, at: now };
      if (singleTapTimer.current) window.clearTimeout(singleTapTimer.current);
      singleTapTimer.current = window.setTimeout(() => {
        togglePause(reel.id, video, index);
        singleTapTimer.current = null;
      }, 240);
    }
  };

  const openCreatorProfile = async (reel: Reel) => {
    setProfileReel(reel);
    setCreatorProfile(null);
    try {
      if (!auth.currentUser || !reel.ownerUid) return;
      const firebaseToken = await auth.currentUser.getIdToken();
      const response = await api.post('/api/reels/user-profile', {
        firebaseToken,
        uid: reel.ownerUid,
      });
      setCreatorProfile(response.data);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not load creator profile.');
    }
  };

  const openComments = async (reel: Reel) => {
    setCommentReel(reel);
    setCommentsLoading(true);
    try {
      const response = await api.get('/api/reels/comments/' + reel.id);
      setComments(response.data?.comments || []);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not load comments.');
    } finally {
      setCommentsLoading(false);
    }
  };

  const postComment = async () => {
    if (!commentReel || !commentText.trim()) return;
    const textToPost = commentText.trim();
    const activeReplyId = replyTo?.id || '';
    if (reelCommentBlurRef.current) window.clearTimeout(reelCommentBlurRef.current);
    reelCommentInputRef.current?.blur();
    setReelCommentFocused(false);
    setCommentText('');
    setReplyTo(null);
    try {
      const mentions = Array.from(textToPost.matchAll(/@([a-zA-Z0-9_.]+)/g))
        .map((m) => m[1])
        .slice(0, 10);
      await api.post('/api/reels/comment', {
        ...(await tokenBody()),
        reelId: commentReel.id,
        text: textToPost,
        replyTo: activeReplyId,
        mentions,
      });
      await openComments(commentReel);
      setReels((v) =>
        v.map((item) =>
          item.id === commentReel.id
            ? { ...item, commentsCount: Number(item.commentsCount || 0) + 1 }
            : item,
        ),
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not post comment.');
    }
  };

  const downloadVideo = (reel: Reel) => {
    const link = document.createElement('a');
    link.href = reel.videoUrl;
    link.download = 'pardais-reel-' + reel.id + '.mp4';
    link.target = '_blank';
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const getReelShareUrl = (reel: Reel) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://pardaisparty.soulverseapps.com';
    return `${origin}/?reel=${encodeURIComponent(reel.id)}`;
  };

  const shareReelNative = async (reel: Reel) => {
    const shareUrl = getReelShareUrl(reel);
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Pardais Party Reel',
          text: reel.caption || 'Watch this reel on Pardais Party',
          url: shareUrl,
        });
      } else {
        await navigator.clipboard.writeText(shareUrl);
        notify('Reel link copied.');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') notify('Could not share this reel right now.');
    }
  };

  const copyReelLink = async (reel: Reel) => {
    try {
      await navigator.clipboard.writeText(getReelShareUrl(reel));
      notify('Reel link copied to clipboard.');
    } catch {
      notify('Could not copy link in this browser.');
    }
  };

  const reportReel = async (reel: Reel) => {
    try {
      const token = await tokenBody();
      await api.post('/api/reels/report', {
        ...token,
        reelId: reel.id,
        reason: 'Reported from Reels feed',
      });
      notify('Thank you — this video has been reported to Pardais Party moderation.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not report this video.');
    }
  };

  const uploading = ['preparing', 'uploading', 'publishing'].includes(uploadState);
  const statusText =
    uploadState === 'preparing'
      ? 'Preparing secure upload…'
      : uploadState === 'uploading'
        ? `Uploading video… ${uploadProgress}%`
        : uploadState === 'publishing'
          ? 'Publishing reel…'
          : uploadState === 'success'
            ? 'Published successfully'
            : '';

  return (
    <section className="tt-reels-root" aria-label="Reels video feed">
      <div className="tt-stage">
        {/* Floating TikTok Top Navigation Bar */}
        <header className="tt-topbar">
          {searchOpen ? (
            <div className="tt-search-bar">
              <Search size={18} aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search creators, captions, #tags…"
                autoFocus
                aria-label="Search reels"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="tt-search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  <X size={16} />
                </button>
              )}
              <button
                type="button"
                className="tt-search-cancel"
                onClick={() => {
                  setSearchOpen(false);
                  setSearchQuery('');
                }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="tt-top-icon-btn tt-exit-btn"
                onClick={onBack}
                aria-label="Exit Reels"
                title="Exit"
              >
                <ArrowLeft size={22} strokeWidth={2.3} />
              </button>

              <nav className="tt-top-tabs" aria-label="Reels feeds">
                <button
                  type="button"
                  className={`tt-top-tab ${feedMode === 'community' ? 'is-active' : ''}`}
                  onClick={() => {
                    setFeedMode('community');
                    void loadFeed('community');
                  }}
                >
                  <span>Community</span>
                  {feedMode === 'community' && <i className="tt-tab-indicator" />}
                </button>
                <button
                  type="button"
                  className={`tt-top-tab ${feedMode === 'following' ? 'is-active' : ''}`}
                  onClick={() => {
                    setFeedMode('following');
                    void loadFeed('following');
                  }}
                >
                  <span>Following</span>
                  {feedMode === 'following' && <i className="tt-tab-indicator" />}
                </button>
                <button
                  type="button"
                  className={`tt-top-tab ${feedMode === 'for-you' ? 'is-active' : ''}`}
                  onClick={() => {
                    setFeedMode('for-you');
                    void loadFeed('for-you');
                  }}
                >
                  <span>For You</span>
                  {feedMode === 'for-you' && <i className="tt-tab-indicator" />}
                </button>
              </nav>

              <div className="tt-top-right-actions">
                <button
                  type="button"
                  className="tt-top-upload-btn"
                  onClick={() => setUploadOpen(true)}
                  aria-label="Upload video"
                  title="Upload video"
                >
                  <span className="tt-create-pill tt-create-pill-sm">
                    <Plus size={16} strokeWidth={3.1} />
                  </span>
                </button>
                <button
                  type="button"
                  className="tt-top-icon-btn"
                  onClick={() => (onOpenGlobalSearch ? onOpenGlobalSearch() : setSearchOpen(true))}
                  aria-label="Global Search"
                  title="Search members"
                >
                  <Search size={21} strokeWidth={2.2} />
                </button>
              </div>
            </>
          )}
        </header>

        {feedError && (
          <div className="tt-feed-error" role="alert">
            <span>{feedError}</span>
            <button type="button" onClick={() => void loadFeed()}>
              Retry
            </button>
          </div>
        )}

        {/* Main Vertical Snap Video Viewport */}
        <div className="tt-viewport">
          {loadingFeed ? (
            <div className="tt-state-panel">
              <div className="tt-spinner" aria-hidden="true" />
              <span>Loading feed…</span>
            </div>
          ) : visibleReels.length > 0 ? (
            <div className="tt-snap-feed" ref={feedRef}>
              {visibleReels.map((reel, index) => {
                const isPaused = pausedIds.includes(reel.id);
                const isActive = index === activeReelIndex;
                const isLiked = Boolean(liked[reel.id]);
                const isSaved = Boolean(saved[reel.id]);
                const isFollowed = isCreatorFollowed(reel.ownerUid);
                const isOwnReel = Boolean(reel.ownerUid && reel.ownerUid === auth.currentUser?.uid);
                const soundTitle =
                  reel.sound || `Original sound - ${reel.ownerName || 'Pardais Creator'}`;
                const captionExpanded = Boolean(expandedCaptions[reel.id]);

                return (
                  <article
                    className="tt-slide"
                    key={reel.id}
                    data-slide-index={index}
                  >
                    {reel.soundUrl && (
                      <audio
                        data-reel-index={index}
                        src={reel.soundUrl}
                        preload="none"
                        loop
                      />
                    )}
                    <video
                      className="tt-video"
                      src={reel.videoUrl}
                      data-reel-index={index}
                      autoPlay
                      loop
                      muted={mutedAll || Boolean(reel.soundUrl)}
                      playsInline
                      preload={Math.abs(index - activeReelIndex) <= 1 ? 'auto' : 'metadata'}
                      onClick={(e) => handleVideoSurfaceClick(reel, e.currentTarget, index)}
                      onTimeUpdate={(e) => {
                        const v = e.currentTarget;
                        if (v.duration > 0) {
                          const pct = Math.min(100, (v.currentTime / v.duration) * 100);
                          setVideoProgress((prev) =>
                            Math.abs((prev[reel.id] || 0) - pct) >= 0.8
                              ? { ...prev, [reel.id]: pct }
                              : prev,
                          );
                        }
                      }}
                      onLoadedData={(e) => {
                        const video = e.currentTarget;
                        const idx = Number(video.dataset.reelIndex || 0);
                        video.muted = mutedAll || Boolean(visibleReels[idx]?.soundUrl);
                        if (idx === activeReelIndex) {
                          const track = feedRef.current?.querySelector(
                            `audio[data-reel-index="${idx}"]`,
                          ) as HTMLAudioElement | null;
                          if (visibleReels[idx]?.soundUrl && track) {
                            track.muted = mutedAll;
                            void track.play().catch(() => undefined);
                          }
                          void video
                            .play()
                            .then(() => setAudioUnlocked(true))
                            .catch(() => setAudioUnlocked(false));
                        }
                      }}
                      onCanPlay={(e) => {
                        const video = e.currentTarget;
                        const idx = Number(video.dataset.reelIndex || 0);
                        video.muted = mutedAll || Boolean(visibleReels[idx]?.soundUrl);
                        if (idx === activeReelIndex && !pausedIds.includes(reel.id)) {
                          const track = feedRef.current?.querySelector(
                            `audio[data-reel-index="${idx}"]`,
                          ) as HTMLAudioElement | null;
                          if (visibleReels[idx]?.soundUrl && track) {
                            track.muted = mutedAll;
                            void track.play().catch(() => undefined);
                          }
                          void video
                            .play()
                            .then(() => setAudioUnlocked(true))
                            .catch(() => setAudioUnlocked(false));
                        }
                      }}
                      onError={(e) => {
                        const mediaError = e.currentTarget.error;
                        const reason =
                          mediaError?.code === 2
                            ? 'Network error while loading the video.'
                            : mediaError?.code === 3
                              ? 'The video file could not be decoded. Upload an MP4 encoded with H.264 video and AAC audio.'
                              : mediaError?.code === 4
                                ? 'This video format or storage URL is not supported.'
                                : 'The video could not be loaded from storage.';
                        setFeedError(reason);
                      }}
                    />

                    {/* Subtle top & bottom readability scrims */}
                    <div className="tt-scrim-top" aria-hidden="true" />
                    <div className="tt-scrim-bottom" aria-hidden="true" />

                    {/* Pause Play Button Overlay */}
                    {isPaused && (
                      <button
                        type="button"
                        className="tt-play-indicator"
                        aria-label="Resume video"
                        onClick={(e) => {
                          e.stopPropagation();
                          const v = e.currentTarget.parentElement?.querySelector(
                            'video',
                          ) as HTMLVideoElement | null;
                          if (v) togglePause(reel.id, v, index);
                        }}
                      >
                        <Play size={44} fill="currentColor" strokeWidth={0} />
                      </button>
                    )}

                    {/* Double-tap Crimson Heart Burst */}
                    {heartBurst === reel.id && (
                      <div className="tt-heart-burst" aria-hidden="true">
                        <Heart size={96} fill="currentColor" strokeWidth={0} />
                      </div>
                    )}

                    {/* Right-Side TikTok Action Rail */}
                    <aside className="tt-rail" aria-label="Video actions">
                      {/* Creator Avatar + Overlapping Pink '+' Follow Button */}
                      <div className="tt-avatar-wrap">
                        <button
                          type="button"
                          className="tt-avatar-btn"
                          aria-label={`Visit ${reel.ownerName || 'creator'} profile`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void openCreatorProfile(reel);
                          }}
                        >
                          {reel.ownerPhoto ? (
                            <img
                              src={reel.ownerPhoto}
                              alt={reel.ownerName || 'Creator'}
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <UserRound size={24} />
                          )}
                        </button>
                        {reel.ownerUid && !isOwnReel && (
                          <button
                            type="button"
                            className={`tt-follow-badge ${isFollowed ? 'is-followed' : ''}`}
                            aria-label={isFollowed ? 'Following creator' : 'Follow creator'}
                            onClick={(e) => {
                              e.stopPropagation();
                              void toggleFollow(reel);
                            }}
                          >
                            {isFollowed ? (
                              <Check size={12} strokeWidth={3.2} />
                            ) : (
                              <Plus size={13} strokeWidth={3.2} />
                            )}
                          </button>
                        )}
                      </div>

                      {/* Like Button */}
                      <button
                        type="button"
                        className={`tt-rail-btn ${isLiked ? 'is-liked' : ''} ${likePopId === reel.id ? 'is-pop' : ''}`}
                        aria-label="Like reel"
                        aria-pressed={isLiked}
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleLike(reel);
                        }}
                      >
                        <Heart size={32} fill="currentColor" strokeWidth={0} />
                        <span>{formatCount(reel.likesCount)}</span>
                      </button>

                      {/* Comment Button */}
                      <button
                        type="button"
                        className="tt-rail-btn"
                        aria-label="Comments"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openComments(reel);
                        }}
                      >
                        <TikTokCommentIcon />
                        <span>{formatCount(reel.commentsCount)}</span>
                      </button>

                      {/* Save / Bookmark Button */}
                      <button
                        type="button"
                        className={`tt-rail-btn ${isSaved ? 'is-saved' : ''}`}
                        aria-label={isSaved ? 'Remove bookmark' : 'Bookmark reel'}
                        aria-pressed={isSaved}
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleSave(reel);
                        }}
                      >
                        <Bookmark size={30} fill="currentColor" strokeWidth={0} />
                        <span>{isSaved ? 'Saved' : 'Save'}</span>
                      </button>

                      {/* Share Button (Opens TikTok Share Sheet with Copy, Download, Gift) */}
                      <button
                        type="button"
                        className="tt-rail-btn"
                        aria-label="Share reel"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShareSheetReel(reel);
                        }}
                      >
                        <TikTokShareIcon />
                        <span>Share</span>
                      </button>

                      {/* Spinning Vinyl Sound Disc */}
                      <button
                        type="button"
                        className={`tt-vinyl-btn ${isActive && !isPaused ? 'is-spinning' : ''}`}
                        aria-label={`Sound: ${soundTitle}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSoundReel(reel);
                        }}
                      >
                        <span className="tt-vinyl-disc">
                          <span className="tt-vinyl-core">
                            {reel.ownerPhoto ? (
                              <img
                                src={reel.ownerPhoto}
                                alt=""
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <Music2 size={14} />
                            )}
                          </span>
                        </span>
                      </button>
                    </aside>

                    {/* Bottom-Left Creator Name, Caption, Hashtags & Sound */}
                    <div className="tt-meta">
                      <button
                        type="button"
                        className="tt-author-row"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openCreatorProfile(reel);
                        }}
                      >
                        <span className="tt-author-name">
                          {reel.ownerName || reel.ownerUsername || 'Pardais Creator'}
                        </span>
                        {reel.ownerVip && (
                          <span className="tt-vip-tag">
                            <Crown size={12} /> {reel.ownerVip}
                          </span>
                        )}
                      </button>

                      {reel.caption && (
                        <p
                          className={`tt-caption-text ${captionExpanded ? 'is-expanded' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedCaptions((prev) => ({
                              ...prev,
                              [reel.id]: !prev[reel.id],
                            }));
                          }}
                        >
                          {reel.caption}
                        </p>
                      )}

                      {(reel.hashtags || []).length > 0 && (
                        <div className="tt-hashtags">
                          {(reel.hashtags || []).map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSearchOpen(true);
                                setSearchQuery(`#${tag}`);
                              }}
                            >
                              #{tag}
                            </button>
                          ))}
                        </div>
                      )}

                      <button
                        type="button"
                        className="tt-music-row"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSoundReel(reel);
                        }}
                      >
                        <Music2 size={13} />
                        <span className="tt-music-label">{soundTitle}</span>
                      </button>
                    </div>

                    {/* Subtle hairline playback scrubber bar at bottom edge of video */}
                    <div className="tt-progress-track" aria-hidden="true">
                      <div
                        className="tt-progress-fill"
                        style={{ width: `${videoProgress[reel.id] || 0}%` }}
                      />
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="tt-state-panel">
              <Video size={42} strokeWidth={1.6} />
              <b>{searchQuery ? 'No matching videos' : 'No reels yet'}</b>
              <span>
                {searchQuery
                  ? 'Try another hashtag or creator name.'
                  : 'Upload your first vertical video to start the feed.'}
              </span>
              {searchQuery ? (
                <button
                  type="button"
                  className="tt-primary-cta"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                >
                  Clear search
                </button>
              ) : (
                <button
                  type="button"
                  className="tt-primary-cta"
                  onClick={() => setUploadOpen(true)}
                >
                  Upload first reel
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Desktop Auxiliary Controls (Up / Down / Mute) outside the 9:16 frame */}
      <div className="tt-desktop-controls" aria-label="Feed navigation controls">
        <button
          type="button"
          onClick={() => scrollByIndex(-1)}
          disabled={activeReelIndex <= 0}
          aria-label="Previous video"
        >
          <ChevronUp size={22} />
        </button>
        <button
          type="button"
          onClick={() => scrollByIndex(1)}
          disabled={activeReelIndex >= visibleReels.length - 1}
          aria-label="Next video"
        >
          <ChevronDown size={22} />
        </button>
        <button
          type="button"
          onClick={toggleMuteAll}
          aria-label={mutedAll ? 'Unmute audio' : 'Mute audio'}
        >
          {mutedAll ? <VolumeX size={20} /> : <Volume2 size={20} />}
        </button>
      </div>

      {/* Share / More Actions Bottom Sheet */}
      {shareSheetReel && (
        <div
          className="tt-sheet-backdrop"
          onClick={() => setShareSheetReel(null)}
        >
          <section
            className="tt-sheet tt-share-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="tt-sheet-handle" />
            <header className="tt-sheet-head">
              <h3>Send to</h3>
              <button
                type="button"
                className="tt-sheet-close"
                aria-label="Close share sheet"
                onClick={() => setShareSheetReel(null)}
              >
                <X size={20} />
              </button>
            </header>
            <div className="tt-share-grid">
              <button
                type="button"
                onClick={() => {
                  const target = shareSheetReel;
                  setShareSheetReel(null);
                  void shareReelNative(target);
                }}
              >
                <span className="tt-share-circle tt-share-accent">
                  <Share2 size={22} />
                </span>
                <small>Share</small>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = shareSheetReel;
                  setShareSheetReel(null);
                  void copyReelLink(target);
                }}
              >
                <span className="tt-share-circle">
                  <Link2 size={22} />
                </span>
                <small>Copy link</small>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = shareSheetReel;
                  setShareSheetReel(null);
                  downloadVideo(target);
                }}
              >
                <span className="tt-share-circle">
                  <Download size={22} />
                </span>
                <small>Save video</small>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = shareSheetReel;
                  setShareSheetReel(null);
                  if (onVisitProfile && target.ownerUid) {
                    onVisitProfile({
                      uid: target.ownerUid,
                      id: target.ownerUid,
                      name: target.ownerName || 'Pardais Member',
                      username: target.ownerUsername || '',
                      dp: target.ownerPhoto || '',
                      vipLabel: target.ownerVip || '',
                    });
                  } else {
                    void openCreatorProfile(target);
                  }
                }}
              >
                <span className="tt-share-circle tt-share-gold">
                  <UserRound size={22} />
                </span>
                <small>Creator</small>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = shareSheetReel;
                  setShareSheetReel(null);
                  setSoundReel(target);
                }}
              >
                <span className="tt-share-circle">
                  <Music2 size={22} />
                </span>
                <small>Use sound</small>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = shareSheetReel;
                  setShareSheetReel(null);
                  void reportReel(target);
                }}
              >
                <span className="tt-share-circle">
                  <Flag size={22} />
                </span>
                <small>Report</small>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Creator Profile Card Modal */}
      {profileReel && (
        <div
          className="tt-sheet-backdrop tt-center-modal"
          onClick={() => {
            setProfileReel(null);
            setCreatorProfile(null);
          }}
        >
          <section
            className="tt-profile-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="tt-sheet-close tt-modal-x"
              aria-label="Close creator profile"
              onClick={() => {
                setProfileReel(null);
                setCreatorProfile(null);
              }}
            >
              <X size={20} />
            </button>
            <div className="tt-profile-modal-avatar">
              {profileReel.ownerPhoto ? (
                <img src={profileReel.ownerPhoto} alt="" referrerPolicy="no-referrer" />
              ) : (
                <UserRound size={36} />
              )}
            </div>
            <h3>{profileReel.ownerName || 'Pardais Creator'}</h3>
            {profileReel.ownerUsername && <p className="tt-handle">@{profileReel.ownerUsername}</p>}
            {creatorProfile?.profile && (
              <>
                <p className="tt-bio">
                  {creatorProfile.profile.bio || 'Pardais Party creator'}
                </p>
                <small className="tt-stats-line">
                  Level {creatorProfile.profile.level} ·{' '}
                  {creatorProfile.profile.vipLabel || 'Member'} ·{' '}
                  {creatorProfile.reelsCount || 0} Reels
                </small>
              </>
            )}
            <div className="tt-profile-modal-actions">
              {profileReel.ownerUid && profileReel.ownerUid !== auth.currentUser?.uid && (
                <button
                  type="button"
                  className={`tt-primary-cta ${isCreatorFollowed(profileReel.ownerUid) ? 'is-muted' : ''}`}
                  onClick={() => void toggleFollow(profileReel)}
                >
                  {isCreatorFollowed(profileReel.ownerUid) ? 'Following' : 'Follow'}
                </button>
              )}
              <button
                type="button"
                className="tt-secondary-cta"
                onClick={() => {
                  if (creatorProfile?.profile && onVisitProfile) {
                    onVisitProfile({
                      ...creatorProfile.profile,
                      dp: profileReel.ownerPhoto || 'P',
                      id: creatorProfile.profile.publicId || creatorProfile.profile.uid,
                    });
                    setProfileReel(null);
                  } else {
                    notify('Creator profile is still loading');
                  }
                }}
              >
                View Profile
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Sound Details Modal */}
      {soundReel && (
        <div
          className="tt-sheet-backdrop tt-center-modal"
          onClick={() => setSoundReel(null)}
        >
          <section className="tt-profile-modal" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="tt-sheet-close tt-modal-x"
              aria-label="Close sound details"
              onClick={() => setSoundReel(null)}
            >
              <X size={20} />
            </button>
            <div className="tt-profile-modal-avatar tt-sound-disc-lg">
              <Music2 size={32} />
            </div>
            <h3>
              {soundReel.sound ||
                `Original sound · ${soundReel.ownerName || 'Pardais creator'}`}
            </h3>
            <p className="tt-bio">Use this audio track in your next vertical video.</p>
            <button
              type="button"
              className="tt-primary-cta"
              onClick={() => {
                setSelectedSound({
                  name:
                    soundReel.sound ||
                    `Original sound · ${soundReel.ownerName || 'Pardais creator'}`,
                  sourceReelId: soundReel.id,
                });
                setSoundReel(null);
                setUploadOpen(true);
              }}
            >
              Use this sound
            </button>
          </section>
        </div>
      )}

      {/* TikTok-Style Comments Drawer */}
      {commentReel && (
        <div
          className="tt-sheet-backdrop"
          onClick={() => {
            setCommentReel(null);
            setReplyTo(null);
          }}
        >
          <section
            className="tt-sheet tt-comments-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="tt-sheet-handle" />
            <header className="tt-sheet-head">
              <h3>{formatCount(comments.length)} comments</h3>
              <button
                type="button"
                className="tt-sheet-close"
                aria-label="Close comments"
                onClick={() => {
                  setCommentReel(null);
                  setReplyTo(null);
                }}
              >
                <X size={20} />
              </button>
            </header>

            {commentsLoading ? (
              <div className="tt-comments-empty">Loading comments…</div>
            ) : comments.length === 0 ? (
              <div className="tt-comments-empty">
                Be the first to comment on this video.
              </div>
            ) : (
              <div className="tt-comments-list">
                {comments.map((comment) => (
                  <article key={comment.id} className="tt-comment-row">
                    <span className="tt-comment-avatar">
                      {(comment.name || 'M').slice(0, 1).toUpperCase()}
                    </span>
                    <div className="tt-comment-body">
                      <b>{comment.name || 'Member'}</b>
                      <p>
                        {comment.replyTo && (
                          <span className="tt-reply-tag">Replied · </span>
                        )}
                        {comment.text}
                      </p>
                      <button
                        type="button"
                        className="tt-comment-reply-btn"
                        onClick={() => setReplyTo(comment)}
                      >
                        Reply
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {replyTo && (
              <div className="tt-reply-banner">
                <span>Replying to {replyTo.name || 'member'}</span>
                <button type="button" onClick={() => setReplyTo(null)}>
                  Cancel
                </button>
              </div>
            )}

            {reelCommentFocused && reelKbOffset > 0 && <div className="pp-reel-comment-spacer" aria-hidden="true" />}
            <form
              className={`tt-comment-form ${reelCommentFocused && reelKbOffset > 0 ? 'is-kb-floating' : ''}`}
              style={reelCommentFocused && reelKbOffset > 0 ? { bottom: `${reelKbOffset}px` } : undefined}
              onSubmit={(e) => {
                e.preventDefault();
                void postComment();
              }}
            >
              <input
                ref={reelCommentInputRef}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                onFocus={() => {
                  if (reelCommentBlurRef.current) window.clearTimeout(reelCommentBlurRef.current);
                  setReelCommentFocused(true);
                }}
                onBlur={() => {
                  if (reelCommentBlurRef.current) window.clearTimeout(reelCommentBlurRef.current);
                  reelCommentBlurRef.current = window.setTimeout(() => setReelCommentFocused(false), 120);
                }}
                placeholder={
                  replyTo
                    ? `Reply to ${replyTo.name || 'member'}…`
                    : 'Add comment…'
                }
                maxLength={1000}
              />
              <button
                type="submit"
                className="tt-comment-send"
                disabled={!commentText.trim()}
                aria-label="Post comment"
                onMouseDown={(e) => e.preventDefault()}
              >
                <Send size={17} />
              </button>
            </form>
          </section>
        </div>
      )}

      {/* Upload / Create Reel Sheet */}
      {uploadOpen && (
        <div className="tt-sheet-backdrop tt-upload-backdrop" onClick={closeUpload}>
          <section
            className="tt-sheet tt-upload-sheet"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="tt-sheet-handle" />
            <header className="tt-sheet-head">
              <div>
                <h3>Create Reel</h3>
                {selectedSound && (
                  <p className="tt-selected-sound">
                    <Music2 size={13} /> {selectedSound.name}
                  </p>
                )}
              </div>
              <button
                type="button"
                className="tt-sheet-close"
                aria-label="Close upload sheet"
                onClick={closeUpload}
                disabled={uploading}
              >
                <X size={20} />
              </button>
            </header>

            <div className="tt-upload-body">
              <label className="tt-dropzone">
                <Upload size={26} />
                <b>Select vertical video</b>
                <small>MP4, WebM or MOV · up to 100 MB</small>
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  onChange={(e) => selectFile(e.target.files?.[0])}
                />
              </label>

              {videoPreview && (
                <div className="tt-upload-preview">
                  <video src={videoPreview} controls playsInline />
                  <button
                    type="button"
                    onClick={() => {
                      setVideoFile(null);
                      URL.revokeObjectURL(videoPreview);
                      setVideoPreview('');
                    }}
                  >
                    Remove video
                  </button>
                </div>
              )}

              <div className="tt-field">
                <label>Caption</label>
                <textarea
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  maxLength={220}
                  placeholder="Describe your video…"
                />
                <small>{caption.length}/220</small>
              </div>

              <div className="tt-field">
                <label>Hashtags (Tap to select viral tags)</label>
                <div className="tt-hashtag-presets" role="group" aria-label="Viral hashtag presets">
                  {[
                    'PardaisParty',
                    'PardaisViral',
                    'Viral',
                    'Trending',
                    'ForYou',
                    'FYP',
                    'LiveParty',
                    'Pakistan',
                    'MusicVibes',
                    'Entertainment',
                  ].map((tag) => {
                    const activeTokens = hashtags
                      .split(/[ ,#]+/)
                      .map((t) => t.trim())
                      .filter(Boolean);
                    const isSelected = activeTokens.some((t) => t.toLowerCase() === tag.toLowerCase());
                    return (
                      <button
                        key={tag}
                        type="button"
                        className={`tt-hashtag-chip ${isSelected ? 'is-selected' : ''}`}
                        onClick={() => {
                          if (isSelected) {
                            const next = activeTokens.filter((t) => t.toLowerCase() !== tag.toLowerCase());
                            setHashtags(next.map((t) => `#${t}`).join(' '));
                          } else {
                            const next = [...activeTokens, tag].slice(0, 12);
                            setHashtags(next.map((t) => `#${t}`).join(' '));
                          }
                        }}
                      >
                        #{tag}
                      </button>
                    );
                  })}
                </div>
                <input
                  value={hashtags}
                  onChange={(e) => setHashtags(e.target.value)}
                  placeholder="#PardaisParty #Viral #Trending"
                />
              </div>

              <div className="tt-privacy-row">
                <button
                  type="button"
                  className={privacy === 'Public' ? 'is-selected' : ''}
                  onClick={() => setPrivacy('Public')}
                >
                  Public
                </button>
                <button
                  type="button"
                  className={privacy === 'Private' ? 'is-selected' : ''}
                  onClick={() => setPrivacy('Private')}
                >
                  Private
                </button>
              </div>
            </div>

            <div className="tt-upload-footer">
              {statusText && <p className="tt-upload-status">{statusText}</p>}
              {uploadState === 'uploading' && (
                <div className="tt-upload-bar">
                  <i style={{ width: `${uploadProgress}%` }} />
                </div>
              )}
              {uploadError && (
                <p role="alert" className="tt-upload-error">
                  {uploadError}
                </p>
              )}

              <button
                type="button"
                className="tt-primary-cta tt-publish-cta"
                disabled={uploading}
                onClick={() => void submitUpload()}
              >
                {uploading ? statusText : 'Post Reel'}
              </button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
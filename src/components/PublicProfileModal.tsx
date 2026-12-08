import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Clock3,
  Crown,
  Film,
  Flag,
  Heart,
  MessageCircle,
  Play,
  Send,
  Share2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { api, resolveMediaUrl } from '../lib/apiClient';
import {
  countryCodeToFlag,
  getCountryName,
  resolveDisplayCountryCode,
} from '../lib/localeCatalog';
import { VerifiedBadge } from './VerifiedBadge';

export type PublicUserSeed = {
  id: string;
  uid?: string;
  username: string;
  name: string;
  level: number;
  vip: string;
  dp: string;
  coverURL?: string;
  bio?: string;
  verifiedTag?: boolean;
  countryCode?: string;
  countryName?: string;
  registeredCountryCode?: string;
  loginCountryCode?: string;
  relationship?: 'none' | 'following' | 'friends';
};

type ProfileReel = {
  id: string;
  caption: string;
  videoUrl: string;
  likesCount: number;
  commentsCount: number;
  viewsCount: number;
  createdAt: string | null;
};

type FullProfileData = {
  uid: string;
  displayName: string;
  username: string;
  publicId: string;
  countryCode?: string;
  countryName?: string;
  registeredCountryCode?: string;
  loginCountryCode?: string;
  photoURL: string;
  coverURL: string;
  bio: string;
  level: number;
  vipLabel: string;
  verifiedTag: boolean;
  agencyName: string;
  followersCount: number;
  followingCount: number;
  friendsCount: number;
  reelsCount: number;
  totalLikes: number;
  isFollowing: boolean;
  followsMe: boolean;
  isFriend: boolean;
  relationship: 'none' | 'following' | 'friends';
  chatStatus: 'none' | 'chat' | 'pending_outgoing' | 'pending_incoming';
  requestId: string;
  isSelf: boolean;
};

type Props = {
  user: PublicUserSeed | null;
  onClose: () => void;
  onOpenChat: (target: {
    uid: string;
    displayName: string;
    username: string;
    photoURL: string;
    publicId: string;
    level: number;
    vipLabel: string;
    verifiedTag?: boolean;
    chatStatus?: 'none' | 'chat' | 'pending_outgoing' | 'pending_incoming';
    requestId?: string;
  }) => void;
  onShare: () => void;
  onFollowChanged?: () => void;
  notify: (message: string) => void;
};

export function PublicProfileModal({
  user,
  onClose,
  onOpenChat,
  onShare,
  onFollowChanged,
  notify,
}: Props) {
  const [profile, setProfile] = useState<FullProfileData | null>(null);
  const [reels, setReels] = useState<ProfileReel[]>([]);
  const [loading, setLoading] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [reqComposerOpen, setReqComposerOpen] = useState(false);
  const [reqText, setReqText] = useState('');
  const [activeReel, setActiveReel] = useState<ProfileReel | null>(null);

  const loadFullProfile = useCallback(async (uid: string) => {
    const me = auth.currentUser;
    if (!me || !uid) return;
    setLoading(true);
    try {
      const firebaseToken = await me.getIdToken();
      const res = await api.post('/api/people/profile', { firebaseToken, uid });
      if (res.data?.profile) {
        setProfile(res.data.profile);
      }
      setReels(Array.isArray(res.data?.reels) ? res.data.reels : []);
    } catch {
      // Keep seed data visible if backend profile fetch fails
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setProfile(null);
      setReels([]);
      setReqComposerOpen(false);
      setReqText('');
      setActiveReel(null);
      return;
    }
    setProfile(null);
    setReels([]);
    setReqComposerOpen(false);
    setReqText('');
    setActiveReel(null);
    if (user.uid) {
      void loadFullProfile(user.uid);
    }
  }, [user?.uid, user?.id, loadFullProfile]);

  if (!user) return null;

  const targetUid = profile?.uid || user.uid || '';
  const displayName = profile?.displayName || user.name || 'Pardais Member';
  const username = profile?.username || user.username || 'member';
  const publicId = profile?.publicId || user.id || targetUid.slice(0, 8);
  const rawPhoto = profile?.photoURL || user.dp || '';
  const avatarUrl =
    typeof rawPhoto === 'string' && /^(https?:\/\/|data:image\/|\/)/.test(rawPhoto)
      ? resolveMediaUrl(rawPhoto)
      : '';
  const coverUrl =
    profile?.coverURL
      ? resolveMediaUrl(profile.coverURL)
      : user.coverURL
        ? resolveMediaUrl(user.coverURL)
        : '';
  const level = Number(profile?.level ?? user.level ?? 0);
  const vipLabel = profile?.vipLabel ?? user.vip ?? '';
  const verifiedTag = Boolean(profile?.verifiedTag ?? user.verifiedTag);
  const bio = profile?.bio || user.bio || '';
  const displayCountryCode = resolveDisplayCountryCode(profile || user);
  const displayCountryFlag = countryCodeToFlag(displayCountryCode);
  const displayCountryName = profile?.countryName || user.countryName || getCountryName(displayCountryCode);
  const regCountryCode = profile?.registeredCountryCode || user.registeredCountryCode || '';
  const loginCountryCode = profile?.loginCountryCode || user.loginCountryCode || '';
  const countryTooltip = [
    displayCountryName,
    regCountryCode ? `Registered: ${countryCodeToFlag(regCountryCode)} ${getCountryName(regCountryCode)}` : '',
    loginCountryCode && loginCountryCode !== regCountryCode
      ? `Logged in: ${countryCodeToFlag(loginCountryCode)} ${getCountryName(loginCountryCode)}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const relationship: 'none' | 'following' | 'friends' =
    profile?.relationship || user.relationship || 'none';
  const chatStatus = profile?.chatStatus || 'none';
  const isSelf = Boolean(profile?.isSelf || (targetUid && targetUid === auth.currentUser?.uid));

  const handleToggleFollow = async () => {
    if (!targetUid || !auth.currentUser || followBusy || isSelf) return;
    setFollowBusy(true);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      const res = await api.post('/api/party/room/follow', {
        firebaseToken,
        ownerUid: targetUid,
      });
      const isFollowing = Boolean(res.data?.following);
      const followsMe = Boolean(res.data?.followsMe);
      const isFriend = Boolean(res.data?.isFriend);
      const nextRel: 'none' | 'following' | 'friends' =
        res.data?.relationship === 'friends'
          ? 'friends'
          : isFollowing
            ? 'following'
            : 'none';
      setProfile((prev) => {
        if (!prev) return prev;
        const delta = isFollowing === prev.isFollowing ? 0 : isFollowing ? 1 : -1;
        const friendDelta = isFriend === prev.isFriend ? 0 : isFriend ? 1 : -1;
        return {
          ...prev,
          isFollowing,
          followsMe,
          isFriend,
          relationship: nextRel,
          followersCount: Math.max(0, prev.followersCount + delta),
          friendsCount: Math.max(0, prev.friendsCount + friendDelta),
        };
      });
      onFollowChanged?.();
      if (nextRel === 'friends') {
        notify(`You and ${displayName} are now Friends!`);
      } else if (nextRel === 'following') {
        notify(`Following ${displayName}`);
      } else {
        notify(`Unfollowed ${displayName}`);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update follow status.');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleChatAction = async () => {
    if (!targetUid || !auth.currentUser || isSelf) return;
    if (chatStatus === 'chat') {
      onOpenChat({
        uid: targetUid,
        displayName,
        username,
        photoURL: avatarUrl,
        publicId,
        level,
        vipLabel,
        verifiedTag,
        chatStatus: 'chat',
      });
      return;
    }
    if (chatStatus === 'pending_incoming' && profile?.requestId) {
      setChatBusy(true);
      try {
        const firebaseToken = await auth.currentUser.getIdToken();
        await api.post('/api/chat/respond', {
          firebaseToken,
          requestId: profile.requestId,
          action: 'accept',
        });
        notify(`Accepted ${displayName}'s request! Opening chat…`);
        onOpenChat({
          uid: targetUid,
          displayName,
          username,
          photoURL: avatarUrl,
          publicId,
          level,
          vipLabel,
          verifiedTag,
          chatStatus: 'chat',
        });
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not accept request.');
      } finally {
        setChatBusy(false);
      }
      return;
    }
    if (chatStatus === 'pending_outgoing') {
      notify('Message request already sent. Waiting for them to accept.');
      onOpenChat({
        uid: targetUid,
        displayName,
        username,
        photoURL: avatarUrl,
        publicId,
        level,
        vipLabel,
        verifiedTag,
        chatStatus: 'pending_outgoing',
        requestId: profile?.requestId,
      });
      return;
    }
    setReqComposerOpen((v) => !v);
  };

  const handleSendMessageRequest = async () => {
    if (!targetUid || !auth.currentUser || chatBusy) return;
    const messageText = reqText.trim() || 'Hi! I would like to connect with you on Pardais Party.';
    setChatBusy(true);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      const res = await api.post('/api/chat/request', {
        firebaseToken,
        targetUid,
        text: messageText,
      });
      setReqComposerOpen(false);
      setReqText('');
      if (res.data?.chat) {
        notify('Message sent! Opening chat…');
        onOpenChat({
          uid: targetUid,
          displayName,
          username,
          photoURL: avatarUrl,
          publicId,
          level,
          vipLabel,
          verifiedTag,
          chatStatus: 'chat',
        });
      } else {
        setProfile((prev) => (prev ? { ...prev, chatStatus: 'pending_outgoing' } : prev));
        notify(`Message request sent to ${displayName}. Once accepted, chat will start.`);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send message request.');
    } finally {
      setChatBusy(false);
    }
  };

  const handleReport = async () => {
    if (!targetUid || !auth.currentUser) return;
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      await api.post('/api/party/room/report', {
        firebaseToken,
        targetUid,
        reason: 'Reported from member profile',
      });
      notify(`Report submitted for ${displayName}`);
      onClose();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not submit report.');
    }
  };

  return (
    <div className="pp-social-modal-backdrop" onClick={onClose}>
      <section
        className="pp-social-modal pp-visit-profile-modal"
        onClick={(e) => e.stopPropagation()}
        aria-label={`${displayName} profile`}
      >
        <div className="pp-visit-cover">
          {coverUrl ? (
            <img src={coverUrl} alt={`${displayName} cover`} referrerPolicy="no-referrer" />
          ) : (
            <div className="pp-visit-cover-fallback" />
          )}
          <button
            type="button"
            className="pp-visit-close-btn"
            aria-label="Close profile"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="pp-visit-scroll">
          <div className="pp-visit-identity">
            <div className="pp-visit-avatar">
              {avatarUrl ? (
                <img src={avatarUrl} alt={displayName} referrerPolicy="no-referrer" />
              ) : (
                <span>{(displayName || 'P').slice(0, 1).toUpperCase()}</span>
              )}
            </div>

            <h2 className="pp-visit-name">
              <span>{displayName}</span>
              <VerifiedBadge verified={verifiedTag} size="sm" />
            </h2>
            <p className="pp-visit-handle">
              <span>@{username} · ID {publicId}</span>
              {displayCountryFlag && (
                <span className="pp-visit-id-flag" title={countryTooltip || displayCountryName}>
                  <span className="pp-flag-emoji" aria-hidden="true">{displayCountryFlag}</span>
                  <span>{displayCountryCode}</span>
                </span>
              )}
            </p>

            <div className="pp-visit-badges">
              <span className="pp-lvl-chip">Lv.{level}</span>
              <span className={`pp-vip-chip ${vipLabel ? 'has-vip' : ''}`}>
                <Crown size={11} />
                {vipLabel || 'VIP —'}
              </span>
              {profile?.agencyName && (
                <span className="pp-agency-chip">{profile.agencyName}</span>
              )}
              {profile?.followsMe && !profile.isFollowing && (
                <span className="pp-follows-you-tag">Follows you</span>
              )}
            </div>

            {bio && <p className="pp-visit-bio">{bio}</p>}
          </div>

          <div className="pp-visit-stats">
            <div>
              <strong>{profile ? profile.followersCount : '—'}</strong>
              <small>Followers</small>
            </div>
            <div>
              <strong>{profile ? profile.followingCount : '—'}</strong>
              <small>Following</small>
            </div>
            <div>
              <strong>{profile ? profile.friendsCount : '—'}</strong>
              <small>Friends</small>
            </div>
            <div>
              <strong>{profile ? profile.reelsCount : reels.length}</strong>
              <small>Videos</small>
            </div>
          </div>

          {!isSelf && (
            <div className="pp-visit-actions">
              <button
                type="button"
                disabled={followBusy}
                className={`pp-rel-btn is-${relationship} pp-rel-btn-lg`}
                onClick={() => void handleToggleFollow()}
              >
                {relationship === 'friends' ? (
                  <>
                    <Users size={15} />
                    <span>Friends</span>
                  </>
                ) : relationship === 'following' ? (
                  <>
                    <UserCheck size={15} />
                    <span>Following</span>
                  </>
                ) : (
                  <>
                    <UserPlus size={15} />
                    <span>Follow</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={chatBusy}
                className={`pp-visit-msg-btn ${chatStatus === 'pending_incoming' ? 'is-accept' : ''}`}
                onClick={() => void handleChatAction()}
              >
                {chatStatus === 'chat' ? (
                  <>
                    <MessageCircle size={15} />
                    <span>Chat</span>
                  </>
                ) : chatStatus === 'pending_incoming' ? (
                  <>
                    <Check size={15} />
                    <span>Accept Request</span>
                  </>
                ) : chatStatus === 'pending_outgoing' ? (
                  <>
                    <Clock3 size={15} />
                    <span>Requested</span>
                  </>
                ) : (
                  <>
                    <Send size={14} />
                    <span>Message Request</span>
                  </>
                )}
              </button>

              <button
                type="button"
                className="pp-visit-icon-btn"
                aria-label="Share profile"
                onClick={onShare}
              >
                <Share2 size={15} />
              </button>
            </div>
          )}

          {reqComposerOpen && !isSelf && (
            <div className="pp-req-composer">
              <small>
                Send a message request to <b>{displayName}</b>. Once they accept, your chat starts!
              </small>
              <div className="pp-req-composer-row">
                <input
                  autoFocus
                  value={reqText}
                  onChange={(e) => setReqText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSendMessageRequest();
                  }}
                  maxLength={400}
                  placeholder="Write your greeting message…"
                />
                <button
                  type="button"
                  disabled={chatBusy}
                  onClick={() => void handleSendMessageRequest()}
                >
                  <Send size={14} />
                  <span>{chatBusy ? 'Sending…' : 'Send'}</span>
                </button>
              </div>
            </div>
          )}

          <div className="pp-visit-reels-section">
            <div className="pp-visit-section-head">
              <h3>
                <Film size={15} />
                <span>Videos &amp; Reels</span>
                <em>{reels.length}</em>
              </h3>
              {profile && profile.totalLikes > 0 && (
                <small>
                  <Heart size={12} /> {profile.totalLikes.toLocaleString()} likes
                </small>
              )}
            </div>

            {activeReel ? (
              <div className="pp-visit-reel-player">
                <div className="pp-visit-reel-player-bar">
                  <span>{activeReel.caption || `${displayName}'s video`}</span>
                  <button type="button" onClick={() => setActiveReel(null)}>
                    <X size={15} /> Close Video
                  </button>
                </div>
                <video
                  src={resolveMediaUrl(activeReel.videoUrl)}
                  controls
                  autoPlay
                  playsInline
                  className="pp-visit-reel-video"
                />
              </div>
            ) : loading && !reels.length ? (
              <div className="pp-visit-reels-empty">Loading videos…</div>
            ) : reels.length === 0 ? (
              <div className="pp-visit-reels-empty">
                <Film size={22} />
                <span>No public videos uploaded yet.</span>
              </div>
            ) : (
              <div className="pp-visit-reels-grid">
                {reels.map((reel) => (
                  <button
                    type="button"
                    key={reel.id}
                    className="pp-visit-reel-card"
                    onClick={() => setActiveReel(reel)}
                  >
                    {reel.videoUrl ? (
                      <video
                        src={resolveMediaUrl(reel.videoUrl)}
                        muted
                        playsInline
                        preload="metadata"
                      />
                    ) : null}
                    <div className="pp-visit-reel-overlay">
                      <span className="pp-visit-reel-play">
                        <Play size={14} fill="currentColor" />
                      </span>
                      <div className="pp-visit-reel-meta">
                        <span>
                          <Heart size={11} /> {reel.likesCount}
                        </span>
                        {reel.caption && <small>{reel.caption}</small>}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {!isSelf && (
            <div className="pp-visit-footer-actions">
              <button type="button" className="pp-visit-report-btn" onClick={() => void handleReport()}>
                <Flag size={13} /> Report User
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

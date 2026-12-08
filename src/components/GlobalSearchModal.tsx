import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Crown,
  MessageCircle,
  Search,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { api, resolveMediaUrl } from '../lib/apiClient';
import { VerifiedBadge } from './VerifiedBadge';

export type DirectoryMember = {
  uid: string;
  displayName: string;
  username: string;
  photoURL: string;
  coverURL?: string;
  bio?: string;
  publicId: string;
  level: number;
  vipLabel: string;
  verifiedTag?: boolean;
  isFollowing: boolean;
  followsMe: boolean;
  isFriend: boolean;
  relationship: 'none' | 'following' | 'friends';
  chatStatus?: 'none' | 'chat' | 'pending_outgoing' | 'pending_incoming';
  requestId?: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
  onVisitProfile: (member: {
    id: string;
    uid: string;
    username: string;
    name: string;
    level: number;
    vip: string;
    dp: string;
    coverURL?: string;
    bio?: string;
    verifiedTag?: boolean;
    relationship?: 'none' | 'following' | 'friends';
  }) => void;
  onMessageMember: (member: DirectoryMember) => void;
  notify: (message: string) => void;
  refreshSignal?: number;
};

export function GlobalSearchModal({
  open,
  onClose,
  onVisitProfile,
  onMessageMember,
  notify,
  refreshSignal = 0,
}: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'following' | 'friends'>('all');
  const [members, setMembers] = useState<DirectoryMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [busyUid, setBusyUid] = useState('');

  const loadDirectory = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) {
      setMembers([]);
      setErrorText('Please sign in to explore Pardais Party members.');
      return;
    }
    setLoading(true);
    setErrorText('');
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/people/search', {
        firebaseToken,
        query: '',
        limit: 500,
      });
      const list = Array.isArray(res.data?.users) ? res.data.users : [];
      setMembers(list);
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not load members.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setFilter('all');
    void loadDirectory();
  }, [open, loadDirectory]);

  useEffect(() => {
    if (!open || refreshSignal === 0) return;
    void loadDirectory();
  }, [open, refreshSignal, loadDirectory]);

  const counts = useMemo(() => {
    let friends = 0;
    let following = 0;
    for (const m of members) {
      if (m.relationship === 'friends') friends += 1;
      if (m.isFollowing) following += 1;
    }
    return { all: members.length, following, friends };
  }, [members]);

  const filteredMembers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter((m) => {
      if (filter === 'friends' && m.relationship !== 'friends') return false;
      if (filter === 'following' && !m.isFollowing) return false;
      if (!q) return true;
      return [m.displayName, m.username, m.publicId, m.uid].some((v) =>
        String(v || '').toLowerCase().includes(q)
      );
    });
  }, [members, query, filter]);

  const handleToggleFollow = async (member: DirectoryMember) => {
    const user = auth.currentUser;
    if (!user || busyUid) return;
    setBusyUid(member.uid);
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/party/room/follow', {
        firebaseToken,
        ownerUid: member.uid,
      });
      const isFollowing = Boolean(res.data?.following);
      const followsMe = Boolean(res.data?.followsMe);
      const isFriend = Boolean(res.data?.isFriend);
      const relationship: 'none' | 'following' | 'friends' =
        res.data?.relationship === 'friends'
          ? 'friends'
          : isFollowing
            ? 'following'
            : 'none';
      setMembers((prev) =>
        prev.map((item) =>
          item.uid === member.uid
            ? { ...item, isFollowing, followsMe, isFriend, relationship }
            : item
        )
      );
      if (relationship === 'friends') {
        notify(`You and ${member.displayName} are now Friends!`);
      } else if (relationship === 'following') {
        notify(`Following ${member.displayName}`);
      } else {
        notify(`Unfollowed ${member.displayName}`);
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update follow status.');
    } finally {
      setBusyUid('');
    }
  };

  if (!open) return null;

  return (
    <div className="pp-social-modal-backdrop" onClick={onClose}>
      <section
        className="pp-social-modal pp-global-search-modal"
        onClick={(e) => e.stopPropagation()}
        aria-label="Global Member Search"
      >
        <header className="pp-social-modal-head">
          <div>
            <span className="eyebrow">PARDAIS PARTY · GLOBAL DIRECTORY</span>
            <h2>
              <Search size={18} />
              <span>Find Members</span>
              <em className="pp-total-pill">{counts.all} users</em>
            </h2>
          </div>
          <button
            type="button"
            className="pp-social-close-btn"
            aria-label="Close search"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <div className="pp-global-search-bar">
          <Search size={16} />
          <input
            autoFocus
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            placeholder="Search by name, @username, or ID…"
          />
          {query && (
            <button
              type="button"
              className="pp-search-clear-btn"
              aria-label="Clear query"
              onClick={() => setQuery('')}
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="pp-global-filter-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            className={filter === 'all' ? 'active' : ''}
            onClick={() => setFilter('all')}
          >
            All <span>{counts.all}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'following'}
            className={filter === 'following' ? 'active' : ''}
            onClick={() => setFilter('following')}
          >
            Following <span>{counts.following}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'friends'}
            className={filter === 'friends' ? 'active' : ''}
            onClick={() => setFilter('friends')}
          >
            Friends <span>{counts.friends}</span>
          </button>
        </div>

        <div className="pp-global-member-list">
          {loading && !members.length ? (
            <div className="pp-global-empty">
              <Sparkles size={20} />
              <b>Loading Pardais Party members…</b>
            </div>
          ) : errorText ? (
            <div className="pp-global-empty">
              <b>{errorText}</b>
            </div>
          ) : filteredMembers.length === 0 ? (
            <div className="pp-global-empty">
              <Users size={22} />
              <b>No matching members found</b>
              <small>
                {query.trim()
                  ? `No accounts matched "${query.trim()}".`
                  : filter === 'friends'
                    ? 'When someone follows you back, they appear in Friends.'
                    : filter === 'following'
                      ? 'Tap Follow on any user to add them here.'
                      : 'Active registered members appear here automatically.'}
              </small>
            </div>
          ) : (
            filteredMembers.map((u) => {
              const avatarSrc = u.photoURL ? resolveMediaUrl(u.photoURL) : '';
              const openProfile = () => {
                onVisitProfile({
                  id: u.publicId || u.uid.slice(0, 8),
                  uid: u.uid,
                  username: u.username,
                  name: u.displayName,
                  level: Number(u.level ?? 0),
                  vip: u.vipLabel || '',
                  dp: avatarSrc,
                  coverURL: u.coverURL ? resolveMediaUrl(u.coverURL) : '',
                  bio: u.bio || '',
                  verifiedTag: Boolean(u.verifiedTag),
                  relationship: u.relationship,
                });
              };
              const isBusy = busyUid === u.uid;
              return (
                <article className="pp-member-row" key={u.uid}>
                  <button
                    type="button"
                    className="pp-member-dp-btn"
                    onClick={openProfile}
                    aria-label={`Visit ${u.displayName}'s profile`}
                  >
                    {avatarSrc ? (
                      <img src={avatarSrc} alt={u.displayName} referrerPolicy="no-referrer" />
                    ) : (
                      <span>{(u.displayName || 'P').slice(0, 1).toUpperCase()}</span>
                    )}
                  </button>

                  <button
                    type="button"
                    className="pp-member-info-btn"
                    onClick={openProfile}
                  >
                    <div className="pp-member-name-row">
                      <strong>{u.displayName}</strong>
                      <VerifiedBadge verified={Boolean(u.verifiedTag)} size="xs" />
                    </div>
                    <div className="pp-member-badges">
                      <span className="pp-lvl-chip">Lv.{Number(u.level ?? 0)}</span>
                      <span className={`pp-vip-chip ${u.vipLabel ? 'has-vip' : ''}`}>
                        <Crown size={10} />
                        {u.vipLabel || 'VIP —'}
                      </span>
                      {u.followsMe && !u.isFollowing && (
                        <span className="pp-follows-you-tag">Follows you</span>
                      )}
                    </div>
                    <small className="pp-member-sub">
                      @{u.username || 'member'} · ID {u.publicId || u.uid.slice(0, 8)}
                    </small>
                  </button>

                  <div className="pp-member-actions">
                    <button
                      type="button"
                      disabled={isBusy}
                      className={`pp-rel-btn is-${u.relationship}`}
                      onClick={() => void handleToggleFollow(u)}
                    >
                      {u.relationship === 'friends' ? (
                        <>
                          <Users size={13} />
                          <span>Friends</span>
                        </>
                      ) : u.relationship === 'following' ? (
                        <>
                          <UserCheck size={13} />
                          <span>Following</span>
                        </>
                      ) : (
                        <>
                          <UserPlus size={13} />
                          <span>Follow</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="pp-msg-icon-btn"
                      aria-label={`Message ${u.displayName}`}
                      title={
                        u.chatStatus === 'chat'
                          ? 'Open chat'
                          : u.chatStatus === 'pending_incoming'
                            ? 'Accept message request'
                            : 'Send message request'
                      }
                      onClick={() => onMessageMember(u)}
                    >
                      <MessageCircle size={15} />
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>

        <footer className="pp-global-search-foot">
          Tap any user&apos;s photo to visit their full profile &amp; videos · Mutual follows become Friends
        </footer>
      </section>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Shield, ShieldOff, Ban, UserPlus, Search, Trash2, Clock, RefreshCw } from 'lucide-react';
import { api } from './lib/apiClient';
import { auth } from './firebase';

type ModeratorRecord = {
  uid: string;
  name: string;
  username: string;
  publicId: string;
  photoURL: string;
  level: number;
  vipLabel: string;
  agencyBadge: string;
  appointedAt: string | null;
};

type BlockRecord = {
  uid: string;
  name: string;
  username: string;
  publicId: string;
  photoURL: string;
  level: number;
  vipLabel: string;
  type: 'ban_24h' | 'ban_15d' | 'permanent_block' | string;
  reason: string;
  blockedAt: string | null;
  expiresAt: string | null;
  expiresAtMs: number | null;
};

type Props = {
  mode: 'moderators' | 'blocks' | 'both';
  roomId?: string;
  notify: (message: string) => void;
  onModeratorsChanged?: () => void;
};

function formatRemaining(expiresAtMs: number | null): string {
  if (!expiresAtMs) return 'Permanent block';
  const diff = expiresAtMs - Date.now();
  if (diff <= 0) return 'Expiring soon';
  const mins = Math.ceil(diff / 60000);
  const days = Math.floor(mins / (60 * 24));
  const hours = Math.floor((mins % (60 * 24)) / 60);
  if (days >= 1) return `${days}d ${hours}h remaining`;
  if (hours >= 1) return `${hours}h ${mins % 60}m remaining`;
  return `${mins}m remaining`;
}

export default function HostModerationManager({ mode, roomId, notify, onModeratorsChanged }: Props) {
  const [subTab, setSubTab] = useState<'moderators' | 'blocks'>(mode === 'blocks' ? 'blocks' : 'moderators');
  const [moderators, setModerators] = useState<ModeratorRecord[]>([]);
  const [maxMods, setMaxMods] = useState(10);
  const [blocks, setBlocks] = useState<BlockRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyUid, setBusyUid] = useState('');

  // Search to appoint a moderator even while offline
  const [searchTerm, setSearchTerm] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (mode !== 'both') setSubTab(mode);
  }, [mode]);

  const loadData = async () => {
    if (!auth.currentUser) return;
    setLoading(true);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      const tasks: Promise<void>[] = [];
      if (mode === 'moderators' || mode === 'both') {
        tasks.push(
          api.post('/api/host/moderators', { firebaseToken }).then((res) => {
            setModerators(Array.isArray(res.data?.moderators) ? res.data.moderators : []);
            setMaxMods(Number(res.data?.maxLimit || 10));
          }),
        );
      }
      if (mode === 'blocks' || mode === 'both') {
        tasks.push(
          api.post('/api/host/blocks', { firebaseToken }).then((res) => {
            setBlocks(Array.isArray(res.data?.blocks) ? res.data.blocks : []);
          }),
        );
      }
      await Promise.all(tasks);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not load host moderation list.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [mode]);

  const runSearch = async (q: string) => {
    setSearchTerm(q);
    if (!auth.currentUser || q.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      const res = await api.post('/api/people/search', { firebaseToken, query: q.trim() });
      setSearchResults(Array.isArray(res.data?.users) ? res.data.users : []);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const addModerator = async (targetUid: string, displayName: string) => {
    if (!auth.currentUser) return;
    setBusyUid(targetUid);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      await api.post('/api/host/moderators/add', { firebaseToken, targetUid, roomId });
      notify(`${displayName} appointed as a Permanent Moderator.`);
      setSearchTerm('');
      setSearchResults([]);
      await loadData();
      onModeratorsChanged?.();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not appoint moderator.');
    } finally {
      setBusyUid('');
    }
  };

  const removeModerator = async (mod: ModeratorRecord) => {
    if (!auth.currentUser) return;
    setBusyUid(mod.uid);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      await api.post('/api/host/moderators/remove', { firebaseToken, targetUid: mod.uid, roomId });
      setModerators((prev) => prev.filter((m) => m.uid !== mod.uid));
      notify(`Removed ${mod.name} from permanent moderators.`);
      onModeratorsChanged?.();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not remove moderator.');
    } finally {
      setBusyUid('');
    }
  };

  const unblockUser = async (blk: BlockRecord) => {
    if (!auth.currentUser) return;
    setBusyUid(blk.uid);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      await api.post('/api/host/blocks/unblock', { firebaseToken, targetUid: blk.uid });
      setBlocks((prev) => prev.filter((b) => b.uid !== blk.uid));
      notify(`Unblocked ${blk.name}. They can join your rooms again.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not unblock user.');
    } finally {
      setBusyUid('');
    }
  };

  const showModerators = subTab === 'moderators';

  return (
    <div className="hm-manager">
      {mode === 'both' && (
        <div className="hm-subtabs">
          <button
            type="button"
            className={showModerators ? 'active' : ''}
            onClick={() => setSubTab('moderators')}
          >
            <Shield size={14} />
            <span>Moderators ({moderators.length}/{maxMods})</span>
          </button>
          <button
            type="button"
            className={!showModerators ? 'active' : ''}
            onClick={() => setSubTab('blocks')}
          >
            <Ban size={14} />
            <span>Blocked ({blocks.length})</span>
          </button>
        </div>
      )}

      {showModerators ? (
        <div className="hm-section">
          <div className="hm-head-row">
            <div>
              <strong>Permanent Host Moderators</strong>
              <small>
                {moderators.length} / {maxMods} slots used · Active automatically in every future broadcast
              </small>
            </div>
            <button type="button" className="hm-refresh-btn" onClick={() => void loadData()} aria-label="Refresh moderators">
              <RefreshCw size={14} />
            </button>
          </div>

          <div className="hm-search-box">
            <Search size={14} />
            <input
              value={searchTerm}
              onChange={(e) => void runSearch(e.target.value)}
              placeholder="Search user by name, @username, or ID to appoint…"
              disabled={moderators.length >= maxMods}
            />
          </div>

          {searching && <p className="hm-empty">Searching registered members…</p>}

          {!searching && searchResults.length > 0 && (
            <div className="hm-search-results">
              {searchResults.slice(0, 6).map((u) => {
                const already = moderators.some((m) => m.uid === u.uid);
                return (
                  <div className="hm-row" key={u.uid}>
                    <span className="hm-avatar">
                      {u.photoURL ? (
                        <img src={u.photoURL} alt={u.displayName} referrerPolicy="no-referrer" />
                      ) : (
                        (u.displayName || 'M').slice(0, 1).toUpperCase()
                      )}
                    </span>
                    <div className="hm-meta">
                      <b>
                        {u.displayName}
                        <em className="hm-lv">LV.{Number(u.level ?? 0)}</em>
                        {u.vipLabel && <em className="hm-vip">{u.vipLabel}</em>}
                      </b>
                      <small>
                        {u.username ? `@${u.username} · ` : ''}ID {u.publicId || u.uid.slice(0, 8)}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="hm-action-btn is-primary"
                      disabled={already || busyUid === u.uid || moderators.length >= maxMods}
                      onClick={() => void addModerator(u.uid, u.displayName)}
                    >
                      <UserPlus size={13} />
                      <span>{already ? 'Added' : 'Appoint'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {loading ? (
            <p className="hm-empty">Loading moderators…</p>
          ) : moderators.length === 0 ? (
            <div className="hm-empty-card">
              <Shield size={22} />
              <b>No permanent moderators yet</b>
              <small>
                Appoint up to 10 trusted members from here or by tapping any viewer inside your live Party Room.
              </small>
            </div>
          ) : (
            <div className="hm-list">
              {moderators.map((mod) => (
                <div className="hm-row" key={mod.uid}>
                  <span className="hm-avatar">
                    {mod.photoURL ? (
                      <img src={mod.photoURL} alt={mod.name} referrerPolicy="no-referrer" />
                    ) : (
                      (mod.name || 'M').slice(0, 1).toUpperCase()
                    )}
                  </span>
                  <div className="hm-meta">
                    <b>
                      <span>{mod.name}</span>
                      <em className="hm-mod-tag">MOD</em>
                      <em className="hm-lv">LV.{Number(mod.level ?? 0)}</em>
                      {mod.vipLabel && <em className="hm-vip">{mod.vipLabel}</em>}
                    </b>
                    <small>
                      {mod.username ? `@${mod.username} · ` : ''}ID {mod.publicId}
                      {mod.appointedAt ? ` · Appointed ${new Date(mod.appointedAt).toLocaleDateString()}` : ''}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="hm-action-btn is-danger"
                    disabled={busyUid === mod.uid}
                    onClick={() => void removeModerator(mod)}
                  >
                    <ShieldOff size={13} />
                    <span>{busyUid === mod.uid ? '…' : 'Remove'}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="hm-section">
          <div className="hm-head-row">
            <div>
              <strong>Blocked & Temporarily Restricted Users</strong>
              <small>Restrictions apply across all your live Party Rooms and auto-expire when timed</small>
            </div>
            <button type="button" className="hm-refresh-btn" onClick={() => void loadData()} aria-label="Refresh blocked users">
              <RefreshCw size={14} />
            </button>
          </div>

          {loading ? (
            <p className="hm-empty">Loading restricted users…</p>
          ) : blocks.length === 0 ? (
            <div className="hm-empty-card">
              <Ban size={22} />
              <b>No blocked or restricted users</b>
              <small>Users you restrict for 24h, 15 days, or permanently block will appear here so you can unblock them anytime.</small>
            </div>
          ) : (
            <div className="hm-list">
              {blocks.map((blk) => (
                <div className="hm-row" key={blk.uid}>
                  <span className="hm-avatar">
                    {blk.photoURL ? (
                      <img src={blk.photoURL} alt={blk.name} referrerPolicy="no-referrer" />
                    ) : (
                      (blk.name || 'M').slice(0, 1).toUpperCase()
                    )}
                  </span>
                  <div className="hm-meta">
                    <b>
                      <span>{blk.name}</span>
                      <em className="hm-lv">LV.{Number(blk.level ?? 0)}</em>
                      <em className={blk.type === 'permanent_block' ? 'hm-ban-tag' : 'hm-temp-tag'}>
                        {blk.type === 'ban_24h' ? '24H BAN' : blk.type === 'ban_15d' ? '15D BAN' : 'BLOCKED'}
                      </em>
                    </b>
                    <small>
                      <Clock size={10} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 3 }} />
                      {formatRemaining(blk.expiresAtMs)} · ID {blk.publicId}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="hm-action-btn"
                    disabled={busyUid === blk.uid}
                    onClick={() => void unblockUser(blk)}
                  >
                    <Trash2 size={13} />
                    <span>{busyUid === blk.uid ? '…' : 'Unblock'}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

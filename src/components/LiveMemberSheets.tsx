import { useState } from 'react';
import {
  Ban,
  Eye,
  Flag,
  Heart,
  MessageCircle,
  Shield,
  ShieldCheck,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api, resolveMediaUrl } from '../lib/apiClient';
import { auth } from '../firebase';

export type LiveViewerPerson = {
  uid: string;
  name: string;
  username?: string;
  publicId?: string;
  photoURL?: string;
  level?: number;
  vipLabel?: string;
  isHost?: boolean;
  isModerator?: boolean;
};

type Props = {
  liveId: string;
  hostUid: string;
  isHost: boolean;
  isModerator: boolean;
  moderatorUids: string[];
  viewers: LiveViewerPerson[];
  viewersOpen: boolean;
  onCloseViewers: () => void;
  inspectedUser: LiveViewerPerson | null;
  onSelectUser: (u: LiveViewerPerson | null) => void;
  onVisitProfile?: (user: { uid: string; displayName?: string; photoURL?: string; username?: string }) => void;
  onOpenChat?: () => void;
  onRefreshStatus?: () => void;
  notify: (message: string) => void;
};

export default function LiveMemberSheets({
  liveId,
  hostUid,
  isHost,
  isModerator,
  moderatorUids,
  viewers,
  viewersOpen,
  onCloseViewers,
  inspectedUser,
  onSelectUser,
  onVisitProfile,
  onOpenChat,
  onRefreshStatus,
  notify,
}: Props) {
  const myUid = auth.currentUser?.uid || '';
  const [followState, setFollowState] = useState<'none' | 'following' | 'friends'>('none');
  const [busy, setBusy] = useState(false);
  const [dmOpen, setDmOpen] = useState(false);
  const [dmText, setDmText] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Harassment or abusive language');
  const [confirmBlock, setConfirmBlock] = useState<'kick_broadcast' | 'ban_24h' | 'ban_15d' | 'permanent_block' | null>(null);

  const getToken = () => auth.currentUser?.getIdToken() || Promise.resolve('');

  const handleToggleFollow = async () => {
    if (!inspectedUser || inspectedUser.uid === myUid || busy) return;
    setBusy(true);
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/party/room/follow', {
        firebaseToken,
        ownerUid: inspectedUser.uid,
      });
      const isFollowing = Boolean(res.data?.following);
      const isFriend = Boolean(res.data?.isFriend || res.data?.relationship === 'friends');
      setFollowState(isFriend ? 'friends' : isFollowing ? 'following' : 'none');
      notify(
        isFriend
          ? `You and ${inspectedUser.name} are now Friends!`
          : isFollowing
            ? `Following ${inspectedUser.name}`
            : `Unfollowed ${inspectedUser.name}`,
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update follow status.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendDm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectedUser || !dmText.trim() || busy) return;
    setBusy(true);
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/party/room/dm', {
        firebaseToken,
        targetUid: inspectedUser.uid,
        text: dmText.trim(),
      });
      setDmText('');
      setDmOpen(false);
      notify(
        res.data?.mode === 'chat'
          ? `Message sent to ${inspectedUser.name}.`
          : `Message request sent to ${inspectedUser.name}.`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMod = async () => {
    if (!inspectedUser || !isHost || busy) return;
    const currentlyMod = moderatorUids.includes(inspectedUser.uid);
    setBusy(true);
    try {
      const firebaseToken = await getToken();
      if (currentlyMod) {
        await api.post('/api/host/moderators/remove', { firebaseToken, targetUid: inspectedUser.uid });
        notify(`${inspectedUser.name} removed from Moderators.`);
      } else {
        await api.post('/api/host/moderators/add', { firebaseToken, targetUid: inspectedUser.uid });
        notify(`${inspectedUser.name} is now your Moderator.`);
      }
      onRefreshStatus?.();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update moderator role.');
    } finally {
      setBusy(false);
    }
  };

  const handleModerate = async (action: 'kick_broadcast' | 'ban_24h' | 'ban_15d' | 'permanent_block') => {
    if (!inspectedUser || !liveId || busy) return;
    setBusy(true);
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/live/moderate', {
        firebaseToken,
        liveId,
        targetUid: inspectedUser.uid,
        action,
      });
      notify(res.data?.message || 'Moderation action applied.');
      setConfirmBlock(null);
      onSelectUser(null);
      onRefreshStatus?.();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Moderation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReport = async () => {
    if (!inspectedUser || busy) return;
    setBusy(true);
    try {
      const firebaseToken = await getToken();
      await api.post('/api/live/report', {
        firebaseToken,
        liveId,
        targetUid: inspectedUser.uid,
        reason: reportReason,
      });
      setReportOpen(false);
      notify(`Report submitted for ${inspectedUser.name}.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not submit report.');
    } finally {
      setBusy(false);
    }
  };

  const targetIsSelf = Boolean(inspectedUser && inspectedUser.uid === myUid);
  const targetIsHost = Boolean(inspectedUser && (inspectedUser.isHost || inspectedUser.uid === hostUid));
  const targetIsMod = Boolean(inspectedUser && moderatorUids.includes(inspectedUser.uid));
  const canModerateTarget = Boolean(
    inspectedUser &&
      !targetIsSelf &&
      !targetIsHost &&
      (isHost || (isModerator && !targetIsMod)),
  );

  return (
    <>
      {/* VIEWER LIST BOTTOM SHEET */}
      {viewersOpen && (
        <div className="pp-cohost-sheet-backdrop" onClick={onCloseViewers}>
          <div className="pp-cohost-sheet pp-live-viewers-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="pp-cohost-sheet-head">
              <div>
                <b><Eye size={16} /> Live Viewers ({viewers.length})</b>
                <small>Tap any viewer to visit profile, follow, message or moderate.</small>
              </div>
              <button type="button" className="pp-cohost-close" onClick={onCloseViewers} aria-label="Close viewers">
                <X size={16} />
              </button>
            </div>
            <div className="pp-cohost-candidate-list">
              {viewers.length === 0 ? (
                <p className="pp-cohost-empty">No viewers listed yet. Active viewers appear here as they join.</p>
              ) : (
                viewers.map((v) => {
                  const avatar = resolveMediaUrl(v.photoURL || '');
                  const isMod = moderatorUids.includes(v.uid) || Boolean(v.isModerator);
                  return (
                    <button
                      type="button"
                      key={v.uid}
                      className="pp-cohost-candidate-row pp-viewer-list-btn"
                      onClick={() => {
                        onCloseViewers();
                        setFollowState('none');
                        setDmOpen(false);
                        setReportOpen(false);
                        setConfirmBlock(null);
                        onSelectUser({ ...v, isModerator: isMod });
                      }}
                    >
                      {avatar ? (
                        <img src={avatar} alt={v.name} referrerPolicy="no-referrer" />
                      ) : (
                        <span className="pp-viewer-fallback-dp">{(v.name || 'M').slice(0, 1).toUpperCase()}</span>
                      )}
                      <div className="pp-cohost-candidate-info">
                        <b>
                          {v.name}
                          {isMod && <em className="pp-mod-mini-badge">MOD</em>}
                        </b>
                        <small>
                          <span className="pp-cand-lv">LV.{Number(v.level ?? 0)}</span>
                          {v.vipLabel && <span className="pp-cand-vip">{v.vipLabel}</span>}
                          {v.publicId && <span>· ID: {v.publicId}</span>}
                        </small>
                      </div>
                      <Users size={14} className="pp-viewer-chevron" />
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* MEMBER PROFILE & HOST MODERATION ACTION SHEET */}
      {inspectedUser && (
        <div
          className="pp-cohost-sheet-backdrop"
          onClick={() => {
            setDmOpen(false);
            setReportOpen(false);
            setConfirmBlock(null);
            onSelectUser(null);
          }}
        >
          <div className="pp-cohost-sheet pp-live-member-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="pp-member-sheet-top">
              <button
                type="button"
                className="pp-member-sheet-identity"
                onClick={() => {
                  if (onVisitProfile) {
                    const target = inspectedUser;
                    onSelectUser(null);
                    onVisitProfile({
                      uid: target.uid,
                      displayName: target.name,
                      photoURL: target.photoURL,
                      username: target.username,
                    });
                  }
                }}
              >
                {resolveMediaUrl(inspectedUser.photoURL || '') ? (
                  <img
                    src={resolveMediaUrl(inspectedUser.photoURL || '')}
                    alt={inspectedUser.name}
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="pp-member-sheet-fallback">
                    {(inspectedUser.name || 'M').slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div>
                  <h4>
                    {inspectedUser.name}
                    {targetIsHost && <em className="pp-mod-mini-badge is-host">HOST</em>}
                    {!targetIsHost && targetIsMod && <em className="pp-mod-mini-badge">MOD</em>}
                  </h4>
                  <small>
                    LV.{Number(inspectedUser.level ?? 0)}
                    {inspectedUser.vipLabel ? ` · ${inspectedUser.vipLabel}` : ''}
                    {inspectedUser.publicId ? ` · ID: ${inspectedUser.publicId}` : ''}
                  </small>
                </div>
              </button>
              <button
                type="button"
                className="pp-cohost-close"
                onClick={() => onSelectUser(null)}
                aria-label="Close user sheet"
              >
                <X size={16} />
              </button>
            </div>

            <div className="pp-member-action-grid">
              {onVisitProfile && (
                <button
                  type="button"
                  className="pp-member-act-btn is-primary"
                  onClick={() => {
                    const target = inspectedUser;
                    onSelectUser(null);
                    onVisitProfile({
                      uid: target.uid,
                      displayName: target.name,
                      photoURL: target.photoURL,
                      username: target.username,
                    });
                  }}
                >
                  <UserCheck size={14} /> Visit Profile
                </button>
              )}

              {!targetIsSelf && (
                <button
                  type="button"
                  className={`pp-member-act-btn ${followState !== 'none' ? 'is-following' : ''}`}
                  disabled={busy}
                  onClick={() => void handleToggleFollow()}
                >
                  {followState === 'friends' ? (
                    <><Heart size={14} fill="currentColor" /> Friends</>
                  ) : followState === 'following' ? (
                    <><UserCheck size={14} /> Following</>
                  ) : (
                    <><UserPlus size={14} /> Follow</>
                  )}
                </button>
              )}

              {!targetIsSelf && (
                <button
                  type="button"
                  className="pp-member-act-btn"
                  onClick={() => {
                    if (dmOpen && onOpenChat) {
                      onSelectUser(null);
                      onOpenChat();
                    } else {
                      setDmOpen((v) => !v);
                      setReportOpen(false);
                    }
                  }}
                >
                  <MessageCircle size={14} /> Message
                </button>
              )}

              {!targetIsSelf && (
                <button
                  type="button"
                  className="pp-member-act-btn"
                  onClick={() => {
                    setReportOpen((v) => !v);
                    setDmOpen(false);
                  }}
                >
                  <Flag size={14} /> Report
                </button>
              )}
            </div>

            {dmOpen && !targetIsSelf && (
              <form className="pp-member-dm-form" onSubmit={handleSendDm}>
                <input
                  value={dmText}
                  onChange={(e) => setDmText(e.target.value)}
                  placeholder={`Message ${inspectedUser.name}…`}
                  maxLength={300}
                />
                <button type="submit" disabled={busy || !dmText.trim()}>
                  Send
                </button>
              </form>
            )}

            {reportOpen && !targetIsSelf && (
              <div className="pp-member-report-box">
                <select value={reportReason} onChange={(e) => setReportReason(e.target.value)}>
                  <option value="Harassment or abusive language">Harassment or abusive language</option>
                  <option value="Spam or scam links">Spam or scam links</option>
                  <option value="Inappropriate content">Inappropriate content</option>
                  <option value="Impersonation or fake profile">Impersonation or fake profile</option>
                </select>
                <button type="button" disabled={busy} onClick={() => void handleReport()}>
                  Submit Report
                </button>
              </div>
            )}

            {canModerateTarget && (
              <div className="pp-member-mod-section">
                <small className="pp-member-mod-heading">
                  <Shield size={12} /> Host &amp; Moderation Controls
                </small>
                <div className="pp-member-mod-grid">
                  {isHost && (
                    <button
                      type="button"
                      className="pp-member-act-btn is-mod"
                      disabled={busy}
                      onClick={() => void handleToggleMod()}
                    >
                      <ShieldCheck size={14} /> {targetIsMod ? 'Remove Mod' : 'Make Moderator'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="pp-member-act-btn is-warn"
                    disabled={busy}
                    onClick={() => setConfirmBlock('kick_broadcast')}
                  >
                    <UserMinus size={14} /> Kick
                  </button>
                  <button
                    type="button"
                    className="pp-member-act-btn is-danger"
                    disabled={busy}
                    onClick={() => setConfirmBlock('ban_24h')}
                  >
                    <Ban size={14} /> Ban 24h
                  </button>
                  <button
                    type="button"
                    className="pp-member-act-btn is-danger"
                    disabled={busy}
                    onClick={() => setConfirmBlock('permanent_block')}
                  >
                    <Ban size={14} /> Block Permanently
                  </button>
                </div>

                {confirmBlock && (
                  <div className="pp-member-confirm-inline">
                    <span>
                      Confirm{' '}
                      <b>
                        {confirmBlock === 'kick_broadcast'
                          ? 'Kick from Live'
                          : confirmBlock === 'ban_24h'
                            ? '24-Hour Ban'
                            : confirmBlock === 'ban_15d'
                              ? '15-Day Ban'
                              : 'Permanent Block'}
                      </b>{' '}
                      for {inspectedUser.name}?
                    </span>
                    <div>
                      <button type="button" onClick={() => setConfirmBlock(null)} disabled={busy}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="is-danger"
                        disabled={busy}
                        onClick={() => void handleModerate(confirmBlock)}
                      >
                        {busy ? 'Applying…' : 'Confirm'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

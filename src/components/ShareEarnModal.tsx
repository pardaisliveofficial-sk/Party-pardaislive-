import { useState } from 'react';
import {
  Check,
  Copy,
  Diamond,
  Gift,
  MessageCircle,
  Share2,
  Sparkles,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { api } from '../lib/apiClient';

export type InvitedFriendRecord = {
  inviteeUid: string;
  inviteeName: string;
  inviteePhoto: string;
  rewardDiamonds: number;
  status: string;
  createdAt: string | null;
};

export type ReferralSummary = {
  referralCode: string;
  rewardPerInvite: number;
  referralCount: number;
  totalEarnedDiamonds: number;
  earningDiamonds: number;
  alreadyReferred: boolean;
  referredByCode: string | null;
  invitedFriends: InvitedFriendRecord[];
};

type Props = {
  summary: ReferralSummary;
  loading: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onOpenWallet: () => void;
  notify: (msg: string) => void;
};

export function ShareEarnModal({
  summary,
  loading,
  onClose,
  onRefresh,
  onOpenWallet,
  notify,
}: Props) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [claimCodeInput, setClaimCodeInput] = useState('');
  const [claimBusy, setClaimBusy] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const inviteLink = summary.referralCode
    ? `${origin}/?ref=${encodeURIComponent(summary.referralCode)}`
    : origin;

  const shareText = `Join me on Pardais Party! Register with my invite code ${summary.referralCode} using this link: ${inviteLink}`;
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  const copyText = async (text: string, type: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      if (type === 'code') {
        setCopiedCode(true);
        notify(`Invite code copied: ${summary.referralCode}`);
        window.setTimeout(() => setCopiedCode(false), 1800);
      } else {
        setCopiedLink(true);
        notify('Invite link copied! Share it with friends to earn +500 Diamonds.');
        window.setTimeout(() => setCopiedLink(false), 1800);
      }
    } catch {
      notify(type === 'code' ? `Invite code: ${summary.referralCode}` : inviteLink);
    }
  };

  const handleNativeShare = async () => {
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Join Pardais Party — Live Voice & Video Rooms',
          text: `Register on Pardais Party using my invite code ${summary.referralCode}!`,
          url: inviteLink,
        });
        return;
      }
      await copyText(inviteLink, 'link');
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') {
        await copyText(inviteLink, 'link');
      }
    }
  };

  const handleClaimManualCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = claimCodeInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned || cleaned.length < 4) {
      notify('Enter a valid friend invite code (e.g. PP7A9K2M).');
      return;
    }
    const user = auth.currentUser;
    if (!user) {
      notify('Please sign in first.');
      return;
    }
    setClaimBusy(true);
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/referral/claim', { firebaseToken, code: cleaned, auto: false });
      const inviterName = String(res.data?.inviterName || 'your friend');
      notify(`Invite linked! +500 Diamonds rewarded directly to ${inviterName}'s Earning Wallet.`);
      setClaimCodeInput('');
      await onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not apply invite code.');
    } finally {
      setClaimBusy(false);
    }
  };

  return (
    <div className="profile-modal-backdrop" onClick={onClose}>
      <section
        className="profile-editor-modal pp-home-sheet-modal pp-share-earn-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <div>
            <span className="eyebrow">PARDAIS PARTY · REFERRAL PROGRAM</span>
            <h2>
              <Gift /> Share &amp; Earn
            </h2>
          </div>
          <button type="button" aria-label="Close Share and Earn" onClick={onClose}>
            <X />
          </button>
        </header>

        <div className="pp-se-scroll">
          <div className="pp-se-hero">
            <div className="pp-se-hero-badge">
              <Sparkles size={13} /> DIRECT EARNING WALLET REWARD
            </div>
            <h3>
              Invite 1 Friend, Get{' '}
              <span>
                +{summary.rewardPerInvite.toLocaleString()} <Diamond size={17} /> Diamonds
              </span>
            </h3>
            <p>
              When your friend registers on Pardais Party using your invite link or code, the app automatically credits{' '}
              <strong>500 Diamonds</strong> straight into your Earning Wallet.
            </p>
            <div className="pp-se-steps">
              <div>
                <b>1</b>
                <span>Share Link</span>
              </div>
              <div>
                <b>2</b>
                <span>Friend Registers</span>
              </div>
              <div>
                <b>3</b>
                <span>+500 💎 Credited</span>
              </div>
            </div>
          </div>

          <div className="pp-se-kpi-grid">
            <div className="pp-se-kpi-card">
              <span className="pp-se-kpi-icon is-friends">
                <Users size={16} />
              </span>
              <strong>{summary.referralCount.toLocaleString()}</strong>
              <small>Friends Joined</small>
            </div>
            <div className="pp-se-kpi-card">
              <span className="pp-se-kpi-icon is-diamonds">
                <Diamond size={16} />
              </span>
              <strong>{summary.totalEarnedDiamonds.toLocaleString()}</strong>
              <small>Referral Diamonds</small>
            </div>
          </div>

          <button type="button" className="pp-se-wallet-strip" onClick={onOpenWallet}>
            <span>
              <Wallet size={16} />
              <span>
                <b>Earning Wallet Balance</b>
                <small>{summary.earningDiamonds.toLocaleString()} Diamonds available</small>
              </span>
            </span>
            <em>Open Wallet →</em>
          </button>

          <div className="pp-se-code-panel">
            <div className="pp-se-code-row">
              <div>
                <small>YOUR PERSONAL INVITE CODE</small>
                <strong>{loading && !summary.referralCode ? 'Generating…' : summary.referralCode || '—'}</strong>
              </div>
              <button
                type="button"
                className="pp-se-copy-btn"
                disabled={!summary.referralCode}
                onClick={() => void copyText(summary.referralCode, 'code')}
              >
                {copiedCode ? <Check size={15} /> : <Copy size={15} />}
                {copiedCode ? 'Copied' : 'Copy Code'}
              </button>
            </div>

            <div className="pp-se-link-box">
              <span title={inviteLink}>{inviteLink}</span>
              <button
                type="button"
                aria-label="Copy invite link"
                disabled={!summary.referralCode}
                onClick={() => void copyText(inviteLink, 'link')}
              >
                {copiedLink ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>

            <div className="pp-se-share-actions">
              <button
                type="button"
                className="pp-se-share-primary"
                disabled={!summary.referralCode}
                onClick={() => void handleNativeShare()}
              >
                <Share2 size={16} /> Share Invite Link
              </button>
              <a
                className="pp-se-share-whatsapp"
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={16} /> WhatsApp
              </a>
            </div>
          </div>

          {!summary.alreadyReferred ? (
            <form className="pp-se-claim-box" onSubmit={(e) => void handleClaimManualCode(e)}>
              <div className="pp-se-claim-head">
                <UserPlus size={15} />
                <div>
                  <b>Invited by a friend?</b>
                  <small>Enter their invite code to credit +500 Diamonds to their Earning Wallet</small>
                </div>
              </div>
              <div className="pp-se-claim-row">
                <input
                  value={claimCodeInput}
                  maxLength={24}
                  onChange={(e) => setClaimCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="Enter code (e.g. PP7A9K2M)"
                />
                <button type="submit" disabled={claimBusy || claimCodeInput.trim().length < 4}>
                  {claimBusy ? 'Applying…' : 'Apply'}
                </button>
              </div>
            </form>
          ) : (
            <div className="pp-se-linked-note">
              <Check size={15} />
              <span>
                You joined with invite code <b>{summary.referredByCode || 'Applied'}</b> (+500 Diamonds credited to your inviter).
              </span>
            </div>
          )}

          <div className="pp-se-history">
            <div className="pp-se-history-head">
              <h4>Invited Friends ({summary.invitedFriends.length})</h4>
              <span>+500 💎 each</span>
            </div>
            {summary.invitedFriends.length > 0 ? (
              <div className="pp-se-history-list">
                {summary.invitedFriends.map((friend) => {
                  const initials = friend.inviteeName.trim().slice(0, 1).toUpperCase() || 'P';
                  return (
                    <article key={friend.inviteeUid} className="pp-se-friend-row">
                      <span className="pp-se-friend-dp">
                        {friend.inviteePhoto ? (
                          <img src={friend.inviteePhoto} alt={friend.inviteeName} referrerPolicy="no-referrer" />
                        ) : (
                          initials
                        )}
                      </span>
                      <div className="pp-se-friend-info">
                        <b>{friend.inviteeName}</b>
                        <small>
                          {friend.createdAt
                            ? `Registered ${new Date(friend.createdAt).toLocaleDateString()}`
                            : 'Registered member'}
                        </small>
                      </div>
                      <strong className="pp-se-friend-reward">
                        +{friend.rewardDiamonds.toLocaleString()} 💎
                      </strong>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="pp-se-empty">
                <Users size={22} />
                <b>No friends registered yet</b>
                <small>Share your invite link above — each new registration credits +500 Diamonds straight to your Earning Wallet.</small>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

import { useEffect, useState, useCallback } from 'react';
import { Gift, Check, Clock, Coins, Sparkles, ChevronDown, ChevronUp } from 'lucide-react';
import { api } from '../lib/apiClient';
import { auth } from '../firebase';

const CHECKIN_SCHEDULE = [50, 100, 150, 300, 500, 800, 1500];

type CheckinStatus = {
  streakDay: number; // 0..6 completed days in current 7-day cycle
  nextDay: number; // 1..7 next claimable day
  nextReward: number;
  canClaim: boolean;
  nextClaimAt: string | null;
  remainingMs: number;
  totalClaimedCoins: number;
  schedule: number[];
};

type Props = {
  signedIn: boolean;
  onBalanceUpdated: (coinBalance: number) => void;
  notify: (msg: string) => void;
  alwaysExpanded?: boolean;
};

function formatCountdown(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function DailyCheckinCard({ signedIn, onBalanceUpdated, notify, alwaysExpanded = false }: Props) {
  const [status, setStatus] = useState<CheckinStatus>({
    streakDay: 0,
    nextDay: 1,
    nextReward: 50,
    canClaim: true,
    nextClaimAt: null,
    remainingMs: 0,
    totalClaimedCoins: 0,
    schedule: CHECKIN_SCHEDULE,
  });
  const [expanded, setExpanded] = useState(alwaysExpanded);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [remainingMs, setRemainingMs] = useState(0);

  const loadStatus = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/checkin/status', { firebaseToken });
      const data = res.data || {};
      const nextRem = Math.max(0, Number(data.remainingMs || 0));
      setStatus({
        streakDay: Number(data.streakDay || 0),
        nextDay: Number(data.nextDay || 1),
        nextReward: Number(data.nextReward || CHECKIN_SCHEDULE[0]),
        canClaim: Boolean(data.canClaim),
        nextClaimAt: data.nextClaimAt || null,
        remainingMs: nextRem,
        totalClaimedCoins: Number(data.totalClaimedCoins || 0),
        schedule: Array.isArray(data.schedule) && data.schedule.length === 7 ? data.schedule : CHECKIN_SCHEDULE,
      });
      setRemainingMs(nextRem);
      setLoaded(true);
    } catch {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    void loadStatus();
  }, [signedIn, loadStatus]);

  useEffect(() => {
    if (remainingMs <= 0) return;
    const timer = window.setInterval(() => {
      setRemainingMs((prev) => {
        if (prev <= 1000) {
          void loadStatus();
          return 0;
        }
        return prev - 1000;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [remainingMs > 0, loadStatus]);

  const handleClaim = async () => {
    const user = auth.currentUser;
    if (!user) {
      notify('Please sign in first to claim Daily Check-in Coins.');
      return;
    }
    if (!status.canClaim && remainingMs > 0) {
      setExpanded((v) => !v);
      notify(`Next check-in unlocks in ${formatCountdown(remainingMs)}`);
      return;
    }
    setBusy(true);
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/checkin/claim', { firebaseToken });
      const data = res.data || {};
      const reward = Number(data.rewardCoins || status.nextReward);
      if (typeof data.coinBalance === 'number') {
        onBalanceUpdated(data.coinBalance);
      }
      notify(`+${reward.toLocaleString()} Coins added to your Gifting Wallet!`);
      setExpanded(true);
      await loadStatus();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not claim today’s check-in reward.');
      await loadStatus();
    } finally {
      setBusy(false);
    }
  };

  const canClaimNow = status.canClaim || remainingMs <= 0;
  const schedule = status.schedule;
  const showLadder = alwaysExpanded || expanded;

  return (
    <section className={`pp-checkin-card ${canClaimNow ? 'is-ready' : 'is-claimed'}`}>
      <div className="pp-checkin-header">
        <button
          type="button"
          className="pp-checkin-main-trigger"
          onClick={() => {
            if (!alwaysExpanded) setExpanded((v) => !v);
          }}
          aria-expanded={showLadder}
        >
          <span className="pp-checkin-icon">
            <Gift size={20} />
          </span>
          <span className="pp-checkin-copy">
            <strong>
              Daily Check-In Rewards
              <em>Day {status.nextDay} / 7</em>
            </strong>
            <small>
              {canClaimNow
                ? `Claim +${status.nextReward.toLocaleString()} free Coins to your Gifting Wallet`
                : `Claimed · Next reward in ${formatCountdown(remainingMs)}`}
            </small>
          </span>
        </button>

        <div className="pp-checkin-actions">
          <button
            type="button"
            className={`pp-checkin-claim-btn ${canClaimNow ? 'is-active' : 'is-done'}`}
            disabled={busy || (!canClaimNow && !loaded)}
            onClick={() => void handleClaim()}
          >
            {busy ? (
              'Claiming…'
            ) : canClaimNow ? (
              <>
                <Sparkles size={14} /> Claim +{status.nextReward}
              </>
            ) : (
              <>
                <Check size={14} /> Claimed
              </>
            )}
          </button>
          {!alwaysExpanded && (
            <button
              type="button"
              className="pp-checkin-expand-btn"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? 'Collapse check-in ladder' : 'Expand check-in ladder'}
            >
              {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          )}
        </div>
      </div>

      {showLadder && (
        <div className="pp-checkin-ladder">
          <div className="pp-checkin-grid">
            {schedule.map((coins, index) => {
              const dayNum = index + 1;
              const isCompleted = dayNum <= status.streakDay;
              const isCurrent = dayNum === status.nextDay;
              return (
                <button
                  type="button"
                  key={dayNum}
                  className={`pp-checkin-day${isCompleted ? ' is-completed' : ''}${isCurrent ? ' is-current' : ''}${dayNum === 7 ? ' is-grand' : ''}`}
                  disabled={busy || !isCurrent || !canClaimNow}
                  onClick={() => {
                    if (isCurrent && canClaimNow) void handleClaim();
                  }}
                >
                  <span className="pp-day-label">Day {dayNum}</span>
                  <span className="pp-day-coin">
                    {isCompleted ? <Check size={15} strokeWidth={3} /> : <Coins size={15} />}
                  </span>
                  <b>+{coins.toLocaleString()}</b>
                </button>
              );
            })}
          </div>
          <div className="pp-checkin-footer">
            <span>
              <Clock size={12} />
              {canClaimNow
                ? '24-hour cooldown starts after each claim'
                : `Next claim unlocks in ${formatCountdown(remainingMs)}`}
            </span>
            <b>Total claimed: {status.totalClaimedCoins.toLocaleString()} Coins</b>
          </div>
        </div>
      )}
    </section>
  );
}

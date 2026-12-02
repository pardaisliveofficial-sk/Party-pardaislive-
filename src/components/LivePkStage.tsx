import { useEffect, useRef, useState, type RefObject } from 'react';
import { Crown, Flame, Gift, Heart, MicOff, Plus, RotateCcw, Sparkles, Swords, Trophy, VideoOff, Zap } from 'lucide-react';
import { resolveMediaUrl } from '../lib/apiClient';

export type PkHostInfo = {
  uid: string;
  displayName: string;
  photoURL?: string;
  level?: number;
  publicId?: string;
  cameraOn?: boolean;
  micOn?: boolean;
  winStreak?: number;
};

export type PkTopGifter = {
  uid: string;
  name: string;
  photoURL?: string;
  coins: number;
};

export type PkLatestGift = {
  id?: string;
  senderUid: string;
  senderName: string;
  senderPhoto?: string;
  giftName: string;
  comboQuantity: number;
  totalCoins: number;
  targetSide: 'left' | 'right';
  targetHostName?: string;
  imageUrl?: string;
  effectiveMultiplier?: number;
  pkScoreAdded?: number;
  createdAtMs: number;
};

export type PkActiveBooster = {
  active: boolean;
  type: 'host_win' | 'gifter_milestone';
  activatedByUid: string;
  activatedByName: string;
  startedAtMs: number;
  endsAtMs: number;
};

export type PkSessionConfig = {
  matchDurationSec?: number;
  auto3xStartElapsedSec?: number;
  auto3xDurationSec?: number;
  auto3xMultiplier?: number;
  doubleTapBasePoints?: number;
  boosterDurationSec?: number;
  boosterMultiplier?: number;
  maxMultiplier?: number;
  hostWinBoosterThresholdCoins?: number;
  gifterMilestoneCoins?: number;
  gloveAssetUrl?: string;
};

export type PkSessionData = {
  id: string;
  matchId?: string | null;
  channel: string;
  status: 'cohost' | 'pk_pending' | 'pk_active' | 'pk_ended' | 'ended';
  leftLiveId: string;
  leftUid: string;
  leftAgoraUid: number;
  leftHost: PkHostInfo;
  rightLiveId: string;
  rightUid: string;
  rightAgoraUid: number;
  rightHost: PkHostInfo;
  pkRequestedByUid?: string | null;
  pkRequestedByName?: string | null;
  pkStartedAtMs?: number;
  pkStartedAt?: string | null;
  pkEndsAtMs?: number;
  pkEndsAt?: string | null;
  pkDurationSec?: number;
  leftScore: number;
  rightScore: number;
  leftGiftCoins?: number;
  rightGiftCoins?: number;
  leftDoubleTapScore?: number;
  rightDoubleTapScore?: number;
  leftFloatingHearts?: number;
  rightFloatingHearts?: number;
  leftMultiplier?: number;
  rightMultiplier?: number;
  auto3xActive?: boolean;
  auto3xRemainingSec?: number;
  leftBooster?: PkActiveBooster | null;
  rightBooster?: PkActiveBooster | null;
  leftBoosterActive?: boolean;
  leftBoosterRemainingSec?: number;
  rightBoosterActive?: boolean;
  rightBoosterRemainingSec?: number;
  leftTopGifters?: PkTopGifter[];
  rightTopGifters?: PkTopGifter[];
  gifterMatchCoins?: Record<string, number>;
  latestGift?: PkLatestGift | null;
  winnerSide?: 'left' | 'right' | 'draw' | null;
  winnerUid?: string | null;
  hostWinBoosterAwarded?: boolean;
  leftStreakAfter?: number;
  rightStreakAfter?: number;
  pkConfig?: PkSessionConfig;
  serverNowMs?: number;
};

export type PkMvpItem = {
  rank: number;
  uid: string;
  name: string;
  photoURL?: string;
  level?: number;
  totalCoins: number;
};

type TapBurst = {
  id: number;
  side: 'left' | 'right';
  points: number;
  mult: number;
  xPct: number;
  yPct: number;
};

type Props = {
  session: PkSessionData;
  isHost: boolean;
  currentUid: string;
  leftVideoRef: RefObject<HTMLDivElement | null>;
  rightVideoRef: RefObject<HTMLDivElement | null>;
  showPreMatchInviteCard?: boolean;
  pkBusy?: boolean;
  mvps: PkMvpItem[];
  onSendPkRequest?: () => void;
  onCancelPreMatchCard?: () => void;
  onRespondPk?: (decision: 'accept' | 'decline' | 'cancel') => void;
  onReturnToCohost?: () => void;
  onFollowHost?: (uid: string) => void;
  onSideDoubleTap?: (side: 'left' | 'right') => void;
};

function formatCompact(n: number): string {
  const v = Math.max(0, Math.floor(Number(n || 0)));
  if (v >= 1_000_000) return (v / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (v >= 1_000) return (v / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return v.toLocaleString();
}

function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function playCountdownBeep(sec: number) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = sec === 1 ? 980 : 660 + (5 - sec) * 55;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.17);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 240);
  } catch {
    // Ignore browser autoplay restrictions
  }
}

export default function LivePkStage({
  session,
  isHost,
  currentUid,
  leftVideoRef,
  rightVideoRef,
  showPreMatchInviteCard = false,
  pkBusy = false,
  mvps,
  onSendPkRequest,
  onCancelPreMatchCard,
  onRespondPk,
  onReturnToCohost,
  onFollowHost,
  onSideDoubleTap,
}: Props) {
  const clockOffsetRef = useRef(0);
  const lastBeepSecRef = useRef(0);
  const lastTapRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
  const [tapBursts, setTapBursts] = useState<TapBurst[]>([]);
  const [hideResultOverlay, setHideResultOverlay] = useState(false);

  const [tickState, setTickState] = useState({
    remainingSec: 300,
    auto3xActive: false,
    auto3xRemainingSec: 0,
    leftBoosterRemainingSec: 0,
    rightBoosterRemainingSec: 0,
  });

  // Synchronize clock offset with authoritative serverNowMs
  useEffect(() => {
    if (session.serverNowMs && session.serverNowMs > 0) {
      clockOffsetRef.current = session.serverNowMs - Date.now();
    }
  }, [session.serverNowMs]);

  // Reset result modal visibility when a new match starts or ends
  useEffect(() => {
    if (session.status === 'pk_ended') {
      setHideResultOverlay(false);
    }
  }, [session.status, session.matchId]);

  useEffect(() => {
    if (session.status !== 'pk_active') {
      lastBeepSecRef.current = 0;
      setTickState({
        remainingSec: session.status === 'pk_ended' ? 0 : Number(session.pkDurationSec || 300),
        auto3xActive: false,
        auto3xRemainingSec: 0,
        leftBoosterRemainingSec: 0,
        rightBoosterRemainingSec: 0,
      });
      return;
    }

    const startMs = Number(session.pkStartedAtMs || (session.pkStartedAt ? Date.parse(session.pkStartedAt) : 0));
    const endsAtMs = Number(session.pkEndsAtMs || (session.pkEndsAt ? Date.parse(session.pkEndsAt) : 0));
    const auto3xStartSec = Number(session.pkConfig?.auto3xStartElapsedSec ?? 120);
    const auto3xDurSec = Number(session.pkConfig?.auto3xDurationSec ?? 60);
    const leftBoosterEndsMs = Number(session.leftBooster?.endsAtMs || 0);
    const rightBoosterEndsMs = Number(session.rightBooster?.endsAtMs || 0);

    const tick = () => {
      const nowMs = Date.now() + clockOffsetRef.current;
      const rem = endsAtMs > 0 ? Math.max(0, Math.ceil((endsAtMs - nowMs) / 1000)) : 0;

      const auto3xStartMs = startMs > 0 ? startMs + auto3xStartSec * 1000 : 0;
      const auto3xEndMs = auto3xStartMs + auto3xDurSec * 1000;
      const autoActive = startMs > 0 && auto3xDurSec > 0 && nowMs >= auto3xStartMs && nowMs < auto3xEndMs && rem > 0;
      const autoRem = autoActive ? Math.max(0, Math.ceil((auto3xEndMs - nowMs) / 1000)) : 0;

      const lBoostRem = session.leftBooster?.active && leftBoosterEndsMs > nowMs && rem > 0
        ? Math.max(0, Math.ceil((leftBoosterEndsMs - nowMs) / 1000))
        : 0;
      const rBoostRem = session.rightBooster?.active && rightBoosterEndsMs > nowMs && rem > 0
        ? Math.max(0, Math.ceil((rightBoosterEndsMs - nowMs) / 1000))
        : 0;

      if (rem >= 1 && rem <= 5 && rem !== lastBeepSecRef.current) {
        lastBeepSecRef.current = rem;
        playCountdownBeep(rem);
      }

      setTickState({
        remainingSec: rem,
        auto3xActive: autoActive,
        auto3xRemainingSec: autoRem,
        leftBoosterRemainingSec: lBoostRem,
        rightBoosterRemainingSec: rBoostRem,
      });
    };

    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [
    session.status,
    session.pkStartedAtMs,
    session.pkStartedAt,
    session.pkEndsAtMs,
    session.pkEndsAt,
    session.pkDurationSec,
    session.pkConfig?.auto3xStartElapsedSec,
    session.pkConfig?.auto3xDurationSec,
    session.leftBooster?.active,
    session.leftBooster?.endsAtMs,
    session.rightBooster?.active,
    session.rightBooster?.endsAtMs,
  ]);

  const leftScore = Math.max(0, Math.floor(Number(session.leftScore || 0)));
  const rightScore = Math.max(0, Math.floor(Number(session.rightScore || 0)));
  const totalScore = leftScore + rightScore;
  const leftPercent = totalScore > 0 ? Math.min(86, Math.max(14, Math.round((leftScore / totalScore) * 100))) : 50;

  const isPkActive = session.status === 'pk_active';
  const isPkPending = session.status === 'pk_pending';
  const isPkEnded = session.status === 'pk_ended';
  const iAmRequester = Boolean(session.pkRequestedByUid && session.pkRequestedByUid === currentUid);
  const showPreMatchOverlay = isPkPending || (isHost && showPreMatchInviteCard && session.status === 'cohost');

  const maxMult = Number(session.pkConfig?.maxMultiplier ?? 3);
  const autoMult = Number(session.pkConfig?.auto3xMultiplier ?? 3);
  const boostMult = Number(session.pkConfig?.boosterMultiplier ?? 3);
  const dtBasePts = Number(session.pkConfig?.doubleTapBasePoints ?? 3);

  const leftEffectiveMult = isPkActive
    ? Math.min(
        maxMult,
        Math.max(
          1,
          tickState.auto3xActive ? autoMult : 1,
          tickState.leftBoosterRemainingSec > 0 ? boostMult : 1
        )
      )
    : 1;
  const rightEffectiveMult = isPkActive
    ? Math.min(
        maxMult,
        Math.max(
          1,
          tickState.auto3xActive ? autoMult : 1,
          tickState.rightBoosterRemainingSec > 0 ? boostMult : 1
        )
      )
    : 1;

  const leftName = session.leftHost?.displayName || 'Host A';
  const rightName = session.rightHost?.displayName || 'Host B';
  const partnerName = currentUid === session.leftUid ? rightName : leftName;
  const myName = currentUid === session.leftUid ? leftName : rightName;

  const leftStreak = Math.max(0, Number(session.leftHost?.winStreak ?? session.leftStreakAfter ?? 0));
  const rightStreak = Math.max(0, Number(session.rightHost?.winStreak ?? session.rightStreakAfter ?? 0));

  const leftHearts = Math.max(0, Number(session.leftFloatingHearts || 0));
  const rightHearts = Math.max(0, Number(session.rightFloatingHearts || 0));

  const leftGifters = Array.isArray(session.leftTopGifters) ? session.leftTopGifters.slice(0, 3) : [];
  const rightGifters = Array.isArray(session.rightTopGifters) ? session.rightTopGifters.slice(0, 3) : [];

  const latestGift =
    session.latestGift && Date.now() - Number(session.latestGift.createdAtMs || 0) < 12000
      ? session.latestGift
      : null;

  const gloveAssetUrl = session.pkConfig?.gloveAssetUrl || '';

  const triggerSideDoubleTap = (side: 'left' | 'right', e: React.MouseEvent<HTMLDivElement>) => {
    if (!isPkActive || tickState.remainingSec <= 0 || !onSideDoubleTap) return;
    if ((e.target as HTMLElement).closest('button,a,input')) return;
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const xPct = Math.min(84, Math.max(16, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
    const yPct = Math.min(78, Math.max(20, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100));
    const mult = side === 'left' ? leftEffectiveMult : rightEffectiveMult;
    const pts = dtBasePts * mult;

    const burstId = Date.now() + Math.random();
    setTapBursts((prev) => [...prev.slice(-14), { id: burstId, side, points: pts, mult, xPct, yPct }]);
    onSideDoubleTap(side);
  };

  const handleSidePointerTap = (side: 'left' | 'right', e: React.MouseEvent<HTMLDivElement>) => {
    if (!isPkActive || tickState.remainingSec <= 0 || !onSideDoubleTap) return;
    if ((e.target as HTMLElement).closest('button,a,input')) return;
    const now = Date.now();
    const prev = lastTapRef.current[side];
    if (now - prev > 40 && now - prev < 340) {
      lastTapRef.current[side] = 0;
      triggerSideDoubleTap(side, e);
    } else {
      lastTapRef.current[side] = now;
    }
  };

  // Match result perspective
  const mySide: 'left' | 'right' | null =
    currentUid === session.leftUid ? 'left' : currentUid === session.rightUid ? 'right' : null;
  const winnerSide = session.winnerSide || null;
  const iWon = Boolean(isPkEnded && mySide && winnerSide === mySide);
  const iLost = Boolean(isPkEnded && mySide && winnerSide && winnerSide !== 'draw' && winnerSide !== mySide);
  const isDraw = Boolean(isPkEnded && winnerSide === 'draw');
  const winnerName = winnerSide === 'left' ? leftName : winnerSide === 'right' ? rightName : '';
  const winnerStreak = winnerSide === 'left' ? leftStreak : winnerSide === 'right' ? rightStreak : 0;

  // Arrange MVP podium: #2 left, #1 center, #3 right
  const podiumOrder: (PkMvpItem | null)[] = [mvps[1] || null, mvps[0] || null, mvps[2] || null];

  return (
    <div className={`pp-pk-stage-root ${isPkActive ? 'is-pk-live' : ''} ${showPreMatchOverlay ? 'is-prematch' : ''}`}>
      {/* Top Dual-Color PK Score Progress Bar + Countdown Pill */}
      {(isPkActive || isPkEnded) && (
        <div className="pp-pk-score-wrap">
          <div className="pp-pk-score-bar">
            <div className="pp-pk-bar-left" style={{ width: `${leftPercent}%` }}>
              <span>{leftScore.toLocaleString()}</span>
              {isPkActive && leftEffectiveMult > 1 && (
                <em className="pp-pk-bar-mult">{leftEffectiveMult}X</em>
              )}
            </div>
            <div className="pp-pk-bar-spark" style={{ left: `${leftPercent}%` }}>
              <Zap size={12} fill="currentColor" />
            </div>
            <div className="pp-pk-bar-right" style={{ width: `${100 - leftPercent}%` }}>
              {isPkActive && rightEffectiveMult > 1 && (
                <em className="pp-pk-bar-mult">{rightEffectiveMult}X</em>
              )}
              <span>{rightScore.toLocaleString()}</span>
            </div>
          </div>
          <div className={`pp-pk-timer-pill ${tickState.auto3xActive ? 'is-3x-hot' : ''} ${isPkActive && tickState.remainingSec <= 5 ? 'is-final-5' : ''}`}>
            <Swords size={12} />
            <b>{isPkEnded ? 'PK ENDED' : `PK ${formatCountdown(tickState.remainingSec)}`}</b>
          </div>

          {/* Automatic 3rd-Minute 3X Lightning Banner */}
          {isPkActive && tickState.auto3xActive && (
            <div className="pp-pk-auto3x-banner" role="status">
              <Zap size={14} fill="currentColor" />
              <strong>3X SCORE ACTIVE!</strong>
              <span className="pp-pk-auto3x-timer">00:{String(tickState.auto3xRemainingSec).padStart(2, '0')}</span>
              <em>AUTO 3X</em>
            </div>
          )}
        </div>
      )}

      {/* 50/50 Split-Screen Dual Video Grid */}
      <div className="pp-pk-split-grid">
        {/* LEFT HOST SIDE */}
        <div
          className={`pp-pk-half is-left ${leftEffectiveMult > 1 ? 'is-boosted-3x' : ''} ${isPkEnded && winnerSide === 'left' ? 'is-winner' : ''} ${isPkEnded && winnerSide === 'right' ? 'is-loser' : ''}`}
          onClick={(e) => handleSidePointerTap('left', e)}
        >
          <div className="pp-pk-video-slot" ref={leftVideoRef} />
          {session.leftHost?.cameraOn === false && (
            <div className="pp-pk-cam-off pp-pk-cam-off-full">
              <img
                src={resolveMediaUrl(session.leftHost?.photoURL || '') || '/resources/pardais-party-app-icon.png'}
                alt={leftName}
                referrerPolicy="no-referrer"
              />
            </div>
          )}
          {(session.leftHost?.cameraOn === false || session.leftHost?.micOn === false) && (
            <div className="pp-pk-media-badges is-left">
              {session.leftHost?.cameraOn === false && (
                <span className="pp-media-status-pill"><VideoOff size={11} /> Cam Off</span>
              )}
              {session.leftHost?.micOn === false && (
                <span className="pp-media-status-pill is-mic"><MicOff size={11} /> Mic Off</span>
              )}
            </div>
          )}

          {/* Left Circular Glowing Lightning Glove Booster Indicator */}
          {isPkActive && tickState.leftBoosterRemainingSec > 0 && (
            <div className="pp-pk-glove-orb is-left" title={`3X Booster by ${session.leftBooster?.activatedByName || leftName}`}>
              <div className="pp-pk-glove-ring">
                {gloveAssetUrl ? (
                  <img src={gloveAssetUrl} alt="3X Glove" className="pp-pk-glove-img" />
                ) : (
                  <span className="pp-pk-glove-emoji" aria-hidden="true">🥊⚡</span>
                )}
              </div>
              <div className="pp-pk-glove-meta">
                <strong>3X GLOVE</strong>
                <span>{tickState.leftBoosterRemainingSec}s</span>
              </div>
            </div>
          )}

          {/* Left Tap Score Bursts (+3 / +9) */}
          {tapBursts
            .filter((b) => b.side === 'left')
            .map((b) => (
              <span
                key={b.id}
                className={`pp-pk-tap-burst ${b.mult > 1 ? 'is-3x' : ''}`}
                style={{ left: `${b.xPct}%`, top: `${b.yPct}%` }}
                onAnimationEnd={() => setTapBursts((prev) => prev.filter((x) => x.id !== b.id))}
              >
                ♥ +{b.points}
              </span>
            ))}

          <div className="pp-pk-host-tag is-left">
            <div className="pp-pk-host-name">
              <b>{leftName}</b>
              <Crown size={12} className="pp-pk-crown-gold" />
            </div>
            <div className="pp-pk-host-badges">
              <span className="pp-pk-lv-badge">LV.{Number(session.leftHost?.level ?? 0)}</span>
              {leftStreak > 0 && (
                <span className="pp-pk-streak-pill" title="Winning Streak">
                  <Flame size={10} fill="currentColor" /> {leftStreak}
                </span>
              )}
              {isPkActive && (
                <span className={`pp-pk-mult-pill ${leftEffectiveMult > 1 ? 'is-3x' : ''}`}>
                  {leftEffectiveMult}X
                </span>
              )}
              {isPkActive && leftHearts > 0 && (
                <span className="pp-pk-hearts-pill" title="Floating Hearts (visual)">
                  ♥ {formatCompact(leftHearts)}
                </span>
              )}
            </div>
          </div>

          {isPkActive && !isHost && (
            <div className="pp-pk-tap-hint is-left">2× Tap +{dtBasePts * leftEffectiveMult}</div>
          )}

          {isPkEnded && winnerSide === 'left' && (
            <div className="pp-pk-win-stamp"><Trophy size={13} /> WINNER 👑</div>
          )}
          {isPkEnded && winnerSide === 'right' && (
            <div className="pp-pk-lose-stamp">😢 DEFEATED</div>
          )}
        </div>

        {/* RIGHT HOST SIDE */}
        <div
          className={`pp-pk-half is-right ${rightEffectiveMult > 1 ? 'is-boosted-3x' : ''} ${isPkEnded && winnerSide === 'right' ? 'is-winner' : ''} ${isPkEnded && winnerSide === 'left' ? 'is-loser' : ''}`}
          onClick={(e) => handleSidePointerTap('right', e)}
        >
          <div className="pp-pk-video-slot" ref={rightVideoRef} />
          {session.rightHost?.cameraOn === false && (
            <div className="pp-pk-cam-off pp-pk-cam-off-full">
              <img
                src={resolveMediaUrl(session.rightHost?.photoURL || '') || '/resources/pardais-party-app-icon.png'}
                alt={rightName}
                referrerPolicy="no-referrer"
              />
            </div>
          )}
          {(session.rightHost?.cameraOn === false || session.rightHost?.micOn === false) && (
            <div className="pp-pk-media-badges is-right">
              {session.rightHost?.cameraOn === false && (
                <span className="pp-media-status-pill"><VideoOff size={11} /> Cam Off</span>
              )}
              {session.rightHost?.micOn === false && (
                <span className="pp-media-status-pill is-mic"><MicOff size={11} /> Mic Off</span>
              )}
            </div>
          )}

          {/* Right Circular Glowing Lightning Glove Booster Indicator */}
          {isPkActive && tickState.rightBoosterRemainingSec > 0 && (
            <div className="pp-pk-glove-orb is-right" title={`3X Booster by ${session.rightBooster?.activatedByName || rightName}`}>
              <div className="pp-pk-glove-ring">
                {gloveAssetUrl ? (
                  <img src={gloveAssetUrl} alt="3X Glove" className="pp-pk-glove-img" />
                ) : (
                  <span className="pp-pk-glove-emoji" aria-hidden="true">🥊⚡</span>
                )}
              </div>
              <div className="pp-pk-glove-meta">
                <strong>3X GLOVE</strong>
                <span>{tickState.rightBoosterRemainingSec}s</span>
              </div>
            </div>
          )}

          {/* Right Tap Score Bursts (+3 / +9) */}
          {tapBursts
            .filter((b) => b.side === 'right')
            .map((b) => (
              <span
                key={b.id}
                className={`pp-pk-tap-burst ${b.mult > 1 ? 'is-3x' : ''}`}
                style={{ left: `${b.xPct}%`, top: `${b.yPct}%` }}
                onAnimationEnd={() => setTapBursts((prev) => prev.filter((x) => x.id !== b.id))}
              >
                ♥ +{b.points}
              </span>
            ))}

          <div className="pp-pk-host-tag is-right">
            <div className="pp-pk-host-name">
              <b>{rightName}</b>
              {!isHost && onFollowHost ? (
                <button
                  type="button"
                  className="pp-pk-mini-follow"
                  onClick={() => onFollowHost(session.rightUid)}
                  aria-label={`Follow ${rightName}`}
                >
                  <Plus size={11} />
                </button>
              ) : (
                <Heart size={11} className="pp-pk-heart-pink" fill="currentColor" />
              )}
            </div>
            <div className="pp-pk-host-badges is-right">
              {isPkActive && rightHearts > 0 && (
                <span className="pp-pk-hearts-pill" title="Floating Hearts (visual)">
                  ♥ {formatCompact(rightHearts)}
                </span>
              )}
              {isPkActive && (
                <span className={`pp-pk-mult-pill ${rightEffectiveMult > 1 ? 'is-3x' : ''}`}>
                  {rightEffectiveMult}X
                </span>
              )}
              {rightStreak > 0 && (
                <span className="pp-pk-streak-pill" title="Winning Streak">
                  <Flame size={10} fill="currentColor" /> {rightStreak}
                </span>
              )}
              <span className="pp-pk-lv-badge">LV.{Number(session.rightHost?.level ?? 0)}</span>
            </div>
          </div>

          {isPkActive && !isHost && (
            <div className="pp-pk-tap-hint is-right">2× Tap +{dtBasePts * rightEffectiveMult}</div>
          )}

          {isPkEnded && winnerSide === 'right' && (
            <div className="pp-pk-win-stamp"><Trophy size={13} /> WINNER 👑</div>
          )}
          {isPkEnded && winnerSide === 'left' && (
            <div className="pp-pk-lose-stamp">😢 DEFEATED</div>
          )}
        </div>

        {/* Center Glowing Lightning Divider & VS / PK Emblem */}
        <div className={`pp-pk-divider-line ${tickState.auto3xActive ? 'is-3x-hot' : ''}`} />
        <div className={`pp-pk-center-emblem ${isPkActive ? 'is-vs' : 'is-pk'}`}>
          {isPkActive ? (
            <span>VS</span>
          ) : (
            <>
              <Crown size={14} className="pp-pk-emblem-crown" />
              <span>PK</span>
            </>
          )}
        </div>

        {/* Final 5-4-3-2-1 Dramatic Animated Countdown Overlay */}
        {isPkActive && tickState.remainingSec >= 1 && tickState.remainingSec <= 5 && (
          <div className="pp-pk-final-countdown" key={tickState.remainingSec} aria-live="assertive">
            <span>{tickState.remainingSec}</span>
          </div>
        )}
      </div>

      {/* Top 3 Gifter Avatars per Side (Active / Ended PK) */}
      {(isPkActive || isPkEnded) && (
        <div className="pp-pk-top-gifters-row">
          <div className="pp-pk-gifters-side is-left">
            {leftGifters.length === 0 ? (
              <span className="pp-pk-gifters-empty">Top gifters</span>
            ) : (
              leftGifters.map((g, idx) => (
                <span key={g.uid} className={`pp-pk-gifter-avatar rank-${idx + 1}`} title={`${g.name} · ${g.coins.toLocaleString()} Coins`}>
                  <img src={g.photoURL || '/resources/pardais-party-app-icon.png'} alt={g.name} referrerPolicy="no-referrer" />
                </span>
              ))
            )}
          </div>
          <div className="pp-pk-gifters-side is-right">
            {rightGifters.length === 0 ? (
              <span className="pp-pk-gifters-empty">Top gifters</span>
            ) : (
              rightGifters.map((g, idx) => (
                <span key={g.uid} className={`pp-pk-gifter-avatar rank-${idx + 1}`} title={`${g.name} · ${g.coins.toLocaleString()} Coins`}>
                  <img src={g.photoURL || '/resources/pardais-party-app-icon.png'} alt={g.name} referrerPolicy="no-referrer" />
                </span>
              ))
            )}
          </div>
        </div>
      )}

      {/* Floating Live Gift Banner (includes 3X Score indicator when multiplied) */}
      {latestGift && !showPreMatchOverlay && (
        <div className={`pp-pk-gift-banner is-${latestGift.targetSide}`}>
          <img
            src={latestGift.senderPhoto || '/resources/pardais-party-app-icon.png'}
            alt={latestGift.senderName}
            className="pp-pk-gb-avatar"
            referrerPolicy="no-referrer"
          />
          <div className="pp-pk-gb-text">
            <b>{latestGift.senderName}</b> sent <em>{latestGift.giftName}</em> <strong>×{latestGift.comboQuantity}</strong>
            {latestGift.effectiveMultiplier && latestGift.effectiveMultiplier > 1 && (
              <span className="pp-pk-gb-mult">⚡{latestGift.effectiveMultiplier}X (+{Number(latestGift.pkScoreAdded || 0).toLocaleString()})</span>
            )}
          </div>
          {latestGift.imageUrl ? (
            <img src={latestGift.imageUrl} alt={latestGift.giftName} className="pp-pk-gb-icon" referrerPolicy="no-referrer" />
          ) : (
            <span className="pp-pk-gb-icon-fallback"><Gift size={16} /></span>
          )}
        </div>
      )}

      {/* Pre-Match Card + Real PK MVP (Last 7 Days) Podium */}
      {showPreMatchOverlay && (
        <div className="pp-pk-prematch-panel">
          <div className="pp-pk-invite-card">
            {isHost && showPreMatchInviteCard && session.status === 'cohost' ? (
              <>
                <h3>PK Invitation</h3>
                <p>{myName} invited {partnerName} for 1 vs 1 PK</p>
                <small className="pp-pk-sub-meta">5-minute battle · Auto 3X in 3rd min · Double-Tap +3 pts</small>
                <div className="pp-pk-card-actions">
                  <button type="button" className="pp-pk-btn-cancel" onClick={onCancelPreMatchCard} disabled={pkBusy}>
                    Cancel
                  </button>
                  <button type="button" className="pp-pk-btn-send" onClick={onSendPkRequest} disabled={pkBusy}>
                    {pkBusy ? 'Sending…' : 'Send PK'}
                  </button>
                </div>
              </>
            ) : isHost && isPkPending && iAmRequester ? (
              <>
                <h3>1 vs 1 PK</h3>
                <p>{leftName} <b>VS</b> {rightName}</p>
                <div className="pp-pk-waiting-row">
                  <span className="pp-pk-spinner" />
                  <span>Waiting for {partnerName} to accept…</span>
                </div>
                <div className="pp-pk-card-actions single">
                  <button type="button" className="pp-pk-btn-cancel" onClick={() => onRespondPk?.('cancel')} disabled={pkBusy}>
                    Cancel Request
                  </button>
                </div>
              </>
            ) : isHost && isPkPending && !iAmRequester ? (
              <>
                <h3>1 vs 1 PK Challenge</h3>
                <p><b>{session.pkRequestedByName || partnerName}</b> invited you to a 5:00 PK Match!</p>
                <div className="pp-pk-card-actions">
                  <button type="button" className="pp-pk-btn-cancel" onClick={() => onRespondPk?.('decline')} disabled={pkBusy}>
                    Decline
                  </button>
                  <button type="button" className="pp-pk-btn-send" onClick={() => onRespondPk?.('accept')} disabled={pkBusy}>
                    {pkBusy ? 'Starting…' : 'Accept PK'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3>1 vs 1 PK</h3>
                <small className="pp-pk-sub-meta">PK Challenge</small>
                <p className="pp-pk-vs-names">{leftName} <b>VS</b> {rightName}</p>
                <div className="pp-pk-waiting-row">
                  <span className="pp-pk-spinner" />
                  <span>Waiting for opponent…</span>
                </div>
              </>
            )}
          </div>

          <div className="pp-pk-mvp-section">
            <div className="pp-pk-mvp-title">
              <Flame size={13} />
              <span>PK MVP (Last 7 Days)</span>
              <Flame size={13} />
            </div>
            {mvps.length === 0 ? (
              <p className="pp-pk-mvp-empty">Send gifts during Live &amp; PK to claim #1 PK MVP!</p>
            ) : (
              <div className="pp-pk-mvp-podium">
                {podiumOrder.map((m, slotIdx) => {
                  const visualRank = slotIdx === 0 ? 2 : slotIdx === 1 ? 1 : 3;
                  if (!m) {
                    return (
                      <div key={`empty-${visualRank}`} className={`pp-pk-mvp-slot rank-${visualRank} is-empty`}>
                        <div className="pp-pk-mvp-ring">—</div>
                        <small>Open #{visualRank}</small>
                      </div>
                    );
                  }
                  return (
                    <div key={m.uid} className={`pp-pk-mvp-slot rank-${visualRank}`}>
                      <span className="pp-pk-mvp-rank-badge">{visualRank}</span>
                      <div className="pp-pk-mvp-ring">
                        <img src={m.photoURL || '/resources/pardais-party-app-icon.png'} alt={m.name} referrerPolicy="no-referrer" />
                      </div>
                      <b>{m.name}</b>
                      <em><Heart size={10} fill="currentColor" /> {formatCompact(m.totalCoins)}</em>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Synchronized Winner / Loser / Draw Match Result Modal */}
      {isPkEnded && !hideResultOverlay && (
        <div className={`pp-pk-result-modal ${iWon ? 'is-win' : iLost ? 'is-loss' : isDraw ? 'is-draw' : 'is-viewer-win'}`}>
          {(!iLost && !isDraw) && (
            <div className="pp-pk-fireworks" aria-hidden="true">
              <span className="fw-1">✨</span>
              <span className="fw-2">🎆</span>
              <span className="fw-3">🎉</span>
              <span className="fw-4">✨</span>
            </div>
          )}

          <div className="pp-pk-result-emoji">
            {iWon ? '👑🎉' : iLost ? '😢' : isDraw ? '🤝' : '👑🏆'}
          </div>

          <h3 className="pp-pk-result-headline">
            {iWon
              ? 'CONGRATULATIONS! YOU WON!'
              : iLost
                ? 'BETTER LUCK NEXT TIME!'
                : isDraw
                  ? 'PK MATCH DRAW!'
                  : `${winnerName} WON THE PK!`}
          </h3>

          {/* Explicit Side-by-Side Score Comparison */}
          <div className="pp-pk-result-scoreboard">
            <div className={`pp-pk-rs-col ${winnerSide === 'left' ? 'is-winner' : ''}`}>
              <small>{leftName}</small>
              <strong>{leftScore.toLocaleString()}</strong>
            </div>
            <span className="pp-pk-rs-vs">VS</span>
            <div className={`pp-pk-rs-col ${winnerSide === 'right' ? 'is-winner' : ''}`}>
              <small>{rightName}</small>
              <strong>{rightScore.toLocaleString()}</strong>
            </div>
          </div>

          {/* Rewards & Streak Callouts */}
          <div className="pp-pk-result-badges">
            {!isDraw && winnerStreak > 0 && (
              <span className="pp-pk-res-badge is-streak">
                <Flame size={12} fill="currentColor" /> {winnerName}: {winnerStreak} Win Streak
              </span>
            )}
            {iLost && (
              <span className="pp-pk-res-badge is-muted">
                Win streak reset to 0
              </span>
            )}
            {session.hostWinBoosterAwarded && !isDraw && (
              <span className="pp-pk-res-badge is-booster">
                <Sparkles size={12} /> 🥊 +1 3X Lightning Glove Booster Earned!
              </span>
            )}
          </div>

          <div className="pp-pk-result-modal-actions">
            {isHost ? (
              <>
                <button type="button" className="pp-pk-btn-send compact" onClick={onSendPkRequest} disabled={pkBusy}>
                  <RotateCcw size={12} /> Rematch
                </button>
                <button type="button" className="pp-pk-btn-cancel compact" onClick={onReturnToCohost} disabled={pkBusy}>
                  1v1 Only
                </button>
              </>
            ) : (
              <button type="button" className="pp-pk-btn-cancel compact" onClick={() => setHideResultOverlay(true)}>
                Close Result
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Result Strip if Viewer Dismissed Modal */}
      {isPkEnded && hideResultOverlay && (
        <div className="pp-pk-result-banner">
          <div className="pp-pk-result-copy">
            <Trophy size={16} />
            <div>
              <b>
                {winnerSide === 'left'
                  ? `${leftName} Won the 1 vs 1 PK!`
                  : winnerSide === 'right'
                    ? `${rightName} Won the 1 vs 1 PK!`
                    : '1 vs 1 PK Match Draw!'}
              </b>
              <small>{leftScore.toLocaleString()} VS {rightScore.toLocaleString()} PK Points</small>
            </div>
          </div>
          <button type="button" className="pp-pk-btn-cancel compact" onClick={() => setHideResultOverlay(false)}>
            Details
          </button>
        </div>
      )}
    </div>
  );
}

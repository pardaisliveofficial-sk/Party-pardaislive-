import { useEffect, useState } from 'react';
import { User as UserIcon } from 'lucide-react';
import { resolveMediaUrl } from '../lib/apiClient';
import { countryCodeToFlag } from '../lib/localeCatalog';
import GiftAnimationPlayer from './GiftAnimationPlayer';

export interface EntryEffectPayload {
  id?: string;
  name?: string;
  category?: 'SVIP' | 'VIP' | 'Store' | string;
  bannerStyle?: 'svip_royal' | 'vip_gold' | 'standard' | string;
  imageUrl?: string;
  animationUrl?: string;
  animationType?: 'webm' | 'svga' | 'png' | string;
  opacity?: number;
  volume?: number;
  durationSec?: number;
}

export interface RoomEntryEvent {
  id?: string;
  uid?: string;
  name?: string;
  username?: string;
  publicId?: string;
  photoURL?: string;
  level?: number;
  vipLabel?: string;
  vipNumber?: number;
  isSvip?: boolean;
  countryCode?: string;
  agencyBadge?: string;
  isModerator?: boolean;
  vipEntryBannerEnabled?: boolean;
  entryEffect?: EntryEffectPayload | null;
}

export function resolveVipBadgeMeta(entry: RoomEntryEvent | null | undefined): {
  isVip: boolean;
  isSvip: boolean;
  vipNumber: number;
} {
  if (!entry) return { isVip: false, isSvip: false, vipNumber: 0 };
  const rawLabel = String(entry.vipLabel || '').trim();
  const upper = rawLabel.toUpperCase();
  const explicitNum = Math.max(0, Math.min(16, Math.floor(Number(entry.vipNumber || 0))));

  let parsedNum = explicitNum;
  if (parsedNum === 0 && rawLabel && upper !== 'MEMBER') {
    const match = upper.match(/(?:SUPER\s*VIP|SVIP|VIP)[\s._#-]*(\d{1,2})/i);
    if (match) {
      parsedNum = Math.max(1, Math.min(16, Number(match[1])));
    } else if (/^\d{1,2}$/.test(upper)) {
      parsedNum = Math.max(1, Math.min(16, Number(upper)));
    } else if (/SUPER\s*VIP|\bSVIP\b|\bVIP\b/.test(upper)) {
      parsedNum = 1;
    }
  }

  const isSvip =
    entry.isSvip === true ||
    /SUPER\s*VIP|\bSVIP\b/.test(upper) ||
    entry.entryEffect?.bannerStyle === 'svip_royal' ||
    entry.entryEffect?.category === 'SVIP';

  const vipNumber = isSvip ? Math.max(1, parsedNum || 1) : parsedNum;
  const isVip = isSvip || vipNumber >= 1;

  return { isVip, isSvip, vipNumber };
}

export function shouldShowVipEntryBanner(entry: RoomEntryEvent | null | undefined): boolean {
  if (!entry) return false;
  if (entry.vipEntryBannerEnabled === false) return false;
  return resolveVipBadgeMeta(entry).isVip;
}

function RoyalCrownSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 74" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="ppGoldCrownGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFF6B8" />
          <stop offset="35%" stopColor="#FFD24C" />
          <stop offset="75%" stopColor="#E59819" />
          <stop offset="100%" stopColor="#A65E07" />
        </linearGradient>
        <linearGradient id="ppGemPurple" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F0ABFC" />
          <stop offset="50%" stopColor="#9333EA" />
          <stop offset="100%" stopColor="#4C1D95" />
        </linearGradient>
      </defs>
      <path
        d="M14 58 L8 22 L34 38 L60 12 L86 38 L112 22 L106 58 Z"
        fill="url(#ppGoldCrownGrad)"
        stroke="#FFF2A6"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <rect x="14" y="54" width="92" height="12" rx="6" fill="url(#ppGoldCrownGrad)" stroke="#FFF6C2" strokeWidth="2" />
      <circle cx="8" cy="20" r="5" fill="#FFF2A6" stroke="#C87A10" strokeWidth="1.5" />
      <circle cx="60" cy="10" r="6" fill="#FFF2A6" stroke="#C87A10" strokeWidth="1.5" />
      <circle cx="112" cy="20" r="5" fill="#FFF2A6" stroke="#C87A10" strokeWidth="1.5" />
      <polygon points="60,28 68,40 60,51 52,40" fill="url(#ppGemPurple)" stroke="#FDE68A" strokeWidth="1.6" />
      <circle cx="34" cy="46" r="4.5" fill="url(#ppGemPurple)" stroke="#FDE68A" strokeWidth="1.3" />
      <circle cx="86" cy="46" r="4.5" fill="url(#ppGemPurple)" stroke="#FDE68A" strokeWidth="1.3" />
      <circle cx="44" cy="60" r="2.2" fill="#FFFBEB" />
      <circle cx="60" cy="60" r="2.8" fill="#E879F9" />
      <circle cx="76" cy="60" r="2.2" fill="#FFFBEB" />
    </svg>
  );
}

function GoldenWingSvg({ flip = false, className }: { flip?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 90 120"
      className={className}
      style={flip ? { transform: 'scaleX(-1)' } : undefined}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ppWingGold" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFF9C4" />
          <stop offset="35%" stopColor="#FACC15" />
          <stop offset="72%" stopColor="#EA8C15" />
          <stop offset="100%" stopColor="#9A3412" />
        </linearGradient>
      </defs>
      <path
        d="M84 18 C62 8, 28 10, 6 24 C20 34, 42 35, 64 34 C40 38, 20 44, 8 56 C24 62, 46 58, 66 54 C46 62, 28 70, 18 82 C34 84, 52 78, 70 70 C54 80, 42 90, 34 102 C50 100, 68 90, 84 74 Z"
        fill="url(#ppWingGold)"
        stroke="#FEF08A"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M78 28 C58 22, 36 24, 18 32 M74 46 C54 44, 34 49, 20 58 M72 64 C56 66, 40 73, 28 82"
        stroke="#FFFDE7"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.72"
      />
    </svg>
  );
}

interface Props {
  entry: RoomEntryEvent | null | undefined;
  onInspectUser?: (entry: RoomEntryEvent) => void;
  /** When true, only renders the lower-30% entry animation (used for non-VIP users with a small/store entry ride). */
  animationOnly?: boolean;
  /** Preview mode inside Super Admin Studio (keeps layout relative inside preview box). */
  previewMode?: boolean;
}

export default function VipEntryOverlay({
  entry,
  onInspectUser,
  animationOnly = false,
  previewMode = false,
}: Props) {
  const [animFinished, setAnimFinished] = useState(false);

  const entryKey = `${entry?.id || 'entry'}_${entry?.uid || ''}_${entry?.entryEffect?.id || ''}`;
  useEffect(() => {
    setAnimFinished(false);
  }, [entryKey]);

  if (!entry) return null;

  const { isVip, isSvip, vipNumber } = resolveVipBadgeMeta(entry);
  const showBanner = !animationOnly && shouldShowVipEntryBanner(entry);
  const effect = entry.entryEffect || null;
  const animUrl = effect?.animationUrl ? resolveMediaUrl(effect.animationUrl) : '';
  const rawAnimType = String(effect?.animationType || '').toLowerCase();
  const isImageAnim =
    rawAnimType === 'png' ||
    /\.(png|webp|jpg|jpeg)(\?.*)?$/i.test(animUrl);
  const isVideoOrSvga = Boolean(animUrl) && !isImageAnim;

  if (!showBanner && !animUrl) return null;

  const displayName = String(entry.name || 'Member').trim() || 'Member';
  const levelNum = Math.max(0, Math.floor(Number(entry.level ?? 0)));
  const crestLabel = isSvip ? 'SVIP' : 'VIP';
  const headlineTier = isSvip ? 'SVIP' : `VIP ${Math.max(1, vipNumber)}`;
  const flag = entry.countryCode ? countryCodeToFlag(entry.countryCode) : '';
  const photoUrl = entry.photoURL ? resolveMediaUrl(entry.photoURL) : '';

  return (
    <div
      className={`pp-vip-entry-stage ${previewMode ? 'is-preview' : ''} ${isSvip ? 'is-svip' : isVip ? 'is-vip' : 'is-ride-only'}`}
      aria-live="polite"
    >
      {/* Top Band (Lower 40%–50% of screen): Grand Winged SVIP / VIP Entry Banner */}
      {showBanner && (
        <button
          type="button"
          className={`pp-vip-entry-banner ${isSvip ? 'is-svip' : 'is-vip'}`}
          onClick={() => onInspectUser?.(entry)}
        >
          {/* Floating Hearts & Golden Confetti Sparks */}
          <span className="pp-vip-confetti c1" aria-hidden="true" />
          <span className="pp-vip-confetti c2" aria-hidden="true" />
          <span className="pp-vip-confetti c3" aria-hidden="true" />
          <span className="pp-vip-heart h1" aria-hidden="true">♥</span>
          <span className="pp-vip-heart h2" aria-hidden="true">♥</span>

          {/* Top-Center Winged Metallic SVIP / VIP Crest */}
          <div className="pp-vip-top-crest" aria-hidden="true">
            <GoldenWingSvg className="pp-vip-crest-wing is-left" />
            <div className="pp-vip-crest-plaque">
              <RoyalCrownSvg className="pp-vip-crest-crown" />
              <strong>{crestLabel}</strong>
            </div>
            <GoldenWingSvg flip className="pp-vip-crest-wing is-right" />
          </div>

          {/* Main Luminous Banner Body */}
          <div className="pp-vip-banner-shell">
            <span className="pp-vip-shimmer" aria-hidden="true" />

            {/* Left: Winged Golden Avatar Frame + Royal Crown + Pardais Party Shield */}
            <div className="pp-vip-avatar-cluster">
              <GoldenWingSvg className="pp-vip-avatar-wing is-left" />
              <GoldenWingSvg flip className="pp-vip-avatar-wing is-right" />
              <RoyalCrownSvg className="pp-vip-avatar-crown" />
              <div className="pp-vip-avatar-ring">
                <div className="pp-vip-avatar-inner">
                  {photoUrl ? (
                    <img src={photoUrl} alt={displayName} referrerPolicy="no-referrer" />
                  ) : (
                    <span>{displayName.slice(0, 1).toUpperCase()}</span>
                  )}
                </div>
              </div>
              <div className="pp-vip-brand-shield" aria-hidden="true">
                <b>P</b>
                <span>Pardais</span>
                <small>Party</small>
              </div>
            </div>

            {/* Center: Headline + User Name & Level Row */}
            <div className="pp-vip-center-copy">
              <div className="pp-vip-headline">
                <span className="pp-vip-headline-lead">This User is</span>
                <strong className="pp-vip-headline-tier">{headlineTier}</strong>
                <RoyalCrownSvg className="pp-vip-inline-crown" />
              </div>

              <div className="pp-vip-user-row">
                <span className="pp-vip-user-name">
                  <UserIcon size={13} className="pp-vip-user-ic" />
                  {flag && <em className="pp-vip-flag">{flag}</em>}
                  <b>{displayName}</b>
                </span>
                <span className="pp-vip-divider" aria-hidden="true">✦</span>
                <span className="pp-vip-level-pill">
                  <em className="pp-vip-level-star">★</em>
                  <b>Lv.{levelNum}</b>
                </span>
              </div>
            </div>

            {/* Right: Tilted Jewelled Crown + Angled VIP No. X Plaque */}
            <div className="pp-vip-right-cluster">
              <RoyalCrownSvg className="pp-vip-right-crown" />
              <div className="pp-vip-no-badge">
                <span className="pp-vip-no-label">VIP No.</span>
                <strong className="pp-vip-no-num">{Math.max(1, vipNumber)}</strong>
              </div>
            </div>
          </div>
        </button>
      )}

      {/* Lower 30% Band Directly Beneath Banner: Car / Horse / Custom Entry Animation */}
      {animUrl && !animFinished && (
        <div
          className="pp-vip-entry-anim-zone"
          style={{ opacity: Math.min(1, Math.max(0.15, Number(effect?.opacity ?? 0.95))) }}
        >
          {isVideoOrSvga ? (
            <GiftAnimationPlayer
              key={entryKey}
              animationUrl={animUrl}
              animationType={rawAnimType === 'svga' ? 'svga' : 'webm'}
              opacity={Number(effect?.opacity ?? 0.95)}
              volume={Number(effect?.volume ?? 0.85)}
              loop={previewMode}
              className="pp-vip-entry-player"
              onEnded={() => {
                if (!previewMode) setAnimFinished(true);
              }}
            />
          ) : (
            <div className="pp-vip-png-ride-stage">
              <div className="pp-vip-png-aura" aria-hidden="true" />
              <img
                src={animUrl}
                alt={effect?.name || 'Entry Animation'}
                className="pp-vip-png-ride-img"
                referrerPolicy="no-referrer"
              />
              {effect?.name && <span className="pp-vip-ride-caption">{effect.name}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import {
  type IAgoraRTCClient,
  type ILocalAudioTrack,
  type IRemoteAudioTrack,
  type IBufferSourceAudioTrack,
} from 'agora-rtc-sdk-ng';
import {
  createLiveAgoraClient,
  createProductionMicTrack,
  isMicPermissionDeniedError,
  joinAgoraChannelSafely,
  onAgoraAutoplayStateChange,
  registerRemoteAudioTrack,
  safeLeaveAgoraClient,
  startSharedRtcMusicTrack,
  stopSharedRtcMusicTrack,
  unlockAgoraAudioPlayback,
  unregisterRemoteAudioTrack,
  watchAudioDeviceRouteChanges,
  type AgoraJoinCreds,
} from './lib/agoraClient';
import {
  type MediaPermissionStatus,
  getSettingsInstructions,
  isEmbeddedIframe,
  isPolicyBlockingFeature,
  queryMediaPermission,
  saveCachedPermission,
  subscribeMediaPermissionChanges,
} from './lib/mediaPermissions';
import HostModerationManager from './HostModerationManager';
import { VerifiedBadge } from './components/VerifiedBadge';
import VipEntryOverlay, { shouldShowVipEntryBanner } from './components/VipEntryOverlay';
import { useScreenWakeLock } from './lib/wakeLock';
import { useKeyboardOffset } from './lib/useKeyboardOffset';
import { api, resolveMediaUrl } from './lib/apiClient';
import { auth } from './firebase';
import GiftAnimationPlayer, { resolveGiftAnimationType } from './components/GiftAnimationPlayer';
import {
  hasGiftBeenPlayed,
  markGiftPlayed,
  markGiftsPlayed,
} from './lib/giftPlaybackTracker';
import RoomMusicDrawer, {
  type MusicPlaybackMode,
  type SharedMusicTrack,
} from './components/RoomMusicDrawer';
import RoomReactionDock, { type ReactionDockTab } from './components/RoomReactionDock';
import {
  playFunnySoundReaction,
  type FunnySoundRecord,
  type LiveDpEmojiItem,
} from './lib/funnySoundPlayer';
import {
  Mic,
  MicOff,
  Users,
  Send,
  X,
  AlertCircle,
  Settings2,
  Music2,
  Volume2,
  VolumeX,
  Share2,
  Gift,
  Palette,
  Image,
  Armchair,
  Crown,
  Radio,
  WandSparkles,
  Reply,
  Pencil,
  Trash2,
  Coins,
  Plus,
  ArrowUp,
  ArrowDown,
  LogOut,
  Eye,
  Heart,
  UserMinus,
  Shield,
  ShieldOff,
  Ban,
  Clock,
  Flag,
  MessageCircle,
  UserPlus,
  UserCheck,
  Copy,
  ExternalLink,
  Eraser,
  Sparkles,
  Minimize2,
  Smile,
  Laugh,
} from 'lucide-react';

import bgMoonlightImg from './assets/images/party_bg_moonlight_1796032284245.jpg';
import bgSeaviewImg from './assets/images/party_bg_seaview_1796032285364.jpg';
import bgSkylineImg from './assets/images/party_bg_skyline_1796032283875.jpg';
import bgStarryImg from './assets/images/party_bg_starry_sky_1796032288404.jpg';
import bgLanternImg from './assets/images/party_bg_lantern_garden_1796032286854.jpg';
import bgSakuraImg from './assets/images/party_bg_sakura_moon_1796032289765.jpg';

type Props = {
  roomId: string;
  roomTitle: string;
  layout: number;
  initialIsHost?: boolean;
  initialCoverUrl?: string;
  initialHost?: {
    uid?: string;
    name?: string;
    photoURL?: string;
    level?: number;
    vipLabel?: string;
  };
  onMinimize?: () => void;
  onClose: () => void;
  onOpenWallet: () => void;
  onVisitProfile?: (user: {
    uid: string;
    id: string;
    name: string;
    username: string;
    dp: string;
    level: number;
    vip: string;
  }) => void;
  onOpenChat?: () => void;
  notify: (message: string) => void;
};

type RoomThemeId = 'midnight' | 'royal' | 'ruby' | 'emerald' | 'obsidian' | 'sunset' | 'cyber' | 'sakura';
type RoomBgId =
  | 'moonlight'
  | 'seaview'
  | 'skyline'
  | 'starry-sky'
  | 'lantern-garden'
  | 'sakura-moon'
  | 'room-cover'
  | 'royal-palace';
type SeatFrameId = 'sun' | 'moon' | 'aurora' | 'lotus' | 'ruby' | 'crown' | 'cyber' | 'crystal';
type SeatBaseStyleId = 'crystal' | 'gold' | 'neon' | 'velvet';

type MusicTrack = SharedMusicTrack & {
  startedAt?: number;
};

type LevelUpEventBanner = {
  id: string;
  uid: string;
  displayName: string;
  photoURL?: string;
  previousLevel?: number;
  newLevel: number;
  tier?: string;
  message: string;
};

type FloatingHeart = {
  id: number;
  x: number;
  y: number;
  hue: number;
  scale: number;
};

type InspectedUser = {
  uid: string;
  name: string;
  username?: string;
  publicId?: string;
  photoURL?: string;
  bio?: string;
  level?: number;
  vipLabel?: string;
  agencyBadge?: string;
  badgeName?: string;
  followersCount?: number;
  following?: boolean;
  isHost?: boolean;
  isModerator?: boolean;
  seat?: number | null;
  micOn?: boolean;
  isBlocked?: boolean;
  blockType?: string | null;
};

const SEAT_COUNTS = [4, 8, 12, 16];

const ROOM_THEMES: {
  id: RoomThemeId;
  label: string;
  subtitle: string;
  swatch: string;
  defaultFrame: SeatFrameId;
}[] = [
  { id: 'midnight', label: 'Midnight Sapphire', subtitle: 'Deep indigo & moonlight', swatch: 'linear-gradient(135deg,#0f2d6b,#38bdf8)', defaultFrame: 'moon' },
  { id: 'royal', label: 'Royal Velvet', subtitle: 'Amethyst & gold', swatch: 'linear-gradient(135deg,#4c1d95,#f59e0b)', defaultFrame: 'aurora' },
  { id: 'ruby', label: 'Crimson Palace', subtitle: 'Ruby & rose-gold', swatch: 'linear-gradient(135deg,#881337,#fb7185)', defaultFrame: 'ruby' },
  { id: 'emerald', label: 'Emerald Oasis', subtitle: 'Jade & mint glow', swatch: 'linear-gradient(135deg,#065f46,#34d399)', defaultFrame: 'aurora' },
  { id: 'obsidian', label: 'Obsidian Gold', subtitle: 'Black & liquid gold', swatch: 'linear-gradient(135deg,#18181b,#fbbf24)', defaultFrame: 'crown' },
  { id: 'sunset', label: 'Desert Sunset', subtitle: 'Amber & twilight', swatch: 'linear-gradient(135deg,#c2410c,#ec4899)', defaultFrame: 'sun' },
  { id: 'cyber', label: 'Neon Cyber', subtitle: 'Cyan & magenta', swatch: 'linear-gradient(135deg,#1e1b4b,#22d3ee)', defaultFrame: 'cyber' },
  { id: 'sakura', label: 'Sakura Rose', subtitle: 'Blush & champagne', swatch: 'linear-gradient(135deg,#831843,#f9a8d4)', defaultFrame: 'lotus' },
];

const ROOM_BACKGROUNDS: {
  id: RoomBgId;
  label: string;
  subtitle: string;
  image?: string;
  shimmer: 'stars' | 'fireflies' | 'petals';
}[] = [
  { id: 'moonlight', label: 'Moonlight Lake', subtitle: 'Full moon night reflection', image: bgMoonlightImg, shimmer: 'stars' },
  { id: 'seaview', label: 'Romantic Sea View', subtitle: 'Moonlit ocean waves', image: bgSeaviewImg, shimmer: 'stars' },
  { id: 'skyline', label: 'Night City Skyline', subtitle: 'Glowing towers & river', image: bgSkylineImg, shimmer: 'stars' },
  { id: 'starry-sky', label: 'Starry Aurora Sky', subtitle: 'Milky Way & polar lights', image: bgStarryImg, shimmer: 'stars' },
  { id: 'lantern-garden', label: 'Lantern Garden', subtitle: 'Romantic fireflies night', image: bgLanternImg, shimmer: 'fireflies' },
  { id: 'sakura-moon', label: 'Sakura Moonlight', subtitle: 'Blossoms & full moon', image: bgSakuraImg, shimmer: 'petals' },
  { id: 'room-cover', label: 'Room Cover Photo', subtitle: 'Your room cover backdrop', shimmer: 'stars' },
  { id: 'royal-palace', label: 'Royal Night Palace', subtitle: 'Golden crescent stage', shimmer: 'fireflies' },
];

const SEAT_FRAMES: { id: SeatFrameId; label: string; subtitle: string; symbol: string }[] = [
  { id: 'sun', label: 'Celestial Sun', subtitle: 'Solar gold corona', symbol: '☀' },
  { id: 'moon', label: 'Moonlight', subtitle: 'Crescent starlight', symbol: '☽' },
  { id: 'aurora', label: 'Royal Aurora', subtitle: 'Iridescent crystal', symbol: '✦' },
  { id: 'lotus', label: 'Golden Lotus', subtitle: 'Rose-gold petals', symbol: '✿' },
  { id: 'ruby', label: 'Ruby Flame', subtitle: 'Crimson ember crest', symbol: '♦' },
  { id: 'crown', label: 'Imperial Crown', subtitle: 'Royal gold arch', symbol: '♛' },
  { id: 'cyber', label: 'Cyber Neon', subtitle: 'Dual cyan-pink ring', symbol: '◈' },
  { id: 'crystal', label: 'Diamond Prism', subtitle: 'Ice-blue facets', symbol: '❖' },
];

const SEAT_BASE_STYLES: { id: SeatBaseStyleId; label: string }[] = [
  { id: 'crystal', label: 'Crystal' },
  { id: 'gold', label: 'Gold' },
  { id: 'neon', label: 'Neon' },
  { id: 'velvet', label: 'Velvet' },
];

function normalizeSeatFrame(raw?: string): SeatFrameId {
  const valid: SeatFrameId[] = ['sun', 'moon', 'aurora', 'lotus', 'ruby', 'crown', 'cyber', 'crystal'];
  return valid.includes(raw as SeatFrameId) ? (raw as SeatFrameId) : 'sun';
}

function normalizeTheme(raw?: string): RoomThemeId {
  const valid: RoomThemeId[] = ['midnight', 'royal', 'ruby', 'emerald', 'obsidian', 'sunset', 'cyber', 'sakura'];
  return valid.includes(raw as RoomThemeId) ? (raw as RoomThemeId) : 'midnight';
}

function normalizeBackground(raw?: string): RoomBgId {
  const legacyMap: Record<string, RoomBgId> = {
    aurora: 'starry-sky',
    stars: 'starry-sky',
    city: 'skyline',
    fireflies: 'lantern-garden',
    'neon-grid': 'skyline',
    'sakura-petals': 'sakura-moon',
    'ocean-wave': 'seaview',
    'royal-curtain': 'royal-palace',
  };
  if (raw && legacyMap[raw]) return legacyMap[raw];
  const valid: RoomBgId[] = ['moonlight', 'seaview', 'skyline', 'starry-sky', 'lantern-garden', 'sakura-moon', 'room-cover', 'royal-palace'];
  return valid.includes(raw as RoomBgId) ? (raw as RoomBgId) : 'moonlight';
}

function normalizeSeatStyle(raw?: string): SeatBaseStyleId {
  if (raw === 'glass') return 'crystal';
  const valid: SeatBaseStyleId[] = ['crystal', 'gold', 'neon', 'velvet'];
  return valid.includes(raw as SeatBaseStyleId) ? (raw as SeatBaseStyleId) : 'crystal';
}

function formatVipBadge(raw?: string | number): string {
  const text = String(raw || '').trim();
  if (!text || text.toLowerCase() === 'member' || text === '0' || text.toLowerCase() === 'none') return '';
  return text.toUpperCase().startsWith('VIP') ? text.toUpperCase() : `VIP ${text.toUpperCase()}`;
}

function RoyalPalaceBackdropSvg() {
  return (
    <svg className="pr-bg-royal-svg" viewBox="0 0 360 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="rpSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#080a20" />
          <stop offset="48%" stopColor="#1b1442" />
          <stop offset="82%" stopColor="#32184a" />
          <stop offset="100%" stopColor="#0b0818" />
        </linearGradient>
        <radialGradient id="rpMoonGlow" cx="50%" cy="22%" r="36%">
          <stop offset="0%" stopColor="#fef08a" stopOpacity="0.45" />
          <stop offset="45%" stopColor="#f59e0b" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#080a20" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="rpGold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fde047" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
      </defs>
      <rect width="360" height="640" fill="url(#rpSky)" />
      <rect width="360" height="640" fill="url(#rpMoonGlow)" />
      <path d="M196 86 A34 34 0 1 0 196 154 A26 26 0 1 1 196 86 Z" fill="#fef08a" opacity="0.95" />
      <circle cx="52" cy="72" r="1.4" fill="#fff" opacity="0.9" />
      <circle cx="96" cy="48" r="1.8" fill="#fde68a" opacity="0.85" />
      <circle cx="272" cy="64" r="1.6" fill="#fff" opacity="0.9" />
      <circle cx="314" cy="112" r="1.3" fill="#bae6fd" opacity="0.85" />
      <circle cx="64" cy="168" r="1.2" fill="#fde68a" opacity="0.7" />
      <circle cx="290" cy="196" r="1.5" fill="#fff" opacity="0.8" />
      <path d="M0 640 L0 465 L35 465 L35 420 Q50 385 65 420 L65 465 L118 465 L118 415 Q180 345 242 415 L242 465 L295 465 L295 420 Q310 385 325 420 L325 465 L360 465 L360 640 Z" fill="#0d091c" opacity="0.9" />
      <path d="M135 465 L135 425 Q180 375 225 425 L225 465 Z" fill="url(#rpGold)" opacity="0.24" />
      <circle cx="180" cy="376" r="5" fill="#fde047" opacity="0.8" />
      <circle cx="50" cy="398" r="3" fill="#fde047" opacity="0.75" />
      <circle cx="310" cy="398" r="3" fill="#fde047" opacity="0.75" />
    </svg>
  );
}

function SeatAvatarFrame({
  frame,
  size,
  photoURL,
  name,
  isHostBadge,
  isModBadge,
  micMuted,
  isSpeaking,
  liveEmoji,
}: {
  frame: SeatFrameId;
  size: 'host' | 'seat' | 'preview';
  photoURL?: string;
  name?: string;
  isHostBadge?: boolean;
  isModBadge?: boolean;
  micMuted?: boolean;
  isSpeaking?: boolean;
  liveEmoji?: { emoji: string; anim: string } | null;
}) {
  const initial = (name || 'M').trim().slice(0, 1).toUpperCase() || 'M';
  return (
    <span className={`pf-frame-wrap size-${size} theme-${frame}${isSpeaking ? ' is-speaking' : ''}`}>
      {isSpeaking && (
        <>
          <span className="pf-speaking-wave" aria-hidden="true" />
          <span className="pf-speaking-wave pf-speaking-wave-2" aria-hidden="true" />
        </>
      )}
      <span className="pf-frame-aura" aria-hidden="true" />
      <span className="pf-frame-halo" aria-hidden="true" />
      <span className="pf-avatar-core">
        {photoURL ? (
          <img src={photoURL} alt={name || 'Participant'} referrerPolicy="no-referrer" />
        ) : (
          initial
        )}
        {liveEmoji && (
          <span
            className={`pp-seat-live-emoji is-${liveEmoji.anim || 'pop'}`}
            aria-label={`Live emoji ${liveEmoji.emoji}`}
          >
            <span>{liveEmoji.emoji}</span>
          </span>
        )}
      </span>

      <svg className="pf-frame-svg" viewBox="0 0 100 100" aria-hidden="true">
        {frame === 'sun' && (
          <g className="pf-svg-orbit">
            <circle cx="50" cy="50" r="40" fill="none" stroke="#fde047" strokeWidth="1.6" strokeDasharray="3 3" opacity="0.85" />
            {Array.from({ length: 12 }, (_, idx) => (
              <polygon
                key={idx}
                points="50,2 53,12 47,12"
                fill={idx % 2 === 0 ? '#fef08a' : '#f59e0b'}
                transform={`rotate(${idx * 30} 50 50)`}
              />
            ))}
            <circle cx="50" cy="7" r="2.2" fill="#fffbeb" />
            <circle cx="93" cy="50" r="2.2" fill="#fffbeb" />
            <circle cx="50" cy="93" r="2.2" fill="#fffbeb" />
            <circle cx="7" cy="50" r="2.2" fill="#fffbeb" />
          </g>
        )}

        {frame === 'moon' && (
          <g className="pf-svg-orbit">
            <circle cx="50" cy="50" r="41" fill="none" stroke="#93c5fd" strokeWidth="1.5" opacity="0.82" />
            <path d="M23 20 A36 36 0 1 0 79 78 A29 29 0 1 1 23 20 Z" fill="#e0f2fe" opacity="0.92" />
            <polygon points="78,16 79.8,21 85,22.5 79.8,24 78,29 76.2,24 71,22.5 76.2,21" fill="#ffffff" />
            <polygon points="88,36 89,39 92,40 89,41 88,44 87,41 84,40 87,39" fill="#bfdbfe" />
            <circle cx="66" cy="12" r="1.8" fill="#c7d2fe" />
            <circle cx="88" cy="60" r="1.6" fill="#e0e7ff" />
          </g>
        )}

        {frame === 'aurora' && (
          <g className="pf-svg-orbit">
            <circle cx="50" cy="50" r="41" fill="none" stroke="#5eead4" strokeWidth="1.6" opacity="0.85" />
            <circle cx="50" cy="50" r="45" fill="none" stroke="#c084fc" strokeWidth="1.2" strokeDasharray="10 6" opacity="0.8" />
            {[0, 90, 180, 270].map((angle) => (
              <polygon
                key={angle}
                points="50,1 54,8 50,14 46,8"
                fill={angle % 180 === 0 ? '#5eead4' : '#e879f9'}
                transform={`rotate(${angle} 50 50)`}
              />
            ))}
          </g>
        )}

        {frame === 'lotus' && (
          <g className="pf-svg-orbit">
            <circle cx="50" cy="50" r="40" fill="none" stroke="#fbcfe8" strokeWidth="1.5" opacity="0.85" />
            {Array.from({ length: 8 }, (_, idx) => (
              <path
                key={idx}
                d="M50 3 C55 10 55 15 50 18 C45 15 45 10 50 3 Z"
                fill={idx % 2 === 0 ? '#f9a8d4' : '#fde68a'}
                opacity="0.92"
                transform={`rotate(${idx * 45} 50 50)`}
              />
            ))}
          </g>
        )}

        {frame === 'ruby' && (
          <g className="pf-svg-orbit">
            <circle cx="50" cy="50" r="41" fill="none" stroke="#fb7185" strokeWidth="1.8" opacity="0.9" />
            <polygon points="50,2 56,12 50,17 44,12" fill="#fde047" />
            {[45, 135, 225, 315].map((angle) => (
              <path
                key={angle}
                d="M50 5 C53 11 52 15 50 16 C48 15 47 11 50 5 Z"
                fill="#f43f5e"
                transform={`rotate(${angle} 50 50)`}
              />
            ))}
            <circle cx="50" cy="93" r="2.6" fill="#fda4af" />
          </g>
        )}

        {frame === 'crown' && (
          <g className="pf-svg-orbit">
            <circle cx="50" cy="50" r="41" fill="none" stroke="#fde047" strokeWidth="2" opacity="0.92" />
            <path d="M32 16 L38 5 L45 13 L50 3 L55 13 L62 5 L68 16 Z" fill="#fde047" stroke="#b45309" strokeWidth="1" />
            <circle cx="50" cy="93" r="3" fill="#fef08a" />
            <circle cx="9" cy="50" r="2.2" fill="#f59e0b" />
            <circle cx="91" cy="50" r="2.2" fill="#f59e0b" />
          </g>
        )}

        {frame === 'cyber' && (
          <g className="pf-svg-orbit">
            <circle cx="50" cy="50" r="42" fill="none" stroke="#22d3ee" strokeWidth="2" strokeDasharray="18 8 6 8" />
            <circle cx="50" cy="50" r="46" fill="none" stroke="#e879f9" strokeWidth="1.4" strokeDasharray="12 14" />
            {[0, 120, 240].map((angle) => (
              <rect
                key={angle}
                x="47"
                y="2"
                width="6"
                height="6"
                rx="1.5"
                fill="#22d3ee"
                transform={`rotate(${angle} 50 50)`}
              />
            ))}
          </g>
        )}

        {frame === 'crystal' && (
          <g className="pf-svg-orbit">
            <polygon
              points="50,4 82,18 96,50 82,82 50,96 18,82 4,50 18,18"
              fill="none"
              stroke="#bae6fd"
              strokeWidth="1.8"
              opacity="0.92"
            />
            {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
              <polygon
                key={angle}
                points="50,2 53,9 50,13 47,9"
                fill={angle % 90 === 0 ? '#ffffff' : '#38bdf8'}
                transform={`rotate(${angle} 50 50)`}
              />
            ))}
          </g>
        )}
      </svg>

      {isHostBadge && (
        <span className="pf-host-crown-badge" aria-hidden="true">
          <Crown />
        </span>
      )}
      {!isHostBadge && isModBadge && (
        <span className="pf-mod-shield-badge" aria-label="Permanent Moderator">
          <Shield />
        </span>
      )}
      {micMuted && (
        <span className="pf-seat-mute-badge" aria-label="Microphone muted">
          <MicOff />
        </span>
      )}
    </span>
  );
}

export default function PartyRoomConnected({
  roomId,
  roomTitle,
  layout,
  initialIsHost,
  initialCoverUrl,
  initialHost,
  onMinimize,
  onClose,
  onOpenWallet,
  onVisitProfile,
  onOpenChat,
  notify,
}: Props) {
  useScreenWakeLock(true);
  const roomContainerRef = useRef<HTMLElement | null>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const joinPromiseRef = useRef<Promise<boolean> | null>(null);
  const rtcCredsRef = useRef<AgoraJoinCreds | null>(null);
  const micRef = useRef<ILocalAudioTrack | null>(null);
  const micOnRef = useRef(false);
  const lastLocalMicChangeAtRef = useRef(0);
  const rtcMusicTrackRef = useRef<IBufferSourceAudioTrack | null>(null);
  const remoteAudioTracksRef = useRef<Map<string, IRemoteAudioTrack>>(new Map());
  const subscribedUidsRef = useRef<Set<string>>(new Set());
  const speakerOnRef = useRef(true);
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);
  const ejectedRef = useRef(false);
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });
  const pendingHeartsRef = useRef(0);
  const heartFlushTimerRef = useRef<number | null>(null);

  const [connected, setConnected] = useState(false);
  const [connectionLabel, setConnectionLabel] = useState<'Connecting…' | 'Live Room' | 'Live Voice Stage' | 'Reconnecting…'>('Connecting…');
  const [isHost, setIsHost] = useState(() =>
    Boolean(
      initialIsHost ||
        (initialHost?.uid && auth.currentUser?.uid && initialHost.uid === auth.currentUser.uid),
    ),
  );
  const [isModerator, setIsModerator] = useState(false);
  const [moderatorUids, setModeratorUids] = useState<string[]>([]);
  const [mySeat, setMySeat] = useState<number | null>(null);
  const [myAgoraUid, setMyAgoraUid] = useState<number | null>(null);
  const [micOn, setMicOn] = useState(false);
  micOnRef.current = micOn;
  const [speakerOn, setSpeakerOn] = useState(true);
  const [speakingUids, setSpeakingUids] = useState<number[]>([]);
  const [liveMeterUids, setLiveMeterUids] = useState<number[]>([]);

  // Microphone Permission State (strictly separated from Mic ON/OFF transmission!)
  const [micPermission, setMicPermission] = useState<MediaPermissionStatus>('prompt');
  const [permPromptOpen, setPermPromptOpen] = useState(false);
  const [permBusy, setPermBusy] = useState(false);
  const [permError, setPermError] = useState('');
  const [showSettingsHelp, setShowSettingsHelp] = useState(false);
  const [permIframeBlocked, setPermIframeBlocked] = useState(false);
  const [audioAutoplayBlocked, setAudioAutoplayBlocked] = useState(false);
  const pendingSeatAfterPermRef = useRef<number | null>(null);
  const seatBusyRef = useRef(false);
  const micToggleBusyRef = useRef(false);
  const bindClientEventsRef = useRef<((activeClient: IAgoraRTCClient) => void) | null>(null);

  const [members, setMembers] = useState<any[]>([]);
  const [viewerCount, setViewerCount] = useState(1);
  const [heartCount, setHeartCount] = useState(0);
  const [liveRoomTitle, setLiveRoomTitle] = useState(roomTitle);
  const [roomCoverUrl, setRoomCoverUrl] = useState(initialCoverUrl || '');
  const [myProfile, setMyProfile] = useState<any>({});
  const [reactionDockOpen, setReactionDockOpen] = useState(false);
  const [reactionDockTab, setReactionDockTab] = useState<ReactionDockTab>('emoji');
  const [activeSeatEmojis, setActiveSeatEmojis] = useState<Record<string, { id: string; emoji: string; anim: string }>>({});
  const [floatingEmojiBurst, setFloatingEmojiBurst] = useState<{ id: string; emoji: string; anim: string; senderName: string; senderPhoto?: string } | null>(null);
  const [funnySoundToast, setFunnySoundToast] = useState<{ id: string; emoji: string; soundName: string; senderName: string } | null>(null);
  const seenReactionIdsRef = useRef<Set<string>>(new Set());
  const seatEmojiTimersRef = useRef<Record<string, number>>({});
  const soundToastTimerRef = useRef<number | null>(null);
  const floatingEmojiTimerRef = useRef<number | null>(null);

  const showSeatEmojiLocal = (uid: string, id: string, emoji: string, anim: string, senderName: string, senderPhoto?: string, isSeatedOrHost = true) => {
    if (uid) {
      if (seatEmojiTimersRef.current[uid]) {
        window.clearTimeout(seatEmojiTimersRef.current[uid]);
      }
      setActiveSeatEmojis((prev) => ({ ...prev, [uid]: { id, emoji, anim } }));
      seatEmojiTimersRef.current[uid] = window.setTimeout(() => {
        setActiveSeatEmojis((prev) => {
          if (prev[uid]?.id !== id) return prev;
          const next = { ...prev };
          delete next[uid];
          return next;
        });
      }, 4600);
    }
    if (!isSeatedOrHost) {
      if (floatingEmojiTimerRef.current) window.clearTimeout(floatingEmojiTimerRef.current);
      setFloatingEmojiBurst({ id, emoji, anim, senderName, senderPhoto });
      floatingEmojiTimerRef.current = window.setTimeout(() => {
        setFloatingEmojiBurst((curr) => (curr?.id === id ? null : curr));
      }, 4200);
    }
  };

  const showFunnySoundLocal = (id: string, emoji: string, soundName: string, senderName: string, audioUrl?: string, synthPreset?: string, volume?: number, playAudio = true) => {
    if (playAudio && speakerOnRef.current) {
      playFunnySoundReaction({ audioUrl, synthPreset, volume });
    }
    if (soundToastTimerRef.current) window.clearTimeout(soundToastTimerRef.current);
    setFunnySoundToast({ id, emoji, soundName, senderName });
    soundToastTimerRef.current = window.setTimeout(() => {
      setFunnySoundToast((curr) => (curr?.id === id ? null : curr));
    }, 3400);
  };

  const sendRoomEmoji = async (item: LiveDpEmojiItem) => {
    const uid = auth.currentUser?.uid || '';
    const senderName = myProfile?.name || myProfile?.displayName || 'You';
    const senderPhoto = myProfile?.photoURL || '';
    const tempId = `local-em-${Date.now()}`;
    const seatVal: 'host' | number | null = isHost ? 'host' : mySeat;
    showSeatEmojiLocal(uid, tempId, item.emoji, item.anim, senderName, senderPhoto, seatVal !== null);
    try {
      const ft = await auth.currentUser?.getIdToken();
      if (!ft) return;
      const res = await api.post('/api/party/room/reaction', {
        firebaseToken: ft,
        roomId,
        reactionType: 'emoji',
        emoji: item.emoji,
        emojiAnim: item.anim,
        seat: seatVal,
      });
      if (res.data?.reaction?.id) {
        seenReactionIdsRef.current.add(String(res.data.reaction.id));
      }
    } catch {
      // keep optimistic animation
    }
  };

  const sendRoomFunnySound = async (sound: FunnySoundRecord) => {
    const senderName = myProfile?.name || myProfile?.displayName || 'You';
    const tempId = `local-snd-${Date.now()}`;
    showFunnySoundLocal(
      tempId,
      sound.emoji || '😂',
      sound.name,
      senderName,
      sound.audioUrl,
      sound.synthPreset,
      sound.volume,
      true,
    );
    try {
      const ft = await auth.currentUser?.getIdToken();
      if (!ft) return;
      const res = await api.post('/api/party/room/reaction', {
        firebaseToken: ft,
        roomId,
        reactionType: 'sound',
        soundId: sound.id,
        soundName: sound.name,
        emoji: sound.emoji || '😂',
        audioUrl: sound.audioUrl || '',
        synthPreset: sound.synthPreset || 'laugh',
        volume: sound.volume ?? 0.9,
      });
      if (res.data?.reaction?.id) {
        seenReactionIdsRef.current.add(String(res.data.reaction.id));
      }
    } catch {
      // keep optimistic audio playback
    }
  };
  const [hostProfile, setHostProfile] = useState<any>(() => initialHost || {});
  const [errorText, setErrorText] = useState('');

  // Studio & Panels
  const [controlsOpen, setControlsOpen] = useState(false);
  const [controlTab, setControlTab] = useState<'background' | 'theme' | 'frames' | 'seats' | 'moderation'>('background');
  const [viewersOpen, setViewersOpen] = useState(false);

  // Unified User Profile & Host/Moderator/Viewer Action Sheet
  const [inspectedUser, setInspectedUser] = useState<InspectedUser | null>(null);
  const [inspectedLoading, setInspectedLoading] = useState(false);
  const [dmComposerOpen, setDmComposerOpen] = useState(false);
  const [dmText, setDmText] = useState('');
  const [dmSending, setDmSending] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Harassment or abusive language');
  const [confirmAction, setConfirmAction] = useState<{
    kind: 'ban_24h' | 'ban_15d' | 'permanent_block' | 'make_mod' | 'remove_mod';
    title: string;
    detail: string;
  } | null>(null);
  const [modActionBusy, setModActionBusy] = useState(false);

  // Room Appearance
  const [theme, setTheme] = useState<RoomThemeId>('midnight');
  const [background, setBackground] = useState<RoomBgId>('moonlight');
  const [seatFrame, setSeatFrame] = useState<SeatFrameId>('sun');
  const [seatStyle, setSeatStyle] = useState<SeatBaseStyleId>('crystal');
  const [appearanceBusy, setAppearanceBusy] = useState(false);
  const [selectedSeats, setSelectedSeats] = useState(SEAT_COUNTS.includes(layout) ? layout : 8);

  // Shared Party Room Music Controller (Host & Seated Guests Only)
  const [musicOpen, setMusicOpen] = useState(false);
  const [musicQuery, setMusicQuery] = useState('');
  const [musicResults, setMusicResults] = useState<MusicTrack[]>([]);
  const [musicLoading, setMusicLoading] = useState(false);
  const [musicError, setMusicError] = useState('');
  const [roomMusic, setRoomMusic] = useState<MusicTrack | null>(null);
  const [rtcMusicPublishing, setRtcMusicPublishing] = useState(false);
  const [musicVolume, setMusicVolume] = useState(0.55);
  const [musicPlaybackMode, setMusicPlaybackMode] = useState<MusicPlaybackMode>('full');
  const [musicCurrentSec, setMusicCurrentSec] = useState(0);
  const [musicDurationSec, setMusicDurationSec] = useState(0);
  const [musicBusyTrackId, setMusicBusyTrackId] = useState<string | null>(null);
  const rtcEndHandledRef = useRef<string>('');

  // Chat, Notices, Level-Up Celebrations & Double-Tap Hearts
  const [chat, setChat] = useState('');
  const [comments, setComments] = useState<any[]>([]);
  const [hearts, setHearts] = useState<FloatingHeart[]>([]);
  const [entry, setEntry] = useState<any>(null);
  const [levelUpBanner, setLevelUpBanner] = useState<LevelUpEventBanner | null>(null);
  const seenEntryIds = useRef<Set<string>>(new Set());
  const seenNoticeIds = useRef<Set<string>>(new Set());
  const seenLevelUpIds = useRef<Set<string>>(new Set());
  const [replyTo, setReplyTo] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const { keyboardOffset, stableHeight } = useKeyboardOffset(true);
  const commentInputRef = useRef<HTMLInputElement>(null);
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const commentBlurTimerRef = useRef<number | null>(null);
  const [commentFocused, setCommentFocused] = useState(false);

  useEffect(() => {
    const el = chatMessagesRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [comments.length]);

  useEffect(() => {
    return () => {
      if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
    };
  }, []);

  // Gifts & Room Lifecycle Modals
  const [closeRoomConfirmOpen, setCloseRoomConfirmOpen] = useState(false);
  const [roomEndedOverlay, setRoomEndedOverlay] = useState(false);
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
  const [giftCatalog, setGiftCatalog] = useState<any[]>(() => {
    try { return JSON.parse(localStorage.getItem('ppGiftCatalogCache') || '[]'); }
    catch { return []; }
  });
  const [giftSort, setGiftSort] = useState<'asc' | 'desc'>('asc');
  const [giftCacheStatus, setGiftCacheStatus] = useState('');
  const giftAudioUnlocked = useRef(false);
  const giftObjectUrls = useRef<Map<string, string>>(new Map());
  const giftCacheJobs = useRef<Map<string, Promise<string>>>(new Map());
  const [selectedGift, setSelectedGift] = useState<any>(null);
  const [selectedRecipients, setSelectedRecipients] = useState<string[]>([]);
  const [selectedCombo, setSelectedCombo] = useState<1 | 2 | 3 | 5 | 10 | 20>(1);
  const [giftComboCount, setGiftComboCount] = useState(0);
  const [coinBalance, setCoinBalance] = useState(0);
  const [giftBusy, setGiftBusy] = useState(false);
  const [giftAnimation, setGiftAnimation] = useState<any>(null);
  const [giftAnimationQueue, setGiftAnimationQueue] = useState<any[]>([]);
  const giftSendQueue = useRef<any[]>([]);
  const giftSendQueueRunning = useRef(false);
  const pendingGiftCoins = useRef(0);
  const giftComboResetTimer = useRef<number | null>(null);
  const [giftBanner, setGiftBanner] = useState<any>(null);
  const seenGiftIds = useRef<Set<string>>(new Set());
  const hasHydratedGiftsRef = useRef<boolean>(false);
  const enteredRoomAtMsRef = useRef<number>(Date.now());
  const giftBannerTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef<boolean>(true);

  const cachedTokenRef = useRef<string>('');
  const hasLeftRef = useRef<boolean>(false);

  // Reset per-visit gift playback state on room entry and immediately stop local animations on exit/unmount
  useEffect(() => {
    isMountedRef.current = true;
    hasHydratedGiftsRef.current = false;
    enteredRoomAtMsRef.current = Date.now();
    seenGiftIds.current.clear();
    setGiftAnimation(null);
    setGiftAnimationQueue([]);
    setGiftBanner(null);
    return () => {
      isMountedRef.current = false;
      if (giftBannerTimerRef.current !== null) {
        window.clearTimeout(giftBannerTimerRef.current);
        giftBannerTimerRef.current = null;
      }
      if (giftComboResetTimer.current !== null) {
        window.clearTimeout(giftComboResetTimer.current);
        giftComboResetTimer.current = null;
      }
      setGiftAnimation(null);
      setGiftAnimationQueue([]);
      setGiftBanner(null);
    };
  }, [roomId]);

  const token = async () => {
    const t = await auth.currentUser?.getIdToken();
    if (t) cachedTokenRef.current = t;
    return t;
  };

  useEffect(() => {
    let alive = true;
    const refreshToken = () => {
      void auth.currentUser
        ?.getIdToken()
        .then((t) => {
          if (alive && t) cachedTokenRef.current = t;
        })
        .catch(() => undefined);
    };
    refreshToken();
    const timer = window.setInterval(refreshToken, 10 * 60 * 1000);
    const sendGracefulLeave = () => {
      if (hasLeftRef.current || ejectedRef.current || !cachedTokenRef.current) return;
      hasLeftRef.current = true;
      api.postKeepalive('/api/party/room/leave', {
        firebaseToken: cachedTokenRef.current,
        roomId,
        graceful: true,
      });
    };
    window.addEventListener('pagehide', sendGracefulLeave);
    window.addEventListener('beforeunload', sendGracefulLeave);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('pagehide', sendGracefulLeave);
      window.removeEventListener('beforeunload', sendGracefulLeave);
    };
  }, [roomId]);

  const closeTrackSafely = (track: ILocalAudioTrack | null | undefined) => {
    if (!track) return;
    try { track.stop(); } catch { /* ignore */ }
    try { track.close(); } catch { /* ignore */ }
  };

  // Cleanly publish real device microphone via Agora with AEC/ANS/AGC + mobile fallback.
  // Uses setMuted(false) instead of setEnabled() so mobile mic hardware never locks on mute/unmute,
  // re-fetches RTC credentials if needed, and always binds Agora listeners on reconnect.
  const startLocalMicTransmission = async (
    preAcquiredTrack?: ILocalAudioTrack | null,
  ): Promise<{
    ok: boolean;
    reason?: 'permission' | 'connection' | 'device';
    iframeBlocked?: boolean;
    message?: string;
  }> => {
    unlockAgoraAudioPlayback();

    let createdTrack: ILocalAudioTrack | null = preAcquiredTrack || null;

    // Wait briefly for any in-flight initial room join before attempting publish
    if (joinPromiseRef.current && clientRef.current?.connectionState === 'CONNECTING') {
      try {
        await Promise.race([
          joinPromiseRef.current,
          new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 6000)),
        ]);
      } catch {
        // Proceed to reconnect check below
      }
    }

    const fetchFreshPartyRtcCreds = async () => {
      if (!auth.currentUser) return null;
      try {
        const firebaseToken = await token();
        const res = await api.post('/api/party/room/join', { firebaseToken, roomId });
        if (res.data?.appId && res.data?.channel) {
          const next: AgoraJoinCreds = {
            appId: String(res.data.appId).trim(),
            channel: String(res.data.channel).trim(),
            token: typeof res.data.token === 'string' ? res.data.token.trim() : null,
            uid: Number(res.data.uid) || 0,
            fallbackRtc: res.data.fallbackRtc || null,
          };
          rtcCredsRef.current = next;
          if (next.uid) setMyAgoraUid(Number(next.uid));
          return next;
        }
      } catch {
        // Ignore refresh error; caller handles missing creds
      }
      return null;
    };

    // Ensure RTC credentials exist even if the user tapped Seat/Mic before initial connect finished
    if (!rtcCredsRef.current) {
      await fetchFreshPartyRtcCreds();
    }

    let client = clientRef.current;
    if ((!client || client.connectionState !== 'CONNECTED') && rtcCredsRef.current) {
      // If an older client is stuck in CONNECTING/RECONNECTING after an earlier failure, replace it cleanly
      if (client && client.connectionState !== 'DISCONNECTED') {
        clientRef.current = null;
        await safeLeaveAgoraClient(client);
        client = null;
      }
      if (!client) {
        client = createLiveAgoraClient();
        clientRef.current = client;
        bindClientEventsRef.current?.(client);
      }

      const joinOutcome = await joinAgoraChannelSafely(client, rtcCredsRef.current, {
        role: 'host',
        timeoutMs: 9500,
        refreshCreds: fetchFreshPartyRtcCreds,
      });

      if (!joinOutcome.ok) {
        if (createdTrack && createdTrack !== micRef.current) closeTrackSafely(createdTrack);
        return {
          ok: false,
          reason: 'connection',
          message: joinOutcome.message,
        };
      }

      rtcCredsRef.current = {
        ...joinOutcome.usedCreds,
        fallbackRtc: rtcCredsRef.current?.fallbackRtc || null,
      };
      try {
        client.enableAudioVolumeIndicator();
      } catch { /* ignore */ }
      if (typeof joinOutcome.uid === 'number' && joinOutcome.uid > 0) {
        setMyAgoraUid(joinOutcome.uid);
      }
      setConnected(true);
      setConnectionLabel('Live Voice Stage');
    }

    if (!client || client.connectionState !== 'CONNECTED') {
      if (createdTrack && createdTrack !== micRef.current) closeTrackSafely(createdTrack);
      return {
        ok: false,
        reason: 'connection',
        message: 'Could not connect to Agora voice channel. Please check server Agora credentials or network.',
      };
    }

    try {
      await client.setClientRole('host');
      try {
        client.enableAudioVolumeIndicator();
      } catch { /* ignore */ }

      // Reuse existing live mic track if healthy; unmute instantly via setMuted(false) (never setEnabled!)
      const existing = micRef.current;
      const existingReadyState = existing?.getMediaStreamTrack?.()?.readyState;
      if (existing && existingReadyState !== 'ended' && !createdTrack) {
        if (typeof existing.setMuted === 'function') {
          await existing.setMuted(false);
        }
        if (!client.localTracks.includes(existing)) {
          await client.publish([existing]);
        }
        lastLocalMicChangeAtRef.current = Date.now();
        micOnRef.current = true;
        setMicOn(true);
        setMicPermission('granted');
        saveCachedPermission('microphone', 'granted');
        void syncMicState(true);
        return { ok: true };
      }

      if (existing) {
        micRef.current = null;
        if (client.localTracks.includes(existing)) {
          await client.unpublish([existing]).catch(() => undefined);
        }
        closeTrackSafely(existing);
      }

      const mic = createdTrack || (await createProductionMicTrack());
      createdTrack = mic;
      if (typeof mic.setMuted === 'function') {
        await mic.setMuted(false);
      }
      await client.publish([mic]);

      // Only persist micRef AFTER publish succeeds so we never leave an unpublished zombie track
      micRef.current = mic;
      lastLocalMicChangeAtRef.current = Date.now();
      micOnRef.current = true;
      setMicOn(true);
      setMicPermission('granted');
      saveCachedPermission('microphone', 'granted');
      void syncMicState(true);
      return { ok: true };
    } catch (err: any) {
      if (createdTrack && createdTrack !== micRef.current) {
        closeTrackSafely(createdTrack);
      }
      lastLocalMicChangeAtRef.current = Date.now();
      micOnRef.current = false;
      setMicOn(false);
      if (isMicPermissionDeniedError(err)) {
        const iframeBlocked = Boolean(isPolicyBlockingFeature('microphone') || isEmbeddedIframe());
        setMicPermission('denied');
        return {
          ok: false,
          reason: 'permission',
          iframeBlocked,
          message: iframeBlocked
            ? 'Even with device permission granted, this embedded preview blocks cross-origin microphone access. Open the full app directly in Chrome/Safari.'
            : 'Microphone access was blocked. Tap Allow in your browser or device settings and try again.',
        };
      }
      return {
        ok: false,
        reason: 'device',
        message: err instanceof Error ? err.message : 'Could not activate device microphone. Please tap Mic again.',
      };
    }
  };

  const stopAndCloseLocalMic = async (demoteToAudience = false) => {
    const mic = micRef.current;
    micRef.current = null;
    if (mic) {
      try {
        if (clientRef.current && clientRef.current.connectionState === 'CONNECTED') {
          await clientRef.current.unpublish([mic]).catch(() => undefined);
        }
      } catch { /* ignore */ }
      closeTrackSafely(mic);
    }
    if (demoteToAudience && clientRef.current) {
      await clientRef.current.setClientRole('audience').catch(() => undefined);
    }
    lastLocalMicChangeAtRef.current = Date.now();
    micOnRef.current = false;
    setMicOn(false);
  };

  // Silent initial microphone permission check + audio route listeners
  // (Never kills an actively publishing real-device mic on bogus WebView permissions.query events)
  useEffect(() => {
    let alive = true;
    void queryMediaPermission('microphone').then((status) => {
      if (!alive) return;
      setMicPermission(status);
    });

    const unsubPerm = subscribeMediaPermissionChanges('microphone', (nextStatus) => {
      if (!alive) return;
      setMicPermission(nextStatus);
    });

    const unsubAutoplay = onAgoraAutoplayStateChange((blocked) => {
      if (alive) setAudioAutoplayBlocked(blocked);
    });

    const unsubAudioRoute = watchAudioDeviceRouteChanges(
      () => micRef.current,
      (label) => {
        if (alive) notify(`Audio input switched to ${label}`);
      },
    );

    return () => {
      alive = false;
      unsubPerm();
      unsubAutoplay();
      unsubAudioRoute();
    };
  }, []);

  const handleRequestMicPermission = async () => {
    setPermBusy(true);
    setPermError('');
    try {
      // Acquire real microphone ONCE inside this tap gesture (zero double-open hardware lock!)
      const liveTrack = await createProductionMicTrack();
      setPermBusy(false);
      setMicPermission('granted');
      saveCachedPermission('microphone', 'granted');
      setPermPromptOpen(false);
      setShowSettingsHelp(false);
      setPermIframeBlocked(false);

      if (pendingSeatAfterPermRef.current !== null && !isHost) {
        const seat = pendingSeatAfterPermRef.current;
        pendingSeatAfterPermRef.current = null;
        void takeSeat(seat, liveTrack);
        return;
      }

      if (isHost || mySeat !== null) {
        const res = await startLocalMicTransmission(liveTrack);
        if (res.ok) {
          notify('Microphone ON — broadcasting live');
        } else if (res.message) {
          notify(res.message);
        }
      } else {
        closeTrackSafely(liveTrack);
        notify('Microphone access granted.');
      }
    } catch (err: any) {
      setPermBusy(false);
      const denied = isMicPermissionDeniedError(err);
      const iframeBlocked = Boolean(
        isPolicyBlockingFeature('microphone') || (denied && isEmbeddedIframe()),
      );
      setMicPermission(denied ? 'denied' : 'prompt');
      setPermIframeBlocked(iframeBlocked);
      setPermError(
        iframeBlocked
          ? 'Even with device permission granted, this embedded preview blocks cross-origin microphone access. Open the full app directly in Chrome/Safari.'
          : denied
            ? 'Browser site permission for Microphone is still blocked. Tap the lock/tune icon in the address bar → Permissions → Allow Microphone, then tap Retry.'
            : err instanceof Error
              ? err.message
              : 'Could not open device microphone right now. Please tap Retry.',
      );
      setShowSettingsHelp(denied && !iframeBlocked);
    }
  };

  // Keep ref in sync and immediately mute/unmute all remote Agora tracks & music audio
  useEffect(() => {
    speakerOnRef.current = speakerOn;
    remoteAudioTracksRef.current.forEach((track) => {
      try {
        track.setVolume(speakerOn ? 100 : 0);
      } catch { /* ignore */ }
    });
    if (musicAudioRef.current) {
      musicAudioRef.current.muted = !speakerOn;
    }
  }, [speakerOn]);

  const canControlMusic = isHost || mySeat !== null;
  const activeMusicTrack = roomMusic;

  const stopLocalRtcMusic = async () => {
    const existing = rtcMusicTrackRef.current;
    rtcMusicTrackRef.current = null;
    setRtcMusicPublishing(false);
    if (existing) {
      await stopSharedRtcMusicTrack(clientRef.current, existing);
    }
  };

  // Sync local music volume to active RTC music track and HTMLAudio fallback
  useEffect(() => {
    if (rtcMusicTrackRef.current) {
      try {
        rtcMusicTrackRef.current.setVolume(speakerOn ? Math.max(12, Math.round(musicVolume * 70)) : 0);
      } catch { /* ignore */ }
    }
  }, [musicVolume, speakerOn]);

  // Synchronized fallback playback for catalog full-length tracks when not already streamed over Agora RTC
  useEffect(() => {
    const audio = musicAudioRef.current;
    if (!audio) return;
    audio.volume = musicVolume;
    const isRemoteRtcStream = Boolean(activeMusicTrack?.rtcPublished) && activeMusicTrack?.controllerUid !== auth.currentUser?.uid;
    const songUrl = activeMusicTrack?.fullUrl || activeMusicTrack?.previewUrl || '';
    audio.muted = !speakerOn || rtcMusicPublishing || isRemoteRtcStream;
    if (
      !activeMusicTrack ||
      !songUrl ||
      activeMusicTrack.sourceType === 'local' ||
      rtcMusicPublishing ||
      isRemoteRtcStream
    ) {
      audio.pause();
      if (audio.src) audio.removeAttribute('src');
      return;
    }
    if (audio.src !== songUrl) {
      audio.src = songUrl;
      setMusicCurrentSec(0);
      setMusicDurationSec(activeMusicTrack.durationMs ? Math.floor(activeMusicTrack.durationMs / 1000) : 0);
    }
    if (activeMusicTrack.playing !== false) {
      void audio.play().catch(() => undefined);
    } else {
      audio.pause();
    }
  }, [
    activeMusicTrack?.id,
    activeMusicTrack?.fullUrl,
    activeMusicTrack?.previewUrl,
    activeMusicTrack?.playing,
    activeMusicTrack?.sourceType,
    activeMusicTrack?.rtcPublished,
    activeMusicTrack?.controllerUid,
    activeMusicTrack?.version,
    musicVolume,
    speakerOn,
    rtcMusicPublishing,
  ]);

  // Live progress tracker when publishing full-length audio over Agora RTC
  useEffect(() => {
    if (!rtcMusicPublishing || !rtcMusicTrackRef.current || !activeMusicTrack) return;
    const timer = window.setInterval(() => {
      const rtcTrack = rtcMusicTrackRef.current;
      if (!rtcTrack) return;
      try {
        const cur = Number(rtcTrack.getCurrentTime?.() || 0);
        const dur = Number(rtcTrack.duration || (activeMusicTrack.durationMs ? activeMusicTrack.durationMs / 1000 : 0));
        if (Number.isFinite(cur)) setMusicCurrentSec(cur);
        if (Number.isFinite(dur) && dur > 0) setMusicDurationSec(dur);
        const trackKey = `${activeMusicTrack.id}:${activeMusicTrack.version || 0}`;
        if (
          dur > 1 &&
          cur >= dur - 0.35 &&
          activeMusicTrack.playing !== false &&
          rtcEndHandledRef.current !== trackKey
        ) {
          rtcEndHandledRef.current = trackKey;
          if (musicPlaybackMode === 'loop') {
            try {
              rtcTrack.seekAudioBuffer(0);
              rtcEndHandledRef.current = '';
            } catch { /* ignore */ }
          } else if (musicPlaybackMode === 'autonext') {
            const idx = musicResults.findIndex((t) => t.id === activeMusicTrack.id);
            if (idx >= 0 && musicResults.length > 1) {
              const nextTrack = musicResults[(idx + 1) % musicResults.length];
              void handlePlayTrack(nextTrack);
            }
          } else {
            // Full Song mode: complete cleanly without jumping to another track
            try { rtcTrack.pauseProcessAudioBuffer(); } catch { /* ignore */ }
            setRoomMusic((prev) => (prev ? { ...prev, playing: false } : prev));
          }
        }
      } catch { /* ignore */ }
    }, 500);
    return () => window.clearInterval(timer);
  }, [rtcMusicPublishing, activeMusicTrack?.id, activeMusicTrack?.version, activeMusicTrack?.playing, musicPlaybackMode, musicResults]);

  const searchMusic = async (queryText?: string) => {
    const q = (queryText ?? musicQuery).trim() || 'Atif Aslam';
    setMusicLoading(true);
    setMusicError('');
    try {
      const res = await api.get('/api/party/music/search?q=' + encodeURIComponent(q));
      const tracks = Array.isArray(res.data?.tracks) ? res.data.tracks : [];
      setMusicResults(tracks);
      if (!tracks.length) setMusicError('No full songs found for "' + q + '". Try another artist or song name.');
    } catch (e) {
      setMusicError(e instanceof Error ? e.message : 'Could not search songs right now.');
    } finally {
      setMusicLoading(false);
    }
  };

  useEffect(() => {
    if (musicOpen && !musicResults.length && !musicLoading) {
      void searchMusic('Atif Aslam');
    }
  }, [musicOpen]);

  // Close music drawer automatically if user loses stage authorization
  useEffect(() => {
    if (!canControlMusic && musicOpen) {
      setMusicOpen(false);
    }
  }, [canControlMusic, musicOpen]);

  const handlePlayTrack = async (track: MusicTrack) => {
    if (!canControlMusic) {
      notify('Only the host or seated guests can play music for the room.');
      return;
    }
    setMusicBusyTrackId(track.id);
    rtcEndHandledRef.current = '';
    await stopLocalRtcMusic();
    const songUrl = track.fullUrl || track.previewUrl;
    let publishedViaRtc = false;
    try {
      // Try publishing real full-length RTC music stream alongside mic; falls back cleanly to full-song <audio>
      if (clientRef.current && clientRef.current.connectionState === 'CONNECTED' && songUrl) {
        await clientRef.current.setClientRole('host').catch(() => undefined);
        const published = await startSharedRtcMusicTrack(
          clientRef.current,
          songUrl,
          Math.max(12, Math.round(musicVolume * 70)),
          musicPlaybackMode === 'loop',
        );
        if (published) {
          rtcMusicTrackRef.current = published;
          setRtcMusicPublishing(true);
          publishedViaRtc = true;
        }
      }
      setMusicCurrentSec(0);
      setMusicDurationSec(track.durationMs ? Math.floor(track.durationMs / 1000) : 0);
      const firebaseToken = await token();
      const res = await api.post('/api/party/room/music', {
        firebaseToken,
        roomId,
        action: 'play',
        sourceType: 'catalog',
        rtcPublished: publishedViaRtc,
        track: { ...track, fullUrl: songUrl, previewUrl: songUrl, playing: true },
      });
      const synced = res.data?.music || {
        ...track,
        fullUrl: songUrl,
        previewUrl: songUrl,
        playing: true,
        sourceType: 'catalog',
        rtcPublished: publishedViaRtc,
      };
      setRoomMusic(synced);
      notify(
        res.data?.handedOver
          ? `You took over room music: "${track.title}"`
          : `Playing full song "${track.title}" for everyone`,
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not start room music.');
    } finally {
      setMusicBusyTrackId(null);
    }
  };

  const handlePickLocalMusicFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!canControlMusic) {
      notify('Only the host or seated guests can play local music.');
      return;
    }
    if (file.size > 35 * 1024 * 1024) {
      notify('Audio file must be 35 MB or smaller.');
      return;
    }
    if (!clientRef.current || clientRef.current.connectionState !== 'CONNECTED') {
      notify('Wait for live voice stage to connect before broadcasting a local audio file.');
      return;
    }
    rtcEndHandledRef.current = '';
    await stopLocalRtcMusic();
    try {
      await clientRef.current.setClientRole('host').catch(() => undefined);
      const published = await startSharedRtcMusicTrack(
        clientRef.current,
        file,
        Math.max(12, Math.round(musicVolume * 70)),
        musicPlaybackMode === 'loop',
      );
      if (!published) {
        notify('Could not decode that audio file. Please try an MP3, WAV, or M4A track.');
        return;
      }
      rtcMusicTrackRef.current = published;
      setRtcMusicPublishing(true);
      setMusicCurrentSec(0);
      const durSec = Number(published.duration || 0);
      setMusicDurationSec(durSec > 0 ? Math.floor(durSec) : 0);
      const cleanTitle = file.name.replace(/\.[^/.]+$/, '').slice(0, 90) || 'Local Track';
      const firebaseToken = await token();
      const res = await api.post('/api/party/room/music', {
        firebaseToken,
        roomId,
        action: 'play',
        sourceType: 'local',
        rtcPublished: true,
        track: {
          id: 'local_' + Date.now(),
          title: cleanTitle,
          artist: myProfile.name || (isHost ? 'Host' : 'Seated Guest'),
          previewUrl: '',
          durationMs: durSec > 0 ? Math.round(durSec * 1000) : 0,
          isFullSong: true,
        },
      });
      setRoomMusic(res.data?.music || null);
      notify(`Broadcasting full track "${cleanTitle}" live to the whole room`);
    } catch (e) {
      await stopLocalRtcMusic();
      notify(e instanceof Error ? e.message : 'Could not play local audio.');
    }
  };

  const handleTogglePlayPauseMusic = async () => {
    if (!activeMusicTrack || !canControlMusic) return;
    const nextPlaying = activeMusicTrack.playing === false;
    if (rtcMusicTrackRef.current) {
      try {
        if (nextPlaying) {
          if (musicDurationSec > 1 && musicCurrentSec >= musicDurationSec - 0.5) {
            rtcMusicTrackRef.current.seekAudioBuffer(0);
            setMusicCurrentSec(0);
            rtcEndHandledRef.current = '';
          }
          rtcMusicTrackRef.current.resumeProcessAudioBuffer();
        } else {
          rtcMusicTrackRef.current.pauseProcessAudioBuffer();
        }
      } catch { /* ignore */ }
    } else if (musicAudioRef.current) {
      if (nextPlaying) {
        if (musicAudioRef.current.ended) musicAudioRef.current.currentTime = 0;
        void musicAudioRef.current.play().catch(() => undefined);
      } else {
        musicAudioRef.current.pause();
      }
    }
    try {
      const firebaseToken = await token();
      const res = await api.post('/api/party/room/music', {
        firebaseToken,
        roomId,
        action: nextPlaying ? 'play' : 'pause',
        sourceType: activeMusicTrack.sourceType || 'catalog',
        rtcPublished: rtcMusicPublishing || Boolean(activeMusicTrack.rtcPublished),
        track: activeMusicTrack,
      });
      if (res.data?.music !== undefined) setRoomMusic(res.data.music);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update music playback.');
    }
  };

  const handleStopMusic = async () => {
    if (!canControlMusic) return;
    await stopLocalRtcMusic();
    setMusicCurrentSec(0);
    setMusicDurationSec(0);
    try {
      const firebaseToken = await token();
      await api.post('/api/party/room/music', { firebaseToken, roomId, action: 'stop' });
      setRoomMusic(null);
      notify('Room music stopped.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not stop room music.');
    }
  };

  const handleSeekMusic = (sec: number) => {
    const target = Math.max(0, Math.floor(sec));
    setMusicCurrentSec(target);
    rtcEndHandledRef.current = '';
    if (rtcMusicTrackRef.current) {
      try {
        rtcMusicTrackRef.current.seekAudioBuffer(target);
      } catch { /* ignore */ }
    }
    if (musicAudioRef.current && musicAudioRef.current.src) {
      try {
        musicAudioRef.current.currentTime = target;
      } catch { /* ignore */ }
    }
  };

  const handleTrackEnded = () => {
    if (!activeMusicTrack) return;
    const isMyControlledTrack = activeMusicTrack.controllerUid === auth.currentUser?.uid;
    if (musicPlaybackMode === 'loop') {
      if (musicAudioRef.current && activeMusicTrack.playing !== false) {
        musicAudioRef.current.currentTime = 0;
        setMusicCurrentSec(0);
        void musicAudioRef.current.play().catch(() => undefined);
      }
      return;
    }
    if (musicPlaybackMode === 'autonext' && canControlMusic && isMyControlledTrack) {
      const idx = musicResults.findIndex((t) => t.id === activeMusicTrack.id);
      if (idx >= 0 && musicResults.length > 1) {
        const nextTrack = musicResults[(idx + 1) % musicResults.length];
        void handlePlayTrack(nextTrack);
        return;
      }
    }
    // Full Song mode: complete the full song cleanly without jumping to short clips
    if (musicAudioRef.current) {
      musicAudioRef.current.pause();
      musicAudioRef.current.currentTime = 0;
    }
    setMusicCurrentSec(0);
    setRoomMusic((prev) => (prev ? { ...prev, playing: false } : prev));
    if (canControlMusic && isMyControlledTrack) {
      void token()
        .then((firebaseToken) =>
          api.post('/api/party/room/music', {
            firebaseToken,
            roomId,
            action: 'pause',
            sourceType: activeMusicTrack.sourceType || 'catalog',
            rtcPublished: false,
            track: activeMusicTrack,
          }),
        )
        .catch(() => undefined);
    }
  };

  const getGiftPlaybackUrl = async (url: string, animationType?: string) => {
    const resolved = resolveMediaUrl(url);
    if (!resolved || resolved.startsWith('blob:')) return resolved;
    // SVGA files are parsed via fetch/XHR inside svgaplayerweb — keep direct resolved URL with .svga extension
    if (resolveGiftAnimationType(resolved, animationType) === 'svga') {
      return resolved;
    }
    const existing = giftObjectUrls.current.get(resolved);
    if (existing) return existing;
    const running = giftCacheJobs.current.get(resolved);
    if (running) return running;
    const job = (async () => {
      try {
        if ('caches' in window) {
          const cache = await caches.open('pardais-party-gift-media-v1');
          let response = await cache.match(resolved);
          if (!response) {
            response = await fetch(resolved, { credentials: 'same-origin' });
            if (response.ok) await cache.put(resolved, response.clone());
          }
          if (response?.ok) {
            const objectUrl = URL.createObjectURL(await response.blob());
            giftObjectUrls.current.set(resolved, objectUrl);
            return objectUrl;
          }
        }
      } catch { /* fallback */ }
      return resolved;
    })();
    giftCacheJobs.current.set(resolved, job);
    const result = await job;
    giftCacheJobs.current.delete(resolved);
    return result;
  };

  const showGiftAnimation = (gift: any) => {
    if (hasLeftRef.current || !isMountedRef.current) return;
    const source = String(gift?.animationUrl || gift?.webmUrl || '');
    if (!source) return;
    const matched = giftCatalog.find((c: any) => c.id === gift?.giftId || c.id === gift?.id);
    const animationType = resolveGiftAnimationType(source, gift?.animationType || matched?.animationType);
    const opacity = Number.isFinite(Number(gift?.opacity))
      ? Number(gift.opacity)
      : Number.isFinite(Number(matched?.opacity))
        ? Number(matched.opacity)
        : 0.9;
    const volume = Number.isFinite(Number(gift?.volume))
      ? Number(gift.volume)
      : Number.isFinite(Number(matched?.volume))
        ? Number(matched.volume)
        : 1;
    setGiftAnimationQueue((queue) => {
      if (gift?.id && queue.some((item) => item?.id === gift.id)) return queue;
      return [
        ...queue,
        { ...gift, animationUrl: source, animationType, opacity, volume },
      ];
    });
  };

  useEffect(() => {
    if (hasLeftRef.current || !isMountedRef.current) return;
    if (giftAnimation || !giftAnimationQueue.length) return;
    let cancelled = false;
    const next = giftAnimationQueue[0];
    void getGiftPlaybackUrl(next.animationUrl, next.animationType).then((playbackUrl) => {
      if (cancelled || hasLeftRef.current || !isMountedRef.current) return;
      setGiftAnimation({ ...next, animationUrl: playbackUrl });
      setGiftAnimationQueue((queue) => queue.slice(1));
    });
    return () => { cancelled = true; };
  }, [giftAnimation, giftAnimationQueue]);

  const unlockGiftAudio = () => {
    giftAudioUnlocked.current = true;
    const video = document.querySelector('.party-gift-animation video') as HTMLVideoElement | null;
    if (video) {
      const targetVol = Number.isFinite(Number(giftAnimation?.volume)) ? Math.min(1, Math.max(0, Number(giftAnimation.volume))) : 1;
      video.volume = targetVol;
      video.muted = targetVol <= 0;
      void video.play().catch(() => undefined);
    }
  };

  // Real-Time Room Join + Production Agora Audio Pipeline
  useEffect(() => {
    let cancelled = false;
    ejectedRef.current = false;

    async function connect() {
      let client: IAgoraRTCClient | null = null;
      try {
        if (!auth.currentUser) throw new Error('Please sign in before joining a party.');
        const firebaseToken = await token();
        const response = await api.post('/api/party/room/join', { firebaseToken, roomId });
        const data = response.data;
        if (cancelled) return;
        const hostFlag = Boolean(data.isHost);
        setIsHost(hostFlag);
        setIsModerator(Boolean(data.isModerator));
        if (Array.isArray(data.moderatorUids)) setModeratorUids(data.moderatorUids);
        setMyProfile(data.profile || {});
        if (data.host) setHostProfile(data.host);
        if (data.coverUrl || data.room?.coverUrl) setRoomCoverUrl(String(data.coverUrl || data.room?.coverUrl || ''));
        if (data.roomTitle || data.room?.title) setLiveRoomTitle(String(data.roomTitle || data.room?.title));
        if (typeof data.viewerCount === 'number') setViewerCount(Math.max(1, data.viewerCount));
        if (typeof data.heartCount === 'number') setHeartCount(Math.max(0, data.heartCount));
        if (data.music !== undefined) setRoomMusic(data.music || null);
        if (data.uid) setMyAgoraUid(Number(data.uid));
        setMySeat(data.mySeat ?? null);
        setMembers(data.members || []);
        if (data.seatDesign || data.room?.seatDesign) setSeatFrame(normalizeSeatFrame(data.seatDesign || data.room?.seatDesign));
        if (data.roomTheme || data.room?.roomTheme) setTheme(normalizeTheme(data.roomTheme || data.room?.roomTheme));
        if (data.roomBackground || data.room?.roomBackground) setBackground(normalizeBackground(data.roomBackground || data.room?.roomBackground));
        if (data.seatStyle || data.room?.seatStyle) setSeatStyle(normalizeSeatStyle(data.seatStyle || data.room?.seatStyle));
        if (data.seats && SEAT_COUNTS.includes(Number(data.seats))) setSelectedSeats(Number(data.seats));
        setErrorText('');
        setConnectionLabel('Live Room');
        rtcCredsRef.current = {
          appId: data.appId,
          channel: data.channel,
          token: data.token,
          uid: data.uid,
          fallbackRtc: data.fallbackRtc || null,
        };

        client = createLiveAgoraClient();
        clientRef.current = client;
        subscribedUidsRef.current.clear();

        const subscribeRemoteUserAudio = async (activeClient: IAgoraRTCClient, remoteUser: any) => {
          if (cancelled || !activeClient || !remoteUser) return;
          const uidKey = String(remoteUser.uid);
          if (subscribedUidsRef.current.has(uidKey) && remoteAudioTracksRef.current.has(uidKey)) {
            const existing = remoteAudioTracksRef.current.get(uidKey);
            try {
              existing?.setVolume(speakerOnRef.current ? 100 : 0);
              existing?.play();
            } catch { /* ignore */ }
            return;
          }
          try {
            subscribedUidsRef.current.add(uidKey);
            await activeClient.subscribe(remoteUser, 'audio');
            if (cancelled) return;
            if (remoteUser.audioTrack) {
              const track = remoteUser.audioTrack as IRemoteAudioTrack;
              remoteAudioTracksRef.current.set(uidKey, track);
              registerRemoteAudioTrack(track);
              track.setVolume(speakerOnRef.current ? 100 : 0);
              track.play();
            }
          } catch {
            subscribedUidsRef.current.delete(uidKey);
          }
        };

        const subscribeAllExistingRemoteUsers = async (activeClient: IAgoraRTCClient) => {
          const users = Array.isArray(activeClient.remoteUsers) ? activeClient.remoteUsers : [];
          for (const remoteUser of users) {
            if (cancelled) return;
            if (remoteUser?.hasAudio) {
              await subscribeRemoteUserAudio(activeClient, remoteUser);
            }
          }
        };

        const attachClientEvents = (activeClient: IAgoraRTCClient) => {
          activeClient.on('user-published', async (user, mediaType) => {
            if (cancelled || mediaType !== 'audio') return;
            await subscribeRemoteUserAudio(activeClient, user);
          });

          activeClient.on('user-unpublished', (user, mediaType) => {
            if (mediaType === 'audio') {
              const uidKey = String(user.uid);
              const prevTrack = remoteAudioTracksRef.current.get(uidKey);
              unregisterRemoteAudioTrack(prevTrack);
              subscribedUidsRef.current.delete(uidKey);
              remoteAudioTracksRef.current.delete(uidKey);
            }
          });

          activeClient.on('user-left', (user) => {
            const uidKey = String(user.uid);
            const prevTrack = remoteAudioTracksRef.current.get(uidKey);
            unregisterRemoteAudioTrack(prevTrack);
            subscribedUidsRef.current.delete(uidKey);
            remoteAudioTracksRef.current.delete(uidKey);
          });

          activeClient.on('connection-state-change', (curState) => {
            if (cancelled) return;
            if (curState === 'CONNECTED') {
              setConnected(true);
              setConnectionLabel('Live Voice Stage');
              void subscribeAllExistingRemoteUsers(activeClient);
              // Re-publish local mic automatically if connection recovered after a mobile network blip
              if (micOnRef.current && micRef.current && !activeClient.localTracks.includes(micRef.current)) {
                void activeClient
                  .setClientRole('host')
                  .then(() => (micRef.current ? activeClient.publish([micRef.current]) : undefined))
                  .catch(() => undefined);
              }
            } else if (curState === 'RECONNECTING') {
              setConnected(false);
              setConnectionLabel('Reconnecting…');
            } else if (curState === 'DISCONNECTED') {
              setConnected(false);
              setConnectionLabel('Live Room');
            }
          });

          try {
            activeClient.enableAudioVolumeIndicator();
            activeClient.on('volume-indicator', (volumes) => {
              if (cancelled) return;
              const active = volumes
                .filter((v) => Number(v.level || 0) > 2)
                .map((v) => Number(v.uid));
              setSpeakingUids(active);
            });
          } catch { /* ignore */ }
        };

        bindClientEventsRef.current = attachClientEvents;
        attachClientEvents(client);

        const shouldPublishInitially = hostFlag || data.mySeat !== null;
        await client.setClientRole(shouldPublishInitially ? 'host' : 'audience');
        if (cancelled) {
          clientRef.current = null;
          await safeLeaveAgoraClient(client);
          return;
        }

        // Join Agora audio with automatic token refresh, static-key fallback, and TLS Cloud Proxy fallback
        const joinTask = (async () => {
          if (cancelled || !client) return false;
          const joinOutcome = await joinAgoraChannelSafely(
            client,
            {
              appId: data.appId,
              channel: data.channel,
              token: data.token,
              uid: data.uid,
              fallbackRtc: data.fallbackRtc || null,
            },
            {
              role: shouldPublishInitially ? 'host' : 'audience',
              timeoutMs: 10000,
              refreshCreds: async () => {
                if (cancelled || !auth.currentUser) return null;
                try {
                  const ft = await token();
                  const freshRes = await api.post('/api/party/room/join', { firebaseToken: ft, roomId });
                  if (freshRes.data?.appId && freshRes.data?.channel) {
                    rtcCredsRef.current = {
                      appId: String(freshRes.data.appId).trim(),
                      channel: String(freshRes.data.channel).trim(),
                      token: typeof freshRes.data.token === 'string' ? freshRes.data.token.trim() : null,
                      uid: Number(freshRes.data.uid) || Number(data.uid) || 0,
                      fallbackRtc: freshRes.data.fallbackRtc || null,
                    };
                    return rtcCredsRef.current;
                  }
                } catch { /* ignore */ }
                return null;
              },
            },
          );
          if (cancelled) {
            clientRef.current = null;
            await safeLeaveAgoraClient(client);
            return false;
          }
          if (joinOutcome.ok) {
            rtcCredsRef.current = {
              ...joinOutcome.usedCreds,
              fallbackRtc: rtcCredsRef.current?.fallbackRtc || null,
            };
            try {
              client.enableAudioVolumeIndicator();
            } catch { /* ignore */ }
            if (typeof joinOutcome.uid === 'number' && joinOutcome.uid > 0) {
              setMyAgoraUid(joinOutcome.uid);
            }
            setConnected(true);
            setConnectionLabel('Live Voice Stage');
            await subscribeAllExistingRemoteUsers(client);
            unlockAgoraAudioPlayback();
            return true;
          }
          setConnected(false);
          setConnectionLabel('Live Room');
          notify(joinOutcome.message);
          return false;
        })();
        joinPromiseRef.current = joinTask;
        await joinTask;
        joinPromiseRef.current = null;
        if (cancelled) return;

        // Auto-enable real device microphone immediately for Host or returning Seated Guest (with 1 automatic retry)
        if ((hostFlag || data.mySeat !== null) && !cancelled) {
          let micRes = await startLocalMicTransmission();
          if (!micRes.ok && micRes.reason !== 'permission' && !cancelled) {
            await new Promise((resolve) => window.setTimeout(resolve, 550));
            if (!cancelled) {
              micRes = await startLocalMicTransmission();
            }
          }
          if (!micRes.ok && !cancelled) {
            if (micRes.reason === 'permission') {
              setPermIframeBlocked(Boolean(micRes.iframeBlocked));
              setPermError(micRes.message || '');
              setShowSettingsHelp(!micRes.iframeBlocked);
              setPermPromptOpen(true);
            } else if (micRes.message) {
              notify(micRes.message);
            }
          }
        }
      } catch (e) {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : 'Could not connect to the party.';
          setErrorText(msg);
          setConnectionLabel('Live Room');
          if (/blocked|restricted|removed from this broadcast/i.test(msg)) {
            notify(msg);
            window.setTimeout(() => onClose(), 2200);
          }
        }
      }
    }

    void connect();
    return () => {
      cancelled = true;
      joinPromiseRef.current = null;
      if (heartFlushTimerRef.current !== null) {
        window.clearTimeout(heartFlushTimerRef.current);
      }
      remoteAudioTracksRef.current.forEach((tr) => unregisterRemoteAudioTrack(tr));
      subscribedUidsRef.current.clear();
      remoteAudioTracksRef.current.clear();
      try { rtcMusicTrackRef.current?.stopProcessAudioBuffer(); } catch { /* ignore */ }
      try { rtcMusicTrackRef.current?.stop(); } catch { /* ignore */ }
      try { rtcMusicTrackRef.current?.close(); } catch { /* ignore */ }
      rtcMusicTrackRef.current = null;
      closeTrackSafely(micRef.current);
      micRef.current = null;
      const activeClient = clientRef.current;
      clientRef.current = null;
      void safeLeaveAgoraClient(activeClient);
      // IMPORTANT: Never call POST /api/party/room/leave inside React effect cleanup!
      // React StrictMode mounts->unmounts->remounts on open, which previously ended the host's brand-new room!
      // Explicit room exit is handled by the Exit button's leave() function.
    };
  }, [roomId]);

  // Wallet & Gift Catalog Sync
  useEffect(() => {
    let alive = true;
    const loadWalletAndGifts = async () => {
      try {
        const firebaseToken = await token();
        const [wallet, catalog] = await Promise.all([
          api.post('/api/party/wallet', { firebaseToken }),
          api.post('/api/party/gifts/catalog', { firebaseToken }),
        ]);
        if (!alive) return;
        setCoinBalance(Number(wallet.data?.coinBalance || 0));
        const gifts = Array.isArray(catalog.data?.gifts) ? catalog.data.gifts : [];
        setGiftCatalog(gifts);
        try { localStorage.setItem('ppGiftCatalogCache', JSON.stringify(gifts)); } catch { /* ignore */ }
        setSelectedGift((current: any) => current || gifts[0] || null);
      } catch (e) {
        if (alive) notify(e instanceof Error ? e.message : 'Could not load wallet and gifts.');
      }
    };
    void loadWalletAndGifts();
    const timer = window.setInterval(loadWalletAndGifts, 10000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [roomId]);

  useEffect(() => {
    if (!giftOpen || !giftCatalog.length) return;
    let cancelled = false;
    const warmGiftCache = async () => {
      let ready = 0;
      setGiftCacheStatus('Preparing gift animations…');
      for (const gift of giftCatalog) {
        if (cancelled) return;
        if (gift.animationUrl) await getGiftPlaybackUrl(gift.animationUrl, gift.animationType);
        ready += 1;
        if (!cancelled) setGiftCacheStatus(ready === giftCatalog.length ? 'Gift animations ready for fast playback' : 'Preparing gifts ' + ready + '/' + giftCatalog.length);
      }
    };
    void warmGiftCache();
    return () => { cancelled = true; };
  }, [giftOpen, giftCatalog]);

  // Real-Time Room State, Moderation Ejection, Permanent Moderator & Comments Polling
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const currentUid = auth.currentUser?.uid || '';
        const [state, chatData] = await Promise.all([
          api.get('/api/party/room/state/' + roomId + (currentUid ? '?uid=' + encodeURIComponent(currentUid) : '')),
          api.get('/api/party/room/comments/' + roomId + '?limit=80'),
        ]);
        if (!alive) return;

        // Real-time Room Ended detection for Guests -> show clear overlay and auto-exit!
        if (state.data?.status === 'ended' || state.data?.ended === true) {
          if (!ejectedRef.current) {
            ejectedRef.current = true;
            await stopLocalRtcMusic();
            await stopAndCloseLocalMic(true);
            const activeClient = clientRef.current;
            clientRef.current = null;
            await safeLeaveAgoraClient(activeClient);
            if (!isHost) {
              setRoomEndedOverlay(true);
              window.setTimeout(() => onClose(), 2600);
            } else {
              onClose();
            }
          }
          return;
        }

        // Real-time Kick / Timed Ban / Permanent Block Enforcement!
        if (!isHost && currentUid && !ejectedRef.current) {
          const kickedUids: string[] = Array.isArray(state.data.kickedUids) ? state.data.kickedUids : [];
          const callerBlocked = state.data.callerBlocked;
          if (callerBlocked || kickedUids.includes(currentUid)) {
            ejectedRef.current = true;
            await stopAndCloseLocalMic(true);
            const activeClient = clientRef.current;
            clientRef.current = null;
            await safeLeaveAgoraClient(activeClient);
            notify(
              callerBlocked?.message ||
                'You were removed from this broadcast by room moderation.',
            );
            onClose();
            return;
          }
        }

        const serverMembers = Array.isArray(state.data.members) ? state.data.members : [];
        setMembers(serverMembers);
        if (Array.isArray(state.data.moderatorUids)) {
          setModeratorUids(state.data.moderatorUids);
          if (currentUid && !isHost) {
            setIsModerator(state.data.moderatorUids.includes(currentUid));
          }
        }
        if (state.data.host) {
          setHostProfile(state.data.host);
          if (currentUid && state.data.host.uid === currentUid) {
            setIsHost(true);
          }
        }
        if (state.data.roomTitle) setLiveRoomTitle(String(state.data.roomTitle));
        if (state.data.coverUrl !== undefined) setRoomCoverUrl(String(state.data.coverUrl || ''));
        setViewerCount(Math.max(0, Number(state.data.viewerCount ?? serverMembers.length)));
        if (typeof state.data.heartCount === 'number') {
          setHeartCount((prev) => Math.max(prev, Number(state.data.heartCount)));
        }

        // Synchronize shared room music across ALL participants (Host, Seated Guests, and Viewers)
        // and enforce seamless single-controller handover if another speaker took over.
        const incomingMusic: MusicTrack | null = state.data.music || null;
        setRoomMusic(incomingMusic);
        if (
          rtcMusicTrackRef.current &&
          (!incomingMusic ||
            incomingMusic.controllerUid !== currentUid ||
            incomingMusic.playing === false)
        ) {
          void stopLocalRtcMusic();
        }

        // Sync if host explicitly muted or removed this guest from seat
        // (Grace window + explicit mutedByHost check prevents stale Firestore polls from auto-muting a guest's freshly enabled mic!)
        if (!isHost && currentUid) {
          const meInRoom = serverMembers.find((m: any) => m.uid === currentUid);
          if (meInRoom) {
            const withinLocalMicGrace = Date.now() - lastLocalMicChangeAtRef.current < 5000;
            if (mySeat !== null && !meInRoom.seat && !withinLocalMicGrace) {
              await stopLocalRtcMusic();
              await stopAndCloseLocalMic(true);
              setMySeat(null);
              setMusicOpen(false);
              notify('The host moved you back to viewer mode.');
            } else if (
              !withinLocalMicGrace &&
              meInRoom.seat &&
              meInRoom.micOn === false &&
              meInRoom.mutedByHost === true &&
              micOnRef.current &&
              micRef.current
            ) {
              if (typeof micRef.current.setMuted === 'function') {
                await micRef.current.setMuted(true).catch(() => undefined);
              }
              micOnRef.current = false;
              setMicOn(false);
              notify('Your microphone was muted by the host.');
            }
          }
        }

        if (state.data.seatDesign) {
          const next = normalizeSeatFrame(state.data.seatDesign);
          setSeatFrame((prev) => (prev === next ? prev : next));
        }
        if (state.data.roomTheme) {
          const next = normalizeTheme(state.data.roomTheme);
          setTheme((prev) => (prev === next ? prev : next));
        }
        if (state.data.roomBackground) {
          const next = normalizeBackground(state.data.roomBackground);
          setBackground((prev) => (prev === next ? prev : next));
        }
        if (state.data.seatStyle) {
          const next = normalizeSeatStyle(state.data.seatStyle);
          setSeatStyle((prev) => (prev === next ? prev : next));
        }
        if (state.data.seats && SEAT_COUNTS.includes(Number(state.data.seats))) {
          const nextSeats = Number(state.data.seats);
          setSelectedSeats((prev) => (prev === nextSeats ? prev : nextSeats));
        }
        setComments(chatData.data.comments || []);

        const incomingGifts = Array.isArray(state.data.latestGifts) ? state.data.latestGifts : [];
        if (!hasHydratedGiftsRef.current) {
          // Initial snapshot on room join / re-join: silently mark all pre-existing
          // broadcast gifts as seen so historical gifts NEVER replay upon entry or re-entry.
          const existingIds: string[] = [];
          incomingGifts.forEach((gift: any) => {
            if (gift?.id) {
              seenGiftIds.current.add(gift.id);
              existingIds.push(gift.id);
            }
          });
          if (existingIds.length) markGiftsPlayed(roomId, existingIds);
          hasHydratedGiftsRef.current = true;
        } else {
          // Play brand-new live gifts strictly once each in chronological order
          const orderedGifts = [...incomingGifts].reverse();
          orderedGifts.forEach((gift: any) => {
            if (!gift?.id) return;
            if (seenGiftIds.current.has(gift.id) || hasGiftBeenPlayed(roomId, gift.id)) {
              seenGiftIds.current.add(gift.id);
              return;
            }
            seenGiftIds.current.add(gift.id);
            markGiftPlayed(roomId, gift.id);

            // Never play gifts created before this user entered the room
            const giftCreatedMs = Number(
              gift.createdAtMs || (gift.createdAt ? Date.parse(gift.createdAt) : 0),
            );
            if (giftCreatedMs > 0 && giftCreatedMs < enteredRoomAtMsRef.current - 2000) {
              return;
            }

            // Sender already played their own gift once on send
            if (gift.senderUid === currentUid) return;
            if (hasLeftRef.current || !isMountedRef.current) return;

            void showGiftAnimation(gift);
            setGiftBanner(gift);
            if (giftBannerTimerRef.current !== null) {
              window.clearTimeout(giftBannerTimerRef.current);
            }
            giftBannerTimerRef.current = window.setTimeout(
              () => setGiftBanner((current: any) => (current?.id === gift.id ? null : current)),
              4600,
            );
          });
        }

        // Deduplicated real-time Joining Announcement
        if (state.data.latestEntry?.id && !seenEntryIds.current.has(state.data.latestEntry.id)) {
          const nextEntry = state.data.latestEntry;
          seenEntryIds.current.add(nextEntry.id);
          setEntry(nextEntry);
          const entryDurationMs = shouldShowVipEntryBanner(nextEntry) || nextEntry?.entryEffect?.animationUrl
            ? Math.max(5400, Math.min(18000, Math.round(Number(nextEntry?.entryEffect?.durationSec || 6.2) * 1000)))
            : 4600;
          window.setTimeout(() => setEntry((current: any) => current?.id === nextEntry.id ? null : current), entryDurationMs);
        }

        // Deduplicated room-wide Level-Up celebration announcement
        const recentLevelUps = Array.isArray(state.data.recentLevelUps) ? state.data.recentLevelUps : [];
        for (const ev of recentLevelUps) {
          if (!ev?.id || seenLevelUpIds.current.has(ev.id)) continue;
          seenLevelUpIds.current.add(ev.id);
          const ageMs = Date.now() - Number(ev.createdAtMs || Date.parse(ev.createdAt || '') || 0);
          if (ageMs < 20000) {
            setLevelUpBanner(ev);
            window.setTimeout(() => {
              setLevelUpBanner((curr) => (curr?.id === ev.id ? null : curr));
            }, 6000);
            break;
          }
        }

        // Deduplicated live DP Emojis & Funny Sound Reactions across all room participants
        const recentReactions = Array.isArray(state.data.recentReactions) ? state.data.recentReactions : [];
        for (const rx of [...recentReactions].reverse()) {
          const rxId = String(rx?.id || '');
          if (!rxId || seenReactionIdsRef.current.has(rxId)) continue;
          seenReactionIdsRef.current.add(rxId);
          const createdMs = Number(rx.createdAtMs || 0);
          if (createdMs > 0 && (createdMs < enteredRoomAtMsRef.current - 2500 || Date.now() - createdMs > 12_000)) {
            continue;
          }
          if (rx.reactionType === 'emoji') {
            const sUid = String(rx.senderUid || '');
            const isHostOrSeat =
              rx.seat === 'host' ||
              typeof rx.seat === 'number' ||
              (state.data.host?.uid && String(state.data.host.uid) === sUid) ||
              serverMembers.some((m: any) => String(m.uid) === sUid && m.seat);
            showSeatEmojiLocal(
              sUid,
              rxId,
              String(rx.emoji || '😂'),
              String(rx.emojiAnim || 'pop'),
              String(rx.senderName || 'Member'),
              String(rx.senderPhoto || ''),
              isHostOrSeat,
            );
          } else if (rx.reactionType === 'sound') {
            const isSelf = currentUid && String(rx.senderUid || '') === currentUid;
            showFunnySoundLocal(
              rxId,
              String(rx.emoji || '😂'),
              String(rx.soundName || 'Funny Sound'),
              String(rx.senderName || 'Member'),
              String(rx.audioUrl || ''),
              String(rx.synthPreset || 'laugh'),
              Number(rx.volume ?? 0.9),
              !isSelf,
            );
          }
        }

        // Deduplicated room moderation notice
        if (state.data.latestNotice?.id && !seenNoticeIds.current.has(state.data.latestNotice.id)) {
          const notice = state.data.latestNotice;
          seenNoticeIds.current.add(notice.id);
          if (Date.now() - Number(notice.createdAt || 0) < 12000 && notice.text) {
            notify(notice.text);
          }
        }
      } catch { /* transient polling failure */ }
    };
    void load();
    const timer = window.setInterval(load, 2200);
    return () => { alive = false; window.clearInterval(timer); };
  }, [roomId, isHost, mySeat]);

  useEffect(() => {
    if (selectedRecipients.length) return;
    const eligible = [...new Set([hostProfile.uid || members.find((m) => m.isHost)?.uid, ...members.map((m) => m.uid)].filter(Boolean))] as string[];
    if (eligible.length === 1) setSelectedRecipients(eligible);
  }, [members, hostProfile.uid, selectedRecipients.length]);

  const updateAppearance = async (
    patch: {
      roomTheme?: RoomThemeId;
      roomBackground?: RoomBgId;
      seatDesign?: SeatFrameId;
      seatStyle?: SeatBaseStyleId;
      seats?: number;
    },
    toast?: string,
  ) => {
    if (patch.roomTheme) setTheme(patch.roomTheme);
    if (patch.roomBackground) setBackground(patch.roomBackground);
    if (patch.seatDesign) setSeatFrame(patch.seatDesign);
    if (patch.seatStyle) setSeatStyle(patch.seatStyle);
    if (patch.seats) setSelectedSeats(patch.seats);
    if (!isHost) return;
    setAppearanceBusy(true);
    try {
      const firebaseToken = await token();
      await api.post('/api/party/room/appearance', { firebaseToken, roomId, ...patch });
      if (toast) notify(toast);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save room customization.');
    } finally {
      setAppearanceBusy(false);
    }
  };

  const syncMicState = async (nextMic: boolean, targetUid?: string, kickSeat?: boolean) => {
    try {
      const firebaseToken = await token();
      const res = await api.post('/api/party/room/mic', { firebaseToken, roomId, micOn: nextMic, targetUid, kickSeat });
      if (Array.isArray(res.data?.members)) setMembers(res.data.members);
    } catch { /* ignore */ }
  };

  // Real-time local & remote audio level poller so voice waves ALWAYS ripple when anyone talks
  useEffect(() => {
    const timer = window.setInterval(() => {
      const active: number[] = [];
      try {
        const localTrack = micRef.current;
        if (micOnRef.current && localTrack && typeof localTrack.getVolumeLevel === 'function') {
          const lvl = Number(localTrack.getVolumeLevel() || 0);
          if (lvl > 0.015) {
            active.push(0);
            if (myAgoraUid) active.push(myAgoraUid);
          }
        }
      } catch { /* ignore */ }
      remoteAudioTracksRef.current.forEach((track, uidKey) => {
        try {
          if (track && typeof track.getVolumeLevel === 'function') {
            const lvl = Number(track.getVolumeLevel() || 0);
            if (lvl > 0.015) {
              const numUid = Number(uidKey);
              if (Number.isFinite(numUid) && numUid > 0) active.push(numUid);
            }
          }
        } catch { /* ignore */ }
      });
      setLiveMeterUids((prev) => {
        if (prev.length === active.length && prev.every((v, i) => v === active[i])) return prev;
        return active;
      });
    }, 150);
    return () => window.clearInterval(timer);
  }, [myAgoraUid]);

  const takeSeat = async (seat: number, preAcquiredTrack?: ILocalAudioTrack | null) => {
    if (isHost) {
      if (preAcquiredTrack) closeTrackSafely(preAcquiredTrack);
      notify('You are already on the Host Throne.');
      return;
    }
    if (members.some((m) => m.seat === seat)) {
      if (preAcquiredTrack) closeTrackSafely(preAcquiredTrack);
      return;
    }
    if (seatBusyRef.current) {
      if (preAcquiredTrack) closeTrackSafely(preAcquiredTrack);
      return;
    }
    seatBusyRef.current = true;
    unlockAgoraAudioPlayback();

    // Start BOTH seat assignment AND live mic acquisition synchronously inside the user tap gesture:
    // 1. User moves onto the seat IMMEDIATELY (never blocked or stuck in viewer mode)
    // 2. Browser receives getUserMedia inside the tap gesture so permission prompt opens cleanly if needed!
    let liveTrack: ILocalAudioTrack | null = preAcquiredTrack || null;
    const micPromise: Promise<{ track: ILocalAudioTrack | null; err: any }> =
      liveTrack || micRef.current
        ? Promise.resolve({ track: liveTrack, err: null })
        : createProductionMicTrack()
            .then((track) => ({ track, err: null }))
            .catch((err) => ({ track: null, err }));

    try {
      const firebaseToken = await token();
      const result = await api.post('/api/party/room/seat', { firebaseToken, roomId, seat });
      lastLocalMicChangeAtRef.current = Date.now();
      setMySeat(seat);
      setMembers(result.data.members || []);

      const micOutcome = await micPromise;
      liveTrack = micOutcome.track;

      if (micOutcome.err && !liveTrack && !micRef.current) {
        const denied = isMicPermissionDeniedError(micOutcome.err);
        const iframeBlocked = Boolean(
          isPolicyBlockingFeature('microphone') || (denied && isEmbeddedIframe()),
        );
        setMicPermission(denied ? 'denied' : 'prompt');
        micOnRef.current = false;
        setMicOn(false);
        void syncMicState(false);
        setPermIframeBlocked(iframeBlocked);
        setPermError(
          iframeBlocked
            ? 'Even with device permission granted, this embedded preview blocks cross-origin microphone access. Open the full app directly in Chrome/Safari.'
            : denied
              ? 'Browser site permission for Microphone is still blocked. Tap the lock/tune icon in the address bar → Permissions → Allow Microphone, then tap Retry.'
              : micOutcome.err instanceof Error
                ? micOutcome.err.message
                : 'Could not open device microphone right now.',
        );
        setShowSettingsHelp(denied && !iframeBlocked);
        setPermPromptOpen(true);
        notify('Joined Seat ' + seat + ' — tap Allow Microphone to speak live.');
        return;
      }

      if (liveTrack) {
        setMicPermission('granted');
        saveCachedPermission('microphone', 'granted');
      }

      const micRes = await startLocalMicTransmission(liveTrack);
      if (!micRes.ok) {
        if (micRes.reason === 'permission') {
          setPermIframeBlocked(Boolean(micRes.iframeBlocked));
          setPermError(micRes.message || '');
          setShowSettingsHelp(!micRes.iframeBlocked);
          setPermPromptOpen(true);
        }
        notify(micRes.message || ('Seated on Seat ' + seat + '. Tap Mic to speak live.'));
      } else {
        notify('You joined Seat ' + seat + ' with live microphone.');
      }
    } catch (e) {
      const settled = await micPromise.catch(() => ({ track: null, err: null }));
      const toClose = liveTrack || settled.track;
      if (toClose && toClose !== micRef.current) closeTrackSafely(toClose);
      notify(e instanceof Error ? e.message : 'Could not take this seat.');
    } finally {
      seatBusyRef.current = false;
    }
  };

  const joinFirstOpenSeat = () => {
    for (let s = 1; s <= selectedSeats; s += 1) {
      if (!members.some((m) => m.seat === s)) {
        void takeSeat(s);
        return;
      }
    }
    notify('All guest seats are full right now.');
  };

  const leaveSeat = async () => {
    try {
      await stopLocalRtcMusic();
      await stopAndCloseLocalMic(!isHost);
      const firebaseToken = await token();
      await api.post('/api/party/room/leave-seat', { firebaseToken, roomId });
      setMySeat(null);
      setMusicOpen(false);
      notify('You stepped down to viewer mode.');
    } catch (e) { notify(e instanceof Error ? e.message : 'Could not leave your seat.'); }
  };

  const toggleMic = async () => {
    unlockAgoraAudioPlayback();
    if (!isHost && mySeat === null) {
      notify('Tap any crystal + seat to speak on stage.');
      return;
    }
    if (micToggleBusyRef.current) return;
    micToggleBusyRef.current = true;

    try {
      const currentTrack = micRef.current;
      const trackHealthy =
        Boolean(currentTrack) &&
        currentTrack?.getMediaStreamTrack?.()?.readyState !== 'ended';
      const isPublished = Boolean(
        currentTrack &&
          clientRef.current?.connectionState === 'CONNECTED' &&
          clientRef.current.localTracks.includes(currentTrack),
      );

      // Turning mic OFF cleanly — use instant setMuted(true) so hardware never locks or drops!
      if (micOnRef.current && trackHealthy && isPublished && currentTrack) {
        if (typeof currentTrack.setMuted === 'function') {
          await currentTrack.setMuted(true);
        }
        lastLocalMicChangeAtRef.current = Date.now();
        micOnRef.current = false;
        setMicOn(false);
        void syncMicState(false);
        notify('Microphone OFF — muted');
        return;
      }

      // Fast path: healthy published track that was simply muted -> instant unmute (<10ms)!
      if (trackHealthy && isPublished && currentTrack) {
        if (typeof currentTrack.setMuted === 'function') {
          await currentTrack.setMuted(false);
        }
        lastLocalMicChangeAtRef.current = Date.now();
        micOnRef.current = true;
        setMicOn(true);
        setMicPermission('granted');
        saveCachedPermission('microphone', 'granted');
        void syncMicState(true);
        notify('Microphone ON — broadcasting live');
        return;
      }

      // Full path: acquire microphone SYNCHRONOUSLY inside this tap gesture FIRST
      // so the browser asks for permission immediately before any Agora network await!
      let freshTrack: ILocalAudioTrack | null = null;
      try {
        freshTrack = await createProductionMicTrack();
        setMicPermission('granted');
        saveCachedPermission('microphone', 'granted');
      } catch (err: any) {
        const denied = isMicPermissionDeniedError(err);
        const iframeBlocked = Boolean(
          isPolicyBlockingFeature('microphone') || (denied && isEmbeddedIframe()),
        );
        setMicPermission(denied ? 'denied' : 'prompt');
        if (denied || iframeBlocked) {
          setPermIframeBlocked(iframeBlocked);
          setPermError(
            iframeBlocked
              ? 'Even with device permission granted, this embedded preview blocks cross-origin microphone access. Open the full app directly in Chrome/Safari.'
              : 'Browser site permission for Microphone is still blocked. Tap the lock/tune icon in the address bar → Permissions → Allow Microphone, then tap Retry.',
          );
          setShowSettingsHelp(denied && !iframeBlocked);
          setPermPromptOpen(true);
        } else {
          notify(err instanceof Error ? err.message : 'Could not open microphone right now. Please tap Mic again.');
        }
        return;
      }

      const micRes = await startLocalMicTransmission(freshTrack);
      if (micRes.ok) {
        notify('Microphone ON — broadcasting live');
      } else if (micRes.reason === 'permission') {
        setPermIframeBlocked(Boolean(micRes.iframeBlocked));
        setPermError(micRes.message || '');
        setShowSettingsHelp(!micRes.iframeBlocked);
        setPermPromptOpen(true);
      } else {
        notify(micRes.message || 'Could not enable microphone right now.');
      }
    } finally {
      micToggleBusyRef.current = false;
    }
  };

  const toggleRoomAudio = () => {
    const next = !speakerOn;
    setSpeakerOn(next);
    notify(next ? 'Room audio unmuted.' : 'Room audio muted.');
  };

  const leave = async () => {
    hasLeftRef.current = true;
    // Immediately stop all local gift animations & banners for the leaving user
    // (gifts remain active in the broadcast for everyone still inside the room)
    if (giftBannerTimerRef.current !== null) {
      window.clearTimeout(giftBannerTimerRef.current);
      giftBannerTimerRef.current = null;
    }
    setGiftAnimation(null);
    setGiftAnimationQueue([]);
    setGiftBanner(null);
    if (musicAudioRef.current) {
      musicAudioRef.current.pause();
    }
    await stopLocalRtcMusic();
    await stopAndCloseLocalMic(false);
    const activeClient = clientRef.current;
    clientRef.current = null;
    await safeLeaveAgoraClient(activeClient);
    const firebaseToken = (await token()) || cachedTokenRef.current;
    if (firebaseToken) {
      await api.post('/api/party/room/leave', { firebaseToken, roomId }).catch(() => undefined);
    }
    onClose();
  };

  const sendComment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const textToSend = chat.trim();
    if (!textToSend) return;
    const activeEditing = editing;
    const activeReply = replyTo;
    // Immediately dismiss soft keyboard and reset comment bar to its resting slot
    if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
    commentInputRef.current?.blur();
    setCommentFocused(false);
    setChat('');
    setEditing(null);
    setReplyTo(null);
    try {
      const firebaseToken = await token();
      if (activeEditing) {
        await api.post('/api/party/room/comment/update', { firebaseToken, roomId, commentId: activeEditing.id, text: textToSend });
      } else {
        await api.post('/api/party/room/comment', {
          firebaseToken,
          roomId,
          text: textToSend,
          replyTo: activeReply ? { id: activeReply.id, uid: activeReply.uid, name: activeReply.name, text: activeReply.text } : null,
        });
      }
      const r = await api.get('/api/party/room/comments/' + roomId + '?limit=80');
      setComments(r.data.comments || []);
    } catch (e) { notify(e instanceof Error ? e.message : 'Comment could not be sent.'); }
  };

  const deleteComment = async (commentId: string) => {
    try {
      const firebaseToken = await token();
      await api.post('/api/party/room/comment/delete', { firebaseToken, roomId, commentId });
      setComments((v) => v.filter((x) => x.id !== commentId));
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not delete comment.');
    }
  };

  const clearAllComments = async () => {
    if (!isHost) return;
    try {
      const firebaseToken = await token();
      await api.post('/api/party/room/comments/clear', { firebaseToken, roomId });
      setComments([]);
      notify('Room comment history cleared.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not clear comments.');
    }
  };

  // Full-Screen Double-Tap Heart System with batched Firestore sync
  const flushPendingHearts = async () => {
    const count = pendingHeartsRef.current;
    if (count <= 0) return;
    pendingHeartsRef.current = 0;
    try {
      const firebaseToken = await token();
      if (!firebaseToken) return;
      const res = await api.post('/api/party/room/heart', { firebaseToken, roomId, count });
      if (typeof res.data?.heartCount === 'number') {
        setHeartCount((prev) => Math.max(prev, Number(res.data.heartCount)));
      }
    } catch { /* local animation already played */ }
  };

  const spawnHeartAt = (clientX?: number, clientY?: number) => {
    const rect = roomContainerRef.current?.getBoundingClientRect();
    const x =
      typeof clientX === 'number' && rect
        ? Math.max(24, Math.min(rect.width - 24, clientX - rect.left))
        : (rect?.width || 360) * 0.84;
    const y =
      typeof clientY === 'number' && rect
        ? Math.max(60, Math.min(rect.height - 80, clientY - rect.top))
        : (rect?.height || 640) * 0.72;

    const burst: FloatingHeart = {
      id: Date.now() + Math.random(),
      x,
      y,
      hue: Math.floor(Math.random() * 44) - 18,
      scale: 0.9 + Math.random() * 0.45,
    };
    setHearts((v) => [...v.slice(-18), burst]);
    setHeartCount((c) => c + 1);
    pendingHeartsRef.current += 1;
    if (heartFlushTimerRef.current !== null) window.clearTimeout(heartFlushTimerRef.current);
    heartFlushTimerRef.current = window.setTimeout(() => {
      heartFlushTimerRef.current = null;
      void flushPendingHearts();
    }, 650);
  };

  const handleStageDoubleTap = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button,input,textarea,form,.pf-studio-backdrop,.party-gift-backdrop,.pr-comment-bar,.pr-action-bar,.pr-topbar')) {
      return;
    }
    spawnHeartAt(e.clientX, e.clientY);
  };

  const handleStageTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button,input,textarea,form,.pf-studio-backdrop,.party-gift-backdrop,.pr-comment-bar,.pr-action-bar,.pr-topbar')) {
      return;
    }
    const touch = e.changedTouches?.[0];
    if (!touch) return;
    const now = Date.now();
    const prev = lastTapRef.current;
    const dist = Math.hypot(touch.clientX - prev.x, touch.clientY - prev.y);
    if (now - prev.time < 300 && dist < 64) {
      spawnHeartAt(touch.clientX, touch.clientY);
      lastTapRef.current = { time: 0, x: 0, y: 0 };
    } else {
      lastTapRef.current = { time: now, x: touch.clientX, y: touch.clientY };
    }
  };

  // Unified User Profile & Action Sheet Loader
  const openUserSheet = async (seed: Partial<InspectedUser> & { uid: string }) => {
    if (!seed.uid) return;
    const liveMember = members.find((m) => m.uid === seed.uid);
    const targetIsHost = seed.uid === rawHost.uid;
    setDmComposerOpen(false);
    setDmText('');
    setReportOpen(false);
    setConfirmAction(null);
    setInspectedUser({
      uid: seed.uid,
      name: seed.name || liveMember?.name || (targetIsHost ? resolvedHostName : 'Member'),
      username: seed.username || liveMember?.username || (targetIsHost ? rawHost.username : ''),
      publicId: seed.publicId || liveMember?.publicId || (targetIsHost ? rawHost.publicId : seed.uid.slice(0, 8).toUpperCase()),
      photoURL: seed.photoURL || liveMember?.photoURL || (targetIsHost ? resolvedHostPhoto : ''),
      level: seed.level || liveMember?.level || (targetIsHost ? resolvedHostLevel : 1),
      vipLabel: seed.vipLabel || liveMember?.vipLabel || (targetIsHost ? rawHost.vipLabel : ''),
      agencyBadge: seed.agencyBadge || liveMember?.agencyBadge || (targetIsHost ? rawHost.agencyBadge : ''),
      isHost: targetIsHost,
      isModerator: !targetIsHost && moderatorUids.includes(seed.uid),
      seat: liveMember?.seat ?? null,
      micOn: liveMember?.micOn,
    });
    setInspectedLoading(true);
    try {
      const firebaseToken = await token();
      const res = await api.get(
        `/api/party/room/profile/${encodeURIComponent(seed.uid)}?roomId=${encodeURIComponent(roomId)}`,
        firebaseToken ? { Authorization: 'Bearer ' + firebaseToken } : undefined,
      );
      const p = res.data?.profile || {};
      setInspectedUser((prev) =>
        prev && prev.uid === seed.uid
          ? {
              ...prev,
              ...p,
              following: Boolean(res.data?.following),
              seat: liveMember?.seat ?? prev.seat ?? null,
              micOn: liveMember?.micOn ?? prev.micOn,
            }
          : prev,
      );
    } catch {
      // Keep live seed data if profile fetch transiently fails
    } finally {
      setInspectedLoading(false);
    }
  };

  const openUserByMention = (usernameNoAt: string) => {
    const clean = usernameNoAt.toLowerCase();
    if (String(rawHost.username || '').toLowerCase() === clean || String(resolvedHostName).toLowerCase() === clean) {
      if (rawHost.uid) void openUserSheet({ uid: rawHost.uid });
      return;
    }
    const found = members.find(
      (m) =>
        String(m.username || '').toLowerCase() === clean ||
        String(m.name || '').toLowerCase().replace(/\s+/g, '') === clean,
    );
    if (found?.uid) {
      void openUserSheet(found);
      return;
    }
    const fromComment = comments.find(
      (c) =>
        String(c.username || '').toLowerCase() === clean ||
        String(c.name || '').toLowerCase().replace(/\s+/g, '') === clean,
    );
    if (fromComment?.uid) {
      void openUserSheet({ uid: fromComment.uid, name: fromComment.name, photoURL: fromComment.photoURL });
    }
  };

  const handleToggleFollow = async () => {
    if (!inspectedUser || inspectedUser.uid === auth.currentUser?.uid) return;
    try {
      const firebaseToken = await token();
      const res = await api.post('/api/party/room/follow', { firebaseToken, ownerUid: inspectedUser.uid });
      const nowFollowing = Boolean(res.data?.following);
      setInspectedUser((prev) =>
        prev
          ? {
              ...prev,
              following: nowFollowing,
              followersCount: Math.max(0, Number(prev.followersCount || 0) + (nowFollowing ? 1 : -1)),
            }
          : prev,
      );
      notify(nowFollowing ? `Following ${inspectedUser.name}` : `Unfollowed ${inspectedUser.name}`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update follow status.');
    }
  };

  const handleSendDirectMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectedUser || !dmText.trim()) return;
    setDmSending(true);
    try {
      const firebaseToken = await token();
      const res = await api.post('/api/party/room/dm', {
        firebaseToken,
        targetUid: inspectedUser.uid,
        text: dmText.trim(),
      });
      setDmText('');
      setDmComposerOpen(false);
      notify(
        res.data?.mode === 'chat'
          ? `Message sent to ${inspectedUser.name}.`
          : `Message request sent to ${inspectedUser.name}.`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not send private message.');
    } finally {
      setDmSending(false);
    }
  };

  const handleSubmitReport = async () => {
    if (!inspectedUser) return;
    setModActionBusy(true);
    try {
      const firebaseToken = await token();
      await api.post('/api/party/room/report', {
        firebaseToken,
        roomId,
        targetUid: inspectedUser.uid,
        reason: reportReason,
      });
      setReportOpen(false);
      notify(`Report submitted for ${inspectedUser.name}.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not submit report.');
    } finally {
      setModActionBusy(false);
    }
  };

  const runModerationAction = async (
    action: 'remove_seat' | 'kick_broadcast' | 'ban_24h' | 'ban_15d' | 'permanent_block',
  ) => {
    if (!inspectedUser) return;
    setModActionBusy(true);
    try {
      const firebaseToken = await token();
      const res = await api.post('/api/party/room/moderate', {
        firebaseToken,
        roomId,
        targetUid: inspectedUser.uid,
        action,
      });
      if (Array.isArray(res.data?.members)) setMembers(res.data.members);
      notify(res.data?.notice || 'Moderation action applied.');
      setConfirmAction(null);
      setInspectedUser(null);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not apply moderation action.');
    } finally {
      setModActionBusy(false);
    }
  };

  const runModeratorAppointment = async (grant: boolean) => {
    if (!inspectedUser) return;
    setModActionBusy(true);
    try {
      const firebaseToken = await token();
      const endpoint = grant ? '/api/host/moderators/add' : '/api/host/moderators/remove';
      await api.post(endpoint, { firebaseToken, targetUid: inspectedUser.uid, roomId });
      setModeratorUids((prev) =>
        grant ? [...new Set([...prev, inspectedUser.uid])] : prev.filter((id) => id !== inspectedUser.uid),
      );
      setInspectedUser((prev) => (prev ? { ...prev, isModerator: grant } : prev));
      setConfirmAction(null);
      notify(
        grant
          ? `${inspectedUser.name} is now a Permanent Moderator across all your rooms.`
          : `Removed ${inspectedUser.name} from Permanent Moderators.`,
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update moderator role.');
    } finally {
      setModActionBusy(false);
    }
  };

  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: liveRoomTitle || roomTitle, url: window.location.href }); } catch { } }
    else { await navigator.clipboard?.writeText(window.location.href); notify('Party link copied.'); }
  };

  const sendGift = () => {
    const validRecipients = selectedRecipients.filter((uid) => uid && uid !== currentUserUid);
    if (!selectedGift || !validRecipients.length) {
      notify('Select a gift and at least one other recipient.');
      return;
    }
    const unitCoins = Math.max(0, Math.floor(Number(selectedGift.coins || selectedGift.coinValue || 0)));
    const comboQty = selectedCombo;
    const total = unitCoins * comboQty * validRecipients.length;
    if (!total || total > coinBalance) {
      notify(`Insufficient Gifting Wallet balance. Required: ${total.toLocaleString()} Coins, available: ${coinBalance.toLocaleString()} Coins.`);
      return;
    }
    const request = {
      giftId: selectedGift.id,
      giftName: selectedGift.name,
      unitCoins,
      quantity: comboQty,
      recipientUids: [...validRecipients],
      totalCost: total,
    };
    giftSendQueue.current.push(request);
    pendingGiftCoins.current += total;
    setCoinBalance((balance) => Math.max(0, balance - total));
    setGiftComboCount((count) => count + comboQty);
    if (giftComboResetTimer.current !== null) window.clearTimeout(giftComboResetTimer.current);
    giftComboResetTimer.current = window.setTimeout(() => setGiftComboCount(0), 2600);
    if (giftSendQueueRunning.current) return;
    giftSendQueueRunning.current = true;
    void (async () => {
      while (giftSendQueue.current.length) {
        const next = giftSendQueue.current.shift();
        const nextCost = next.totalCost;
        setGiftBusy(true);
        try {
          const firebaseToken = await token();
          const idempotencyKey = `pg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
          const response = await api.post('/api/party/room/gift', {
            firebaseToken,
            roomId,
            giftId: next.giftId,
            recipientUids: next.recipientUids,
            quantity: next.quantity,
            idempotencyKey,
          });
          pendingGiftCoins.current = Math.max(0, pendingGiftCoins.current - nextCost);
          if (typeof response.data?.coinBalance === 'number') {
            setCoinBalance(response.data.coinBalance);
          }
          if (
            typeof response.data?.newLevel === 'number' ||
            (response.data?.levelProgress && typeof response.data.levelProgress === 'object') ||
            typeof response.data?.coinBalance === 'number'
          ) {
            window.dispatchEvent(
              new CustomEvent('pardais:level-progress-updated', {
                detail: {
                  level: typeof response.data?.newLevel === 'number' ? response.data.newLevel : undefined,
                  levelProgress: response.data?.levelProgress || null,
                  coinBalance: typeof response.data?.coinBalance === 'number' ? response.data.coinBalance : undefined,
                },
              }),
            );
          }
          if (response.data?.leveledUp && response.data?.newLevel) {
            const newLv = Number(response.data.newLevel);
            setMyProfile((prev: any) => ({ ...prev, level: newLv }));
            notify(`🎉 You have reached Level ${newLv}!`);
            const ev = response.data?.levelUpEvent;
            if (ev?.id && !seenLevelUpIds.current.has(ev.id)) {
              seenLevelUpIds.current.add(ev.id);
              setLevelUpBanner(ev);
              window.setTimeout(() => {
                setLevelUpBanner((curr) => (curr?.id === ev.id ? null : curr));
              }, 6000);
            }
          }
          const sentGifts = Array.isArray(response.data?.gifts) ? response.data.gifts : (response.data?.gift ? [response.data.gift] : []);
          sentGifts.forEach((gift: any) => {
            if (gift?.id) {
              seenGiftIds.current.add(gift.id);
              markGiftPlayed(roomId, gift.id);
            }
            if (hasLeftRef.current || !isMountedRef.current) return;
            showGiftAnimation(gift);
            setGiftBanner(gift);
            if (giftBannerTimerRef.current !== null) {
              window.clearTimeout(giftBannerTimerRef.current);
            }
            giftBannerTimerRef.current = window.setTimeout(
              () => setGiftBanner((current: any) => (current?.id === gift.id ? null : current)),
              4600,
            );
          });
        } catch (e) {
          pendingGiftCoins.current = Math.max(0, pendingGiftCoins.current - nextCost);
          setCoinBalance((balance) => balance + nextCost);
          notify(e instanceof Error ? e.message : 'Gift could not be sent. Coins were restored.');
        } finally {
          setGiftBusy(giftSendQueue.current.length > 0);
        }
      }
      giftSendQueueRunning.current = false;
      setGiftBusy(false);
    })();
  };

  // Resolved Host Identity
  const fallbackUserName = auth.currentUser?.displayName || auth.currentUser?.email?.split('@')[0] || '';
  const fallbackUserPhoto = auth.currentUser?.photoURL || '';
  const rawHost = hostProfile.uid ? hostProfile : members.find((m) => m.isHost) || {};
  const resolvedHostName = String(
    rawHost.name || (isHost ? (myProfile.name || fallbackUserName) : '') || 'Host',
  );
  const resolvedHostPhoto = String(
    rawHost.photoURL || (isHost ? (myProfile.photoURL || fallbackUserPhoto) : '') || '',
  );
  const resolvedHostLevel = Number(rawHost.level || (isHost ? myProfile.level : 1) || 1);
  const resolvedHostVip = formatVipBadge(rawHost.vipLabel || (isHost ? myProfile.vipLabel : ''));
  const resolvedHostGiftCoins = Number(rawHost.giftCoins || 0);
  const resolvedHostAgoraUid = Number(rawHost.agoraUid || (isHost ? myAgoraUid : 0) || 0);
  const resolvedHostMicMuted = isHost ? !micOn : rawHost.micOn === false;

  const combinedSpeakingUids = Array.from(new Set([...speakingUids, ...liveMeterUids]));

  const isHostSpeaking =
    (isHost && micOn && combinedSpeakingUids.some((u) => u === 0 || u === myAgoraUid)) ||
    (resolvedHostAgoraUid > 0 && combinedSpeakingUids.includes(resolvedHostAgoraUid));

  const activeSpeakersCount = combinedSpeakingUids.filter((u) => u !== 0 || !myAgoraUid || !combinedSpeakingUids.includes(myAgoraUid)).length;
  const activeBgMeta = ROOM_BACKGROUNDS.find((b) => b.id === background) || ROOM_BACKGROUNDS[0];
  const topLeftThumb = roomCoverUrl || resolvedHostPhoto;
  const effectiveRoomTitle = liveRoomTitle || roomTitle || 'Live Party Room';
  const seatedCount = members.filter((m) => m.seat).length + 1;
  const guestCount = selectedSeats;

  const activeWallpaperSrc =
    background === 'room-cover'
      ? roomCoverUrl || bgMoonlightImg
      : activeBgMeta.image || '';

  const settingsGuide = getSettingsInstructions('microphone');
  const currentUserUid = auth.currentUser?.uid || '';

  const renderCommentTextWithMentions = (text: string) => {
    const parts = String(text || '').split(/(@[A-Za-z0-9_.-]{2,32})/g);
    return parts.map((part, idx) =>
      part.startsWith('@') ? (
        <button
          key={idx}
          type="button"
          className="pr-mention-link"
          onClick={() => openUserByMention(part.slice(1))}
        >
          {part}
        </button>
      ) : (
        <span key={idx}>{part}</span>
      ),
    );
  };

  return (
    <section
      ref={roomContainerRef}
      className={`live-experience party-room-experience party-room-connected party-reference-ui theme-${theme} seat-${seatStyle} frame-${seatFrame} seats-${selectedSeats} ${commentFocused ? 'is-comment-typing' : ''}`}
      style={{ height: `${stableHeight}px`, minHeight: `${stableHeight}px`, maxHeight: `${stableHeight}px` }}
      onPointerDownCapture={() => {
        unlockGiftAudio();
        unlockAgoraAudioPlayback();
      }}
      onDoubleClick={handleStageDoubleTap}
      onTouchEnd={handleStageTouchEnd}
    >
      {audioAutoplayBlocked && (
        <button
          type="button"
          className="pp-audio-unlock-pill"
          onClick={(e) => {
            e.stopPropagation();
            unlockAgoraAudioPlayback();
            setAudioAutoplayBlocked(false);
          }}
        >
          <Volume2 size={14} />
          <span>Tap to Hear Live Voices</span>
        </button>
      )}
      {/* Hidden Real Audio Element for Full-Song Fallback Playback */}
      <audio
        ref={musicAudioRef}
        playsInline
        onTimeUpdate={(e) => {
          if (!rtcMusicPublishing) {
            setMusicCurrentSec(e.currentTarget.currentTime || 0);
          }
        }}
        onLoadedMetadata={(e) => {
          if (!rtcMusicPublishing && Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setMusicDurationSec(e.currentTarget.duration);
          }
        }}
        onEnded={handleTrackEnded}
      />

      {/* Scenic Photographic Night Wallpaper + Scrim + Shimmer */}
      <div className="pr-bg-stage" aria-hidden="true">
        {background === 'royal-palace' ? (
          <RoyalPalaceBackdropSvg />
        ) : (
          <img
            src={activeWallpaperSrc}
            alt=""
            referrerPolicy="no-referrer"
            className={'pr-bg-photo' + (background === 'room-cover' ? ' is-cover-blur' : '')}
          />
        )}
        <div className="pr-bg-scrim" />
        <div className={`pr-bg-shimmer fx-${activeBgMeta.shimmer}`} />
      </div>

      {/* ROW 1 (order: 1): Top Bar — Tappable Host/Room Pill | Viewers + Exit */}
      <header className="pr-topbar">
        <button
          type="button"
          className="pr-top-left-identity"
          onClick={() => {
            if (rawHost.uid) void openUserSheet({ uid: rawHost.uid });
          }}
        >
          <div className="pr-top-host-dp">
            <span>
              {topLeftThumb ? (
                <img src={topLeftThumb} alt={resolvedHostName} referrerPolicy="no-referrer" />
              ) : (
                resolvedHostName.slice(0, 1).toUpperCase()
              )}
            </span>
          </div>
          <div className="pr-top-room-meta">
            <b className="pr-top-room-name">{effectiveRoomTitle}</b>
            <span className="pr-top-host-sub">
              <Crown />
              <span className="pr-top-host-name">{resolvedHostName}</span>
              <VerifiedBadge verified={Boolean(rawHost?.verifiedTag)} size="xs" />
              <em className="pr-top-lv">LV.{resolvedHostLevel}</em>
              {resolvedHostVip && <em className="pr-top-vip">{resolvedHostVip}</em>}
            </span>
          </div>
        </button>

        <div className="pr-top-right-actions">
          <button
            type="button"
            className="pr-viewer-btn"
            onClick={() => setViewersOpen(true)}
            aria-label={`${viewerCount} viewers in room`}
          >
            <Eye />
            <span>{viewerCount}</span>
          </button>
          {onMinimize && (
            <button
              type="button"
              className="pr-minimize-btn"
              aria-label="Minimize party room"
              title="Minimize room (audio stays live)"
              onClick={onMinimize}
            >
              <Minimize2 size={16} />
            </button>
          )}
          <button
            type="button"
            className="pr-close-btn"
            aria-label={isHost ? 'Close party room' : 'Exit party room'}
            onClick={() => {
              if (isHost) setCloseRoomConfirmOpen(true);
              else void leave();
            }}
          >
            <X size={18} />
          </button>
        </div>
      </header>

      {/* ROW 2 (order: 2): Center Stage — Host Throne + 3D Crystal '+' Guest Seats */}
      <div className="party-ref-stage">
        <div className="pr-stage-strip">
          {activeMusicTrack ? (
            <button
              type="button"
              className="pr-now-playing-pill"
              onClick={() => {
                if (canControlMusic) setMusicOpen(true);
                else notify(`Now playing by ${activeMusicTrack.controllerName || 'Host'} · Take a seat to control room music.`);
              }}
            >
              <span className={'pr-np-art' + (activeMusicTrack.playing === false ? ' is-paused' : '')}>
                {activeMusicTrack.artwork ? (
                  <img src={activeMusicTrack.artwork} alt="" referrerPolicy="no-referrer" />
                ) : (
                  <Music2 size={12} />
                )}
              </span>
              <span className="pr-np-text">
                {activeMusicTrack.controllerName ? `DJ ${activeMusicTrack.controllerName}: ` : ''}
                {activeMusicTrack.title}
              </span>
              {activeMusicTrack.playing !== false && (
                <span className="pr-eq-bars" aria-hidden="true"><i /><i /><i /></span>
              )}
            </button>
          ) : (
            <span className="pr-stage-meta-text">
              <Radio />
              <span>{connectionLabel}</span>
            </span>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {heartCount > 0 && (
              <span className="pr-heart-counter-pill" aria-label={`${heartCount} room hearts`}>
                <Heart size={10} fill="#f43f5e" color="#f43f5e" />
                <span>{heartCount.toLocaleString()}</span>
              </span>
            )}
            {activeSpeakersCount > 0 && (
              <span className="pr-speaking-chip">
                {activeSpeakersCount} Live
              </span>
            )}
            <span className="pr-stage-meta-text">
              {seatedCount}/{guestCount + 1}
            </span>
          </div>
        </div>

        {/* Host Throne — Tappable by Viewers & Guests to Visit Profile / Follow / Gift / Message */}
        <div
          className="party-ref-host-seat"
          role="button"
          tabIndex={0}
          onClick={() => {
            if (rawHost.uid) void openUserSheet({ uid: rawHost.uid });
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && rawHost.uid) {
              e.preventDefault();
              void openUserSheet({ uid: rawHost.uid });
            }
          }}
        >
          <SeatAvatarFrame
            frame={seatFrame}
            size="host"
            photoURL={resolvedHostPhoto}
            name={resolvedHostName}
            isHostBadge
            micMuted={resolvedHostMicMuted}
            isSpeaking={isHostSpeaking}
            liveEmoji={rawHost.uid ? activeSeatEmojis[String(rawHost.uid)] || null : null}
          />
          <div className="pr-host-name-row">
            <b>{resolvedHostName}</b>
            <VerifiedBadge verified={Boolean(rawHost?.verifiedTag)} size="xs" />
          </div>
          <div className="pr-host-info-box">
            <span>HOST</span>
            <span>·</span>
            <span>LV.{resolvedHostLevel}</span>
            {resolvedHostVip && <span className="pr-guest-vip-tag">{resolvedHostVip}</span>}
            <span>·</span>
            <span className="pr-box-coins">
              <Gift /> {resolvedHostGiftCoins.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Guest Seats Grid with 3D Crystal '+' Buttons & Guest Boxes */}
        <div className={`party-ref-seat-grid seats-${guestCount}`}>
          {Array.from({ length: guestCount }, (_, index) => {
            const seat = index + 1;
            const occupant = members.find((m) => m.seat === seat);
            const isMe = Boolean(occupant && occupant.uid === currentUserUid);
            const occVip = formatVipBadge(occupant?.vipLabel);
            const occIsMod = Boolean(occupant && (occupant.isModerator || moderatorUids.includes(occupant.uid)));
            const occSpeaking = Boolean(
              occupant &&
                ((isMe && micOn && combinedSpeakingUids.some((u) => u === 0 || u === myAgoraUid)) ||
                  (occupant.agoraUid && combinedSpeakingUids.includes(Number(occupant.agoraUid)))),
            );
            return (
              <button
                type="button"
                className={'party-ref-empty-seat ' + (occupant ? 'party-seat-occupied ' : '')}
                key={seat}
                onClick={() => {
                  if (!occupant) {
                    void takeSeat(seat);
                  } else if (isMe) {
                    void leaveSeat();
                  } else {
                    void openUserSheet(occupant);
                  }
                }}
                aria-label={occupant ? occupant.name : 'Join seat ' + seat}
              >
                {occupant ? (
                  <>
                    <SeatAvatarFrame
                      frame={seatFrame}
                      size="seat"
                      photoURL={occupant.photoURL}
                      name={occupant.name || 'Guest'}
                      isModBadge={occIsMod}
                      micMuted={isMe ? !micOn : occupant.micOn === false}
                      isSpeaking={occSpeaking}
                      liveEmoji={occupant.uid ? activeSeatEmojis[String(occupant.uid)] || null : null}
                    />
                    <div className={'pr-guest-box' + (isMe ? ' is-me' : '')}>
                      <b className="pr-guest-name">
                        {occIsMod && <span className="pr-inline-mod">MOD</span>}
                        {occupant.name || 'Guest'}
                      </b>
                      <span className="pr-guest-meta">
                        <span>LV.{Number(occupant.level ?? 0)}</span>
                        {occVip && <span className="pr-guest-vip-tag">{occVip}</span>}
                        <span>· 🎁{Number(occupant.giftCoins || 0)}</span>
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="pr-crystal-btn" aria-hidden="true">
                      <Plus className="pr-crystal-plus-icon" />
                    </span>
                    <small className="pr-empty-seat-label">Seat {seat}</small>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Room-Wide Real-Time Level-Up Celebration Banner */}
      {levelUpBanner && (
        <div className="pr-levelup-banner" role="status" aria-live="polite">
          <span className="pr-levelup-avatar">
            {levelUpBanner.photoURL ? (
              <img src={levelUpBanner.photoURL} alt={levelUpBanner.displayName} referrerPolicy="no-referrer" />
            ) : (
              (levelUpBanner.displayName || 'P').slice(0, 1).toUpperCase()
            )}
          </span>
          <div className="pr-levelup-copy">
            <strong>
              <Sparkles size={13} />
              <span>LEVEL {levelUpBanner.newLevel} UNLOCKED!</span>
            </strong>
            <p>{levelUpBanner.message || `Congratulations! ${levelUpBanner.displayName} has reached Level ${levelUpBanner.newLevel}!`}</p>
          </div>
          <em className="pr-levelup-chip">LV.{levelUpBanner.newLevel}</em>
        </div>
      )}

      {/* Rich Viewer Joining Announcement: Standard strip for normal users, Luxury Winged Banner + Lower-30% Animation for VIP/SVIP */}
      {entry && !shouldShowVipEntryBanner(entry) && (
        <button
          type="button"
          className={'pr-rich-entry-banner ' + (Number(entry.level ?? 0) > 10 || entry.vipLabel ? 'premium' : '')}
          onClick={() => {
            if (entry.uid) void openUserSheet(entry);
          }}
        >
          <span className="pr-entry-dp">
            {entry.photoURL ? (
              <img src={entry.photoURL} alt={entry.name} referrerPolicy="no-referrer" />
            ) : (
              (entry.name || 'M').slice(0, 1).toUpperCase()
            )}
          </span>
          <div className="pr-entry-copy">
            <b>
              Welcome {entry.name}
              {entry.isModerator && <em className="pr-badge-mod">MOD</em>}
              <em className="pr-top-lv">LV.{Number(entry.level ?? 0)}</em>
              {formatVipBadge(entry.vipLabel) && <em className="pr-top-vip">{formatVipBadge(entry.vipLabel)}</em>}
              {entry.agencyBadge && <em className="pr-badge-agency">{entry.agencyBadge}</em>}
            </b>
            <small>
              joined the live room{entry.publicId ? ` · ID ${entry.publicId}` : ''}
            </small>
          </div>
        </button>
      )}
      {entry && (shouldShowVipEntryBanner(entry) || entry.entryEffect?.animationUrl) && (
        <VipEntryOverlay
          entry={entry}
          animationOnly={!shouldShowVipEntryBanner(entry)}
          onInspectUser={(ev) => {
            if (ev.uid) void openUserSheet({ ...ev, uid: ev.uid });
          }}
        />
      )}

      {/* Coordinate-Positioned Full-Screen Double-Tap Floating Hearts */}
      {hearts.map((h) => (
        <span
          key={h.id}
          className="pr-tap-heart"
          style={{
            left: `${h.x}px`,
            top: `${h.y}px`,
            filter: `hue-rotate(${h.hue}deg) drop-shadow(0 4px 12px rgba(244, 63, 94, 0.7))`,
            transform: `translate(-50%, -50%) scale(${h.scale})`,
          }}
          onAnimationEnd={() => setHearts((v) => v.filter((x) => x.id !== h.id))}
        >
          ♥
        </span>
      ))}

      {errorText && <p className="reels-upload-note"><AlertCircle /> {errorText}</p>}

      {/* ROW 3 (order: 3): Enriched Real-Time Comment Stream */}
      <div className="pr-chat-feed">
        <div className="pr-chat-messages" ref={chatMessagesRef}>
          {comments.slice(-30).map((c) => {
            const cVip = formatVipBadge(c.vipLabel);
            const canDelete = c.uid === currentUserUid || isHost || isModerator;
            const cIsHost = Boolean(c.isHost || c.uid === rawHost.uid);
            const cIsMod = Boolean(!cIsHost && (c.isModerator || moderatorUids.includes(c.uid)));
            return (
              <div className="pr-chat-bubble" key={c.id}>
                <button
                  type="button"
                  className="pr-chat-avatar-btn"
                  onClick={() => void openUserSheet({ uid: c.uid, name: c.name, photoURL: c.photoURL, level: c.level, vipLabel: c.vipLabel, username: c.username, publicId: c.publicId })}
                  aria-label={`Open ${c.name}'s profile`}
                >
                  {c.photoURL ? (
                    <img src={c.photoURL} alt={c.name} referrerPolicy="no-referrer" />
                  ) : (
                    (c.name || 'M').slice(0, 1).toUpperCase()
                  )}
                </button>
                <div className="pr-chat-body">
                  <div className="pr-chat-author-row">
                    {cIsHost && <em className="pr-badge-host">HOST</em>}
                    {cIsMod && <em className="pr-badge-mod">MOD</em>}
                    <em className="pr-top-lv">LV.{Number(c.level ?? 0)}</em>
                    {cVip && <em className="pr-top-vip">{cVip}</em>}
                    <button
                      type="button"
                      className="pr-chat-name-btn"
                      onClick={() => void openUserSheet({ uid: c.uid, name: c.name, photoURL: c.photoURL, level: c.level, vipLabel: c.vipLabel, username: c.username, publicId: c.publicId })}
                    >
                      {c.name}
                    </button>
                  </div>
                  <div className="pr-chat-text">
                    {c.replyTo && <em>↳ @{c.replyTo.name} </em>}
                    {renderCommentTextWithMentions(c.text)}
                    {c.edited && <small className="pr-chat-edited"> (edited)</small>}
                  </div>
                </div>
                <span className="pr-chat-bubble-actions">
                  {c.uid === currentUserUid && (
                    <button
                      type="button"
                      aria-label="Edit comment"
                      onClick={() => {
                        setEditing(c);
                        setReplyTo(null);
                        setChat(c.text);
                        window.setTimeout(() => commentInputRef.current?.focus(), 30);
                      }}
                    >
                      <Pencil />
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      aria-label="Delete comment"
                      onClick={() => void deleteComment(c.id)}
                    >
                      <Trash2 />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Reply to comment"
                    onClick={() => {
                      setReplyTo(c);
                      setEditing(null);
                      if (c.username && !chat.includes('@' + c.username)) {
                        setChat(`@${c.username} ${chat}`);
                      }
                      window.setTimeout(() => commentInputRef.current?.focus(), 30);
                    }}
                  >
                    <Reply />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* ROW 4 (order: 4): Party Action Controls — DIRECTLY ABOVE THE COMMENT BAR! */}
      <nav className="pr-action-bar" aria-label="Party room controls">
        {isHost || mySeat !== null ? (
          <button
            type="button"
            className={`pr-dock-btn ${micOn ? 'is-active' : 'is-muted'}`}
            onClick={() => void toggleMic()}
          >
            <span className="pr-dock-icon">{micOn ? <Mic /> : <MicOff />}</span>
            <span>{micOn ? 'Mic On' : 'Mic Off'}</span>
          </button>
        ) : (
          <button
            type="button"
            className="pr-dock-btn is-join-seat"
            onClick={joinFirstOpenSeat}
          >
            <span className="pr-dock-icon"><Armchair /></span>
            <span>Take Seat</span>
          </button>
        )}

        <button
          type="button"
          className={`pr-dock-btn ${speakerOn ? '' : 'is-muted'}`}
          onClick={toggleRoomAudio}
        >
          <span className="pr-dock-icon">
            {speakerOn ? <Volume2 /> : <VolumeX />}
            {speakerOn && activeSpeakersCount > 0 && (
              <i className="pr-dock-count-badge">{activeSpeakersCount}</i>
            )}
          </span>
          <span>{speakerOn ? (activeSpeakersCount > 0 ? `${activeSpeakersCount} Live` : 'Audio') : 'Muted'}</span>
        </button>

        {/* Music control strictly shown ONLY for Host and Seated Guests — NEVER for Viewers */}
        {canControlMusic && (
          <button
            type="button"
            className={`pr-dock-btn ${activeMusicTrack?.playing ? 'is-music-live' : ''}`}
            onClick={() => setMusicOpen(true)}
          >
            <span className="pr-dock-icon"><Music2 /></span>
            <span>Music</span>
          </button>
        )}

        <button
          type="button"
          className="pr-dock-btn is-gift"
          onClick={() => { unlockGiftAudio(); setGiftOpen((v) => !v); }}
        >
          <span className="pr-dock-icon"><Gift /></span>
          <span>Gifts</span>
        </button>

        <button
          type="button"
          className="pr-dock-btn"
          onClick={() => void share()}
        >
          <span className="pr-dock-icon"><Share2 /></span>
          <span>Share</span>
        </button>

        {!isHost && mySeat !== null && (
          <button
            type="button"
            className="pr-dock-btn is-leave-seat"
            onClick={() => void leaveSeat()}
          >
            <span className="pr-dock-icon"><LogOut /></span>
            <span>Leave</span>
          </button>
        )}

        {isHost && (
          <button
            type="button"
            className="pr-dock-btn is-controls"
            onClick={() => setControlsOpen((v) => !v)}
          >
            <span className="pr-dock-icon"><Settings2 /></span>
            <span>Controls</span>
          </button>
        )}
      </nav>

      {/* ROW 5 (order: 5): Comment Input Bar — Floats cleanly above soft keyboard when typing while room stays locked */}
      {commentFocused && <div className="pr-comment-bar-spacer" aria-hidden="true" />}
      <div
        className={`pr-comment-bar ${commentFocused ? 'is-kb-floating' : ''}`}
        style={commentFocused ? { bottom: `${keyboardOffset}px` } : undefined}
      >
        {(replyTo || editing) && (
          <div className="pr-comment-reply-bar">
            <span>{editing ? 'Editing your comment' : `Replying to @${replyTo.name}`}</span>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { setReplyTo(null); setEditing(null); setChat(''); }}
              aria-label="Cancel"
            >
              <X size={14} />
            </button>
          </div>
        )}
        <form className="pr-comment-form" onSubmit={sendComment}>
          <input
            ref={commentInputRef}
            value={chat}
            onChange={(e) => setChat(e.target.value)}
            onFocus={() => {
              if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
              setCommentFocused(true);
            }}
            onBlur={() => {
              if (commentBlurTimerRef.current) window.clearTimeout(commentBlurTimerRef.current);
              commentBlurTimerRef.current = window.setTimeout(() => setCommentFocused(false), 120);
            }}
            placeholder={editing ? 'Edit your comment…' : replyTo ? 'Reply to ' + replyTo.name + '…' : 'Say something or @mention…'}
          />
          <button
            type="submit"
            className="pr-comment-send-btn"
            aria-label="Send message"
            onMouseDown={(e) => e.preventDefault()}
          >
            <Send size={16} />
          </button>
          {!commentFocused && (
            <>
              <button
                type="button"
                className="pr-comment-react-btn"
                aria-label="Live DP Emojis"
                title="Live DP Emojis"
                onClick={() => {
                  setReactionDockTab('emoji');
                  setReactionDockOpen(true);
                }}
              >
                <Smile size={16} />
              </button>
              <button
                type="button"
                className="pr-comment-react-btn is-funny"
                aria-label="Funny Sound Reactions"
                title="Funny Sounds"
                onClick={() => {
                  setReactionDockTab('sound');
                  setReactionDockOpen(true);
                }}
              >
                <Laugh size={16} />
              </button>
              <button
                type="button"
                className="pr-comment-heart-btn"
                aria-label="Send heart"
                onClick={(e) => spawnHeartAt(e.clientX, e.clientY)}
              >
                <Heart size={16} />
              </button>
            </>
          )}
        </form>
      </div>

      {/* Live Funny Sound Toast & Unseated Viewer DP Emoji Burst */}
      {funnySoundToast && (
        <div className="pp-funny-sound-toast" role="status" aria-live="polite">
          <span className="pp-fst-emoji">{funnySoundToast.emoji}</span>
          <span className="pp-fst-text">
            <b>{funnySoundToast.senderName}</b> played <em>{funnySoundToast.soundName}</em>
          </span>
        </div>
      )}
      {floatingEmojiBurst && (
        <div className="pp-live-emoji-burst" role="status" aria-live="polite">
          <span className="pp-leb-avatar">
            {floatingEmojiBurst.senderPhoto ? (
              <img src={resolveMediaUrl(floatingEmojiBurst.senderPhoto)} alt="" referrerPolicy="no-referrer" />
            ) : (
              floatingEmojiBurst.senderName.slice(0, 1).toUpperCase()
            )}
            <span className={`pp-seat-live-emoji is-${floatingEmojiBurst.anim || 'pop'}`}>
              <span>{floatingEmojiBurst.emoji}</span>
            </span>
          </span>
          <b>{floatingEmojiBurst.senderName}</b>
        </div>
      )}

      <RoomReactionDock
        open={reactionDockOpen}
        initialTab={reactionDockTab}
        onClose={() => setReactionDockOpen(false)}
        onPickEmoji={(item) => void sendRoomEmoji(item)}
        onPickSound={(sound) => void sendRoomFunnySound(sound)}
        dpHint={isHost || mySeat !== null ? 'Animates full-size right on your Seat DP!' : 'Animates live with your DP for everyone in room!'}
      />

      {/* FIRST-TIME / REVOKED MICROPHONE PERMISSION DIALOG */}
      {permPromptOpen && (
        <div className="pf-studio-backdrop" onClick={() => setPermPromptOpen(false)}>
          <section className="pf-studio-panel pr-perm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="pf-studio-handle" />
            <div className="pr-perm-icon-ring">
              {showSettingsHelp || permIframeBlocked ? <MicOff size={26} /> : <Mic size={26} />}
            </div>
            <h3>
              {permIframeBlocked
                ? 'Open Directly for Live Mic'
                : showSettingsHelp
                  ? settingsGuide.title
                  : 'Allow Microphone Access'}
            </h3>
            <p className="pr-perm-desc">
              {permIframeBlocked
                ? 'Your device permission is on, but this embedded preview frame restricts live microphone access. Open Pardais Party directly in Chrome/Safari to speak live.'
                : showSettingsHelp
                  ? 'Microphone access is currently blocked for this site in your browser. Follow these steps to enable live voice participation:'
                  : 'Microphone permission is needed for live audio participation when hosting or taking a seat on stage. You can still mute or unmute your mic anytime.'}
            </p>
            {showSettingsHelp && !permIframeBlocked && (
              <ol className="pr-perm-steps">
                {settingsGuide.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            )}
            {permError && <p className="pr-perm-err">{permError}</p>}
            <div className="pr-perm-actions">
              {permIframeBlocked && typeof window !== 'undefined' ? (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="pr-perm-primary"
                  style={{ textDecoration: 'none' }}
                  onClick={() => setPermPromptOpen(false)}
                >
                  <ExternalLink size={16} />
                  <span>Open Full App in Browser</span>
                </a>
              ) : (
                <button
                  type="button"
                  className="pr-perm-primary"
                  disabled={permBusy}
                  onClick={() => void handleRequestMicPermission()}
                >
                  <Mic size={16} />
                  <span>{permBusy ? 'Checking…' : showSettingsHelp ? 'Retry Microphone' : 'Allow Microphone'}</span>
                </button>
              )}
              <button
                type="button"
                className="pr-perm-secondary"
                onClick={() => {
                  pendingSeatAfterPermRef.current = null;
                  setPermPromptOpen(false);
                }}
              >
                Continue Listening Only
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Gift Banner & Gift Video Animation */}
      {giftBanner && (
        <div className="party-gift-notice">
          <b>{giftBanner.senderName || myProfile.name || 'Member'}</b>
          <span> sent a gift to </span>
          <b>{giftBanner.recipientName || 'member'}</b>
          <small>{giftBanner.giftName} · {Number(giftBanner.coins || 0).toLocaleString()} Coins</small>
        </div>
      )}
      {giftAnimation?.animationUrl && (() => {
        const giftName = String(giftAnimation.giftName || giftAnimation.name || '').toLowerCase();
        const animType = resolveGiftAnimationType(giftAnimation.animationUrl, giftAnimation.animationType);
        const edgeBlur = animType === 'webm' && (giftName === 'dragon' || giftName === 'rose');
        const animOpacity = Number.isFinite(Number(giftAnimation.opacity)) ? Number(giftAnimation.opacity) : 0.9;
        const animVolume = Number.isFinite(Number(giftAnimation.volume)) ? Number(giftAnimation.volume) : 1;
        return (
          <div className={'party-gift-animation' + (edgeBlur ? ' party-gift-animation--edge-blur' : '')} key={giftAnimation.id}>
            <GiftAnimationPlayer
              animationUrl={giftAnimation.animationUrl}
              animationType={animType}
              opacity={animOpacity}
              volume={animVolume}
              muted={!giftAudioUnlocked.current}
              edgeBlur={edgeBlur}
              onEnded={() => setGiftAnimation(null)}
              onError={() => setGiftAnimation(null)}
            />
          </div>
        );
      })()}

      {/* SHARED FULL-SONG ROOM MUSIC DRAWER (HOST & SEATED GUESTS ONLY) */}
      <RoomMusicDrawer
        open={musicOpen && canControlMusic}
        onClose={() => setMusicOpen(false)}
        title="Party Room Full-Song Music"
        subtitle={
          isHost
            ? 'Host Stage DJ · Play complete full songs or upload MP3 for everyone.'
            : `Seat ${mySeat} DJ · Play complete full songs live for the whole room.`
        }
        activeTrack={activeMusicTrack}
        musicQuery={musicQuery}
        onMusicQueryChange={setMusicQuery}
        musicResults={musicResults}
        musicLoading={musicLoading}
        musicError={musicError}
        musicVolume={musicVolume}
        onMusicVolumeChange={setMusicVolume}
        playbackMode={musicPlaybackMode}
        onPlaybackModeChange={setMusicPlaybackMode}
        currentTimeSec={musicCurrentSec}
        durationSec={musicDurationSec}
        onSeek={handleSeekMusic}
        canStop={Boolean(activeMusicTrack && (isHost || activeMusicTrack.controllerUid === currentUserUid))}
        busyTrackId={musicBusyTrackId}
        onSearch={(q) => void searchMusic(q)}
        onPlayTrack={(t) => void handlePlayTrack(t)}
        onTogglePlayPause={() => void handleTogglePlayPauseMusic()}
        onStop={() => void handleStopMusic()}
        onPickLocalFile={(e) => void handlePickLocalMusicFile(e)}
      />

      {/* VIEWERS & ACTIVE SPEAKERS SHEET (Tap ANY viewer to open full User Profile & Moderation Sheet) */}
      {viewersOpen && (
        <div className="pf-studio-backdrop" onClick={() => setViewersOpen(false)}>
          <section className="pf-studio-panel" onClick={(e) => e.stopPropagation()}>
            <div className="pf-studio-handle" />
            <div className="pf-studio-head">
              <div>
                <small>ROOM VIEWERSHIP · {viewerCount} ONLINE</small>
                <h3><Users size={18} /> Listeners & Speakers</h3>
              </div>
              <button type="button" className="pf-studio-close" onClick={() => setViewersOpen(false)} aria-label="Close viewers list">
                <X size={16} />
              </button>
            </div>

            <div className="pr-viewers-list">
              {/* Host row */}
              <button
                type="button"
                className="pr-viewer-row is-clickable"
                onClick={() => {
                  setViewersOpen(false);
                  if (rawHost.uid) void openUserSheet({ uid: rawHost.uid });
                }}
              >
                <span className="pr-viewer-avatar">
                  {resolvedHostPhoto ? <img src={resolvedHostPhoto} alt={resolvedHostName} referrerPolicy="no-referrer" /> : resolvedHostName.slice(0, 1).toUpperCase()}
                </span>
                <div className="pr-viewer-meta">
                  <b>
                    <span>{resolvedHostName}</span>
                    <em className="pr-badge-host">HOST</em>
                    <em className="pr-top-lv">LV.{resolvedHostLevel}</em>
                    {resolvedHostVip && <em className="pr-top-vip">{resolvedHostVip}</em>}
                  </b>
                  <small>Room Host · {isHostSpeaking ? 'Speaking now' : resolvedHostMicMuted ? 'Mic muted' : 'On stage'}</small>
                </div>
              </button>

              {members.map((m) => {
                const mVip = formatVipBadge(m.vipLabel);
                const mIsMod = Boolean(m.isModerator || moderatorUids.includes(m.uid));
                const mSpeaking = Boolean(m.agoraUid && speakingUids.includes(Number(m.agoraUid)));
                return (
                  <div className="pr-viewer-row" key={m.uid}>
                    <button
                      type="button"
                      className="pr-viewer-main-tap"
                      onClick={() => {
                        setViewersOpen(false);
                        void openUserSheet(m);
                      }}
                    >
                      <span className="pr-viewer-avatar">
                        {m.photoURL ? <img src={m.photoURL} alt={m.name} referrerPolicy="no-referrer" /> : (m.name || 'M').slice(0, 1).toUpperCase()}
                      </span>
                      <div className="pr-viewer-meta">
                        <b>
                          <span>{m.name || 'Member'}</span>
                          {mIsMod && <em className="pr-badge-mod">MOD</em>}
                          <em className="pr-top-lv">LV.{Number(m.level ?? 0)}</em>
                          {mVip && <em className="pr-top-vip">{mVip}</em>}
                        </b>
                        <small>
                          {m.seat ? `Seat ${m.seat}` : 'Viewer'} · {mSpeaking ? 'Speaking now' : m.seat ? (m.micOn === false ? 'Muted' : 'Mic open') : 'Listening'}
                        </small>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="pr-mod-btn"
                      onClick={() => {
                        setViewersOpen(false);
                        void openUserSheet(m);
                      }}
                    >
                      {isHost ? 'Manage' : 'Profile'}
                    </button>
                  </div>
                );
              })}

              {!members.length && (
                <p style={{ textAlign: 'center', padding: '18px 8px', fontSize: 12, color: '#94a3b8' }}>
                  Share this room link to invite friends onto the crystal seats!
                </p>
              )}
            </div>
          </section>
        </div>
      )}

      {/* UNIFIED USER PROFILE, SOCIAL & HOST 11-ACTION MODERATION SHEET */}
      {inspectedUser && (
        <div className="pf-studio-backdrop" onClick={() => setInspectedUser(null)}>
          <section className="pf-studio-panel pr-user-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="pf-studio-handle" />

            <div className="pr-user-hero">
              <span className="pr-user-hero-dp">
                {inspectedUser.photoURL ? (
                  <img src={inspectedUser.photoURL} alt={inspectedUser.name} referrerPolicy="no-referrer" />
                ) : (
                  (inspectedUser.name || 'M').slice(0, 1).toUpperCase()
                )}
              </span>
              <div className="pr-user-hero-info">
                <h3>
                  <span>{inspectedUser.name}</span>
                  <VerifiedBadge verified={Boolean((inspectedUser as any).verifiedTag)} size="sm" />
                  {inspectedUser.isHost && <em className="pr-badge-host">HOST</em>}
                  {inspectedUser.isModerator && <em className="pr-badge-mod">MOD</em>}
                </h3>
                <div className="pr-user-badges-row">
                  <em className="pr-top-lv">LV.{Number(inspectedUser.level ?? 0)}</em>
                  {formatVipBadge(inspectedUser.vipLabel) && (
                    <em className="pr-top-vip">{formatVipBadge(inspectedUser.vipLabel)}</em>
                  )}
                  {inspectedUser.agencyBadge && (
                    <em className="pr-badge-agency">{inspectedUser.agencyBadge}</em>
                  )}
                  {inspectedUser.seat && <em className="pr-badge-seat">Seat {inspectedUser.seat}</em>}
                </div>
                <div className="pr-user-id-row">
                  <span>
                    {inspectedUser.username ? `@${inspectedUser.username} · ` : ''}
                    ID {inspectedUser.publicId || inspectedUser.uid.slice(0, 8).toUpperCase()}
                    {typeof inspectedUser.followersCount === 'number'
                      ? ` · ${inspectedUser.followersCount} Followers`
                      : ''}
                  </span>
                  <button
                    type="button"
                    className="pr-copy-id-btn"
                    onClick={() => {
                      const val = inspectedUser.publicId || inspectedUser.uid;
                      void navigator.clipboard?.writeText(val).then(() => notify('User ID copied: ' + val));
                    }}
                    aria-label="Copy unique ID"
                  >
                    <Copy size={11} />
                  </button>
                </div>
                {inspectedUser.bio && <p className="pr-user-bio">{inspectedUser.bio}</p>}
              </div>
              <button type="button" className="pf-studio-close" onClick={() => setInspectedUser(null)} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            {inspectedLoading && <small className="pr-user-loading">Syncing latest profile…</small>}

            {/* Social Actions Bar (View Profile, Follow, Message, Gift) */}
            {inspectedUser.uid !== currentUserUid && (
              <div className="pr-user-social-grid">
                <button
                  type="button"
                  className={'pr-user-pill-btn' + (inspectedUser.following ? ' is-following' : ' is-accent')}
                  onClick={() => void handleToggleFollow()}
                >
                  {inspectedUser.following ? <UserCheck size={15} /> : <UserPlus size={15} />}
                  <span>{inspectedUser.following ? 'Following' : 'Follow'}</span>
                </button>
                <button
                  type="button"
                  className="pr-user-pill-btn"
                  onClick={() => {
                    setDmComposerOpen((v) => !v);
                    setReportOpen(false);
                  }}
                >
                  <MessageCircle size={15} />
                  <span>Message</span>
                </button>
                <button
                  type="button"
                  className="pr-user-pill-btn is-gift-pill"
                  onClick={() => {
                    setSelectedRecipients([inspectedUser.uid]);
                    setInspectedUser(null);
                    unlockGiftAudio();
                    setGiftOpen(true);
                  }}
                >
                  <Gift size={15} />
                  <span>Gift</span>
                </button>
                {onVisitProfile && (
                  <button
                    type="button"
                    className="pr-user-pill-btn"
                    onClick={() => {
                      onVisitProfile({
                        uid: inspectedUser.uid,
                        id: inspectedUser.publicId || inspectedUser.uid.slice(0, 8).toUpperCase(),
                        name: inspectedUser.name,
                        username: inspectedUser.username || inspectedUser.name.toLowerCase().replace(/\s+/g, ''),
                        dp: inspectedUser.photoURL || '',
                        level: Number(inspectedUser.level ?? 0),
                        vip: formatVipBadge(inspectedUser.vipLabel) || 'Member',
                      });
                      setInspectedUser(null);
                    }}
                  >
                    <ExternalLink size={15} />
                    <span>Profile</span>
                  </button>
                )}
              </div>
            )}

            {/* Inline Real Private Message Composer */}
            {dmComposerOpen && (
              <form className="pr-inline-dm-form" onSubmit={(e) => void handleSendDirectMessage(e)}>
                <input
                  value={dmText}
                  onChange={(e) => setDmText(e.target.value)}
                  placeholder={`Send a private message to ${inspectedUser.name}…`}
                  maxLength={500}
                  autoFocus
                />
                <button type="submit" disabled={dmSending || !dmText.trim()}>
                  <Send size={14} />
                  <span>{dmSending ? '…' : 'Send'}</span>
                </button>
                {onOpenChat && (
                  <button
                    type="button"
                    className="pr-dm-inbox-link"
                    onClick={() => {
                      setInspectedUser(null);
                      onOpenChat();
                    }}
                  >
                    Inbox
                  </button>
                )}
              </form>
            )}

            {/* Inline Report User Form */}
            {reportOpen && (
              <div className="pr-inline-report-box">
                <label>Report reason</label>
                <select value={reportReason} onChange={(e) => setReportReason(e.target.value)}>
                  <option>Harassment or abusive language</option>
                  <option>Spam or disruptive comments</option>
                  <option>Inappropriate audio behavior</option>
                  <option>Impersonation or scam</option>
                </select>
                <div className="pr-inline-report-btns">
                  <button type="button" onClick={() => setReportOpen(false)}>Cancel</button>
                  <button type="button" className="is-danger" disabled={modActionBusy} onClick={() => void handleSubmitReport()}>
                    {modActionBusy ? 'Submitting…' : 'Submit Report'}
                  </button>
                </div>
              </div>
            )}

            {/* Confirmation Step for Sensitive Host Actions */}
            {confirmAction && (
              <div className="pr-confirm-box">
                <b>{confirmAction.title}</b>
                <p>{confirmAction.detail}</p>
                <div className="pr-inline-report-btns">
                  <button type="button" onClick={() => setConfirmAction(null)}>Cancel</button>
                  <button
                    type="button"
                    className={confirmAction.kind === 'make_mod' ? 'is-primary' : 'is-danger'}
                    disabled={modActionBusy}
                    onClick={() => {
                      if (confirmAction.kind === 'make_mod') void runModeratorAppointment(true);
                      else if (confirmAction.kind === 'remove_mod') void runModeratorAppointment(false);
                      else void runModerationAction(confirmAction.kind);
                    }}
                  >
                    {modActionBusy ? 'Applying…' : 'Confirm'}
                  </button>
                </div>
              </div>
            )}

            {/* HOST FULL 11-ACTION MODERATION MENU */}
            {isHost && inspectedUser.uid !== currentUserUid && !inspectedUser.isHost && (
              <div className="pr-host-mod-section">
                <p className="pf-section-label">
                  <span>Host Moderation & Role Controls</span>
                  <small>Mods {moderatorUids.length}/10</small>
                </p>
                <div className="pr-host-mod-grid">
                  {inspectedUser.seat && (
                    <>
                      <button
                        type="button"
                        className="pr-mod-tile"
                        onClick={() => {
                          const next = inspectedUser.micOn === false;
                          void syncMicState(next, inspectedUser.uid);
                          setInspectedUser((prev) => (prev ? { ...prev, micOn: next } : prev));
                          notify(next ? `Unmuted ${inspectedUser.name}` : `Muted ${inspectedUser.name}`);
                        }}
                      >
                        {inspectedUser.micOn === false ? <Mic size={16} /> : <MicOff size={16} />}
                        <span>{inspectedUser.micOn === false ? 'Unmute Mic' : 'Mute Mic'}</span>
                      </button>
                      <button
                        type="button"
                        className="pr-mod-tile"
                        disabled={modActionBusy}
                        onClick={() => void runModerationAction('remove_seat')}
                      >
                        <UserMinus size={16} />
                        <span>Remove Seat</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    className="pr-mod-tile is-warn"
                    disabled={modActionBusy}
                    onClick={() => void runModerationAction('kick_broadcast')}
                  >
                    <LogOut size={16} />
                    <span>Kick Broadcast</span>
                  </button>

                  <button
                    type="button"
                    className="pr-mod-tile is-warn"
                    onClick={() =>
                      setConfirmAction({
                        kind: 'ban_24h',
                        title: `Temporarily Ban ${inspectedUser.name} (24 Hours)?`,
                        detail: 'They will be removed immediately and cannot join any of your rooms for 24 hours.',
                      })
                    }
                  >
                    <Clock size={16} />
                    <span>Ban 24 Hours</span>
                  </button>

                  <button
                    type="button"
                    className="pr-mod-tile is-danger"
                    onClick={() =>
                      setConfirmAction({
                        kind: 'ban_15d',
                        title: `Temporarily Ban ${inspectedUser.name} (15 Days)?`,
                        detail: 'They will be removed immediately and restricted from all your rooms for 15 days.',
                      })
                    }
                  >
                    <Clock size={16} />
                    <span>Ban 15 Days</span>
                  </button>

                  <button
                    type="button"
                    className="pr-mod-tile is-danger"
                    onClick={() =>
                      setConfirmAction({
                        kind: 'permanent_block',
                        title: `Permanently Block ${inspectedUser.name}?`,
                        detail: 'They will be blocked from all your current and future broadcasts until you unblock them.',
                      })
                    }
                  >
                    <Ban size={16} />
                    <span>Permanent Block</span>
                  </button>

                  {inspectedUser.isModerator ? (
                    <button
                      type="button"
                      className="pr-mod-tile is-mod-active"
                      onClick={() =>
                        setConfirmAction({
                          kind: 'remove_mod',
                          title: `Remove ${inspectedUser.name} as Moderator?`,
                          detail: 'Moderator privileges will be revoked immediately across all devices.',
                        })
                      }
                    >
                      <ShieldOff size={16} />
                      <span>Remove Mod</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="pr-mod-tile is-mod"
                      disabled={moderatorUids.length >= 10}
                      onClick={() =>
                        setConfirmAction({
                          kind: 'make_mod',
                          title: `Appoint ${inspectedUser.name} as Permanent Moderator?`,
                          detail: `Moderators can delete disruptive comments and kick viewers from live broadcasts (${moderatorUids.length}/10 slots used).`,
                        })
                      }
                    >
                      <Shield size={16} />
                      <span>{moderatorUids.length >= 10 ? 'Mod Full (10)' : 'Make Mod'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* PERMANENT MODERATOR ACTION (Can kick regular viewers from current broadcast) */}
            {!isHost && isModerator && inspectedUser.uid !== currentUserUid && !inspectedUser.isHost && !inspectedUser.isModerator && (
              <div className="pr-host-mod-section">
                <p className="pf-section-label">
                  <span>Moderator Controls</span>
                  <small>Current broadcast only</small>
                </p>
                <div className="pr-host-mod-grid">
                  <button
                    type="button"
                    className="pr-mod-tile is-warn"
                    disabled={modActionBusy}
                    onClick={() => void runModerationAction('kick_broadcast')}
                  >
                    <LogOut size={16} />
                    <span>Kick from Broadcast</span>
                  </button>
                  <button
                    type="button"
                    className="pr-mod-tile"
                    onClick={() => setReportOpen(true)}
                  >
                    <Flag size={16} />
                    <span>Report to Host</span>
                  </button>
                </div>
              </div>
            )}

            {/* Viewer / Guest Report Option */}
            {inspectedUser.uid !== currentUserUid && !isHost && (
              <button
                type="button"
                className="pr-report-footer-btn"
                onClick={() => {
                  setReportOpen((v) => !v);
                  setDmComposerOpen(false);
                }}
              >
                <Flag size={13} />
                <span>Report {inspectedUser.name}</span>
              </button>
            )}
          </section>
        </div>
      )}

      {/* GIFT BOTTOM SHEET (50% HEIGHT, 100VW EDGE-TO-EDGE) */}
      {giftOpen && (() => {
        const eligibleRecipients = [{ uid: rawHost.uid, name: resolvedHostName, photoURL: resolvedHostPhoto, isHost: true }, ...members]
          .filter((p) => p.uid && p.uid !== currentUserUid)
          .filter((p, idx, arr) => arr.findIndex((x) => x.uid === p.uid) === idx);
        const eligibleUids = eligibleRecipients.map((p) => String(p.uid));
        const activeRecipients = selectedRecipients.filter((uid) => eligibleUids.includes(uid));
        const selectedUnitCoins = Math.max(0, Math.floor(Number(selectedGift?.coins || selectedGift?.coinValue || 0)));
        const effectiveRecipientCount = activeRecipients.length;
        const requiredCoins = selectedUnitCoins * selectedCombo * effectiveRecipientCount;
        const canAffordSelection = Boolean(selectedGift && effectiveRecipientCount > 0 && requiredCoins > 0 && requiredCoins <= coinBalance);
        const remainingCoins = coinBalance - requiredCoins;
        const multiplierForGrid = Math.max(1, effectiveRecipientCount) * selectedCombo;
        return (
          <div
            className={`party-gift-backdrop ${giftClosing ? 'is-closing' : ''}`}
            onClick={closeGiftSheet}
          >
            <section
              className={`party-gift-drawer ${giftClosing ? 'is-closing' : ''}`}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-label="Send a Gift"
            >
              <div className="party-gift-handle" aria-hidden="true" />
              <div className="party-gift-header-wallet">
                <div className="party-gift-title-inline">
                  <Gift size={15} />
                  <b>Send a Gift</b>
                </div>
                <div className="party-gift-wallet-inline">
                  <span>
                    <Coins size={13} />
                    <b>{coinBalance.toLocaleString()}</b>
                  </span>
                  <button
                    type="button"
                    className="party-gift-add-btn"
                    onClick={() => {
                      setGiftOpen(false);
                      setGiftClosing(false);
                      onOpenWallet();
                    }}
                  >
                    <Plus size={12} /> Add Coins
                  </button>
                  <button
                    type="button"
                    className="party-gift-close-btn"
                    aria-label="Close gift sheet"
                    onClick={closeGiftSheet}
                  >
                    <X size={17} />
                  </button>
                </div>
              </div>

              <div className="party-gift-top-controls">
                <div className="party-gift-recipient-strip">
                  <div className="party-gift-recipients">
                    {eligibleRecipients.map((person) => (
                      <button
                        type="button"
                        key={person.uid}
                        className={activeRecipients.includes(person.uid) ? 'selected' : ''}
                        onClick={() =>
                          setSelectedRecipients((current) =>
                            current.includes(person.uid)
                              ? current.filter((uid) => uid !== person.uid)
                              : [...current.filter((u) => u !== currentUserUid), person.uid],
                          )
                        }
                        title={person.isHost ? 'Host' : person.name}
                      >
                        <span>
                          {person.photoURL ? (
                            <img src={person.photoURL} alt="" referrerPolicy="no-referrer" />
                          ) : (
                            (person.name || 'P').slice(0, 1)
                          )}
                        </span>
                        {activeRecipients.includes(person.uid) && <i>✓</i>}
                      </button>
                    ))}
                    {!eligibleRecipients.length && (
                      <small className="pp-muted-hint">No recipients yet</small>
                    )}
                  </div>
                  {eligibleUids.length > 1 && (
                    <button
                      type="button"
                      className={`party-gift-selectall-btn ${activeRecipients.length === eligibleUids.length ? 'selected' : ''}`}
                      onClick={() =>
                        setSelectedRecipients(
                          activeRecipients.length === eligibleUids.length ? [] : eligibleUids,
                        )
                      }
                    >
                      {activeRecipients.length === eligibleUids.length ? 'Clear' : 'All'}
                    </button>
                  )}
                </div>

                <div className="party-gift-tools-row">
                  <div className="party-gift-combo-inline" aria-label="Gift combo multiplier">
                    {([1, 2, 3, 5, 10, 20] as const).map((qty) => (
                      <button
                        type="button"
                        key={qty}
                        className={`pp-combo-pill ${selectedCombo === qty ? 'selected' : ''}`}
                        onClick={() => setSelectedCombo(qty)}
                      >
                        ×{qty}
                      </button>
                    ))}
                  </div>
                  <div className="party-gift-sort-row">
                    <button
                      type="button"
                      className={giftSort === 'asc' ? 'selected' : ''}
                      onClick={() => setGiftSort('asc')}
                      title="Low to High"
                    >
                      <ArrowUp size={11} /> Low
                    </button>
                    <button
                      type="button"
                      className={giftSort === 'desc' ? 'selected' : ''}
                      onClick={() => setGiftSort('desc')}
                      title="High to Low"
                    >
                      <ArrowDown size={11} /> High
                    </button>
                  </div>
                  <button
                    type="button"
                    className={`party-gift-send-cta ${!canAffordSelection ? 'is-dimmed' : ''}`}
                    disabled={giftBusy}
                    onClick={() => {
                      if (!selectedGift) {
                        notify('Select a gift first.');
                        return;
                      }
                      if (!activeRecipients.length) {
                        notify('Select at least one recipient to send a gift.');
                        return;
                      }
                      if (coinBalance <= 0 || requiredCoins > coinBalance) {
                        notify('Insufficient coins. Please add coins to send this gift.');
                        return;
                      }
                      unlockGiftAudio();
                      sendGift();
                    }}
                  >
                    {giftBusy
                      ? 'SENDING…'
                      : selectedCombo > 1
                      ? `SEND ×${selectedCombo}`
                      : 'SEND GIFT'}
                  </button>
                </div>
              </div>

              <div className="party-gift-grid" aria-label="Gift catalog">
                {[...giftCatalog]
                  .sort((a, b) =>
                    giftSort === 'asc'
                      ? Number(a.coins || a.coinValue || 0) - Number(b.coins || b.coinValue || 0)
                      : Number(b.coins || b.coinValue || 0) - Number(a.coins || a.coinValue || 0),
                  )
                  .map((gift) => {
                    const price = Math.max(0, Math.floor(Number(gift.coins || gift.coinValue || 0)));
                    const requiredForGift = price * multiplierForGrid;
                    const unaffordable = price <= 0 || requiredForGift > coinBalance;
                    return (
                      <button
                        type="button"
                        key={gift.id}
                        className={`${selectedGift?.id === gift.id ? 'selected' : ''} ${unaffordable ? 'is-unaffordable' : ''}`}
                        onClick={() => setSelectedGift(gift)}
                      >
                        <span className="party-gift-thumb">
                          {gift.thumbnailUrl || gift.imageUrl ? (
                            <img src={resolveMediaUrl(gift.thumbnailUrl || gift.imageUrl)} alt={gift.name} referrerPolicy="no-referrer" />
                          ) : (
                            '🎁'
                          )}
                        </span>
                        <b>{gift.name}</b>
                        <small>{price.toLocaleString()} Coins</small>
                      </button>
                    );
                  })}
                {!giftCatalog.length && <p className="party-gift-empty">No gifts have been uploaded yet.</p>}
              </div>
            </section>
          </div>
        );
      })()}

      {/* HOST CONTROLS STUDIO DRAWER (Scenes + Themes + Seats + Layout + Moderation) */}
      {isHost && controlsOpen && (
        <div className="pf-studio-backdrop" onClick={() => setControlsOpen(false)}>
          <section className="pf-studio-panel" onClick={(e) => e.stopPropagation()}>
            <div className="pf-studio-handle" />
            <div className="pf-studio-head">
              <div>
                <small>HOST STUDIO · SYNCED LIVE TO ALL GUESTS</small>
                <h3><WandSparkles size={18} /> Host Room Controls</h3>
              </div>
              <button type="button" className="pf-studio-close" onClick={() => setControlsOpen(false)} aria-label="Close Host Controls">
                <X size={16} />
              </button>
            </div>

            <div className="pf-studio-tabs is-five" role="tablist">
              <button type="button" role="tab" aria-selected={controlTab === 'background'} className={controlTab === 'background' ? 'selected' : ''} onClick={() => setControlTab('background')}>
                <Image /><span>Scenes</span>
              </button>
              <button type="button" role="tab" aria-selected={controlTab === 'theme'} className={controlTab === 'theme' ? 'selected' : ''} onClick={() => setControlTab('theme')}>
                <Palette /><span>Themes</span>
              </button>
              <button type="button" role="tab" aria-selected={controlTab === 'frames'} className={controlTab === 'frames' ? 'selected' : ''} onClick={() => setControlTab('frames')}>
                <Crown /><span>Seats</span>
              </button>
              <button type="button" role="tab" aria-selected={controlTab === 'seats'} className={controlTab === 'seats' ? 'selected' : ''} onClick={() => setControlTab('seats')}>
                <Armchair /><span>Layout</span>
              </button>
              <button type="button" role="tab" aria-selected={controlTab === 'moderation'} className={controlTab === 'moderation' ? 'selected' : ''} onClick={() => setControlTab('moderation')}>
                <Shield /><span>Mod</span>
              </button>
            </div>

            <div className="pf-studio-scroll">
              {controlTab === 'background' && (
                <>
                  <p className="pf-section-label">
                    <span>8 Night & Scenic Wallpapers</span>
                    <small>{appearanceBusy ? 'Syncing…' : 'Live stage backdrop'}</small>
                  </p>
                  <div className="pf-bg-grid">
                    {ROOM_BACKGROUNDS.map((item) => {
                      const thumb = item.id === 'room-cover' ? (roomCoverUrl || bgMoonlightImg) : item.image;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={'pf-bg-card' + (background === item.id ? ' chosen' : '')}
                          onClick={() => void updateAppearance({ roomBackground: item.id }, `${item.label} backdrop applied`)}
                        >
                          {item.id === 'royal-palace' ? (
                            <RoyalPalaceBackdropSvg />
                          ) : (
                            <img className="pf-bg-thumb" src={thumb} alt={item.label} referrerPolicy="no-referrer" />
                          )}
                          <span className="pf-bg-card-scrim" aria-hidden="true" />
                          {background === item.id && <span className="pf-bg-check" aria-hidden="true">✓</span>}
                          <span className="pf-bg-card-title">{item.label}</span>
                          <span className="pf-bg-card-sub">{item.subtitle}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {controlTab === 'theme' && (
                <>
                  <p className="pf-section-label">
                    <span>8 Room Glow Themes</span>
                    <small>{appearanceBusy ? 'Syncing…' : 'Glass & glow colors'}</small>
                  </p>
                  <div className="pf-theme-grid">
                    {ROOM_THEMES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={'pf-theme-card' + (theme === item.id ? ' chosen' : '')}
                        onClick={() => void updateAppearance({ roomTheme: item.id, seatDesign: item.defaultFrame }, `${item.label} theme applied`)}
                      >
                        <span className="pf-theme-orb" style={{ background: item.swatch }} />
                        <span className="pf-theme-copy">
                          <strong>{item.label}</strong>
                          <small>{item.subtitle}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {controlTab === 'frames' && (
                <>
                  <p className="pf-section-label">
                    <span>3D Crystal Seat Button Style</span>
                    <small>Empty seat glass</small>
                  </p>
                  <div className="pf-style-row">
                    {SEAT_BASE_STYLES.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        className={'pf-style-chip' + (seatStyle === st.id ? ' chosen' : '')}
                        onClick={() => void updateAppearance({ seatStyle: st.id }, `${st.label} crystal buttons applied`)}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  <p className="pf-section-label">
                    <span>8 Participant DP Frames</span>
                    <small>Animated aura</small>
                  </p>
                  <div className="pf-frame-picker-grid">
                    {SEAT_FRAMES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={'pf-frame-option' + (seatFrame === item.id ? ' chosen' : '')}
                        onClick={() => void updateAppearance({ seatDesign: item.id }, `${item.label} frame applied`)}
                      >
                        <SeatAvatarFrame
                          frame={item.id}
                          size="preview"
                          photoURL={resolvedHostPhoto}
                          name={resolvedHostName}
                        />
                        <strong>{item.symbol} {item.label}</strong>
                        <small>{item.subtitle}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {controlTab === 'seats' && (
                <>
                  <p className="pf-section-label">
                    <span>Guest Seat Count</span>
                    <small>Live resize</small>
                  </p>
                  <div className="pf-seat-layout-grid">
                    {SEAT_COUNTS.map((count) => (
                      <button
                        key={count}
                        type="button"
                        className={'pf-seat-layout-card' + (selectedSeats === count ? ' chosen' : '')}
                        onClick={() => void updateAppearance({ seats: count }, `Room set to ${count} guest seats`)}
                      >
                        <span className="pf-seat-count-badge">{count}</span>
                        <span className="pf-theme-copy">
                          <strong>{count} Seats + Host</strong>
                          <small>{count === 4 ? 'Intimate lounge' : count === 8 ? 'Classic party' : count === 12 ? 'Big room' : 'Mega party'}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {controlTab === 'moderation' && (
                <>
                  <div className="pr-clear-chat-row">
                    <div>
                      <strong>Room Comment History</strong>
                      <small>Clear all live chat messages for every participant</small>
                    </div>
                    <button type="button" className="hm-action-btn is-danger" onClick={() => void clearAllComments()}>
                      <Eraser size={13} />
                      <span>Clear Chat</span>
                    </button>
                  </div>
                  <HostModerationManager
                    mode="both"
                    roomId={roomId}
                    notify={notify}
                  />
                </>
              )}
            </div>
          </section>
        </div>
      )}
      {/* HOST CLOSE ROOM CONFIRMATION DIALOG */}
      {isHost && closeRoomConfirmOpen && (
        <div className="pp-exit-confirm-backdrop" onClick={() => setCloseRoomConfirmOpen(false)}>
          <div className="pp-exit-confirm-card" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true">
            <h3>Close Party Room?</h3>
            <p>Do you want to close this room? All seated guests and viewers will be disconnected.</p>
            <div className="pp-exit-confirm-actions">
              <button
                type="button"
                className="pp-exit-cancel-btn"
                onClick={() => setCloseRoomConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="pp-exit-danger-btn"
                onClick={() => {
                  setCloseRoomConfirmOpen(false);
                  void leave();
                }}
              >
                Yes, Close Room
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GUEST ROOM ENDED OVERLAY */}
      {roomEndedOverlay && (
        <div className="pp-ended-overlay" role="status" aria-live="assertive">
          <div className="pp-ended-card">
            <span className="pp-ended-badge">PARTY ENDED</span>
            <h3>This room has ended</h3>
            <p>The host has closed this party room. Returning you to the home feed…</p>
            <button type="button" className="pp-ended-btn" onClick={() => onClose()}>
              Back to Home
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

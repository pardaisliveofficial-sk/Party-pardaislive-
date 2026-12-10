import { useCallback, useEffect, useRef, useState } from 'react';
import ChatScreenComponent, { type ChatPerson } from './ChatScreen';
import ReelsScreen from './ReelsScreen';
import LiveBroadcast from './LiveBroadcast';
import LiveViewerConnected from './LiveViewerConnected';
import PartyRoomConnected from './PartyRoomConnected';
import HostModerationManager from './HostModerationManager';
import { DailyCheckinCard } from './components/DailyCheckinCard';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { KycVerificationPanel } from './components/KycVerificationPanel';
import { NotificationPreferencesPanel } from './components/NotificationPreferencesPanel';
import { PublicProfileModal } from './components/PublicProfileModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ShareEarnModal, type ReferralSummary } from './components/ShareEarnModal';
import { SuperAdminPanel } from './components/SuperAdminPanel';
import { VerifiedBadge } from './components/VerifiedBadge';
import { VoiceCallOverlay, type ActiveVoiceCall } from './components/VoiceCallOverlay';
import { isSuperAdminEmail } from './lib/superAdmin';
import { useTheme } from './lib/ThemeContext';
import { useScreenWakeLock } from './lib/wakeLock';
import { api, resolveMediaUrl } from './lib/apiClient';
import {
  COUNTRY_OPTIONS,
  LANGUAGE_OPTIONS,
  countryCodeToFlag,
  getCountryName,
  getLanguageOption,
  getUiStrings,
  inferCountryFromTimezoneAndLocale,
  normalizeCountryCode,
  normalizeLanguageCode,
  resolveDisplayCountryCode,
} from './lib/localeCatalog';
import { realtimeClient } from './lib/realtimeClient';
import { unlockAgoraAudioPlayback } from './lib/agoraClient';
import {
  getSettingsInstructions,
  hasCompletedMediaOnboarding,
  isPolicyBlockingFeature,
  markMediaOnboardingDone,
  queryMediaPermission,
  requestInitialAppMediaPermissions,
} from './lib/mediaPermissions';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  DEFAULT_NOTIFICATION_PREFS,
  type NotificationPreferences,
  getBrowserNotificationPermission,
  playNotificationChime,
  showNativeBrowserNotification,
  subscribeToDevicePush,
  syncAppBadgeCount,
  syncDevicePushSubscriptionSilently,
} from './lib/pushManager';
import {
  requestSystemPictureInPicture,
  stopSyntheticPip,
  syncAndroidLivePipState,
} from './lib/pipManager';
import LiveMiniPlayerDock from './components/LiveMiniPlayerDock';
import GlobalKeyboardDock from './components/GlobalKeyboardDock';
import CoinStoreSection from './components/CoinStoreSection';
import { PullToRefresh } from './components/PullToRefresh';
import { isPlayStoreAndroidApp } from './lib/playBilling';
import {
  Home,
  Radio,
  ShoppingBag,
  PlaySquare,
  MessageCircle,
  UserRound,
  Search,
  Bell,
  Plus,
  Crown,
  Coins,
  Diamond,
  Headphones,
  Mic2,
  ChevronLeft,
  ChevronRight,
  Heart,
  Send,
  Settings,
  Wallet,
  ShieldCheck,
  Sparkles,
  MoreHorizontal,
  Flag,
  Users,
  Video,
  Gift,
  X,
  Menu,
  Flame,
  Star,
  Camera,
  Pencil,
  Share2,
  Copy,
  MapPin,
  Trophy,
  Building2,
  Medal,
  Bookmark,
  Lock,
  Clapperboard,
  CreditCard,
  Smartphone,
  Clock,
  ArrowDownToLine,
  ArrowLeftRight,
  Sun, Moon, Mail, ExternalLink, UserPlus, UserCheck, MessageSquare, Ban, Eye, CheckCheck,
  Swords, Zap,
} from 'lucide-react';
import { Globe } from 'lucide-react';
import { type User } from 'firebase/auth';
import {
  auth,
  completeEmailAuthSession,
  consumeGoogleRedirectResult,
  ensureUserProfile,
  hasPendingGoogleRedirect,
  loadProfileMediaFromFirestore,
  saveProfileMediaToFirestore,
  signInWithGoogle,
  signOutUnified,
  subscribeUnifiedAuthState,
  updateUserProfile,
} from './firebase';
import { usePWAInstall } from './hooks/usePWAInstall';

type Tab = 'Home' | 'Live' | 'Rooms' | 'Store' | 'Wallet' | 'Reels' | 'Chat' | 'Profile';

const tabs: { label: Tab; icon: typeof Home }[] = [
  { label: 'Home', icon: Home },
  { label: 'Rooms', icon: Radio },
  { label: 'Store', icon: ShoppingBag },
  { label: 'Reels', icon: PlaySquare },
  { label: 'Chat', icon: MessageCircle },
  { label: 'Profile', icon: UserRound },
];


function sameSerialized(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function getProfileShareUrl(username: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/u/${encodeURIComponent(username || 'member')}`;
}

const WALLET_COIN_PACKAGES = [
  { id: 'pkg_5000', coins: '5,000', rawCoins: 5000, price: 'Rs. 500' },
  { id: 'pkg_10000', coins: '10,000', rawCoins: 10000, price: 'Rs. 1,000' },
  { id: 'pkg_25000', coins: '25,000', rawCoins: 25000, price: 'Rs. 2,500' },
  { id: 'pkg_50000', coins: '50,000', rawCoins: 50000, price: 'Rs. 5,000' },
  { id: 'pkg_100000', coins: '100,000', rawCoins: 100000, price: 'Rs. 10,000' },
  { id: 'pkg_250000', coins: '250,000', rawCoins: 250000, price: 'Rs. 25,000' },
];

const LEVEL_TIERS = [
  { level: 0, tier: 'Starter', tone: 'starter', symbol: '✦', label: 'First Step' },
  { level: 10, tier: 'Bronze', tone: 'bronze', symbol: '♜', label: 'Bronze Rising' },
  { level: 20, tier: 'Silver', tone: 'silver', symbol: '⬡', label: 'Silver Guard' },
  { level: 30, tier: 'Gold', tone: 'gold', symbol: '♛', label: 'Golden Star' },
  { level: 40, tier: 'Platinum', tone: 'platinum', symbol: '✧', label: 'Platinum Elite' },
  { level: 50, tier: 'Diamond', tone: 'diamond', symbol: '◆', label: 'Diamond Crown' },
  { level: 60, tier: 'Ruby', tone: 'ruby', symbol: '✹', label: 'Ruby Flame' },
  { level: 70, tier: 'Sapphire', tone: 'sapphire', symbol: '❖', label: 'Sapphire Royal' },
  { level: 80, tier: 'Emerald', tone: 'emerald', symbol: '✵', label: 'Emerald Legend' },
  { level: 90, tier: 'Royal', tone: 'royal', symbol: '♕', label: 'Royal Champion' },
  { level: 100, tier: 'Mythic', tone: 'mythic', symbol: '♔', label: 'Mythic Immortal' },
];

const LEVEL_COIN_ROWS = (() => {
  const stepForLevel = (level: number) => {
    if (level <= 0) return 0;
    if (level <= 10) return 60000;
    if (level <= 20) return 140000;
    if (level <= 30) return 400000;
    if (level <= 50) return 700000;
    if (level <= 70) return 1200000;
    if (level <= 90) return 1600000;
    return 2400000;
  };
  let runningTotal = 0;
  return Array.from({ length: 101 }, (_, level) => {
    const coins = stepForLevel(level);
    runningTotal += coins;
    const badge = LEVEL_TIERS.find(item => item.level === level);
    return {
      level,
      stepCoins: coins,
      coins,
      cumulativeCoins: runningTotal,
      totalCoins: runningTotal,
      pkrValue: Math.round(runningTotal / 10),
      value: Math.round(runningTotal / 10),
      badge,
    };
  });
})();

const getLevelTier = (level: number) => {
  if (level === 0) return LEVEL_TIERS[0];
  return LEVEL_TIERS[Math.min(10, Math.ceil(level / 10))];
};

const VIP_FRAMES = Array.from({ length: 16 }, (_, index) => ({
  id: index + 1,
  name: ['Golden Sovereign', 'Crimson Emperor', 'Ice Monarch', 'Emerald Guardian', 'Amethyst Phoenix', 'Silver Valkyrie', 'Rose Empress', 'Cosmic Orbit', 'Azure Dragon', 'Royal Inferno', 'Pearl Duchess', 'Celestial Wings', 'Solar Flame', 'Lunar Eclipse', 'Crystal Legend', 'Mythic Crown'][index],
  unlock: (index + 1) * 6,
  tone: ['gold', 'crimson', 'ice', 'emerald', 'violet', 'silver', 'rose', 'cosmic', 'azure', 'inferno', 'pearl', 'wing', 'solar', 'lunar', 'crystal', 'mythic'][index],
}));

const SUPER_VIP_FRAMES = [
  { id: 1, name: 'Celestial Emperor', tone: 'super-gold' },
  { id: 2, name: 'Frost Sovereign', tone: 'super-ice' },
  { id: 3, name: 'Phoenix Ascendant', tone: 'super-fire' },
  { id: 4, name: 'Azure Dragon Lord', tone: 'super-dragon' },
  { id: 5, name: 'Galactic Infinity', tone: 'super-cosmic' },
  { id: 6, name: 'Lionheart King', tone: 'super-lion' },
  { id: 7, name: 'Heavenly Archangel', tone: 'super-angel' },
  { id: 8, name: 'Shadow Overlord', tone: 'super-shadow' },
];

function LevelBadge({ level, large = false }: { level: number; large?: boolean }) {
  const tier = getLevelTier(level);
  return <span className={'profile-level-badge ' + tier.tone + (large ? ' badge-large' : '') + ' badge-cut-' + (level % 4)} aria-label={'Level ' + level + ' ' + tier.tier + ' badge'}>
    <i className="badge-orbit badge-orbit-one" /><i className="badge-orbit badge-orbit-two" />
    <span className="badge-gem">{tier.symbol}</span><b>{level}</b>
  </span>;
}

function VipFrameArt({ tone, large = false }: { tone: string; large?: boolean }) {
  return <span className={'vip-frame-art ' + tone + (large ? ' vip-frame-large' : '')}>
    <svg viewBox="0 0 120 120" role="img" aria-label="Animated ornamental profile frame">
      <defs>
        <linearGradient id={'frame-metal-' + tone} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--frame-hi)" /><stop offset=".48" stopColor="var(--frame-mid)" /><stop offset="1" stopColor="var(--frame-low)" /></linearGradient>
        <radialGradient id={'frame-core-' + tone}><stop offset="0" stopColor="#fff" stopOpacity=".9" /><stop offset=".25" stopColor="var(--frame-hi)" stopOpacity=".65" /><stop offset="1" stopColor="var(--frame-mid)" stopOpacity="0" /></radialGradient>
        <filter id={'frame-glow-' + tone} x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.8" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      </defs>
      <circle className="frame-aura" cx="60" cy="60" r="42" fill="none" opacity="0" />
      <circle cx="60" cy="60" r="50" fill="none" stroke={'url(#frame-metal-' + tone + ')'} strokeWidth="4.5" filter={'url(#frame-glow-' + tone + ')'} />
      <circle cx="60" cy="60" r="54" fill="none" stroke="var(--frame-hi)" strokeWidth="1.5" strokeDasharray="3 4" className="frame-orbit" />
      <path d="M60 7 L68 19 L82 12 L83 27 L101 29 L91 43 L108 53 L94 63 L104 79 L86 81 L82 101 L67 92 L60 111 L52 92 L37 101 L34 82 L15 79 L26 63 L11 53 L28 43 L18 29 L37 27 L38 12 L52 19 Z" fill="none" stroke={'url(#frame-metal-' + tone + ')'} strokeWidth="3.5" strokeLinejoin="round" filter={'url(#frame-glow-' + tone + ')'} />
      <path d="M60 3 L65 14 L60 20 L55 14 Z M60 100 L66 109 L60 118 L54 109 Z M3 60 L13 55 L19 60 L13 65 Z M101 60 L111 55 L117 60 L111 65 Z" fill="var(--frame-hi)" stroke="#fff" strokeWidth=".8" />
      <path d="M31 22 Q60 2 89 22 M31 98 Q60 118 89 98" fill="none" stroke="var(--frame-hi)" strokeWidth="2" opacity=".9" />
      <circle cx="60" cy="7" r="4" fill="#fff" className="frame-spark" /><circle cx="106" cy="60" r="3" fill="#fff" className="frame-spark delay" /><circle cx="60" cy="113" r="3" fill="#fff" className="frame-spark delay-two" />
    </svg>
  </span>;
}

function StoreShelf({ id, icon, title, subtitle, items, onBuy, notify }: { id?: string; icon: React.ReactNode; title: string; subtitle: string; items: { name: string; price: string; art: string; kind: string }[]; onBuy: (name: string) => void; notify: (m: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="store-shelf" id={id}>
      <div className="store-shelf-head"><div className="store-shelf-title">{icon}<div><h2>{title}</h2><p>{subtitle}</p></div></div><button type="button" onClick={() => { if (items.length > 0) setExpanded(true); else notify('No items available in ' + title + ' right now'); }}>See All <ChevronRight /></button></div>
      <div className={'store-product-grid ' + (items.length === 4 ? 'four-products' : '')}>
        {items.map(item => <button className="store-product-card" key={item.name} onClick={() => onBuy(item.name)}><span className={'product-art ' + item.art}><i className="orbit orbit-one" /><i className="orbit orbit-two" /><span className="product-symbol">{item.kind === 'frame' || item.kind === 'vip' ? '♛' : item.art === 'car' ? '🏎️' : item.art === 'castle' || item.art === 'castlegift' ? '🏰' : item.art === 'dragon' ? '🐉' : item.art === 'love' ? '💖' : item.art === 'lion' ? '🦁' : item.art === 'yacht' ? '🛥️' : '✦'}</span>{item.kind === 'vip' && <b className="vip-ribbon">VIP</b>}</span><b className="product-name">{item.name}</b><span className="product-price"><Coins />{item.price}</span></button>)}
      </div>
      {expanded && (
        <div className="profile-modal-backdrop" onClick={() => setExpanded(false)}>
          <section className="profile-editor-modal" onClick={(e) => e.stopPropagation()}>
            <header>
              <div>
                <span className="eyebrow">PARDAIS STORE</span>
                <h2>{title}</h2>
              </div>
              <button type="button" onClick={() => setExpanded(false)}><X /></button>
            </header>
            <p style={{ margin: '0 0 12px', opacity: 0.78, fontSize: 13 }}>{subtitle} · {items.length} items</p>
            <div className="store-product-grid">
              {items.map(item => (
                <button
                  type="button"
                  className="store-product-card"
                  key={`all-${item.name}`}
                  onClick={() => { setExpanded(false); onBuy(item.name); }}
                >
                  <span className={'product-art ' + item.art}>
                    <span className="product-symbol">{item.kind === 'frame' || item.kind === 'vip' ? '♛' : item.art === 'car' ? '🏎️' : item.art === 'castle' || item.art === 'castlegift' ? '🏰' : item.art === 'dragon' ? '🐉' : item.art === 'love' ? '💖' : item.art === 'lion' ? '🦁' : item.art === 'yacht' ? '🛥️' : '✦'}</span>
                    {item.kind === 'vip' && <b className="vip-ribbon">VIP</b>}
                  </span>
                  <b className="product-name">{item.name}</b>
                  <span className="product-price"><Coins />{item.price}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </section>
  );
}

function AchievementVault({
  onClose,
  notify,
  level,
  vipLabel,
  spentCoins,
}: {
  onClose: () => void;
  notify: (m: string) => void;
  level: number;
  vipLabel: string;
  spentCoins: number;
}) {
  const [filter, setFilter] = useState('All');
  const unlockedBadges = LEVEL_TIERS.filter((t) => t.level > 0 && level >= t.level).map((t) => ({
    n: `${t.tier} Level ${t.level}`,
    t: 'Badge',
    i: t.symbol,
    d: `Unlocked at Level ${t.level}`,
  }));
  const unlockedFrames = VIP_FRAMES.filter((f) => level >= f.unlock).map((f) => ({
    n: f.name,
    t: 'Frame',
    i: '👑',
    d: `VIP ${f.id} · Level ${f.unlock} unlock`,
  }));
  const unlockedEntries =
    level >= 20
      ? [{ n: 'Royal Arrival', t: 'Entry', i: '✨', d: 'Unlocked at Level 20+' }]
      : [];
  const items = [...unlockedBadges, ...unlockedFrames, ...unlockedEntries];
  const [equippedBadge, setEquippedBadge] = useState(unlockedBadges[unlockedBadges.length - 1]?.n || 'None');
  const [equippedFrame, setEquippedFrame] = useState(unlockedFrames[unlockedFrames.length - 1]?.n || 'None');
  const [equippedEntry, setEquippedEntry] = useState(unlockedEntries[0]?.n || 'None');
  const list = filter === 'All' ? items : items.filter((x) => x.t === filter);
  const apply = (x: (typeof items)[number]) => {
    if (x.t === 'Badge') setEquippedBadge(x.n);
    if (x.t === 'Frame') setEquippedFrame(x.n);
    if (x.t === 'Entry') setEquippedEntry(x.n);
    notify(`${x.n} equipped`);
  };
  return (
    <div className="profile-modal-backdrop" onClick={onClose}>
      <section className="profile-editor-modal achievement-vault" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <span className="eyebrow">YOUR PERSONAL COLLECTION</span>
            <h2><Trophy /> Top Achievements</h2>
          </div>
          <button onClick={onClose}><X /></button>
        </header>
        <div className="vault-hero">
          <div className="vault-logo"><PardaisPMark /></div>
          <span className="eyebrow">ACHIEVEMENT VAULT</span>
          <h3>Level {level} · {vipLabel || 'Member'}</h3>
          <p>Qualifying gift spend: {spentCoins.toLocaleString()} Coins. Level up from 0 to 100 in Live &amp; Party rooms to unlock badges, VIP frames, and entry effects.</p>
          <div className="vault-counts">
            <span><b>{unlockedBadges.length}</b>Badges</span>
            <span><b>{unlockedFrames.length}</b>Frames</span>
            <span><b>{unlockedEntries.length}</b>Entries</span>
          </div>
        </div>
        <div className="vault-loadout">
          <b>MY ACTIVE PROFILE LOOK</b>
          <span>🏅 {equippedBadge}</span>
          <span>👑 {equippedFrame}</span>
          <span>✨ {equippedEntry}</span>
        </div>
        <div className="vault-filters">
          {['All', 'Badge', 'Frame', 'Entry'].map((x) => (
            <button className={filter === x ? 'active' : ''} key={x} onClick={() => setFilter(x)}>
              {x === 'All' ? 'All Items' : x === 'Frame' ? 'VIP Frames' : x + 's'}
            </button>
          ))}
        </div>
        {list.length > 0 ? (
          <div className="vault-grid">
            {list.map((x) => (
              <article key={`${x.t}-${x.n}`}>
                <div className="vault-art">{x.i}</div>
                <small>{x.t} · UNLOCKED</small>
                <b>{x.n}</b>
                <span>{x.d}</span>
                <button onClick={() => apply(x)}>
                  {(x.t === 'Badge' && equippedBadge === x.n) ||
                  (x.t === 'Frame' && equippedFrame === x.n) ||
                  (x.t === 'Entry' && equippedEntry === x.n)
                    ? 'Equipped'
                    : 'Apply to Profile'}
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="video-empty-card">
            <Trophy />
            <b>No unlocked achievements yet</b>
            <small>Start at Level 0 and send gifts in Live Streams or Party Rooms to unlock your first VIP Frame (Level 6) and Bronze Badge (Level 10).</small>
          </div>
        )}
      </section>
    </div>
  );
}

function AgencyCenter({ onClose, notify }: { onClose: () => void; notify?: (msg: string) => void }) {
  const [tab, setTab] = useState<'Coin Seller' | 'Host Agency' | 'Apply'>('Coin Seller');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [releaseNote, setReleaseNote] = useState('');
  const [applyForm, setApplyForm] = useState({
    category: 'coin_agency' as 'coin_agency' | 'host_agency',
    agencyName: '',
    whatsapp: '',
    country: 'PK',
    experienceNote: '',
  });
  const [data, setData] = useState<{
    myAgency: any;
    myHostAgency: any;
    agencyReleaseRequested: boolean;
    agencyCoinBalance: number;
    hostEarningsDiamonds: number;
    rosterHosts: any[];
    transfers: any[];
    myRequests: any[];
    officialAgencies: any[];
  }>({
    myAgency: null,
    myHostAgency: null,
    agencyReleaseRequested: false,
    agencyCoinBalance: 0,
    hostEarningsDiamonds: 0,
    rosterHosts: [],
    transfers: [],
    myRequests: [],
    officialAgencies: [],
  });

  const loadAgency = useCallback(async () => {
    setLoading(true);
    try {
      if (!auth.currentUser) {
        const pub = await api.get('/api/app/public-config');
        setData((prev) => ({
          ...prev,
          officialAgencies: Array.isArray(pub.data?.agencies) ? pub.data.agencies : [],
        }));
        return;
      }
      const firebaseToken = await auth.currentUser.getIdToken();
      const res = await api.post('/api/agency/me', { firebaseToken });
      setData({
        myAgency: res.data?.myAgency || null,
        myHostAgency: res.data?.myHostAgency || null,
        agencyReleaseRequested: Boolean(res.data?.agencyReleaseRequested),
        agencyCoinBalance: Number(res.data?.agencyCoinBalance || 0),
        hostEarningsDiamonds: Number(res.data?.hostEarningsDiamonds || 0),
        rosterHosts: Array.isArray(res.data?.rosterHosts) ? res.data.rosterHosts : [],
        transfers: Array.isArray(res.data?.transfers) ? res.data.transfers : [],
        myRequests: Array.isArray(res.data?.myRequests) ? res.data.myRequests : [],
        officialAgencies: Array.isArray(res.data?.officialAgencies) ? res.data.officialAgencies : [],
      });
    } catch {
      // Keep empty defaults cleanly if offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAgency();
    const onPullRefresh = () => {
      void loadAgency();
    };
    window.addEventListener('pardais:pull-refresh', onPullRefresh);
    return () => window.removeEventListener('pardais:pull-refresh', onPullRefresh);
  }, [loadAgency]);

  const submitAgencyRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) {
      notify?.('Please sign in to apply for an agency.');
      return;
    }
    if (!applyForm.agencyName.trim()) {
      notify?.('Enter your agency name.');
      return;
    }
    setSubmitting(true);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      await api.post('/api/agencies/apply', {
        firebaseToken,
        category: applyForm.category,
        agencyName: applyForm.agencyName.trim(),
        whatsapp: applyForm.whatsapp.trim(),
        country: applyForm.country,
        experienceNote: applyForm.experienceNote.trim(),
      });
      notify?.('Agency request submitted to Super Admin for review!');
      setApplyForm((prev) => ({ ...prev, agencyName: '', experienceNote: '' }));
      await loadAgency();
    } catch (err: any) {
      notify?.(err?.response?.data?.error || err?.message || 'Could not submit request.');
    } finally {
      setSubmitting(false);
    }
  };

  const submitHostRelease = async () => {
    if (!auth.currentUser) {
      notify?.('Please sign in first.');
      return;
    }
    setSubmitting(true);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      await api.post('/api/agencies/host-release-request', {
        firebaseToken,
        reason: releaseNote.trim() || 'Host requested agency release via Super Admin',
      });
      notify?.('Release request sent to Super Admin!');
      setReleaseNote('');
      await loadAgency();
    } catch (err: any) {
      notify?.(err?.response?.data?.error || err?.message || 'Could not submit release request.');
    } finally {
      setSubmitting(false);
    }
  };

  const coinAgencies = data.officialAgencies.filter(
    (a) => a.category === 'coin_agency' || a.category === 'coin' || (!a.category && !/host/i.test(String(a.type || ''))),
  );
  const hostAgencies = data.officialAgencies.filter(
    (a) => a.category === 'host_agency' || a.category === 'host' || /host/i.test(String(a.type || '')),
  );

  return (
    <div className="profile-modal-backdrop" onClick={onClose}>
      <section className="profile-editor-modal agency-center-modal" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <span className="eyebrow">PARDAIS PARTY BUSINESS</span>
            <h2><Building2 /> Agency Center</h2>
          </div>
          <button type="button" onClick={onClose}><X /></button>
        </header>
        <div className="agency-tabs">
          {(['Coin Seller', 'Host Agency', 'Apply'] as const).map((x) => (
            <button type="button" className={tab === x ? 'active' : ''} onClick={() => setTab(x)} key={x}>
              {x === 'Coin Seller' ? <Coins /> : x === 'Host Agency' ? <Crown /> : <Plus />}
              {x === 'Apply' ? 'Request Agency' : x}
            </button>
          ))}
        </div>
        {loading ? (
          <div className="agency-content">
            <div className="agency-box"><p>Loading live agency data…</p></div>
          </div>
        ) : tab === 'Coin Seller' ? (
          <div className="agency-content">
            <div className="agency-balance">
              <small>AGENCY COIN BALANCE</small>
              <b><Coins /> {data.agencyCoinBalance.toLocaleString()}</b>
              {data.myAgency && (
                <small style={{ display: 'block', marginTop: 4, opacity: 0.85 }}>
                  LV.{data.myAgency.level || 1} · {Number(data.myAgency.commissionPercent || 0)}% Commission
                  {data.myAgency.frozen ? ' · FROZEN' : ''}
                  {data.myAgency.coinsSuspended ? ' · COINS SUSPENDED' : ''}
                </small>
              )}
            </div>
            <div className="agency-box">
              <h3><ShieldCheck /> {data.myAgency ? `${data.myAgency.name} (${data.myAgency.code || data.myAgency.id})` : 'Official Coin Seller Account'}</h3>
              <p>
                {data.myAgency
                  ? `Status: ${data.myAgency.status}${data.myAgency.coinsSuspended ? ' (Coins Suspended by Admin)' : ''}${data.myAgency.frozen ? ' (Agency Frozen by Admin)' : ''}.`
                  : 'You do not have an active Coin Agency yet. Submit a Request for Agency and Super Admin can approve your agency directly.'}
              </p>
              {!data.myAgency && (
                <button
                  type="button"
                  className="profile-save-btn"
                  style={{ marginTop: 10 }}
                  onClick={() => {
                    setApplyForm((f) => ({ ...f, category: 'coin_agency' }));
                    setTab('Apply');
                  }}
                >
                  Request Coin Agency
                </button>
              )}
            </div>
            <div className="agency-box">
              <h3><Building2 /> Verified Coin Agencies ({coinAgencies.length})</h3>
              {coinAgencies.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                  {coinAgencies.slice(0, 12).map((ag: any) => (
                    <div key={ag.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, paddingBottom: 6, borderBottom: '1px solid rgba(148,163,184,0.16)' }}>
                      <div>
                        <b>{ag.name}</b>
                        <small style={{ display: 'block', opacity: 0.72 }}>
                          ID: {ag.code || ag.id} · LV.{ag.level || 1} · {ag.status}
                        </small>
                      </div>
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#10b981' }}>OFFICIAL</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p>No active coin agencies listed yet.</p>
              )}
            </div>
            <div className="agency-box">
              <h3><Clock /> Agency Transaction History</h3>
              {data.transfers.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                  {data.transfers.slice(0, 12).map((t: any) => (
                    <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, gap: 8 }}>
                      <span>{t.note || String(t.type || '').replace(/_/g, ' ')}</span>
                      <b>{Number(t.amount || 0).toLocaleString()} {t.currency || 'Coins'}</b>
                    </div>
                  ))}
                </div>
              ) : (
                <p>No agency coin transactions yet.</p>
              )}
            </div>
          </div>
        ) : tab === 'Host Agency' ? (
          <div className="agency-content">
            <div className="agency-balance host">
              <small>HOST AGENCY ROSTER · EARNINGS</small>
              <b><Users /> {data.rosterHosts.length} Hosts · {data.hostEarningsDiamonds.toLocaleString()} 💎</b>
              {(data.myAgency?.category === 'host_agency' || data.myAgency?.category === 'host') && (
                <small style={{ display: 'block', marginTop: 4, opacity: 0.85 }}>
                  Target: {Number(data.myAgency.monthlyTargetDiamonds || 0).toLocaleString()} 💎 · {Number(data.myAgency.monthlyTargetHours || 0)}h · Comm: {Number(data.myAgency.commissionPercent || 0)}%
                </small>
              )}
            </div>

            {data.myHostAgency && (
              <div className="agency-box">
                <h3><ShieldCheck /> My Current Host Agency: {data.myHostAgency.name}</h3>
                <p>
                  Agency ID: <b>{data.myHostAgency.code || data.myHostAgency.id}</b> · LV.{data.myHostAgency.level || 1}
                </p>
                {data.agencyReleaseRequested ? (
                  <p style={{ color: '#fbbf24', fontWeight: 700, marginTop: 6 }}>
                    Release request submitted — Super Admin has been notified to review and release your account.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                    <input
                      value={releaseNote}
                      onChange={(e) => setReleaseNote(e.target.value)}
                      placeholder="Reason for leaving agency (optional)"
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: 10,
                        border: '1px solid rgba(148,163,184,0.28)',
                        background: 'rgba(15,23,42,0.45)',
                        color: 'inherit',
                        fontSize: 13,
                      }}
                    />
                    <button
                      type="button"
                      className="profile-save-btn"
                      disabled={submitting}
                      style={{ background: 'linear-gradient(135deg, #ef4444, #b91c1c)' }}
                      onClick={() => void submitHostRelease()}
                    >
                      {submitting ? 'Submitting…' : 'Request Release from Agency (Super Admin)'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="agency-box">
              <h3><Users /> Linked Hosts ({data.rosterHosts.length})</h3>
              {data.rosterHosts.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                  {data.rosterHosts.map((h: any) => (
                    <div key={h.uid} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, paddingBottom: 6, borderBottom: '1px solid rgba(148,163,184,0.16)' }}>
                      <span>
                        <b>{h.name}</b>{' '}
                        <small style={{ opacity: 0.75 }}>
                          Lv.{h.level} · {h.publicId} · {Number(h.liveHours || 0)}h live
                        </small>
                      </span>
                      <b>{Number(h.earningDiamonds || 0).toLocaleString()} 💎</b>
                    </div>
                  ))}
                </div>
              ) : (
                <p>No hosts linked to your agency yet.</p>
              )}
            </div>
            <div className="agency-box">
              <h3><Crown /> Official Host Agencies ({hostAgencies.length})</h3>
              {hostAgencies.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                  {hostAgencies.slice(0, 12).map((ag: any) => (
                    <div key={`host-${ag.id}`} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                      <span><b>{ag.name}</b> <small style={{ opacity: 0.7 }}>LV.{ag.level || 1}</small></span>
                      <small style={{ opacity: 0.75 }}>{ag.code || ag.id}</small>
                    </div>
                  ))}
                </div>
              ) : (
                <p>No active host agencies listed yet. Apply in Request Agency tab.</p>
              )}
            </div>
          </div>
        ) : (
          <div className="agency-content">
            <form className="agency-box" onSubmit={(e) => void submitAgencyRequest(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3><Plus /> Request for Agency</h3>
              <p style={{ margin: 0, fontSize: 12.5, opacity: 0.85 }}>
                Apply for an official Coin Agency or Host Agency. Your request goes directly to Super Admin Agency Center for approval.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setApplyForm((f) => ({ ...f, category: 'coin_agency' }))}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: applyForm.category === 'coin_agency' ? '1.5px solid #f59e0b' : '1px solid rgba(148,163,184,0.28)',
                    background: applyForm.category === 'coin_agency' ? 'rgba(245,158,11,0.18)' : 'transparent',
                    color: 'inherit',
                    fontWeight: 700,
                    fontSize: 13,
                  }}
                >
                  🪙 Coin Agency
                </button>
                <button
                  type="button"
                  onClick={() => setApplyForm((f) => ({ ...f, category: 'host_agency' }))}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: applyForm.category === 'host_agency' ? '1.5px solid #a855f7' : '1px solid rgba(148,163,184,0.28)',
                    background: applyForm.category === 'host_agency' ? 'rgba(168,85,247,0.18)' : 'transparent',
                    color: 'inherit',
                    fontWeight: 700,
                    fontSize: 13,
                  }}
                >
                  👑 Host Agency
                </button>
              </div>
              <input
                value={applyForm.agencyName}
                onChange={(e) => setApplyForm((f) => ({ ...f, agencyName: e.target.value }))}
                placeholder="Desired Agency Name *"
                required
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(148,163,184,0.28)',
                  background: 'rgba(15,23,42,0.45)',
                  color: 'inherit',
                  fontSize: 13.5,
                }}
              />
              <input
                value={applyForm.whatsapp}
                onChange={(e) => setApplyForm((f) => ({ ...f, whatsapp: e.target.value }))}
                placeholder="WhatsApp / Contact Number (+92...)"
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(148,163,184,0.28)',
                  background: 'rgba(15,23,42,0.45)',
                  color: 'inherit',
                  fontSize: 13.5,
                }}
              />
              <select
                value={applyForm.country}
                onChange={(e) => setApplyForm((f) => ({ ...f, country: e.target.value }))}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(148,163,184,0.28)',
                  background: 'rgba(15,23,42,0.85)',
                  color: 'inherit',
                  fontSize: 13.5,
                }}
              >
                {COUNTRY_OPTIONS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
              <textarea
                rows={3}
                value={applyForm.experienceNote}
                onChange={(e) => setApplyForm((f) => ({ ...f, experienceNote: e.target.value }))}
                placeholder="Experience, expected host count, or message to Super Admin (optional)"
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(148,163,184,0.28)',
                  background: 'rgba(15,23,42,0.45)',
                  color: 'inherit',
                  fontSize: 13,
                  resize: 'vertical',
                }}
              />
              <button type="submit" className="profile-save-btn" disabled={submitting}>
                {submitting ? 'Submitting Request…' : 'Submit Agency Request'}
              </button>
            </form>

            <div className="agency-box">
              <h3><Clock /> My Submitted Requests ({data.myRequests.length})</h3>
              {data.myRequests.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                  {data.myRequests.map((r: any) => (
                    <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, paddingBottom: 6, borderBottom: '1px solid rgba(148,163,184,0.16)' }}>
                      <div>
                        <b>
                          {r.requestType === 'host_release'
                            ? `Host Release (${r.agencyName || 'Agency'})`
                            : `${r.agencyName} (${r.category === 'host_agency' || r.category === 'host' ? 'Host' : 'Coin'} Agency)`}
                        </b>
                        {(r.reviewNote || r.adminNote) && <small style={{ display: 'block', opacity: 0.78 }}>Admin: {r.reviewNote || r.adminNote}</small>}
                      </div>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          color:
                            r.status === 'approved'
                              ? '#10b981'
                              : r.status === 'rejected'
                                ? '#f87171'
                                : '#fbbf24',
                        }}
                      >
                        {String(r.status || 'pending').toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p>No requests submitted yet.</p>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function HomeStories({ notify, onJoinLive }: { notify:(message:string)=>void; onJoinLive:(live:any)=>void }) {
  const [feed,setFeed]=useState<any[]>([]);
  const [lives,setLives]=useState<any[]>([]);
  const [ownUid,setOwnUid]=useState('');
  const [createOpen,setCreateOpen]=useState(false);
  const [storyText,setStoryText]=useState('');
  const [storyFile,setStoryFile]=useState<File|null>(null);
  const [uploading,setUploading]=useState(false);
  const [viewing,setViewing]=useState<any>(null);
  const [deletingStory, setDeletingStory] = useState(false);
  const inFlightRef = useRef(false);
  const load=useCallback(async()=>{
    if(!auth.currentUser || inFlightRef.current || document.hidden)return;
    inFlightRef.current = true;
    try{
      const firebaseToken=await auth.currentUser.getIdToken();
      const r=await api.post('/api/stories/feed',{firebaseToken});
      const nextStories = Array.isArray(r.data?.stories)?r.data.stories:[];
      const nextLives = Array.isArray(r.data?.lives)?r.data.lives:[];
      setFeed(prev => sameSerialized(prev, nextStories) ? prev : nextStories);
      setLives(prev => sameSerialized(prev, nextLives) ? prev : nextLives);
      const uid = auth.currentUser?.uid || '';
      setOwnUid(prev => prev === uid ? prev : uid);
    }catch(e){console.warn('Stories feed unavailable',e);}
    finally{inFlightRef.current = false;}
  },[]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 30000);
    const onPullRefresh = () => {
      void load();
    };
    window.addEventListener('pardais:pull-refresh', onPullRefresh);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('pardais:pull-refresh', onPullRefresh);
    };
  }, [load]);
  const mine=feed.filter(s=>s.ownerUid===ownUid);
  const grouped=Array.from(new Map(feed.map(s=>[s.ownerUid,s])).values()).filter(s=>s.ownerUid!==ownUid);
  const openStoryViewer = (story: any) => {
    setViewing(story);
    if (story?.id && story.ownerUid !== ownUid && auth.currentUser) {
      void auth.currentUser
        .getIdToken()
        .then((firebaseToken) => api.post('/api/stories/view', { firebaseToken, storyId: story.id }))
        .catch(() => undefined);
    }
  };
  const deleteActiveStory = async (storyId: string) => {
    if (!auth.currentUser || !storyId) return;
    setDeletingStory(true);
    try {
      const firebaseToken = await auth.currentUser.getIdToken();
      await api.post('/api/stories/delete', { firebaseToken, storyId });
      setViewing(null);
      await load();
      notify('Story deleted.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not delete story.');
    } finally {
      setDeletingStory(false);
    }
  };
  const publish=async()=>{if(!auth.currentUser)return notify('Please sign in to post a story');if(!storyFile&&!storyText.trim())return notify('Add a photo, video, audio or message');setUploading(true);try{const firebaseToken=await auth.currentUser.getIdToken();let key='';let type='text';if(storyFile){if(storyFile.size>35*1024*1024)throw new Error('Story media must be 35 MB or smaller');type=storyFile.type.startsWith('image/')?'image':storyFile.type.startsWith('video/')?'video':'audio';const signed=await api.post('/api/stories/upload-url',{firebaseToken,contentType:storyFile.type,size:storyFile.size});key=signed.data.key;const put=await fetch(signed.data.uploadUrl,{method:'PUT',headers:{'Content-Type':storyFile.type},body:storyFile});if(!put.ok)throw new Error('Story media upload failed ('+put.status+')');}await api.post('/api/stories/create',{firebaseToken,key,text:storyText,type});setStoryText('');setStoryFile(null);setCreateOpen(false);await load();notify('Your story is live for 24 hours');}catch(e){notify(e instanceof Error?e.message:'Could not publish story');}finally{setUploading(false);}};
  const liveFor=(uid:string)=>lives.find(l=>l.ownerUid===uid);
  return <section className='alpha-friends'><div className='alpha-friends-head'><h2>FRIENDS <em>STORIES</em></h2><span>{lives.length} Live · {feed.length} Stories</span></div><div className='alpha-story-tray'><button className='alpha-story' onClick={()=>mine.length ? openStoryViewer(mine[0]) : setCreateOpen(true)}><span className={mine.length ? 'story-live-ring' : ''}><img src='/resources/pardais-party-app-icon.png' alt=''/><i>+</i></span><b>You</b><small>{mine.length?`View (${mine.length})`:'Add story'}</small></button>{grouped.map(s=>{const live=liveFor(s.ownerUid);return <button className='alpha-story' key={s.ownerUid} onClick={()=>live?onJoinLive(live):openStoryViewer(s)}><span className={live?'story-live-ring':''}>{s.ownerPhoto?<img src={s.ownerPhoto} alt=''/>:<b>{(s.ownerName||'P')[0]}</b>}{live&&<i className='story-live-dot'>●</i>}</span><b>{s.ownerName}</b><small>{live?'LIVE NOW':'View story'}</small></button>;})}</div>
  {createOpen&&<div className='profile-modal-backdrop' onClick={()=>setCreateOpen(false)}><section className='profile-editor-modal story-create-modal' onClick={e=>e.stopPropagation()}><header><div><span className='eyebrow'>24-HOUR STORY</span><h2>Create Story</h2></div><button type='button' onClick={()=>setCreateOpen(false)}><X/></button></header><label className='story-media-picker'>Add photo, video or audio<input type='file' accept='image/*,video/*,audio/*' onChange={e=>setStoryFile(e.target.files?.[0]||null)}/></label>{storyFile&&<small>{storyFile.name} · {(storyFile.size/1048576).toFixed(1)} MB</small>}<textarea value={storyText} onChange={e=>setStoryText(e.target.value)} maxLength={500} placeholder='Write a message for your story…'/><button type='button' className='profile-save-btn' disabled={uploading} onClick={()=>void publish()}>{uploading?'Uploading…':'Share Story · 24 hours'}</button></section></div>}
  {viewing&&<div className='profile-modal-backdrop story-view-backdrop' onClick={()=>setViewing(null)}><section className='profile-editor-modal story-view-card' onClick={e=>e.stopPropagation()}><header><b>{viewing.ownerName} · Story</b><button type='button' onClick={()=>setViewing(null)}><X/></button></header>{viewing.type==='image'&&viewing.mediaUrl&&<img src={viewing.mediaUrl} alt='Story'/>}{viewing.type==='video'&&viewing.mediaUrl&&<video src={viewing.mediaUrl} controls autoPlay playsInline/>}{viewing.type==='audio'&&viewing.mediaUrl&&<audio src={viewing.mediaUrl} controls autoPlay/>}<p>{viewing.text}</p><small>👁 {Number(viewing.viewsCount || 0)} views · Expires {viewing.expiresAt?new Date(viewing.expiresAt).toLocaleString(): 'in 24 hours'}</small>{viewing.ownerUid===ownUid && (<div style={{display:'flex',flexDirection:'column',gap:8,marginTop:10}}>{Array.isArray(viewing.viewers) && viewing.viewers.length > 0 && (<div style={{fontSize:12,opacity:0.85}}><b>Viewed by:</b> {viewing.viewers.slice(0,8).map((v:any)=>v.name).join(', ')}</div>)}<div style={{display:'flex',gap:8}}><button type='button' className='profile-save-btn' onClick={()=>{setViewing(null);setCreateOpen(true);}}>+ Add Story</button><button type='button' className='profile-save-btn danger' disabled={deletingStory} onClick={()=>void deleteActiveStory(viewing.id)}>{deletingStory?'Deleting…':'Delete Story'}</button></div></div>)}</section></div>}
  </section>;
}

function PardaisPMark({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 600 600" role="img" aria-label="Pardais Party merged P emblem">
      <defs>
        <linearGradient id="pp-red" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffb0a0" />
          <stop offset="0.24" stopColor="#ff344d" />
          <stop offset="0.62" stopColor="#d9002d" />
          <stop offset="1" stopColor="#650018" />
        </linearGradient>
        <linearGradient id="pp-gold" x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#fff2b0" />
          <stop offset="0.42" stopColor="#f5b544" />
          <stop offset="1" stopColor="#9b4c13" />
        </linearGradient>
        <linearGradient id="pp-ribbon" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffb0a0" />
          <stop offset="0.45" stopColor="#ff1747" />
          <stop offset="1" stopColor="#9d001e" />
        </linearGradient>
        <filter id="pp-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="12" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <ellipse cx="300" cy="322" rx="230" ry="205" fill="#ed123b" opacity=".13" filter="url(#pp-glow)" />
      <path d="M155 104 L190 35 L235 83 L300 12 L365 83 L410 35 L445 104 L420 143 L180 143 Z" fill="url(#pp-gold)" stroke="#ffe4a0" strokeWidth="8" strokeLinejoin="round" />
      <path d="M190 99 L235 83 L300 12 L365 83 L410 99" fill="none" stroke="#fff4c9" strokeWidth="7" strokeLinecap="round" />
      <circle cx="190" cy="105" r="13" fill="#e51c36" stroke="#ffe6a4" strokeWidth="6" />
      <circle cx="300" cy="35" r="16" fill="#ed1c3c" stroke="#fff0bc" strokeWidth="7" />
      <circle cx="410" cy="105" r="13" fill="#e51c36" stroke="#ffe6a4" strokeWidth="6" />
      <path d="M116 535 L220 150 Q235 111 282 111 H393 Q510 111 510 230 Q510 349 391 349 H305 L276 535 H116 Z" fill="#3d0011" stroke="#8e001e" strokeWidth="18" strokeLinejoin="round" />
      <path d="M105 526 L207 158 Q220 128 261 128 H385 Q486 128 486 230 Q486 330 384 330 H286 L256 526 H105 Z" fill="url(#pp-red)" stroke="#ff9b83" strokeWidth="9" strokeLinejoin="round" />
      <path d="M298 178 H378 Q428 178 428 230 Q428 281 378 281 H281 Z" fill="#39000f" stroke="#ff9b83" strokeWidth="7" />
      <path d="M323 202 L382 230 L323 258 Z" fill="url(#pp-gold)" stroke="#fff0b2" strokeWidth="5" strokeLinejoin="round" />
      <path d="M52 345 C145 180 344 105 520 184 C598 219 583 330 492 397 C390 472 253 466 135 540 C252 497 420 515 528 426 C644 330 588 156 465 119 C300 69 104 169 52 345 Z" fill="url(#pp-ribbon)" stroke="#ffb45e" strokeWidth="7" strokeLinejoin="round" filter="url(#pp-glow)" />
      <path d="M62 344 C165 203 341 148 484 199" fill="none" stroke="#ffe0a0" strokeWidth="7" strokeLinecap="round" opacity=".9" />
      <path d="M147 538 C274 478 415 476 519 404" fill="none" stroke="#ffb0a0" strokeWidth="6" strokeLinecap="round" opacity=".85" />
    </svg>
  );
}


function App() {
  const [active, setActive] = useState<Tab>('Home');
  const [roomFilter, setRoomFilter] = useState('Trending');
  const [showCreateParty, setShowCreateParty] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [leaderPeriod, setLeaderPeriod] = useState('Overall');
  const [leaderCategory, setLeaderCategory] = useState('Top Hosts');
  const [partyPrivacy, setPartyPrivacy] = useState('Public');
  const [partyRoomStyle, setPartyRoomStyle] = useState('8 Seats');
  const [partyRoomName, setPartyRoomName] = useState('');
  const [partyRoomDescription, setPartyRoomDescription] = useState('');
  const [activePartyId, setActivePartyId] = useState('');
  const [partyCover, setPartyCover] = useState('');
  const [activePartyTitle, setActivePartyTitle] = useState('Royal Voice Lounge');
  const [activePartyLayout, setActivePartyLayout] = useState(8);
  const [activePartyIsHost, setActivePartyIsHost] = useState(false);
  const [activePartyCover, setActivePartyCover] = useState('');
  const [activePartyHost, setActivePartyHost] = useState<{ uid?: string; name?: string; photoURL?: string; level?: number; vipLabel?: string }>({});
  const [goLiveOpen, setGoLiveOpen] = useState(false);
  const [soloLiveTitle, setSoloLiveTitle] = useState('');
  const [liveExperience, setLiveExperience] = useState<'solo' | 'party' | 'viewer' | null>(null);
  const [liveMinimized, setLiveMinimized] = useState(false);
  const isLiveFullscreen = Boolean(liveExperience && !liveMinimized);
  const [viewerHost, setViewerHost] = useState<any>({id:'',name:'Pardais Member',title:'Pardais Party Live',level:0,vip:'',dp:'P'});
  const [profileVideoTab, setProfileVideoTab] = useState<'Public' | 'Private' | 'Liked' | 'Saved'>('Public');
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [settingsSection,setSettingsSection]=useState('');
  const [savedGoogleAccounts,setSavedGoogleAccounts]=useState<string[]>(()=>{try{return JSON.parse(localStorage.getItem('pardaisPartyGoogleAccounts')||'[]').slice(0,5);}catch{return [];}});
  const [accountSwitchBusy,setAccountSwitchBusy]=useState(false);
  const [deleteAccountOpen,setDeleteAccountOpen]=useState(false);
  const [deleteAccountBusy,setDeleteAccountBusy]=useState(false);
  const [deleteAccountConfirm,setDeleteAccountConfirm]=useState('');
  const { lightTheme, setLightTheme } = useTheme();
  const [notificationOpen,setNotificationOpen]=useState(false);
  const [notificationTab,setNotificationTab]=useState<'Activity' | 'Preferences'>('Activity');
  const [notificationPrefs,setNotificationPrefs]=useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFS);
  const [livePushBanner,setLivePushBanner]=useState<any | null>(null);
  const [chatUnreadCount,setChatUnreadCount]=useState(0);
  const [searchOpen,setSearchOpen]=useState(false);
  const [directoryRefreshSignal,setDirectoryRefreshSignal]=useState(0);
  const [chatInitialTarget,setChatInitialTarget]=useState<ChatPerson | null>(null);
  const [selectedPublicUser,setSelectedPublicUser]=useState<any>(null);
  const [notifications,setNotifications]=useState<any[]>([]);
  const [levelBadgesOpen, setLevelBadgesOpen] = useState(false);
  const [selectedLevel, setSelectedLevel] = useState(0);
  const [selectedVipFrame, setSelectedVipFrame] = useState(1);
  const [vipGalleryOpen, setVipGalleryOpen] = useState(false);
  const [profileCover, setProfileCover] = useState('');
  const [profilePhoto, setProfilePhoto] = useState('');
  const [profileName, setProfileName] = useState('Pardais Member');
  const [savedProfileName, setSavedProfileName] = useState('Pardais Member');
  const [profileUsername, setProfileUsername] = useState('pardaismember');
  const [savedProfileUsername, setSavedProfileUsername] = useState('pardaismember');
  const [profileEmail, setProfileEmail] = useState('');
  const [profileDob, setProfileDob] = useState('');
  const [profileBio, setProfileBio] = useState('');
  const [profileCountryCode, setProfileCountryCode] = useState<string>(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      return inferCountryFromTimezoneAndLocale(tz, navigator.language || '');
    } catch {
      return '';
    }
  });
  const [registeredCountryCode, setRegisteredCountryCode] = useState<string>('');
  const [loginCountryCode, setLoginCountryCode] = useState<string>('');
  const [profileCountryAuto, setProfileCountryAuto] = useState<boolean>(true);
  const [appLanguage, setAppLanguage] = useState<string>(() => {
    try {
      return normalizeLanguageCode(localStorage.getItem('pp_app_language') || 'en');
    } catch {
      return 'en';
    }
  });
  const [localeSaveBusy, setLocaleSaveBusy] = useState(false);
  const ui = getUiStrings(appLanguage);
  const [profileStats, setProfileStats] = useState({ followingCount: 0, followersCount: 0, friendsCount: 0, likesCount: 0 });
  const pwaInstall = usePWAInstall();
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [coupleOpen, setCoupleOpen] = useState(false);
  const [friendSearch, setFriendSearch] = useState('');
  const [coupleLoading, setCoupleLoading] = useState(false);
  const [coupleBusy, setCoupleBusy] = useState(false);
  const [couplePartner, setCouplePartner] = useState<any>(null);
  const [coupleMutualFriends, setCoupleMutualFriends] = useState<any[]>([]);
  const [coupleIncoming, setCoupleIncoming] = useState<any[]>([]);
  const [coupleOutgoing, setCoupleOutgoing] = useState<any[]>([]);
  const [otpStage, setOtpStage] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileOtpBusy, setProfileOtpBusy] = useState(false);
  const [profileOtpHint, setProfileOtpHint] = useState('');
  const [nameChangedAt, setNameChangedAt] = useState(0);
  const [usernameChangedAt, setUsernameChangedAt] = useState(0);
  const [shareProfileOpen,setShareProfileOpen]=useState(false);
  const [globalRankingOpen,setGlobalRankingOpen]=useState(false);
  const [globalRankType,setGlobalRankType]=useState('Top Gifters');
  const [globalRankPeriod,setGlobalRankPeriod]=useState('Daily');
  const [achievementVaultOpen,setAchievementVaultOpen]=useState(false);
  const [agencyCenterOpen,setAgencyCenterOpen]=useState(false);
  const [checkinModalOpen, setCheckinModalOpen] = useState(false);
  const [agenciesModalOpen, setAgenciesModalOpen] = useState(false);
  const [shareEarnOpen, setShareEarnOpen] = useState(false);
  const [pkBoostersOpen, setPkBoostersOpen] = useState(false);
  const [pkProfileData, setPkProfileData] = useState<{
    hostWinBoosters: number;
    gifterMilestoneBoosters: number;
    history: any[];
    stats: { currentStreak: number; highestStreak: number; totalWins: number; totalLosses: number; totalDraws: number; totalMatches: number };
    matchHistory: any[];
  }>({
    hostWinBoosters: 0,
    gifterMilestoneBoosters: 0,
    history: [],
    stats: { currentStreak: 0, highestStreak: 0, totalWins: 0, totalLosses: 0, totalDraws: 0, totalMatches: 0 },
    matchHistory: [],
  });
  const [homeAgencyQuery, setHomeAgencyQuery] = useState('');
  const [pendingReferralCode, setPendingReferralCode] = useState<string>(() => {
    try {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const fromUrl = String(params.get('ref') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (fromUrl.length >= 4 && fromUrl.length <= 24) {
          localStorage.setItem('pardaisPendingReferralCode', fromUrl);
          return fromUrl;
        }
        return String(localStorage.getItem('pardaisPendingReferralCode') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      }
    } catch {}
    return '';
  });
  const [referralLoading, setReferralLoading] = useState(false);
  const [referralSummary, setReferralSummary] = useState<ReferralSummary>({
    referralCode: '',
    rewardPerInvite: 500,
    referralCount: 0,
    totalEarnedDiamonds: 0,
    earningDiamonds: 0,
    alreadyReferred: false,
    referredByCode: null,
    invitedFriends: [],
  });
  const [homeTab, setHomeTab] = useState('Live');
  const [checkedIn, setCheckedIn] = useState(false);
  const [broadcastSearch, setBroadcastSearch] = useState('');
  const [partyRooms, setPartyRooms] = useState<any[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [roomSearch, setRoomSearch] = useState('');
  const [partyRegion, setPartyRegion] = useState<'Pakistan' | 'Global'>('Pakistan');
  const [partyLeaders, setPartyLeaders] = useState<any[]>([]);
  const [leadersLoading, setLeadersLoading] = useState(false);
  const [globalLeaders, setGlobalLeaders] = useState<any[]>([]);
  const [globalLeadersLoading, setGlobalLeadersLoading] = useState(false);
  const [liveView, setLiveView] = useState('Live');
  const [walletType, setWalletType] = useState<'Gift Coins' | 'Earning Diamonds'>('Gift Coins');
  const [paymentMethod, setPaymentMethod] = useState('Card (Safepay)');
  const [selectedPackage, setSelectedPackage] = useState('100,000 Coins');
  const [customCoinsMode, setCustomCoinsMode] = useState(false);
  const [customCoinsInput, setCustomCoinsInput] = useState('');
  const [safepayConfig, setSafepayConfig] = useState<{ configured: boolean; environment: string; loaded: boolean }>({
    configured: false,
    environment: 'sandbox',
    loaded: false,
  });
  const [safepayCheckoutBusy, setSafepayCheckoutBusy] = useState(false);
  const [safepayStatusBanner, setSafepayStatusBanner] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(null);
  const [withdrawMethod, setWithdrawMethod] = useState('Easypaisa');
  const [agencySearch, setAgencySearch] = useState('');
  const [entryStage, setEntryStage] = useState<'welcome' | 'auth' | 'app'>('welcome');
  const [authBootState, setAuthBootState] = useState<'checking' | 'signed_out' | 'signed_in'>('checking');
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'forgot'>('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState(() => { try { return JSON.parse(localStorage.getItem('pardaisPartyRememberedCredentials') || '{}').email || ''; } catch { return ''; } });
  const [authPassword, setAuthPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => { try { return Boolean(JSON.parse(localStorage.getItem('pardaisPartyRememberedCredentials') || '{}').remember); } catch { return true; } });
  const [authConfirm, setAuthConfirm] = useState('');
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authInfo, setAuthInfo] = useState('');
  const [authOtpStep, setAuthOtpStep] = useState<'form' | 'otp'>('form');
  const [authOtpInput, setAuthOtpInput] = useState('');
  const [authOtpCooldown, setAuthOtpCooldown] = useState(0);
  const [authPreviewOtp, setAuthPreviewOtp] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [sharedCoinBalance, setSharedCoinBalance] = useState(0);
  const [sharedDiamondBalance, setSharedDiamondBalance] = useState(0);
  const [walletTransactions, setWalletTransactions] = useState<any[]>([]);
  const [giftingTransactions, setGiftingTransactions] = useState<any[]>([]);
  const [earningTransactions, setEarningTransactions] = useState<any[]>([]);
  const [walletNotifications, setWalletNotifications] = useState<any[]>([]);
  const [withdrawRequests, setWithdrawRequests] = useState<any[]>([]);
  const [minWithdrawDiamonds, setMinWithdrawDiamonds] = useState<number>(10000);
  const [withdrawDiamondsPerPkr, setWithdrawDiamondsPerPkr] = useState<number>(10);
  const [withdrawEnabled, setWithdrawEnabled] = useState<boolean>(true);
  const [kycStatus, setKycStatus] = useState<string>('none');
  const [isVerifiedTag, setIsVerifiedTag] = useState(false);
  const [convertDiamondsInput, setConvertDiamondsInput] = useState('1000');
  const [convertConfirmOpen, setConvertConfirmOpen] = useState(false);
  const [convertBusy, setConvertBusy] = useState(false);
  const [withdrawDiamondsInput, setWithdrawDiamondsInput] = useState('10000');
  const [withdrawAccountTitle, setWithdrawAccountTitle] = useState('');
  const [withdrawAccountNumber, setWithdrawAccountNumber] = useState('');
  const [withdrawBankName, setWithdrawBankName] = useState('');
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [cancelWithdrawBusyId, setCancelWithdrawBusyId] = useState<string | null>(null);
  const [walletHistoryOpen, setWalletHistoryOpen] = useState(false);
  const [myProfileReels, setMyProfileReels] = useState<any[]>([]);
  const [myLikedReels, setMyLikedReels] = useState<any[]>([]);
  const [mySavedReels, setMySavedReels] = useState<any[]>([]);
  const [profileReelsLoading, setProfileReelsLoading] = useState(false);
  const [profileReelsError, setProfileReelsError] = useState('');
  const [deepLinkReelId, setDeepLinkReelId] = useState<string | null>(null);
  const [connectionsModal, setConnectionsModal] = useState<{
    type: 'followers' | 'following';
    loading: boolean;
    items: any[];
  } | null>(null);
  const [legalDocModal, setLegalDocModal] = useState<'terms' | 'privacy' | null>(null);
  const deepLinkConsumedRef = useRef(false);
  const [activeLiveStreams, setActiveLiveStreams] = useState<any[]>([]);
  const [homeCardType, setHomeCardType] = useState('Room');
  const [superAdminOpen, setSuperAdminOpen] = useState(false);
  const [sessionRestrictions, setSessionRestrictions] = useState<any>(null);
  const [myPublicId, setMyPublicId] = useState<string>('');
  const [myLevel, setMyLevel] = useState<number>(0);
  const [myLevelProgress, setMyLevelProgress] = useState<any>({
    level: 0,
    nextLevel: 1,
    totalQualifyingCoinsSpent: 0,
    currentLevelFloor: 0,
    nextLevelCoinsRequired: 60000,
    coinsRemainingForNext: 60000,
    progressPct: 0,
    isMaxLevel: false,
  });
  const [levelTable, setLevelTable] = useState<any[]>(LEVEL_COIN_ROWS);
  const [levelEligibilityRules, setLevelEligibilityRules] = useState<{
    refundsQualify: boolean;
    chargebacksQualify: boolean;
    adminAddedCoinsQualify: boolean;
    testCoinsQualify: boolean;
  }>({
    refundsQualify: false,
    chargebacksQualify: false,
    adminAddedCoinsQualify: false,
    testCoinsQualify: false,
  });
  const [myVipLabel, setMyVipLabel] = useState<string>('Member');
  const [dynamicAgencies, setDynamicAgencies] = useState<any[]>([]);
  const [publicAboutApp, setPublicAboutApp] = useState<any>(null);
  const [publicAppSettings, setPublicAppSettings] = useState<any>({
    whatsappChannelUrl: '',
    whatsappChannelEnabled: false,
  });
  const [publicAnnouncement, setPublicAnnouncement] = useState<string>('');
  const [homeAds, setHomeAds] = useState<any[]>([]);
  const trackedAdIdsRef = useRef<Set<string>>(new Set());
  const isSuperAdmin = isSuperAdminEmail(firebaseUser?.email);

  // Keep device screen awake across the entire app (Home, Rooms, Party, Live, Reels, Chat)
  useScreenWakeLock(true);
  useEffect(() => {
    let alive = true;
    let inFlight = false;
    const loadLives = () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      api.get('/api/live/active').then(response => {
        if (!alive) return;
        const rawLives = Array.isArray(response.data?.lives) ? response.data.lives : [];
        const seenLiveOwners = new Set<string>();
        const nextLives = rawLives.filter((item: any) => {
          const owner = String(item?.ownerUid || '');
          if (owner && seenLiveOwners.has(owner)) return false;
          if (owner) seenLiveOwners.add(owner);
          return true;
        });
        setActiveLiveStreams(prev => (sameSerialized(prev, nextLives) ? prev : nextLives));
      }).catch(error => { if (alive) console.warn('Live stream feed unavailable', error); })
        .finally(() => { inFlight = false; });
    };
    void loadLives();
    const refresh = window.setInterval(loadLives, 5000);
    return () => { alive = false; window.clearInterval(refresh); };
  }, []);
  useEffect(() => {
    let alive = true;
    let inFlight = false;
    const loadPartyRooms = () => {
      if (inFlight || document.hidden) return;
      inFlight = true;
      api.get('/api/party/rooms').then(response => {
        if (!alive) return;
        const items = Array.isArray(response.data?.rooms) ? response.data.rooms : [];
        const seenRoomOwners = new Set<string>();
        const publicRooms = items.filter((room: any) => {
          if (room.privacy === 'Private') return false;
          const owner = String(room?.ownerUid || '');
          if (owner && seenRoomOwners.has(owner)) return false;
          if (owner) seenRoomOwners.add(owner);
          return true;
        });
        setPartyRooms(prev => (sameSerialized(prev, publicRooms) ? prev : publicRooms));
        setRoomsLoading(prev => (prev ? false : prev));
      }).catch(error => {
        if (alive) {
          console.warn('Party room feed unavailable', error);
          setRoomsLoading(prev => (prev ? false : prev));
        }
      }).finally(() => { inFlight = false; });
    };
    void loadPartyRooms();
    const refresh = window.setInterval(loadPartyRooms, 5000);
    return () => { alive = false; window.clearInterval(refresh); };
  }, []);
  useEffect(() => {
    if (!showLeaderboard) return;
    let alive = true;
    setLeadersLoading(true);
    api.get(`/api/party/leaderboard?category=${encodeURIComponent(leaderCategory)}&period=${encodeURIComponent(leaderPeriod)}`)
      .then(response => {
        if (!alive) return;
        setPartyLeaders(Array.isArray(response.data?.leaders) ? response.data.leaders : []);
      })
      .catch(err => {
        if (alive) console.warn('Leaderboard load failed', err);
      })
      .finally(() => { if (alive) setLeadersLoading(false); });
    return () => { alive = false; };
  }, [showLeaderboard, leaderCategory, leaderPeriod]);
  useEffect(() => {
    if (!globalRankingOpen) return;
    let alive = true;
    setGlobalLeadersLoading(true);
    api.get(`/api/party/leaderboard?category=${encodeURIComponent(globalRankType)}&period=${encodeURIComponent(globalRankPeriod === 'All-time' ? 'Overall' : globalRankPeriod)}`)
      .then(response => {
        if (!alive) return;
        setGlobalLeaders(Array.isArray(response.data?.leaders) ? response.data.leaders : []);
      })
      .catch(err => {
        if (alive) console.warn('Global leaderboard load failed', err);
      })
      .finally(() => { if (alive) setGlobalLeadersLoading(false); });
    return () => { alive = false; };
  }, [globalRankingOpen, globalRankType, globalRankPeriod]);
  const compressRoomCover = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read cover image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid cover image format.'));
      img.onload = () => {
        const maxW = 720;
        const maxH = 420;
        const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(String(reader.result || '')); return; }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
  const refreshWallet = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const firebaseToken = await user.getIdToken();
      const response = await api.post('/api/party/wallet', { firebaseToken });
      const data = response.data || {};
      const nextCoins = Number(data.coinBalance || 0);
      const nextDiamonds = Number(data.earningDiamonds || 0);
      setSharedCoinBalance(prev => (prev === nextCoins ? prev : nextCoins));
      setSharedDiamondBalance(prev => (prev === nextDiamonds ? prev : nextDiamonds));
      if (Number.isFinite(Number(data.level)) && Number(data.level) >= 0) {
        setMyLevel(Number(data.level));
      }
      if (data.levelProgress && typeof data.levelProgress === 'object') {
        setMyLevelProgress(data.levelProgress);
      }
      if (typeof data.kycStatus === 'string') setKycStatus(data.kycStatus);
      if (typeof data.verifiedTag === 'boolean') setIsVerifiedTag(data.verifiedTag);
      if (typeof data.minWithdrawDiamonds === 'number' && data.minWithdrawDiamonds >= 100) {
        setMinWithdrawDiamonds(data.minWithdrawDiamonds);
      }
      if (typeof data.withdrawDiamondsPerPkr === 'number' && data.withdrawDiamondsPerPkr >= 1) {
        setWithdrawDiamondsPerPkr(data.withdrawDiamondsPerPkr);
      }
      if (typeof data.withdrawEnabled === 'boolean') setWithdrawEnabled(data.withdrawEnabled);
      if (Array.isArray(data.transactions)) setWalletTransactions(data.transactions);
      if (Array.isArray(data.giftingTransactions)) setGiftingTransactions(data.giftingTransactions);
      if (Array.isArray(data.earningTransactions)) setEarningTransactions(data.earningTransactions);
      if (Array.isArray(data.notifications)) setWalletNotifications(data.notifications);
      if (Array.isArray(data.withdrawRequests)) setWithdrawRequests(data.withdrawRequests);
    } catch (error) {
      console.warn('Shared wallet load unavailable', error);
    }
  }, []);

  useEffect(() => {
    const onLevelProgressUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ level?: number; levelProgress?: any; coinBalance?: number }>).detail || {};
      if (typeof detail.level === 'number' && Number.isFinite(detail.level) && detail.level >= 0) {
        setMyLevel(detail.level);
      }
      if (detail.levelProgress && typeof detail.levelProgress === 'object') {
        setMyLevelProgress(detail.levelProgress);
      }
      if (typeof detail.coinBalance === 'number' && Number.isFinite(detail.coinBalance) && detail.coinBalance >= 0) {
        setSharedCoinBalance(detail.coinBalance);
      }
    };
    window.addEventListener('pardais:level-progress-updated', onLevelProgressUpdated);
    return () => window.removeEventListener('pardais:level-progress-updated', onLevelProgressUpdated);
  }, []);

  useEffect(() => {
    if (!firebaseUser) {
      setSharedCoinBalance(0);
      setSharedDiamondBalance(0);
      setWalletTransactions([]);
      setGiftingTransactions([]);
      setEarningTransactions([]);
      setWalletNotifications([]);
      setWithdrawRequests([]);
      setKycStatus('none');
      setIsVerifiedTag(false);
      return;
    }
    let alive = true;
    let inFlight = false;
    const loadWallet = async () => {
      if (inFlight || document.hidden || !alive) return;
      inFlight = true;
      try {
        await refreshWallet();
      } finally {
        inFlight = false;
      }
    };
    void loadWallet();
    const timer = window.setInterval(loadWallet, 15000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [firebaseUser, refreshWallet]);

  useEffect(() => {
    let alive = true;
    const loadSafepayConfig = async () => {
      try {
        const res = await api.get('/api/payments/safepay/config');
        if (!alive) return;
        setSafepayConfig({
          configured: Boolean(res.data?.configured),
          environment: String(res.data?.environment || 'sandbox'),
          loaded: true,
        });
      } catch {
        if (!alive) return;
        setSafepayConfig((prev) => ({ ...prev, loaded: true }));
      }
    };
    void loadSafepayConfig();
    return () => { alive = false; };
  }, []);

  // Resolve shared deep links (/u/:username, ?profile=, ?reel=, ?room=, ?live=) once authenticated
  useEffect(() => {
    if (!firebaseUser || deepLinkConsumedRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const pathname = String(window.location.pathname || '');
    const userPathMatch = pathname.match(/^\/u\/([^/?#]+)/i);
    const profileHandle = decodeURIComponent(String(params.get('profile') || userPathMatch?.[1] || '')).trim();
    const reelParam = String(params.get('reel') || '').trim();
    const roomParam = String(params.get('room') || '').trim();
    const liveParam = String(params.get('live') || '').trim();
    if (!profileHandle && !reelParam && !roomParam && !liveParam) return;

    deepLinkConsumedRef.current = true;
    // Clean deep-link params from address bar while preserving origin
    try {
      window.history.replaceState({}, '', '/');
    } catch {}

    let alive = true;
    const openDeepLink = async () => {
      try {
        if (reelParam) {
          setDeepLinkReelId(reelParam);
          setActive('Reels');
          return;
        }
        if (profileHandle) {
          const token = await firebaseUser.getIdToken();
          const res = await api.post('/api/people/resolve', { firebaseToken: token, handle: profileHandle });
          if (alive && res.data?.user) {
            setSelectedPublicUser(res.data.user);
          }
          return;
        }
        if (roomParam) {
          const roomsRes = await api.get('/api/party/rooms');
          const list = Array.isArray(roomsRes.data?.rooms) ? roomsRes.data.rooms : [];
          const found = list.find((r: any) => r.id === roomParam);
          if (alive && found) {
            setActivePartyId(found.id);
            setActivePartyTitle(found.title || 'Party Room');
            setActivePartyLayout(Number(found.seats || 8));
            setActivePartyIsHost(found.ownerUid === firebaseUser.uid);
            setActivePartyCover(found.coverUrl || '');
            setActivePartyHost({
              uid: found.ownerUid,
              name: found.hostName || 'Host',
              photoURL: found.hostPhoto || '',
              level: Number(found.hostLevel ?? 0),
              vipLabel: found.hostVip || '',
            });
            setLiveExperience('party');
          } else if (alive) {
            setActive('Rooms');
            notify('That party room has ended. Showing active party rooms.');
          }
          return;
        }
        if (liveParam) {
          const livesRes = await api.get('/api/live/list');
          const list = Array.isArray(livesRes.data?.lives) ? livesRes.data.lives : [];
          const found = list.find((l: any) => l.id === liveParam);
          if (alive && found) {
            setViewerHost({
              id: found.id,
              name: found.hostName || 'Host',
              title: found.title || 'Live',
              level: Number(found.hostLevel ?? 0),
              vip: found.hostVip || '',
              dp: found.hostPhoto || '',
            });
            setLiveExperience('viewer');
          } else if (alive) {
            setActive('Live');
            notify('That live broadcast has ended. Showing live streams now.');
          }
        }
      } catch {
        if (alive) notify('Could not open shared link — the item may have ended or been removed.');
      }
    };
    void openDeepLink();
    return () => { alive = false; };
  }, [firebaseUser?.uid]);

  useEffect(() => {
    if (!firebaseUser) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') !== 'safepay') return;
    const orderId = String(params.get('orderId') || '').trim();
    const status = String(params.get('status') || '').trim().toLowerCase();
    if (!orderId) return;

    // Clean payment query parameters from URL immediately
    const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
    window.history.replaceState({}, '', cleanUrl);
    setActive('Wallet');
    setWalletType('Gift Coins');

    let alive = true;
    const verifyReturn = async () => {
      setSafepayStatusBanner({
        tone: 'info',
        text: status === 'cancelled' ? 'Updating cancelled checkout...' : 'Verifying your online payment...',
      });
      try {
        const firebaseToken = await firebaseUser.getIdToken();
        const res = await api.post('/api/payments/safepay/verify', {
          firebaseToken,
          orderId,
          cancelled: status === 'cancelled',
        });
        if (!alive) return;
        const data = res.data || {};
        if (data.paid) {
          if (typeof data.coinBalance === 'number') {
            setSharedCoinBalance(data.coinBalance);
          }
          const msg = `Payment verified! +${Number(data.coins || 0).toLocaleString()} Gifting Coins credited to your wallet.`;
          setSafepayStatusBanner({ tone: 'success', text: msg });
          notify(msg);
          void refreshWallet();
        } else if (data.status === 'cancelled') {
          setSafepayStatusBanner({ tone: 'info', text: 'Payment was cancelled. No amount was charged.' });
        } else if (data.status === 'failed') {
          setSafepayStatusBanner({ tone: 'error', text: 'Payment could not be completed. Please try again.' });
        } else {
          setSafepayStatusBanner({
            tone: 'info',
            text: 'Payment confirmation is still processing. Your Coins will appear automatically once settled.',
          });
        }
      } catch (err) {
        if (!alive) return;
        setSafepayStatusBanner({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Could not verify payment status.',
        });
      }
    };
    void verifyReturn();
    return () => { alive = false; };
  }, [firebaseUser, refreshWallet]);

  const refreshPkProfileData = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/live/pk/boosters/inventory', { firebaseToken });
      const d = res.data || {};
      setPkProfileData({
        hostWinBoosters: Math.max(0, Number(d.hostWinBoosters || 0)),
        gifterMilestoneBoosters: Math.max(0, Number(d.gifterMilestoneBoosters || 0)),
        history: Array.isArray(d.history) ? d.history : [],
        stats: {
          currentStreak: Number(d.stats?.currentStreak || 0),
          highestStreak: Number(d.stats?.highestStreak || 0),
          totalWins: Number(d.stats?.totalWins || 0),
          totalLosses: Number(d.stats?.totalLosses || 0),
          totalDraws: Number(d.stats?.totalDraws || 0),
          totalMatches: Number(d.stats?.totalMatches || 0),
        },
        matchHistory: Array.isArray(d.matchHistory) ? d.matchHistory : [],
      });
    } catch {
      // ignore transient PK inventory load error
    }
  }, []);

  useEffect(() => {
    if (!firebaseUser) return;
    if (active === 'Profile' || pkBoostersOpen) {
      void refreshPkProfileData();
    }
  }, [firebaseUser, active, pkBoostersOpen, refreshPkProfileData]);

  // Load Share & Earn referral status for authenticated user
  const refreshReferralSummary = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    setReferralLoading(true);
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/referral/status', { firebaseToken });
      const d = res.data || {};
      const nextDiamonds = Number(d.earningDiamonds ?? 0);
      setReferralSummary({
        referralCode: String(d.referralCode || ''),
        rewardPerInvite: Number(d.rewardPerInvite || 500),
        referralCount: Number(d.referralCount || 0),
        totalEarnedDiamonds: Number(d.totalEarnedDiamonds || 0),
        earningDiamonds: nextDiamonds,
        alreadyReferred: Boolean(d.alreadyReferred),
        referredByCode: d.referredByCode ? String(d.referredByCode) : null,
        invitedFriends: Array.isArray(d.invitedFriends) ? d.invitedFriends : [],
      });
      if (Number.isFinite(nextDiamonds)) {
        setSharedDiamondBalance((prev) => (prev === nextDiamonds ? prev : nextDiamonds));
      }
    } catch (error) {
      console.warn('Share & Earn status unavailable', error);
    } finally {
      setReferralLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!firebaseUser) {
      setReferralSummary({
        referralCode: '',
        rewardPerInvite: 500,
        referralCount: 0,
        totalEarnedDiamonds: 0,
        earningDiamonds: 0,
        alreadyReferred: false,
        referredByCode: null,
        invitedFriends: [],
      });
      return;
    }
    void refreshReferralSummary();
  }, [firebaseUser?.uid, refreshReferralSummary]);

  useEffect(() => {
    if (shareEarnOpen && firebaseUser) {
      void refreshReferralSummary();
    }
  }, [shareEarnOpen, firebaseUser?.uid, refreshReferralSummary]);

  // Load Super Admin managed public config (agencies, announcement, about, WhatsApp channel, levels, ads)
  const loadPublicConfig = useCallback(async () => {
    try {
      const [cfgRes, lvRes, adsRes] = await Promise.allSettled([
        api.get('/api/app/public-config'),
        api.get('/api/levels/config'),
        api.get('/api/ads/active?placement=home_banner'),
      ]);
      if (cfgRes.status === 'fulfilled') {
        const data = cfgRes.value.data || {};
        if (Array.isArray(data.agencies)) {
          setDynamicAgencies(data.agencies);
        }
        if (data.aboutApp && typeof data.aboutApp === 'object') {
          setPublicAboutApp(data.aboutApp);
        }
        if (data.appSettings && typeof data.appSettings === 'object') {
          setPublicAppSettings(data.appSettings);
        }
        const banner = String(data.appSettings?.announcementBanner || '').trim();
        setPublicAnnouncement(banner);
      }
      if (lvRes.status === 'fulfilled' && Array.isArray(lvRes.value.data?.levels) && lvRes.value.data.levels.length >= 100) {
        setLevelTable(
          lvRes.value.data.levels.map((r: any) => {
            const totalCoins = Number(r.totalCoins ?? r.cumulativeCoins ?? 0);
            return {
              ...r,
              coins: Number(r.stepCoins ?? r.coins ?? 0),
              totalCoins,
              cumulativeCoins: totalCoins,
              value: Number(r.pkrValue ?? Math.round(totalCoins / 10)),
            };
          }),
        );
        if (lvRes.value.data?.eligibilityRules && typeof lvRes.value.data.eligibilityRules === 'object') {
          const er = lvRes.value.data.eligibilityRules;
          setLevelEligibilityRules({
            refundsQualify: Boolean(er.refundsQualify),
            chargebacksQualify: Boolean(er.chargebacksQualify),
            adminAddedCoinsQualify: Boolean(er.adminAddedCoinsQualify),
            testCoinsQualify: Boolean(er.testCoinsQualify),
          });
        }
      }
      if (adsRes.status === 'fulfilled' && Array.isArray(adsRes.value.data?.ads)) {
        const nextAds = adsRes.value.data.ads;
        setHomeAds(nextAds);
        nextAds.forEach((ad: any) => {
          if (ad?.id && !trackedAdIdsRef.current.has(ad.id)) {
            trackedAdIdsRef.current.add(ad.id);
            api.post('/api/ads/track', { adId: ad.id, event: 'impression' }).catch(() => undefined);
          }
        });
      }
    } catch {
      // Fallback safely to defaults
    }
  }, []);

  useEffect(() => {
    void loadPublicConfig();
    const t = window.setInterval(() => {
      if (!document.hidden) void loadPublicConfig();
    }, 60000);
    return () => window.clearInterval(t);
  }, [loadPublicConfig]);

  const loadCoupleStatus = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    setCoupleLoading(true);
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/couple/status', { firebaseToken });
      const data = res.data || {};
      setCouplePartner(data.partner || null);
      setCoupleMutualFriends(Array.isArray(data.mutualFriends) ? data.mutualFriends : []);
      setCoupleIncoming(Array.isArray(data.incomingRequests) ? data.incomingRequests : []);
      setCoupleOutgoing(Array.isArray(data.outgoingRequests) ? data.outgoingRequests : []);
    } catch {
      // Keep current state safely
    } finally {
      setCoupleLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!firebaseUser) {
      setCouplePartner(null);
      setCoupleMutualFriends([]);
      setCoupleIncoming([]);
      setCoupleOutgoing([]);
      return;
    }
    if (coupleOpen || shareProfileOpen || active === 'Profile') {
      void loadCoupleStatus();
    }
  }, [firebaseUser?.uid, coupleOpen, shareProfileOpen, active, directoryRefreshSignal, loadCoupleStatus]);

  // Live session check for bans, suspensions, device blocks, maintenance, and level/VIP/profile updates
  const checkUserSession = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) {
      setSessionRestrictions(null);
      return;
    }
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/app/session-check', { firebaseToken });
      const data = res.data || {};
      setSessionRestrictions(data.restrictions || null);
      if (typeof data.publicId === 'string' && data.publicId.trim()) {
        setMyPublicId(data.publicId.trim());
      }
      if (Number.isFinite(Number(data.level)) && Number(data.level) >= 0) {
        setMyLevel(Number(data.level));
      }
      if (data.levelProgress && typeof data.levelProgress === 'object') {
        setMyLevelProgress(data.levelProgress);
      }
      if (
        Number.isFinite(Number(data.followingCount)) ||
        Number.isFinite(Number(data.followersCount)) ||
        Number.isFinite(Number(data.likesCount))
      ) {
        setProfileStats({
          followingCount: Math.max(0, Number(data.followingCount || 0)),
          followersCount: Math.max(0, Number(data.followersCount || 0)),
          friendsCount: Math.max(0, Number(data.friendsCount || 0)),
          likesCount: Math.max(0, Number(data.likesCount || 0)),
        });
      }
      if (typeof data.vipLabel === 'string' && data.vipLabel.trim()) {
        setMyVipLabel(data.vipLabel.trim());
      }
      const syncedCountry = normalizeCountryCode(data.countryCode);
      if (syncedCountry) {
        setProfileCountryCode((prev) => (prev === syncedCountry ? prev : syncedCountry));
      }
      const syncedRegCountry = normalizeCountryCode(data.registeredCountryCode);
      if (syncedRegCountry) {
        setRegisteredCountryCode((prev) => (prev === syncedRegCountry ? prev : syncedRegCountry));
      }
      const syncedLoginCountry = normalizeCountryCode(data.loginCountryCode);
      if (syncedLoginCountry) {
        setLoginCountryCode((prev) => (prev === syncedLoginCountry ? prev : syncedLoginCountry));
      }
      if (typeof data.countryAuto === 'boolean') {
        setProfileCountryAuto(data.countryAuto);
      }
      if (typeof data.language === 'string' && data.language.trim()) {
        const syncedLang = normalizeLanguageCode(data.language);
        setAppLanguage((prev) => (prev === syncedLang ? prev : syncedLang));
      }
      const serverPhotoVersion = String(data.photoVersion || '').trim();
      const serverCoverVersion = String(data.coverVersion || '').trim();
      const serverPhotoUrl = String(data.photoURL || '').trim();
      const serverCoverUrl = String(data.coverURL || '').trim();
      const isBrokenR2 = (u: string) => u.includes('r2.cloudflarestorage.com') || u.includes('.r2.dev/');

      if (
        (serverPhotoVersion && serverPhotoVersion !== profilePhotoVersionRef.current) ||
        (serverCoverVersion && serverCoverVersion !== profileCoverVersionRef.current)
      ) {
        const needsAvatarFallback =
          Boolean(serverPhotoVersion && serverPhotoVersion !== profilePhotoVersionRef.current) &&
          (!serverPhotoUrl || isBrokenR2(serverPhotoUrl));
        const needsCoverFallback =
          Boolean(serverCoverVersion && serverCoverVersion !== profileCoverVersionRef.current) &&
          (!serverCoverUrl || isBrokenR2(serverCoverUrl));

        if (!needsAvatarFallback && serverPhotoUrl && !isBrokenR2(serverPhotoUrl) && serverPhotoVersion && serverPhotoVersion !== profilePhotoVersionRef.current) {
          profilePhotoVersionRef.current = serverPhotoVersion;
          setProfilePhoto(serverPhotoUrl);
        }
        if (!needsCoverFallback && serverCoverUrl && !isBrokenR2(serverCoverUrl) && serverCoverVersion && serverCoverVersion !== profileCoverVersionRef.current) {
          profileCoverVersionRef.current = serverCoverVersion;
          setProfileCover(serverCoverUrl);
        }
        if (needsAvatarFallback || needsCoverFallback) {
          const freshMedia = await loadProfileMediaFromFirestore(user.uid);
          if (needsAvatarFallback && freshMedia.avatarDataUrl) {
            profilePhotoVersionRef.current = freshMedia.avatarVersion || serverPhotoVersion;
            setProfilePhoto(freshMedia.avatarDataUrl);
          }
          if (needsCoverFallback && freshMedia.coverDataUrl) {
            profileCoverVersionRef.current = freshMedia.coverVersion || serverCoverVersion;
            setProfileCover(freshMedia.coverDataUrl);
          }
        }
      } else {
        if (serverPhotoUrl && !isBrokenR2(serverPhotoUrl)) {
          setProfilePhoto((prev) => (prev ? prev : serverPhotoUrl));
        }
        if (serverCoverUrl && !isBrokenR2(serverCoverUrl)) {
          setProfileCover((prev) => (prev ? prev : serverCoverUrl));
        }
      }
      if (Number.isFinite(Number(data.coinBalance))) {
        setSharedCoinBalance((prev) => (prev === Number(data.coinBalance) ? prev : Number(data.coinBalance)));
      }
      if (Number.isFinite(Number(data.earningDiamonds))) {
        setSharedDiamondBalance((prev) => (prev === Number(data.earningDiamonds) ? prev : Number(data.earningDiamonds)));
      }
      if (typeof data.verifiedTag === 'boolean') {
        setIsVerifiedTag(data.verifiedTag);
      }
    } catch {
      // Do not block app on transient network errors
    }
  }, []);

  useEffect(() => {
    if (!firebaseUser) {
      setSessionRestrictions(null);
      setSuperAdminOpen(false);
      return;
    }
    void checkUserSession();
    const timer = window.setInterval(() => {
      if (!document.hidden) void checkUserSession();
    }, 30000);
    const heartbeatTimer = window.setInterval(async () => {
      if (document.hidden || !auth.currentUser) return;
      try {
        const firebaseToken = await auth.currentUser.getIdToken();
        await api.post('/api/user/heartbeat', { firebaseToken });
      } catch {
        // Non-fatal
      }
    }, 90000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(heartbeatTimer);
    };
  }, [firebaseUser?.uid, checkUserSession]);

  // Mobile hardware / gesture / browser back button navigation stack (Android & iOS)
  const [chatThreadOpen, setChatThreadOpen] = useState(false);
  const chatBackHandlerRef = useRef<(() => boolean) | null>(null);
  const [activeVoiceCall, setActiveVoiceCall] = useState<ActiveVoiceCall | null>(null);
  const activeVoiceCallRef = useRef<ActiveVoiceCall | null>(null);
  activeVoiceCallRef.current = activeVoiceCall;
  const tabHistoryRef = useRef<Tab[]>([]);
  const lastBackExitAtRef = useRef<number>(0);
  const [browserPushPerm, setBrowserPushPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );
  const [pushEnableBusy, setPushEnableBusy] = useState(false);
  const [pushPromptDismissed, setPushPromptDismissed] = useState(() => {
    try { return localStorage.getItem('ppPushBannerDismissed') === '1'; } catch { return false; }
  });
  const [mediaOnboardingOpen, setMediaOnboardingOpen] = useState(false);
  const [mediaOnboardingBusy, setMediaOnboardingBusy] = useState(false);
  const [mediaOnboardingError, setMediaOnboardingError] = useState('');
  const [mediaOnboardingDenied, setMediaOnboardingDenied] = useState(false);
  const [mediaOnboardingIframeBlocked, setMediaOnboardingIframeBlocked] = useState(false);

  // Ask ONCE after login / app entry for Microphone & Camera access so voice & video work immediately everywhere
  useEffect(() => {
    if (entryStage !== 'app' || liveExperience) return;
    if (hasCompletedMediaOnboarding()) return;
    if (isPolicyBlockingFeature('microphone')) {
      markMediaOnboardingDone();
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      void queryMediaPermission('microphone').then((status) => {
        if (!alive) return;
        if (status === 'granted') {
          markMediaOnboardingDone();
          return;
        }
        if (status !== 'unsupported') {
          setMediaOnboardingOpen(true);
        }
      });
    }, 650);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [entryStage, liveExperience]);

  const [navVisible, setNavVisible] = useState(true);
  const navVisibleRef = useRef(true);
  navVisibleRef.current = navVisible;
  const navHideTimerRef = useRef<number | null>(null);
  const navTapStartRef = useRef<{ x: number; y: number; t: number; target: EventTarget | null } | null>(null);

  const clearNavHideTimer = useCallback(() => {
    if (navHideTimerRef.current !== null) {
      window.clearTimeout(navHideTimerRef.current);
      navHideTimerRef.current = null;
    }
  }, []);

  const hideNavNow = useCallback(() => {
    clearNavHideTimer();
    setNavVisible(false);
  }, [clearNavHideTimer]);

  const scheduleNavAutoHide = useCallback((ms = 3400) => {
    clearNavHideTimer();
    navHideTimerRef.current = window.setTimeout(() => {
      navHideTimerRef.current = null;
      setNavVisible(false);
    }, ms);
  }, [clearNavHideTimer]);

  const showNavTemporarily = useCallback((ms = 3800) => {
    setNavVisible(true);
    scheduleNavAutoHide(ms);
  }, [scheduleNavAutoHide]);

  const closeAllOverlaysForTabSwitch = useCallback(() => {
    setDeleteAccountOpen(false);
    setPkBoostersOpen(false);
    setSuperAdminOpen(false);
    setShareEarnOpen(false);
    setCheckinModalOpen(false);
    setAgenciesModalOpen(false);
    setSettingsOpen(false);
    setEditProfileOpen(false);
    setShowCreateParty(false);
    setGoLiveOpen(false);
    setShowLeaderboard(false);
    setGlobalRankingOpen(false);
    setSearchOpen(false);
    setNotificationOpen(false);
    setSelectedPublicUser(null);
    setShareProfileOpen(false);
    setLevelBadgesOpen(false);
    setVipGalleryOpen(false);
    setAchievementVaultOpen(false);
    setAgencyCenterOpen(false);
    setCoupleOpen(false);
  }, []);

  const selectAppTab = useCallback((nextTab: Tab) => {
    setActive((prev) => {
      if (prev && prev !== nextTab) {
        const stack = tabHistoryRef.current;
        if (stack[stack.length - 1] !== prev) {
          stack.push(prev);
          if (stack.length > 20) stack.shift();
        }
      }
      return nextTab;
    });
    // Auto-hide the navigation bar shortly after opening a screen so the full screen is usable
    scheduleNavAutoHide(260);
  }, [scheduleNavAutoHide]);

  const handleBottomNavTabPress = useCallback((nextTab: Tab) => {
    closeAllOverlaysForTabSwitch();
    selectAppTab(nextTab);
  }, [closeAllOverlaysForTabSwitch, selectAppTab]);

  useEffect(() => {
    return () => clearNavHideTimer();
  }, [clearNavHideTimer]);

  const navBackRef = useRef({
    entryStage,
    liveExperience,
    liveMinimized,
    deleteAccountOpen,
    pkBoostersOpen,
    superAdminOpen,
    settingsOpen,
    settingsSection,
    editProfileOpen,
    showCreateParty,
    goLiveOpen,
    showLeaderboard,
    globalRankingOpen,
    searchOpen,
    notificationOpen,
    selectedPublicUser,
    shareProfileOpen,
    levelBadgesOpen,
    vipGalleryOpen,
    achievementVaultOpen,
    agencyCenterOpen,
    checkinModalOpen,
    agenciesModalOpen,
    shareEarnOpen,
    coupleOpen,
    active,
    chatThreadOpen,
  });
  navBackRef.current = {
    entryStage,
    liveExperience,
    liveMinimized,
    deleteAccountOpen,
    pkBoostersOpen,
    superAdminOpen,
    settingsOpen,
    settingsSection,
    editProfileOpen,
    showCreateParty,
    goLiveOpen,
    showLeaderboard,
    globalRankingOpen,
    searchOpen,
    notificationOpen,
    selectedPublicUser,
    shareProfileOpen,
    levelBadgesOpen,
    vipGalleryOpen,
    achievementVaultOpen,
    agencyCenterOpen,
    checkinModalOpen,
    agenciesModalOpen,
    shareEarnOpen,
    coupleOpen,
    active,
    chatThreadOpen,
  };

  const handleDeviceBack = useCallback((): boolean => {
    const s = navBackRef.current;
    if (s.entryStage === 'auth') {
      setEntryStage('welcome');
      return true;
    }
    if (s.entryStage !== 'app') return false;

    if (s.deleteAccountOpen) { setDeleteAccountOpen(false); return true; }
    if (s.pkBoostersOpen) { setPkBoostersOpen(false); return true; }
    if (s.superAdminOpen) { setSuperAdminOpen(false); return true; }
    if (s.shareEarnOpen) { setShareEarnOpen(false); return true; }
    if (s.checkinModalOpen) { setCheckinModalOpen(false); return true; }
    if (s.agenciesModalOpen) { setAgenciesModalOpen(false); return true; }
    if (s.settingsOpen) {
      if (s.settingsSection) {
        setSettingsSection('');
      } else {
        setSettingsOpen(false);
      }
      return true;
    }
    if (s.editProfileOpen) { setEditProfileOpen(false); return true; }
    if (s.showCreateParty) { setShowCreateParty(false); return true; }
    if (s.goLiveOpen) { setGoLiveOpen(false); return true; }
    if (s.showLeaderboard) { setShowLeaderboard(false); return true; }
    if (s.globalRankingOpen) { setGlobalRankingOpen(false); return true; }
    if (s.searchOpen) { setSearchOpen(false); return true; }
    if (s.notificationOpen) { setNotificationOpen(false); return true; }
    if (s.selectedPublicUser) { setSelectedPublicUser(null); return true; }
    if (s.shareProfileOpen) { setShareProfileOpen(false); return true; }
    if (s.levelBadgesOpen) { setLevelBadgesOpen(false); return true; }
    if (s.vipGalleryOpen) { setVipGalleryOpen(false); return true; }
    if (s.achievementVaultOpen) { setAchievementVaultOpen(false); return true; }
    if (s.agencyCenterOpen) { setAgencyCenterOpen(false); return true; }
    if (s.coupleOpen) { setCoupleOpen(false); return true; }
    if (s.liveExperience && !s.liveMinimized) { setLiveMinimized(true); return true; }

    if (s.active === 'Chat' && chatBackHandlerRef.current && chatBackHandlerRef.current()) {
      return true;
    }

    if (s.active !== 'Home') {
      const prevTab = tabHistoryRef.current.pop() || 'Home';
      setActive(prevTab === s.active ? 'Home' : prevTab);
      return true;
    }

    return false;
  }, []);

  // Push a browser history guard whenever entering sub-views so Android/iOS swipe & back buttons stay in-app
  const hasInAppBackLayer =
    entryStage === 'auth' ||
    (entryStage === 'app' &&
      (active !== 'Home' ||
        chatThreadOpen ||
        Boolean(isLiveFullscreen) ||
        deleteAccountOpen ||
        pkBoostersOpen ||
        superAdminOpen ||
        settingsOpen ||
        editProfileOpen ||
        showCreateParty ||
        goLiveOpen ||
        showLeaderboard ||
        globalRankingOpen ||
        searchOpen ||
        notificationOpen ||
        Boolean(selectedPublicUser) ||
        shareProfileOpen ||
        levelBadgesOpen ||
        vipGalleryOpen ||
        achievementVaultOpen ||
        agencyCenterOpen ||
        checkinModalOpen ||
        agenciesModalOpen ||
        shareEarnOpen ||
        coupleOpen));

  const hasModalOrSubUiOpen =
    chatThreadOpen ||
    deleteAccountOpen ||
    pkBoostersOpen ||
    superAdminOpen ||
    settingsOpen ||
    editProfileOpen ||
    showCreateParty ||
    goLiveOpen ||
    showLeaderboard ||
    globalRankingOpen ||
    searchOpen ||
    notificationOpen ||
    Boolean(selectedPublicUser) ||
    shareProfileOpen ||
    levelBadgesOpen ||
    vipGalleryOpen ||
    achievementVaultOpen ||
    agencyCenterOpen ||
    checkinModalOpen ||
    agenciesModalOpen ||
    shareEarnOpen ||
    coupleOpen;

  // Brief peek on initial app entry, then auto-hide for full-screen immersion
  useEffect(() => {
    if (entryStage !== 'app' || isLiveFullscreen) {
      hideNavNow();
      return;
    }
    showNavTemporarily(2600);
  }, [entryStage, isLiveFullscreen, hideNavNow, showNavTemporarily]);

  // Immediately hide navigation bar whenever any modal, settings, or chat thread opens
  useEffect(() => {
    if (entryStage === 'app' && !isLiveFullscreen && hasModalOrSubUiOpen) {
      hideNavNow();
    }
  }, [entryStage, isLiveFullscreen, hasModalOrSubUiOpen, hideNavNow]);

  const handleAppShellPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (entryStage !== 'app' || isLiveFullscreen) return;
    navTapStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      t: Date.now(),
      target: e.target,
    };
  }, [entryStage, isLiveFullscreen]);

  const handleAppShellPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (entryStage !== 'app' || isLiveFullscreen) return;
    const start = navTapStartRef.current;
    navTapStartRef.current = null;
    if (!start) return;

    const el = start.target instanceof Element ? start.target : null;
    if (el?.closest('.bottom-nav') || el?.closest('.pp-mini-player-dock')) {
      scheduleNavAutoHide(3600);
      return;
    }
    if (el?.closest('.pp-nav-reveal-zone')) {
      return;
    }

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const dist = Math.hypot(dx, dy);
    const elapsed = Date.now() - start.t;

    // Gentle upward swipe from bottom edge reveals navigation bar from any screen
    if (!navVisibleRef.current && start.y >= window.innerHeight - 44 && dy < -18 && Math.abs(dy) > Math.abs(dx)) {
      showNavTemporarily(3800);
      return;
    }

    // Drag/scroll hides navigation bar if currently visible
    if (dist >= 12) {
      if (navVisibleRef.current) hideNavNow();
      return;
    }

    // Light tap detection (< 12px movement, < 420ms)
    if (elapsed < 420) {
      const interactiveTarget = el?.closest(
        'button, a, input, textarea, select, label, [role="button"], [contenteditable="true"], video, audio, .chat-composer, .pp-voice-rec-bar, .tt-action-rail, .tt-upload-btn, .pp-mini-player-dock'
      );
      if (!interactiveTarget) {
        if (navVisibleRef.current) {
          hideNavNow();
        } else {
          showNavTemporarily(3800);
        }
      } else if (navVisibleRef.current) {
        // User tapped a real screen control to work on the UI — hide nav bar out of the way
        hideNavNow();
      }
    }
  }, [entryStage, isLiveFullscreen, hideNavNow, scheduleNavAutoHide, showNavTemporarily]);

  const handleAppShellFocusCapture = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    if (entryStage !== 'app' || isLiveFullscreen) return;
    const target = e.target as Element | null;
    if (!target || target.closest('.bottom-nav') || target.closest('.pp-nav-reveal-zone')) return;
    if (target.matches('input, textarea, select, [contenteditable="true"]')) {
      if (navVisibleRef.current) hideNavNow();
    }
  }, [entryStage, isLiveFullscreen, hideNavNow]);

  const handleAppShellScrollCapture = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    if (entryStage !== 'app' || isLiveFullscreen) return;
    const target = e.target as Element | null;
    if (target?.closest('.bottom-nav')) return;
    if (navVisibleRef.current) hideNavNow();
  }, [entryStage, isLiveFullscreen, hideNavNow]);

  // Keep Android APK Picture-in-Picture state synchronized with active Live/PK/Party session
  useEffect(() => {
    if (!liveExperience) {
      setLiveMinimized(false);
      syncAndroidLivePipState(false, '');
      stopSyntheticPip();
      return;
    }
    setLiveMinimized(false);
    const activeTitle =
      liveExperience === 'party'
        ? activePartyTitle || 'Pardais Party Room'
        : liveExperience === 'solo'
          ? soloLiveTitle || 'Pardais Party Live'
          : viewerHost?.title || viewerHost?.name || 'Pardais Party Live';
    syncAndroidLivePipState(true, activeTitle);
  }, [liveExperience, activePartyId, activePartyTitle, soloLiveTitle, viewerHost?.id, viewerHost?.title, viewerHost?.name]);

  // Listen for Android APK PiP return events so expanding from OS mini-window restores full broadcast
  useEffect(() => {
    const onPipChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ active?: boolean }>).detail;
      if (detail && detail.active === false && liveExperience) {
        setLiveMinimized(false);
      }
    };
    window.addEventListener('pardais:pip-change', onPipChange);
    return () => window.removeEventListener('pardais:pip-change', onPipChange);
  }, [liveExperience]);

  const closeLiveExperience = useCallback(() => {
    setLiveMinimized(false);
    setLiveExperience(null);
    syncAndroidLivePipState(false, '');
    stopSyntheticPip();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (hasInAppBackLayer && !window.history.state?.pardaisGuard) {
      window.history.pushState({ pardaisGuard: true }, '');
    }
  }, [hasInAppBackLayer]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (entryStage === 'app' && !window.history.state?.pardaisBase) {
      window.history.replaceState({ pardaisBase: true }, '');
      window.history.pushState({ pardaisGuard: true }, '');
    }
    const onPopState = () => {
      const handled = handleDeviceBack();
      if (handled) {
        window.history.pushState({ pardaisGuard: true }, '');
      }
    };
    window.addEventListener('popstate', onPopState);

    let capListener: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('backButton', () => {
        const handled = handleDeviceBack();
        if (handled) return;
        const now = Date.now();
        if (now - lastBackExitAtRef.current < 2200) {
          void CapacitorApp.exitApp();
        } else {
          lastBackExitAtRef.current = now;
          setNotice('Press back again to exit Pardais Party');
        }
      }).then((handle) => {
        capListener = handle;
      }).catch(() => undefined);
    }

    return () => {
      window.removeEventListener('popstate', onPopState);
      if (capListener) {
        void capListener.remove().catch(() => undefined);
      }
    };
  }, [entryStage, handleDeviceBack]);
  useEffect(() => {
    let active = true;
    const hadPendingRedirect = hasPendingGoogleRedirect();
    if (hadPendingRedirect) {
      setAuthBusy(true);
    }
    void consumeGoogleRedirectResult().then(({ error }) => {
      if (!active) return;
      if (hadPendingRedirect) {
        setAuthBusy(false);
      }
      if (error) {
        console.error('Pardais Party Google redirect sign-in failed', error);
        const code = (error as { code?: string })?.code || '';
        setAuthError(
          code === 'auth/unauthorized-domain'
            ? `This domain (${window.location.hostname}) is not authorized in Firebase Authentication. Add it under Authorized domains in the Firebase Console.`
            : 'Google sign-in could not complete after redirect. Please try again.'
        );
        setEntryStage('auth');
      }
    });

    const unsubscribe = subscribeUnifiedAuthState(async user => {
      setFirebaseUser(user);
      if (!user) {
        profilePhotoVersionRef.current = '';
        profileCoverVersionRef.current = '';
        setAuthBootState('signed_out');
        setEntryStage('welcome');
        return;
      }
      setAuthBootState('signed_in');
      if(user.email){setSavedGoogleAccounts(current=>{const next=[user.email!,...current.filter(email=>email!==user.email)].slice(0,5);try{localStorage.setItem('pardaisPartyGoogleAccounts',JSON.stringify(next));}catch{}return next;});}
      try {
        const profile = await ensureUserProfile(user);
        const savedName = String(profile.displayName || user.displayName || 'Pardais Member');
        const savedUsername = String(profile.username || ('pardais' + user.uid.slice(-6).toLowerCase()));
        setProfileName(savedName);
        setSavedProfileName(savedName);
        setProfileUsername(savedUsername);
        setSavedProfileUsername(savedUsername);
        setProfileEmail(user.email || '');
        profilePhotoVersionRef.current = String(profile.photoVersion || '');
        profileCoverVersionRef.current = String(profile.coverVersion || '');
        setProfilePhoto(String(profile.photoURL || user.photoURL || ''));
        setProfileCover(String(profile.coverURL || ''));
        setProfileBio(String(profile.bio || ''));
        setProfileDob(String(profile.dateOfBirth || ''));
        const hydratedCountry = resolveDisplayCountryCode(profile);
        if (hydratedCountry) {
          setProfileCountryCode(hydratedCountry);
        }
        const hydratedRegCountry = normalizeCountryCode(profile.registeredCountryCode || hydratedCountry);
        if (hydratedRegCountry) {
          setRegisteredCountryCode(hydratedRegCountry);
        }
        const hydratedLoginCountry = normalizeCountryCode(profile.loginCountryCode || hydratedCountry);
        if (hydratedLoginCountry) {
          setLoginCountryCode(hydratedLoginCountry);
        }
        if (typeof profile.countryAuto === 'boolean') {
          setProfileCountryAuto(profile.countryAuto);
        }
        if (typeof profile.language === 'string' && profile.language.trim()) {
          const hydratedLang = normalizeLanguageCode(profile.language);
          setAppLanguage(hydratedLang);
          try {
            localStorage.setItem('pp_app_language', hydratedLang);
          } catch {}
        }
        if (typeof profile.publicId === 'string' && profile.publicId.trim()) {
          setMyPublicId(profile.publicId.trim());
        }
        if (Number.isFinite(Number(profile.level)) && Number(profile.level) >= 0) {
          setMyLevel(Number(profile.level));
        } else {
          setMyLevel(0);
        }
        if (profile.levelProgress && typeof profile.levelProgress === 'object') {
          setMyLevelProgress(profile.levelProgress);
        }
        setProfileStats({
          followingCount: Math.max(0, Number(profile.followingCount || 0)),
          followersCount: Math.max(0, Number(profile.followersCount || 0)),
          friendsCount: Math.max(0, Number(profile.friendsCount || 0)),
          likesCount: Math.max(0, Number(profile.likesCount || 0)),
        });
        if (typeof profile.vipLabel === 'string' && profile.vipLabel.trim()) {
          setMyVipLabel(profile.vipLabel.trim());
        } else {
          setMyVipLabel('Member');
        }
        if (Number.isFinite(Number(profile.coinBalance))) {
          setSharedCoinBalance(Number(profile.coinBalance));
        }
        if (Number.isFinite(Number(profile.earningDiamonds))) {
          setSharedDiamondBalance(Number(profile.earningDiamonds));
        }
        setEntryStage('app');
        setAuthError('');

        // Automatically process pending invite referral code upon registration/sign-in
        try {
          const savedRef = String(localStorage.getItem('pardaisPendingReferralCode') || '')
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '');
          if (savedRef.length >= 4 && savedRef.length <= 24) {
            const firebaseToken = await user.getIdToken();
            const claimRes = await api.post('/api/referral/claim', {
              firebaseToken,
              code: savedRef,
              auto: true,
            });
            localStorage.removeItem('pardaisPendingReferralCode');
            setPendingReferralCode('');
            if (claimRes.data?.claimed) {
              const inviterName = String(claimRes.data.inviterName || 'your friend');
              setNotice(`Welcome! +500 Diamonds rewarded to ${inviterName}'s Earning Wallet.`);
            }
          }
        } catch {
          // Do not block sign-in if referral auto-claim skips
        }
      } catch (error) {
        const firebaseError = error as { code?: string; message?: string };
        const errorCode = firebaseError?.code || 'unknown';
        const errorMessage = firebaseError?.message || 'No additional error details were returned.';
        console.error('Pardais Party profile bootstrap failed', { code: errorCode, message: errorMessage, error });
        setAuthError('Google sign-in succeeded, but the Firestore profile save failed (' + errorCode + '): ' + errorMessage);
        setEntryStage('auth');
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  const openConnectionsList = async (type: 'followers' | 'following') => {
    if (!firebaseUser) return;
    setConnectionsModal({ type, loading: true, items: [] });
    try {
      const token = await firebaseUser.getIdToken();
      const res = await api.post('/api/people/connections', {
        firebaseToken: token,
        uid: firebaseUser.uid,
        type,
      });
      setConnectionsModal({
        type,
        loading: false,
        items: Array.isArray(res.data?.items) ? res.data.items : [],
      });
    } catch (e) {
      setConnectionsModal({ type, loading: false, items: [] });
      notify(e instanceof Error ? e.message : `Could not load ${type}.`);
    }
  };

  useEffect(() => {
    if (active !== 'Profile' || !firebaseUser) return;
    let alive = true;
    const loadMyReels = async () => {
      setProfileReelsLoading(true);
      setProfileReelsError('');
      try {
        const token = await firebaseUser.getIdToken();
        const response = await api.post('/api/reels/profile', { firebaseToken: token });
        if (alive) {
          setMyProfileReels(Array.isArray(response.data?.reels) ? response.data.reels : []);
          setMyLikedReels(Array.isArray(response.data?.likedReels) ? response.data.likedReels : []);
          setMySavedReels(Array.isArray(response.data?.savedReels) ? response.data.savedReels : []);
        }
      } catch (e) {
        if (alive) setProfileReelsError(e instanceof Error ? e.message : 'Could not load your videos.');
      } finally {
        if (alive) setProfileReelsLoading(false);
      }
    };
    void loadMyReels();
    return () => { alive = false; };
  }, [active, firebaseUser?.uid, profileVideoTab]);

  const handleGoogleLogin = async () => {
    setAuthBusy(true);
    setAuthError('');
    setAuthInfo('');
    try {
      await signInWithGoogle();
    } catch (error) {
      console.error('Pardais Party Google sign-in failed', error);
      const code = String((error as { code?: string })?.code || '');
      const rawMsg = error instanceof Error ? error.message : '';
      if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `This domain (${window.location.hostname}) is not authorized in Firebase Authentication. Add it under Authorized domains in the Firebase Console.`
        );
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError('Google sign-in was cancelled. Please try again.');
      } else if (code === 'auth/android-plugin-missing') {
        setAuthError(
          rawMsg ||
            'Native Google Sign-In plugin is not bundled in this installed APK version. Install the latest Pardais Party update, or recover/sign in via Email OTP below to access your exact same Google account.'
        );
      } else if (rawMsg && !rawMsg.toLowerCase().includes('internal error')) {
        setAuthError(rawMsg);
      } else {
        setAuthError(
          'Google sign-in could not complete. Try again, or use "Forgot / Recover Password" with your Google email to access your exact same account.'
        );
      }
    } finally {
      setAuthBusy(false);
    }
  };
  useEffect(() => {
    if (authOtpCooldown <= 0) return;
    const t = window.setInterval(() => {
      setAuthOtpCooldown((sec) => (sec <= 1 ? 0 : sec - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [authOtpCooldown]);

  const switchAuthMode = (nextMode: 'login' | 'signup' | 'forgot') => {
    setAuthMode(nextMode);
    setAuthOtpStep('form');
    setAuthOtpInput('');
    setAuthPreviewOtp('');
    setAuthError('');
    setAuthInfo('');
  };

  const requestAuthOtp = async (purpose: 'signup' | 'forgot') => {
    const cleanEmail = authEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setAuthError('Please enter a valid email address.');
      return;
    }
    if (purpose === 'signup') {
      if (authName.trim().length < 2) {
        setAuthError('Please enter your full name (at least 2 characters).');
        return;
      }
      if (authPassword.length < 6) {
        setAuthError('Password must be at least 6 characters long.');
        return;
      }
      if (authPassword !== authConfirm) {
        setAuthError('Password and Confirm Password do not match.');
        return;
      }
      if (!acceptTerms || !acceptPrivacy) {
        setAuthError('Please accept the Terms & Conditions and Privacy Policy to continue.');
        return;
      }
    }

    setAuthBusy(true);
    setAuthError('');
    setAuthInfo('');
    setAuthPreviewOtp('');
    try {
      const res = await api.post('/api/auth/email/send-otp', {
        email: cleanEmail,
        purpose,
        displayName: authName.trim(),
      });
      setAuthOtpStep('otp');
      setAuthOtpInput('');
      setAuthOtpCooldown(Number(res.data?.cooldownSec || 30));
      setAuthInfo(String(res.data?.message || `A 6-digit OTP was sent to ${cleanEmail}.`));
      if (res.data?.devOtp) {
        setAuthPreviewOtp(String(res.data.devOtp));
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not send verification OTP.');
    } finally {
      setAuthBusy(false);
    }
  };

  const persistRememberedEmail = (email: string) => {
    try {
      if (rememberMe) {
        localStorage.setItem('pardaisPartyRememberedCredentials', JSON.stringify({ email, remember: true }));
      } else {
        localStorage.removeItem('pardaisPartyRememberedCredentials');
      }
    } catch {
      // ignore storage errors
    }
  };

  const submitEmailAuth = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (authBusy) return;
    const cleanEmail = authEmail.trim().toLowerCase();

    if (authMode === 'login') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        setAuthError('Please enter a valid email address.');
        return;
      }
      if (!authPassword) {
        setAuthError('Please enter your password.');
        return;
      }
      setAuthBusy(true);
      setAuthError('');
      setAuthInfo('');
      try {
        const res = await api.post('/api/auth/email/login', {
          email: cleanEmail,
          password: authPassword,
        });
        persistRememberedEmail(cleanEmail);
        await completeEmailAuthSession({
          customToken: res.data?.customToken,
          sessionToken: res.data?.sessionToken,
          uid: res.data?.uid,
          email: cleanEmail,
          password: authPassword,
          displayName: res.data?.displayName,
          photoURL: res.data?.photoURL,
          rememberMe,
          isNewSignup: false,
        });
        setAuthPassword('');
      } catch (err: any) {
        const code = err?.code || '';
        if (code === 'auth/operation-not-allowed') {
          setAuthError('Your password was verified on the server. On Railway production this signs in automatically; for local preview, enable Email/Password in Firebase Console.');
        } else {
          setAuthError(err instanceof Error ? err.message : 'Could not log in. Please check your email and password.');
        }
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    if (authMode === 'signup') {
      if (authOtpStep === 'form') {
        await requestAuthOtp('signup');
        return;
      }
      const cleanOtp = authOtpInput.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanOtp)) {
        setAuthError('Please enter the 6-digit OTP sent to your email.');
        return;
      }
      setAuthBusy(true);
      setAuthError('');
      try {
        const res = await api.post('/api/auth/email/verify-signup', {
          email: cleanEmail,
          otp: cleanOtp,
          password: authPassword,
          displayName: authName.trim(),
        });
        persistRememberedEmail(cleanEmail);
        await completeEmailAuthSession({
          customToken: res.data?.customToken,
          sessionToken: res.data?.sessionToken,
          uid: res.data?.uid,
          email: cleanEmail,
          password: authPassword,
          displayName: res.data?.displayName || authName.trim(),
          photoURL: res.data?.photoURL,
          rememberMe,
          isNewSignup: true,
        });
        setAuthPassword('');
        setAuthConfirm('');
        setAuthOtpInput('');
        setAuthPreviewOtp('');
        setAuthOtpStep('form');
      } catch (err: any) {
        const code = err?.code || '';
        if (code === 'auth/operation-not-allowed') {
          setAuthError('OTP verified and account created! On Railway production sign-in completes automatically via Custom Token; in local preview, enable Email/Password in Firebase Console.');
        } else {
          setAuthError(err instanceof Error ? err.message : 'Could not verify OTP and create account.');
        }
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    if (authMode === 'forgot') {
      if (authOtpStep === 'form') {
        await requestAuthOtp('forgot');
        return;
      }
      const cleanOtp = authOtpInput.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanOtp)) {
        setAuthError('Please enter the 6-digit recovery OTP sent to your email.');
        return;
      }
      if (authPassword.length < 6) {
        setAuthError('New password must be at least 6 characters long.');
        return;
      }
      if (authPassword !== authConfirm) {
        setAuthError('New password and Confirm Password do not match.');
        return;
      }
      setAuthBusy(true);
      setAuthError('');
      try {
        const res = await api.post('/api/auth/email/reset-password', {
          email: cleanEmail,
          otp: cleanOtp,
          newPassword: authPassword,
        });
        persistRememberedEmail(cleanEmail);
        if (res.data?.authenticated && (res.data?.sessionToken || res.data?.customToken)) {
          await completeEmailAuthSession({
            customToken: res.data?.customToken,
            sessionToken: res.data?.sessionToken,
            uid: res.data?.uid,
            email: cleanEmail,
            password: authPassword,
            displayName: res.data?.displayName,
            photoURL: res.data?.photoURL,
            rememberMe: true,
            isNewSignup: false,
          });
          setAuthOtpStep('form');
          setAuthOtpInput('');
          setAuthPreviewOtp('');
          setAuthPassword('');
          setAuthConfirm('');
          setAuthInfo('');
        } else {
          setAuthMode('login');
          setAuthOtpStep('form');
          setAuthOtpInput('');
          setAuthPreviewOtp('');
          setAuthPassword('');
          setAuthConfirm('');
          setAuthInfo(String(res.data?.message || 'Password reset successfully! Please log in with your new password.'));
        }
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Could not reset password.');
      } finally {
        setAuthBusy(false);
      }
    }
  };

  const requestProfilePasswordOtp = async () => {
    if (profileOtpBusy) return;
    setProfileOtpBusy(true);
    setProfileOtpHint('');
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) throw new Error('Please sign in first.');
      const res = await api.post('/api/auth/email/send-otp', {
        firebaseToken,
        purpose: 'change_password',
      });
      setOtpStage(true);
      setOtpCode('');
      setNewPassword('');
      if (res.data?.devOtp) {
        setProfileOtpHint(`Local preview OTP: ${res.data.devOtp}`);
      }
      notify(String(res.data?.message || 'Verification OTP sent to your registered email.'));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not send OTP to your email.');
    } finally {
      setProfileOtpBusy(false);
    }
  };

  const confirmProfilePasswordChange = async () => {
    if (profileOtpBusy) return;
    const cleanOtp = otpCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      notify('Enter the 6-digit OTP sent to your email.');
      return;
    }
    if (newPassword.length < 6) {
      notify('New password must be at least 6 characters.');
      return;
    }
    setProfileOtpBusy(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) throw new Error('Please sign in first.');
      const res = await api.post('/api/auth/email/change-password', {
        firebaseToken,
        otp: cleanOtp,
        newPassword,
      });
      setOtpStage(false);
      setOtpCode('');
      setNewPassword('');
      setProfileOtpHint('');
      notify(String(res.data?.message || 'Password updated successfully!'));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setProfileOtpBusy(false);
    }
  };
  const [search, setSearch] = useState('');
  const [liked, setLiked] = useState<number[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState('');

  const noticeTimerRef = useRef<number | null>(null);

  const liveBannerTimerRef = useRef<number | null>(null);
  const notificationPrefsRef = useRef<NotificationPreferences>(notificationPrefs);
  const activeTabRef = useRef(active);
  useEffect(() => { notificationPrefsRef.current = notificationPrefs; }, [notificationPrefs]);
  useEffect(() => { activeTabRef.current = active; }, [active]);

  const loadNotificationsAndPrefs = useCallback(async () => {
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) return;
      const res = await api.post('/api/notifications/list', { firebaseToken, limit: 80 });
      if (Array.isArray(res.data?.notifications)) {
        setNotifications(res.data.notifications);
      }
      if (res.data?.preferences) {
        setNotificationPrefs({ ...DEFAULT_NOTIFICATION_PREFS, ...res.data.preferences });
      }
    } catch {
      // ignore transient network error
    }
  }, []);

  const loadChatUnreadCount = useCallback(async () => {
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) return;
      const res = await api.post('/api/chat/inbox', { firebaseToken });
      const totalUnread = Number(res.data?.totalUnread || 0);
      const incomingReqs = Array.isArray(res.data?.requests)
        ? res.data.requests.filter((r: any) => r.direction === 'incoming').length
        : 0;
      setChatUnreadCount(totalUnread + incomingReqs);
    } catch {
      // ignore
    }
  }, []);

  const handlePullRefresh = useCallback(async () => {
    const tasks: Promise<any>[] = [
      loadPublicConfig(),
      api.get('/api/live/active').then((response) => {
        const rawLives = Array.isArray(response.data?.lives) ? response.data.lives : [];
        const seenLiveOwners = new Set<string>();
        const nextLives = rawLives.filter((item: any) => {
          const owner = String(item?.ownerUid || '');
          if (owner && seenLiveOwners.has(owner)) return false;
          if (owner) seenLiveOwners.add(owner);
          return true;
        });
        setActiveLiveStreams((prev) => (sameSerialized(prev, nextLives) ? prev : nextLives));
      }).catch(() => undefined),
      api.get('/api/party/rooms').then((response) => {
        const items = Array.isArray(response.data?.rooms) ? response.data.rooms : [];
        const seenRoomOwners = new Set<string>();
        const publicRooms = items.filter((room: any) => {
          if (room.privacy === 'Private') return false;
          const owner = String(room?.ownerUid || '');
          if (owner && seenRoomOwners.has(owner)) return false;
          if (owner) seenRoomOwners.add(owner);
          return true;
        });
        setPartyRooms((prev) => (sameSerialized(prev, publicRooms) ? prev : publicRooms));
        setRoomsLoading(false);
      }).catch(() => undefined),
    ];
    if (auth.currentUser) {
      tasks.push(
        refreshWallet(),
        refreshPkProfileData(),
        loadNotificationsAndPrefs(),
        loadChatUnreadCount(),
        loadCoupleStatus(),
      );
    }
    await Promise.allSettled(tasks);
  }, [
    loadPublicConfig,
    refreshWallet,
    refreshPkProfileData,
    loadNotificationsAndPrefs,
    loadChatUnreadCount,
    loadCoupleStatus,
  ]);

  const markNotificationRead = useCallback(async (notificationId: string) => {
    setNotifications((v) => v.map((n) => (String(n.id) === String(notificationId) ? { ...n, read: true } : n)));
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) return;
      await api.post('/api/notifications/mark-read', { firebaseToken, notificationId });
    } catch {
      // ignore
    }
  }, []);

  const markAllRead = useCallback(async () => {
    setNotifications((v) => v.map((n) => ({ ...n, read: true })));
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) return;
      await api.post('/api/notifications/mark-read', { firebaseToken, all: true });
    } catch {
      // ignore
    }
  }, []);

  const showFloatingPushBanner = useCallback((item: any) => {
    setLivePushBanner(item);
    if (liveBannerTimerRef.current !== null) {
      window.clearTimeout(liveBannerTimerRef.current);
    }
    liveBannerTimerRef.current = window.setTimeout(() => {
      setLivePushBanner(null);
      liveBannerTimerRef.current = null;
    }, 5200);
  }, []);

  const handleOpenNotificationAction = useCallback(async (item: any) => {
    if (item?.id) void markNotificationRead(String(item.id));
    setNotificationOpen(false);
    setLivePushBanner(null);
    const actionType = String(item?.actionType || '').toLowerCase();
    const actionTarget = String(item?.actionTarget || '').trim();
    if (actionType === 'chat') {
      if (item?.type === 'Voice Call') {
        void api
          .post('/api/chat/call/poll', { firebaseToken: await auth.currentUser?.getIdToken().catch(() => '') })
          .then((res) => {
            const incoming = res.data?.incoming;
            if (incoming?.callId && !activeVoiceCallRef.current) {
              setActiveVoiceCall({
                callId: String(incoming.callId),
                channel: String(incoming.channel || `ppcall_${incoming.callId}`),
                direction: 'incoming',
                phase: 'ringing',
                peer: {
                  uid: String(incoming.fromUid || actionTarget),
                  displayName: String(incoming.callerProfile?.displayName || item?.actorName || 'Pardais Member'),
                  photoURL: String(incoming.callerProfile?.photoURL || item?.actorPhoto || ''),
                  level: Number(incoming.callerProfile?.level ?? 0),
                  vipLabel: String(incoming.callerProfile?.vipLabel || ''),
                },
                startedAtMs: Number(incoming.ts || Date.now()),
              });
            }
          })
          .catch(() => undefined);
      }
      if (actionTarget) {
        setChatInitialTarget({
          uid: actionTarget,
          displayName: String(item?.actorName || item?.title || 'Pardais Member'),
          username: 'member',
          photoURL: String(item?.actorPhoto || ''),
          publicId: actionTarget.slice(0, 8),
          level: 0,
          vipLabel: '',
          chatStatus: item?.type === 'Message Request' ? 'pending_incoming' : 'chat',
        });
      }
      selectAppTab('Chat');
      return;
    }
    if (actionType === 'party') {
      let room = partyRooms.find((r: any) => String(r.roomId || r.id) === actionTarget);
      if (!room && actionTarget) {
        try {
          const res = await api.get('/api/party/rooms');
          const fetchedRooms = Array.isArray(res.data?.rooms) ? res.data.rooms : [];
          if (fetchedRooms.length) {
            setPartyRooms(fetchedRooms.filter((r: any) => r.privacy !== 'Private'));
          }
          room = fetchedRooms.find(
            (r: any) => String(r.roomId || r.id) === actionTarget || String(r.hostUid || '') === actionTarget
          );
        } catch {
          // fallback to Rooms tab
        }
      }
      if (room) {
        setActivePartyId(room.roomId || room.id);
        setActivePartyTitle(room.title || 'Party Room');
        setActivePartyLayout(Number(room.seats || 8));
        setActivePartyIsHost(Boolean(auth.currentUser?.uid && room.hostUid === auth.currentUser.uid));
        setActivePartyCover(room.coverUrl || '');
        setActivePartyHost({
          uid: room.hostUid,
          name: room.hostName,
          photoURL: room.hostPhoto || '',
          level: Number(room.hostLevel ?? 0),
          vipLabel: room.hostVipLabel || '',
        });
        setLiveExperience('party');
      } else {
        selectAppTab('Rooms');
      }
      return;
    }
    if (actionType === 'live') {
      let stream = activeLiveStreams.find(
        (s: any) => String(s.streamId || s.id) === actionTarget || String(s.hostUid || '') === actionTarget
      );
      if (!stream && actionTarget) {
        try {
          const res = await api.get('/api/live/streams');
          const fetchedStreams = Array.isArray(res.data?.streams) ? res.data.streams : [];
          if (fetchedStreams.length) {
            setActiveLiveStreams(fetchedStreams);
          }
          stream = fetchedStreams.find(
            (s: any) => String(s.streamId || s.id) === actionTarget || String(s.hostUid || '') === actionTarget
          );
        } catch {
          // fallback to Live tab
        }
      }
      if (stream) {
        setViewerHost({
          id: stream.streamId || stream.id,
          streamId: stream.streamId || stream.id,
          hostUid: stream.hostUid,
          name: stream.hostName || 'Host',
          title: stream.title || 'Live',
          level: Number(stream.hostLevel ?? 0),
          vip: stream.hostVipLabel || '',
          dp: stream.hostPhoto || 'P',
        });
        setLiveExperience('viewer');
      } else {
        selectAppTab('Live');
      }
      return;
    }
    if (actionType === 'reels') {
      selectAppTab('Reels');
      return;
    }
    if (actionType === 'wallet') {
      selectAppTab('Wallet');
      return;
    }
    if (actionType === 'profile') {
      if (actionTarget && actionTarget !== auth.currentUser?.uid) {
        setSelectedPublicUser({
          id: actionTarget.slice(0, 8),
          uid: actionTarget,
          username: 'member',
          name: String(item?.actorName || item?.title || 'Pardais Member'),
          dp: item?.actorPhoto ? resolveMediaUrl(String(item.actorPhoto)) : '',
          level: 0,
          vip: '',
        });
      } else {
        selectAppTab('Profile');
      }
      return;
    }
    if (actionType === 'settings') {
      setSettingsSection(actionTarget === 'kyc' ? 'KYC Verification' : 'Notifications');
      setSettingsOpen(true);
      return;
    }
  }, [activeLiveStreams, markNotificationRead, partyRooms, selectAppTab]);

  // Sync phone home-screen icon badge dot with unread notifications + chats
  useEffect(() => {
    const unreadNotifs = notifications.filter((n) => !n.read).length;
    syncAppBadgeCount(unreadNotifs + chatUnreadCount);
  }, [notifications, chatUnreadCount]);

  const pollIncomingVoiceCall = useCallback(async () => {
    try {
      const firebaseToken = await auth.currentUser?.getIdToken().catch(() => '');
      if (!firebaseToken) return;
      const res = await api.post('/api/chat/call/poll', { firebaseToken });
      const incoming = res.data?.incoming;
      if (!incoming?.callId) return;
      setActiveVoiceCall((prev) => {
        if (prev) return prev;
        return {
          callId: String(incoming.callId),
          channel: String(incoming.channel || `ppcall_${incoming.callId}`),
          direction: 'incoming',
          phase: 'ringing',
          peer: {
            uid: String(incoming.fromUid || incoming.callerProfile?.uid || ''),
            displayName: String(incoming.callerProfile?.displayName || 'Pardais Member'),
            photoURL: String(incoming.callerProfile?.photoURL || ''),
            level: Number(incoming.callerProfile?.level ?? 0),
            vipLabel: String(incoming.callerProfile?.vipLabel || ''),
          },
          startedAtMs: Number(incoming.ts || Date.now()),
        };
      });
    } catch {
      // ignore polling error
    }
  }, []);

  // Connect real-time WebSocket & subscribe to live notifications + outside-the-app device push
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!uid) {
      realtimeClient.disconnect();
      setNotifications([]);
      setChatUnreadCount(0);
      setLivePushBanner(null);
      setActiveVoiceCall(null);
      syncAppBadgeCount(0);
      return;
    }

    realtimeClient.connect(uid);
    void loadNotificationsAndPrefs();
    void loadChatUnreadCount();
    void pollIncomingVoiceCall();
    setBrowserPushPerm(getBrowserNotificationPermission());
    void syncDevicePushSubscriptionSilently();

    const offNotif = realtimeClient.on('notification:new', (payload: any) => {
      if (!payload?.id) return;
      if (payload.type === 'Voice Call') {
        void pollIncomingVoiceCall();
      }
      setNotifications((prev) => {
        if (prev.some((n) => String(n.id) === String(payload.id))) return prev;
        return [payload, ...prev].slice(0, 100);
      });
      const prefs = notificationPrefsRef.current;
      if (prefs.soundEnabled) {
        playNotificationChime();
      }
      // Show sleek floating push banner in-app
      const isChatMsgOnChatTab = payload.category === 'messages' && activeTabRef.current === 'Chat';
      if (!isChatMsgOnChatTab) {
        showFloatingPushBanner(payload);
      }
      // Real Android / OS system tray notification banner (with click-to-join metadata)
      if (prefs.pushEnabled) {
        showNativeBrowserNotification(
          String(payload.title || 'Pardais Party'),
          String(payload.body || ''),
          {
            tag: String(payload.tag || payload.id),
            actionType: String(payload.actionType || 'notifications'),
            actionTarget: String(payload.actionTarget || ''),
            actorUid: String(payload.actorUid || ''),
            actorName: String(payload.actorName || ''),
            actorPhoto: String(payload.actorPhoto || ''),
            notificationId: String(payload.id || ''),
            allowWhileVisible: !isChatMsgOnChatTab,
          },
        );
      }
    });

    const offRead = realtimeClient.on('notification:read', (payload: any) => {
      const id = String(payload?.id || '');
      if (!id) return;
      setNotifications((prev) => prev.map((n) => (String(n.id) === id ? { ...n, read: true } : n)));
    });

    const offReadAll = realtimeClient.on('notification:read_all', () => {
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    });

    const offPrefs = realtimeClient.on('notification:prefs_updated', (payload: any) => {
      if (payload && typeof payload === 'object') {
        setNotificationPrefs({ ...DEFAULT_NOTIFICATION_PREFS, ...payload });
      }
    });

    const offChatMsg = realtimeClient.on('chat:message', (payload: any) => {
      if (payload?.fromUid && payload.fromUid !== uid && activeTabRef.current !== 'Chat') {
        setChatUnreadCount((c) => c + 1);
      }
    });

    const offChatReq = realtimeClient.on('chat:request', () => {
      if (activeTabRef.current !== 'Chat') {
        setChatUnreadCount((c) => c + 1);
      }
    });

    const offCallIncoming = realtimeClient.on('chat:call_incoming', (payload: any) => {
      const callId = String(payload?.callId || '').trim();
      const fromUid = String(payload?.fromUid || '').trim();
      if (!callId || !fromUid || fromUid === uid) return;
      const existing = activeVoiceCallRef.current;
      if (existing) {
        if (existing.callId !== callId) {
          realtimeClient.sendCallDecline(fromUid, callId, 'busy');
        }
        return;
      }
      const caller = payload?.callerProfile || {};
      setActiveVoiceCall({
        callId,
        channel: String(payload?.channel || `ppcall_${callId}`),
        direction: 'incoming',
        phase: 'ringing',
        peer: {
          uid: fromUid,
          displayName: String(caller.displayName || 'Pardais Member'),
          photoURL: String(caller.photoURL || ''),
          level: typeof caller.level === 'number' ? caller.level : undefined,
          vipLabel: String(caller.vipLabel || ''),
          verifiedTag: Boolean(caller.verifiedTag),
        },
        startedAtMs: Number(payload?.ts || Date.now()),
      });
      realtimeClient.sendCallRinging(fromUid, callId);
    });

    const offCallAccepted = realtimeClient.on('chat:call_accepted', (payload: any) => {
      const callId = String(payload?.callId || '').trim();
      if (!callId) return;
      setActiveVoiceCall((prev) => {
        if (!prev || prev.callId !== callId) return prev;
        return {
          ...prev,
          phase: prev.phase === 'ringing' ? 'connecting' : prev.phase,
          channel: String(payload?.channel || prev.channel),
        };
      });
    });

    const offCallEnded = realtimeClient.on('chat:call_ended', (payload: any) => {
      const callId = String(payload?.callId || '').trim();
      if (!callId) return;
      if (activeVoiceCallRef.current?.callId !== callId) return;
      const reason = String(payload?.reason || 'ended');
      setActiveVoiceCall(null);
      setNotice(
        reason === 'declined'
          ? 'Call declined.'
          : reason === 'busy'
            ? 'Member is busy on another call.'
            : reason === 'cancelled' || reason === 'missed'
              ? 'Missed voice call.'
              : 'Voice call ended.',
      );
    });

    const offCallPeerState = realtimeClient.on('chat:call_peer_state', (payload: any) => {
      const callId = String(payload?.callId || '').trim();
      if (!callId) return;
      setActiveVoiceCall((prev) => {
        if (!prev || prev.callId !== callId) return prev;
        return { ...prev, peerMuted: Boolean(payload?.muted) };
      });
    });

    const offReady = realtimeClient.on('realtime:ready', () => {
      void loadNotificationsAndPrefs();
      void loadChatUnreadCount();
      void pollIncomingVoiceCall();
      void syncDevicePushSubscriptionSilently();
    });

    const onVisibilityPollCall = () => {
      if (document.visibilityState === 'visible') {
        void pollIncomingVoiceCall();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityPollCall);

    // Listen for Service Worker push notification click messages (warm app)
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'PARDAIS_PUSH_CLICK') {
        void handleOpenNotificationAction({
          id: event.data.notificationId,
          actionType: event.data.actionType,
          actionTarget: event.data.actionTarget,
          actorUid: event.data.actorUid,
          actorName: event.data.actorName,
          actorPhoto: event.data.actorPhoto,
        });
      }
    };
    navigator.serviceWorker?.addEventListener?.('message', onSwMessage);

    // Handle deep link from push click cold open (?open=live&target=...)
    try {
      const params = new URLSearchParams(window.location.search);
      const openType = params.get('open');
      const target = params.get('target') || '';
      const actorName = params.get('actorName') || '';
      const nid = params.get('nid') || '';
      if (openType) {
        void handleOpenNotificationAction({
          id: nid,
          actionType: openType,
          actionTarget: target,
          actorName,
        });
        params.delete('open');
        params.delete('target');
        params.delete('actorName');
        params.delete('nid');
        const clean = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', clean);
      }
    } catch {
      // ignore
    }

    return () => {
      offNotif();
      offRead();
      offReadAll();
      offPrefs();
      offChatMsg();
      offChatReq();
      offCallIncoming();
      offCallAccepted();
      offCallEnded();
      offCallPeerState();
      offReady();
      document.removeEventListener('visibilitychange', onVisibilityPollCall);
      navigator.serviceWorker?.removeEventListener?.('message', onSwMessage);
    };
  }, [firebaseUser?.uid, handleOpenNotificationAction, loadChatUnreadCount, loadNotificationsAndPrefs, pollIncomingVoiceCall, showFloatingPushBanner]);

  const notify = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice('');
      noticeTimerRef.current = null;
    }, 2600);
  }, []);

  const handlePopOutSystemPip = useCallback(async () => {
    if (!liveExperience) return;
    const activeTitle =
      liveExperience === 'party'
        ? activePartyTitle || 'Pardais Party Room'
        : liveExperience === 'solo'
          ? soloLiveTitle || 'Pardais Party Live'
          : viewerHost?.title || viewerHost?.name || 'Pardais Party Live';
    const activeSub =
      liveExperience === 'party'
        ? `Host: ${activePartyHost?.name || 'Party Host'} · Audio Live`
        : liveExperience === 'solo'
          ? 'Your broadcast is LIVE · Tap to return'
          : `Watching ${viewerHost?.name || 'Host'} · Live`;
    const res = await requestSystemPictureInPicture({
      title: activeTitle,
      subtitle: activeSub,
      mode: liveExperience,
      onReturnToApp: () => setLiveMinimized(false),
    });
    if (res.ok) {
      notify(
        res.method === 'android-pip'
          ? 'Mini-window active! Switch apps freely & tap mini-window to return.'
          : 'Floating Picture-in-Picture mini-window opened!',
      );
    } else {
      notify('Broadcast minimized in-app! Audio stays live while you browse.');
    }
  }, [liveExperience, activePartyTitle, soloLiveTitle, viewerHost, activePartyHost, notify]);

  const handleGrantInitialMediaAccess = useCallback(async () => {
    setMediaOnboardingBusy(true);
    setMediaOnboardingError('');
    unlockAgoraAudioPlayback();
    const res = await requestInitialAppMediaPermissions();
    setMediaOnboardingBusy(false);
    if (res.micGranted) {
      setMediaOnboardingOpen(false);
      setMediaOnboardingDenied(false);
      setMediaOnboardingIframeBlocked(false);
      notify(
        res.camGranted
          ? 'Microphone & Camera access granted — ready for Rooms, Live & Calls.'
          : 'Microphone access granted — ready for Rooms, Live & Calls.',
      );
      return;
    }
    setMediaOnboardingIframeBlocked(Boolean(res.iframeBlocked));
    setMediaOnboardingDenied(Boolean(res.denied && !res.iframeBlocked));
    setMediaOnboardingError(
      res.errorMessage || 'Please allow Microphone & Camera access in your browser/device settings.',
    );
  }, [notify]);

  const handleStartVoiceCall = useCallback(
    async (person: ChatPerson) => {
      if (!firebaseUser?.uid) {
        notify('Please sign in first.');
        return;
      }
      if (!person?.uid || person.uid === firebaseUser.uid) {
        notify('Select a valid member to call.');
        return;
      }
      if (activeVoiceCallRef.current) {
        if (activeVoiceCallRef.current.peer.uid === person.uid) {
          notify('Voice call is already active.');
        } else {
          notify('Finish your current call before starting another.');
        }
        return;
      }
      const callId = `call_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const channel = `ppcall_${callId}`;
      const callerProfile = {
        uid: firebaseUser.uid,
        displayName: profileName || 'Pardais Member',
        photoURL: profilePhoto || '',
        level: myLevel,
        vipLabel: myVipLabel,
        verifiedTag: isVerifiedTag,
      };
      setActiveVoiceCall({
        callId,
        channel,
        direction: 'outgoing',
        phase: 'ringing',
        peer: {
          uid: person.uid,
          displayName: person.displayName || 'Pardais Member',
          photoURL: person.photoURL || '',
          level: person.level,
          vipLabel: person.vipLabel,
          verifiedTag: person.verifiedTag,
        },
        startedAtMs: Date.now(),
      });
      realtimeClient.sendCallInvite(person.uid, callId, channel, callerProfile);

      try {
        const firebaseToken = await auth.currentUser?.getIdToken();
        if (!firebaseToken) throw new Error('Please sign in first.');
        const res = await api.post('/api/chat/call/start', {
          firebaseToken,
          targetUid: person.uid,
          callId,
          callerProfile,
        });
        if (res.data?.channel) {
          setActiveVoiceCall((prev) =>
            prev && prev.callId === callId ? { ...prev, channel: String(res.data.channel) } : prev,
          );
        }
      } catch (err) {
        setActiveVoiceCall((prev) => (prev?.callId === callId ? null : prev));
        realtimeClient.sendCallCancel(person.uid, callId);
        notify(err instanceof Error ? err.message : 'Could not start voice call.');
      }
    },
    [firebaseUser?.uid, isVerifiedTag, myLevel, myVipLabel, notify, profileName, profilePhoto],
  );
  const [profileImageBusy,setProfileImageBusy]=useState(false);
  const [profileImageStatus,setProfileImageStatus]=useState('');
  const [profileImageError,setProfileImageError]=useState('');
  const avatarFileRef=useRef<HTMLInputElement>(null);
  const coverFileRef=useRef<HTMLInputElement>(null);
  const profilePhotoVersionRef=useRef<string>('');
  const profileCoverVersionRef=useRef<string>('');
  const uploadProfileImage = async (event: React.ChangeEvent<HTMLInputElement>, kind:'avatar'|'cover') => {
    const file=event.target.files?.[0];
    event.target.value='';
    if(!file)return;
    if(!firebaseUser){notify('Please sign in first');return;}
    if(!file.type.startsWith('image/')){notify('Choose an image file');return;}
    const previousPhoto=profilePhoto;
    const previousCover=profileCover;
    setProfileImageBusy(true);
    setProfileImageError('');
    setProfileImageStatus('Preparing image…');
    try{
      const imageData=await new Promise<{dataBase64:string;dataUrl:string;contentType:'image/jpeg';byteLength:number}>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onerror=()=>reject(new Error('Could not read the selected image.'));
        reader.onload=()=>{
          const source=String(reader.result||'');
          const img=new Image();
          img.onerror=()=>reject(new Error('This image could not be opened.'));
          img.onload=()=>{
            const maxDim=kind==='avatar'?512:1200;
            const maxDataUrlLen=kind==='avatar'?360_000:540_000;
            let scale=Math.min(1,maxDim/Math.max(img.width||1,img.height||1));
            const canvas=document.createElement('canvas');
            const context=canvas.getContext('2d');
            if(!context)return reject(new Error('Image processing is not supported on this device.'));

            let jpeg='';
            const qualities=[0.84,0.74,0.64,0.54,0.44];
            for(let pass=0;pass<3;pass++){
              canvas.width=Math.max(1,Math.round((img.width||1)*scale));
              canvas.height=Math.max(1,Math.round((img.height||1)*scale));
              context.clearRect(0,0,canvas.width,canvas.height);
              context.drawImage(img,0,0,canvas.width,canvas.height);
              for(const q of qualities){
                jpeg=canvas.toDataURL('image/jpeg',q);
                if(jpeg.length<=maxDataUrlLen)break;
              }
              if(jpeg.length<=maxDataUrlLen)break;
              scale*=0.78;
            }
            if(!jpeg||!jpeg.includes(','))return reject(new Error('Could not compress image.'));
            const base64=jpeg.split(',')[1]||'';
            const byteLength=Math.floor((base64.length*3)/4);
            if(!base64||jpeg.length>720_000||byteLength>540_000){
              return reject(new Error('Image is still too large after compression. Please choose a smaller photo.'));
            }
            resolve({dataBase64:base64,dataUrl:jpeg,contentType:'image/jpeg',byteLength});
          };
          img.src=source;
        };
        reader.readAsDataURL(file);
      });

      const version=`v${Date.now().toString(36)}${Math.random().toString(36).slice(2,8)}`;
      const canonicalMediaUrl=`/api/profile/media/${encodeURIComponent(firebaseUser.uid)}/${kind}?v=${encodeURIComponent(version)}`;

      // Show immediately so user gets instant visual confirmation
      if(kind==='avatar')setProfilePhoto(imageData.dataUrl);else setProfileCover(imageData.dataUrl);

      setProfileImageStatus('Saving permanently to Firestore…');

      let firestoreDirectSaved=false;
      let serverSaved=false;
      let firstError: unknown=null;

      // 1) Save directly to Firestore ppUserMedia/{uid}_{kind} + ppUsers/{uid}
      try{
        await saveProfileMediaToFirestore(
          firebaseUser,
          kind,
          imageData.contentType,
          imageData.dataBase64,
          version,
          imageData.byteLength,
          canonicalMediaUrl
        );
        firestoreDirectSaved=true;
      }catch(err){
        firstError=err;
        console.warn('Direct Firestore media save error:',err);
      }

      // 2) Also persist & broadcast via backend Admin SDK (updates active Live/Party/PK rooms)
      try{
        const firebaseToken=await firebaseUser.getIdToken();
        const response=await api.post('/api/profile/upload',{
          firebaseToken,
          kind,
          contentType:imageData.contentType,
          dataBase64:imageData.dataBase64,
          version
        });
        if(response.data?.uploaded){
          serverSaved=true;
        }
      }catch(err){
        if(!firstError)firstError=err;
        console.warn('Backend profile media sync warning:',err);
      }

      if(!firestoreDirectSaved&&!serverSaved){
        if(kind==='avatar')setProfilePhoto(previousPhoto);else setProfileCover(previousCover);
        throw firstError instanceof Error?firstError:new Error('Could not save image to Firestore.');
      }

      if(kind==='avatar'){
        profilePhotoVersionRef.current=version;
        setProfilePhoto(imageData.dataUrl);
      }else{
        profileCoverVersionRef.current=version;
        setProfileCover(imageData.dataUrl);
      }
      setProfileImageStatus('');
      notify(kind==='avatar'?'Profile picture saved permanently':'Cover picture saved permanently');
    }catch(e){
      const message=e instanceof Error?e.message:'Could not save image.';
      setProfileImageStatus('');
      setProfileImageError(message);
      notify(message);
    }finally{setProfileImageBusy(false);}
  };
  useEffect(() => {
    try {
      document.documentElement.lang = appLanguage;
      localStorage.setItem('pp_app_language', appLanguage);
    } catch {
      // Non-fatal storage/DOM fallback
    }
  }, [appLanguage]);

  const updateLocalePreferences = async (next: { language?: string; countryCode?: string }) => {
    const nextLang = next.language !== undefined ? normalizeLanguageCode(next.language) : undefined;
    if (nextLang !== undefined) {
      setAppLanguage(nextLang);
      try {
        localStorage.setItem('pp_app_language', nextLang);
      } catch {}
    }
    const rawCountry = next.countryCode;
    if (rawCountry !== undefined && rawCountry !== 'AUTO') {
      const clean = normalizeCountryCode(rawCountry);
      if (clean) {
        setProfileCountryCode(clean);
        setProfileCountryAuto(false);
      }
    }
    if (!firebaseUser) {
      if (nextLang !== undefined) {
        const langOpt = getLanguageOption(nextLang);
        notify(`Language updated to ${langOpt.nativeName} (${langOpt.name})`);
      }
      return;
    }
    setLocaleSaveBusy(true);
    try {
      const updated = await updateUserProfile(firebaseUser, {
        ...(nextLang !== undefined ? { language: nextLang } : {}),
        ...(rawCountry !== undefined
          ? {
              countryCode: rawCountry === 'AUTO' ? 'AUTO' : normalizeCountryCode(rawCountry),
              ...(rawCountry !== 'AUTO' ? { countryName: getCountryName(rawCountry) } : {}),
            }
          : {}),
      });
      if (updated) {
        const resolvedCode = resolveDisplayCountryCode(updated);
        if (resolvedCode) setProfileCountryCode(resolvedCode);
        if (updated.registeredCountryCode) setRegisteredCountryCode(normalizeCountryCode(updated.registeredCountryCode));
        if (updated.loginCountryCode) setLoginCountryCode(normalizeCountryCode(updated.loginCountryCode));
        if (typeof updated.countryAuto === 'boolean') setProfileCountryAuto(updated.countryAuto);
        if (updated.language) setAppLanguage(normalizeLanguageCode(updated.language));
      }
      if (rawCountry === 'AUTO') {
        const autoCode = resolveDisplayCountryCode(updated) || loginCountryCode || registeredCountryCode;
        notify(
          autoCode
            ? `Country synced to detected location: ${countryCodeToFlag(autoCode)} ${getCountryName(autoCode)}`
            : 'Synced country to detected location'
        );
      } else if (rawCountry !== undefined) {
        const clean = normalizeCountryCode(rawCountry);
        if (clean) {
          notify(`Country updated to ${countryCodeToFlag(clean)} ${getCountryName(clean)}`);
        }
      } else if (nextLang !== undefined) {
        const langOpt = getLanguageOption(nextLang);
        notify(`Language updated to ${langOpt.nativeName} (${langOpt.name})`);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save language & country settings.');
    } finally {
      setLocaleSaveBusy(false);
    }
  };

  const saveProfileChanges = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const now = Date.now();
    if (!firebaseUser) { notify('Please sign in before saving your profile'); return; }
    if (!profileName.trim() || !profileUsername.trim()) { notify('Name and username are required'); return; }
    const nameWasChanged = profileName.trim() !== savedProfileName;
    const usernameWasChanged = profileUsername.trim() !== savedProfileUsername;
    if (nameWasChanged && nameChangedAt && now - nameChangedAt < 7 * 86400000) { notify('Name is locked for 7 days after its last change'); return; }
    if (usernameWasChanged && usernameChangedAt && now - usernameChangedAt < 30 * 86400000) { notify('Username is locked for 30 days after its last change'); return; }

    try {
      const cleanCountry = normalizeCountryCode(profileCountryCode);
      const updated = await updateUserProfile(firebaseUser, {
        displayName: profileName.trim(),
        username: profileUsername.trim().replace(/^@+/, '').toLowerCase(),
        bio: profileBio,
        dateOfBirth: profileDob,
        ...(cleanCountry ? { countryCode: cleanCountry, countryName: getCountryName(cleanCountry) } : {}),
        language: normalizeLanguageCode(appLanguage),
      });
      if (updated) {
        const resolvedCode = resolveDisplayCountryCode(updated);
        if (resolvedCode) setProfileCountryCode(resolvedCode);
        if (updated.registeredCountryCode) setRegisteredCountryCode(normalizeCountryCode(updated.registeredCountryCode));
        if (updated.loginCountryCode) setLoginCountryCode(normalizeCountryCode(updated.loginCountryCode));
      }
      if (nameWasChanged) { setSavedProfileName(profileName.trim()); setNameChangedAt(now); }
      if (usernameWasChanged) { setSavedProfileUsername(profileUsername.trim().replace(/^@+/, '').toLowerCase()); setProfileUsername(profileUsername.trim().replace(/^@+/, '').toLowerCase()); setUsernameChangedAt(now); }
      setEditProfileOpen(false);
      notify('Profile saved to your Pardais Party account');
    } catch (error) {
      const firebaseError = error as { code?: string; message?: string };
      console.error('Pardais Party profile update failed', error);
      notify('Profile could not be saved (' + (firebaseError.code || 'unknown') + '). ' + (firebaseError.message || 'Check Firestore rules.'));
    }
  };

  const handleJoinLiveFromStories = useCallback((live: any) => {
    setViewerHost({ id: live.id, hostName: live.hostName || 'Pardais Member', title: live.title || 'Live now' });
    setLiveExperience('viewer');
  }, []);

  const renderHeader = () => (
    <header className="topbar">
      <div className="brand-lockup">
        <img src="/resources/pardais-p-approved.png" alt="Pardais Party" className="brand-icon" />
        <div>
          <strong>
            Pardais <em>Party</em>
          </strong>
          <small>LIVE • CONNECT • CELEBRATE</small>
        </div>
      </div>
      <div className="header-actions">
        <button
          className="icon-btn"
          aria-label="Global Search"
          onClick={() => setSearchOpen(true)}
        >
          <Search />
        </button>
        <button
          className="icon-btn notification"
          aria-label="Notifications"
          onClick={() => setNotificationOpen(true)}
        >
          <Bell />
          {notifications.some(n=>!n.read)&&<i />}
        </button>
        <button
          className="avatar"
          onClick={() => setActive('Profile')}
          aria-label="Open profile"
          style={profilePhoto ? { padding: 0, overflow: 'hidden' } : undefined}
        >
          {profilePhoto ? (
            <img src={profilePhoto} alt={profileName} referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
          ) : (
            (profileName || 'P').slice(0, 1).toUpperCase()
          )}
        </button>
      </div>
    </header>
  );

  const renderHomeScreen = () => {
    const homeCards = (homeCardType === 'Room' ? partyRooms : activeLiveStreams).filter((card:any) => {
      const q = broadcastSearch.trim().toLowerCase();
      return !q || [card.hostName, card.title, card.description].some(value => String(value || '').toLowerCase().includes(q));
    });
    return <div className="alpha-home">
      <div className="alpha-home-top"><div className="alpha-brand"><img src="/resources/pardais-party-app-icon.png" alt="Pardais Party"/><strong>PARDAIS <em>PARTY</em></strong></div><div className="alpha-home-actions"><PWAInstallButton compact onInstalledNotice={notify}/><button aria-label="Settings & Theme" onClick={()=>{setSettingsSection('Appearance');setSettingsOpen(true);}}><Sun/></button><button aria-label="Global Search" onClick={()=>setSearchOpen(true)}><Search/></button><button aria-label="Notifications" onClick={()=>setNotificationOpen(true)}><Bell/>{notifications.some(n=>!n.read)&&<i/>}</button></div></div>
      {browserPushPerm === 'default' && !pushPromptDismissed && (
        <div className="pp-push-enable-bar">
          <div className="pp-push-enable-copy">
            <b>Allow Phone Notifications</b>
            <small>Get Live, Party &amp; Chat banners outside the app and tap to join directly.</small>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              disabled={pushEnableBusy}
              onClick={async () => {
                setPushEnableBusy(true);
                try {
                  const res = await subscribeToDevicePush();
                  setBrowserPushPerm(res.permission);
                  notify(res.message);
                } finally {
                  setPushEnableBusy(false);
                }
              }}
            >
              {pushEnableBusy ? 'Wait…' : 'Allow'}
            </button>
            <button
              type="button"
              aria-label="Dismiss notification prompt"
              style={{ background: 'rgba(255,255,255,0.1)', padding: '6px 8px' }}
              onClick={() => {
                setPushPromptDismissed(true);
                try { localStorage.setItem('ppPushBannerDismissed', '1'); } catch { /* ignore */ }
              }}
            >
              ×
            </button>
          </div>
        </div>
      )}
      {publicAnnouncement && (
        <div className="pp-global-announcement" role="status">
          <Sparkles size={14} />
          <span>{publicAnnouncement}</span>
        </div>
      )}
      {homeAds.length > 0 && (() => {
        const ad = homeAds[0];
        const safeHref = typeof ad.targetUrl === 'string' && /^https:\/\//i.test(ad.targetUrl) ? ad.targetUrl : '';
        const content = (
          <>
            {ad.mediaUrl && <img src={ad.mediaUrl} alt={ad.title} className="pp-home-ad-thumb" referrerPolicy="no-referrer" />}
            <div className="pp-home-ad-copy">
              <span className="pp-home-ad-badge">FEATURED</span>
              <strong>{ad.title}</strong>
              {ad.subtitle && <small>{ad.subtitle}</small>}
            </div>
            {safeHref && <ExternalLink size={15} className="pp-home-ad-ext" />}
          </>
        );
        return safeHref ? (
          <a
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="pp-home-ad-banner"
            onClick={() => {
              api.post('/api/ads/track', { adId: ad.id, event: 'click' }).catch(() => undefined);
            }}
          >
            {content}
          </a>
        ) : (
          <div className="pp-home-ad-banner">{content}</div>
        );
      })()}
      <div className="alpha-feed-tabs">{['Live','Following','For You'].map(tab=><button key={tab} className={homeTab===tab?'active':''} onClick={()=>setHomeTab(tab)}>{tab}</button>)}</div>
      <div className="alpha-shortcuts"><button className="alpha-leaderboard" onClick={()=>{setGlobalRankType('Top Hosts');setGlobalRankingOpen(true);}}><Trophy/> Global Leaderboard</button><button className="alpha-arena" onClick={()=>{setActive('Rooms');}}><Heart/> Party Rooms</button></div>

      <section className="pp-home-twin-tiles" aria-label="Quick Rewards and Coin Agencies">
        <button
          type="button"
          className="pp-home-square-tile is-checkin"
          onClick={() => setCheckinModalOpen(true)}
        >
          <span className="pp-tile-pill">7-Day</span>
          <span className="pp-tile-icon">
            <Gift />
          </span>
          <strong>Daily Check-In</strong>
          <small>50 → 1,500 Coins</small>
        </button>
        <button
          type="button"
          className="pp-home-square-tile is-agencies"
          onClick={() => { setHomeAgencyQuery(''); setAgenciesModalOpen(true); }}
        >
          <span className="pp-tile-pill">{dynamicAgencies.length} Official</span>
          <span className="pp-tile-icon">
            <Crown />
          </span>
          <strong>Coin Seller Agencies</strong>
          <small>Verified Official Sellers</small>
        </button>
      </section>

      <div className="alpha-live-actions home-destination-actions"><button className="alpha-go-live" onClick={()=>setGoLiveOpen(true)}><span><Video/></span><b>GO LIVE<small>Start your solo broadcast</small></b></button><button className="alpha-create-party" onClick={()=>setActive('Rooms')}><span><Headphones/></span><b>ROOMS<small>Explore party rooms</small></b></button></div>

      <HomeStories notify={notify} onJoinLive={handleJoinLiveFromStories}/>
      <section className="alpha-broadcasts"><div className="alpha-broadcast-head"><h2><Radio/> {homeCardType === 'Room' ? 'ACTIVE PARTY ROOMS' : 'LIVE NOW'}</h2><span>{homeCards.length} active</span></div><label className="alpha-broadcast-search"><Search/><input id="broadcast-search" value={broadcastSearch} onChange={e=>setBroadcastSearch(e.target.value)} placeholder={homeCardType === 'Room' ? 'Search active party rooms...' : 'Search active live hosts...'}/></label>
      <div className="home-host-type-tabs">{['Room','Live'].map(type=><button key={type} className={homeCardType===type?'active':''} onClick={()=>setHomeCardType(type)}>{type==='Room'?'ROOMS':'LIVE'}</button>)}</div>
      {homeCards.length > 0 ? <div className="home-host-card-grid">{homeCards.map((card:any)=> {
        const hostName = card.hostName || 'Pardais Member';
        const initials = hostName.trim().split(/\s+/).slice(0,2).map((part:string)=>part[0]).join('').toUpperCase() || 'P';
        const isRoom = homeCardType === 'Room';
        const roomMembers = Array.isArray(card.members) ? card.members : [];
        const seatedMembers = isRoom
          ? (Array.isArray(card.seatedMembers)
              ? card.seatedMembers
              : roomMembers.filter((m:any) => !m?.isHost && m?.seat !== null && m?.seat !== undefined && Number(m.seat) > 0))
          : [];
        const totalViewers = isRoom
          ? Math.max(1, Number(card.viewerCount ?? roomMembers.length ?? 1))
          : Math.max(0, Number(card.viewerCount ?? card.viewers ?? 0));
        return <button key={card.id} className="rm-home-card" onClick={()=>{
          if (isRoom) {
            setActivePartyId(card.id);
            setActivePartyTitle(card.title || 'Party Room');
            setActivePartyLayout(card.seats || 8);
            setActivePartyIsHost(Boolean(auth.currentUser?.uid && card.ownerUid === auth.currentUser.uid));
            setActivePartyCover(String(card.coverUrl || ''));
            setActivePartyHost({
              uid: card.ownerUid,
              name: hostName,
              photoURL: card.hostPhoto || '',
              level: Number(card.hostLevel ?? 0),
              vipLabel: card.hostVip || '',
            });
            setLiveExperience('party');
          }
          else { setViewerHost({id:card.id,hostName,title:card.title || 'Live'}); setLiveExperience('viewer'); }
        }}>
          <div className="rm-cover-bg">
            {card.coverUrl && <img className="rm-cover-img" src={card.coverUrl} alt="" referrerPolicy="no-referrer" />}
            <div className="rm-cover-scrim" />
          </div>
          <div className="rm-home-card-top">
            <span className="rm-live-chip"><span className="rm-eq"><i/><i/><i/></span>{isRoom?'ROOM':'LIVE'}</span>
            <span className="rm-viewer-eye-chip" aria-label={`${totalViewers} viewers watching`} title={`${totalViewers} viewers`}>
              <Eye size={12} />
              <span>{totalViewers.toLocaleString()}</span>
            </span>
          </div>
          <div className="rm-home-card-center">
            <div className="rm-host-dp-ring">
              <div className="rm-host-dp-inner">
                {card.hostPhoto ? <img src={card.hostPhoto} alt={hostName} referrerPolicy="no-referrer" /> : initials}
              </div>
              <span className="rm-host-mic-dot"><Mic2/></span>
            </div>
          </div>
          <div className="rm-home-card-bottom">
            <b>{card.title || (isRoom?'Party Room':'Live Broadcast')}</b>
            <small style={{display:'inline-flex',alignItems:'center',gap:4}}>{hostName}<VerifiedBadge verified={Boolean(card.hostVerified)} size="xs"/></small>
            <div className="rm-home-card-meta">
              {isRoom ? (
                seatedMembers.length > 0 ? (
                  <div className="rm-member-dps" title={`${seatedMembers.length} seated with host`}>
                    {seatedMembers.slice(0, 4).map((m:any, idx:number) => {
                      const mName = String(m?.name || 'Guest');
                      const mInit = mName.trim().slice(0, 1).toUpperCase() || 'G';
                      return <span className="rm-member-dp" key={m?.uid || idx} title={`${mName} · Seat ${m?.seat || ''}`}>{m?.photoURL ? <img src={m.photoURL} alt={mName} referrerPolicy="no-referrer" /> : mInit}</span>;
                    })}
                    {seatedMembers.length > 4 && <span className="rm-member-dp is-more">+{seatedMembers.length - 4}</span>}
                  </div>
                ) : (
                  <span className="rm-seated-empty">0/{card.seats || 8} on seat</span>
                )
              ) : (
                <span className="rm-seated-empty">Live Now</span>
              )}
              <span className="rm-seat-summary">{isRoom ? 'Join →' : 'Watch →'}</span>
            </div>
          </div>
        </button>;
      })}</div> : <div className="alpha-empty-broadcast"><div className="broadcast-signal"><Radio/></div><b>{broadcastSearch ? 'No matching active '+(homeCardType==='Room'?'rooms':'live streams') : 'No '+(homeCardType==='Room'?'active party rooms':'live broadcasts')+' right now'}</b><small>Only real active {homeCardType==='Room'?'party rooms':'live broadcasts'} will appear here. Start one to see it listed.</small></div>}</section>
    </div>;
  };

  const renderLiveScreen = () => (
    <div className="alpha-home live-discovery-screen">
      <div className="alpha-home-top"><div className="alpha-brand"><img src="/resources/pardais-party-app-icon.png" alt="Pardais Party"/><strong>LIVE <em>DISCOVER</em></strong></div><button className="live-go-live-button" onClick={()=>setGoLiveOpen(true)}><Radio/> Go Live</button></div>
      <div className="live-screen-tabs">{['Live','Go Live'].map(t=><button key={t} className={liveView===t?'active':''} onClick={()=>t==='Go Live'?setGoLiveOpen(true):setLiveView('Live')}>{t}</button>)}</div>
      {activeLiveStreams.length ? <div className="home-host-card-grid">{activeLiveStreams.map((live:any)=>{
        const hostName = live.hostName || 'Pardais Member';
        const initials = hostName.trim().slice(0,2).toUpperCase() || 'P';
        const liveViewers = Math.max(0, Number(live.viewerCount ?? live.viewers ?? 0));
        return <button key={live.id} className="rm-home-card" onClick={()=>{setViewerHost({id:live.id,name:hostName,title:live.title||'Live',level:Number(live.hostLevel ?? 0),vip:live.hostVip||'',dp:live.hostPhoto||initials});setLiveExperience('viewer');}}>
          <div className="rm-cover-bg">
            {live.coverUrl && <img className="rm-cover-img" src={live.coverUrl} alt="" referrerPolicy="no-referrer" />}
            <div className="rm-cover-scrim" />
          </div>
          <div className="rm-home-card-top">
            <span className="rm-live-chip"><span className="rm-eq"><i/><i/><i/></span>LIVE</span>
            <span className="rm-viewer-eye-chip" aria-label={`${liveViewers} viewers watching`}><Eye size={12} /><span>{liveViewers.toLocaleString()}</span></span>
          </div>
          <div className="rm-home-card-center"><div className="rm-host-dp-ring"><div className="rm-host-dp-inner">{live.hostPhoto ? <img src={live.hostPhoto} alt={hostName} referrerPolicy="no-referrer" /> : initials}</div><span className="rm-host-mic-dot"><Radio/></span></div></div>
          <div className="rm-home-card-bottom"><b>{hostName}</b><small>{live.title || 'Live Broadcast'}</small><span className="rm-seat-summary">LIVE NOW · Tap to watch</span></div>
        </button>;
      })}</div> : <div className="alpha-empty-broadcast"><Radio/><b>No live broadcasts yet</b><small>Live hosts will appear here as soon as they start broadcasting.</small></div>}
    </div>
  );

  const renderRoomsScreen = () => {
    const q = roomSearch.trim().toLowerCase();
    const regionFiltered = partyRooms.filter((r: any) => {
      const region = String(r.region || 'Pakistan');
      if (roomFilter === 'Pakistan') return region === 'Pakistan';
      if (roomFilter === 'Global') return region === 'Global';
      return true;
    });
    const searched = q
      ? regionFiltered.filter((r: any) =>
          [r.title, r.hostName, r.description, r.region]
            .some(v => String(v || '').toLowerCase().includes(q)),
        )
      : regionFiltered;
    const filtered = roomFilter === 'Trending'
      ? [...searched].sort((a, b) =>
          (Number(b.hostGiftCoins || 0) * 10 + (Array.isArray(b.members) ? b.members.length : 0) * 100) -
          (Number(a.hostGiftCoins || 0) * 10 + (Array.isArray(a.members) ? a.members.length : 0) * 100),
        )
      : searched;
    const ranked = [...filtered]
      .sort((a, b) =>
        Number(b.hostGiftCoins || 0) - Number(a.hostGiftCoins || 0) ||
        Number(b.viewerCount ?? (Array.isArray(b.members) ? b.members.length : 0)) -
          Number(a.viewerCount ?? (Array.isArray(a.members) ? a.members.length : 0)),
      )
      .slice(0, 3);
    const rankedIds = new Set(ranked.map((r: any) => String(r.id)));
    const remainingRooms = filtered.filter((r: any) => !rankedIds.has(String(r.id)));
    const join = (room: any) => {
      setActivePartyId(room.id);
      setActivePartyTitle(room.title || 'Party Room');
      setActivePartyLayout(Number(room.seats || 8));
      setActivePartyIsHost(Boolean(auth.currentUser?.uid && room.ownerUid === auth.currentUser.uid));
      setActivePartyCover(String(room.coverUrl || ''));
      setActivePartyHost({
        uid: room.ownerUid,
        name: room.hostName || 'Host',
        photoURL: room.hostPhoto || '',
        level: Number(room.hostLevel ?? 0),
        vipLabel: room.hostVip || '',
      });
      setLiveExperience('party');
    };
    const openCreate = () => {
      setPartyRoomName('');
      setPartyRoomDescription('');
      setPartyCover('');
      setPartyRegion('Pakistan');
      setShowCreateParty(true);
    };
    const getInitials = (name?: string) =>
      String(name || 'P').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase() || 'P';
    const podiumOrder = [partyLeaders[1], partyLeaders[0], partyLeaders[2]].filter(Boolean);

    return <div className="party-discovery">
      <section className="party-hero"><div className="party-hero-copy"><span className="party-kicker"><Sparkles/> VOICE & SINGING LOUNGE</span><h1>Drop into Live Voice Parties</h1><span className="party-mic">🎙️</span><p>Live singing, DJ beats & fun banter across<br/>4, 8, 12 & 16 guest seats + host lounges!</p><div className="party-hero-actions"><button className="party-create" onClick={openCreate}><Plus/> Create Party</button><button className="party-leaderboard" onClick={()=>{setLeaderCategory('Top Hosts');setShowLeaderboard(true);}}><Trophy/> Leaderboard</button></div></div><div className="party-hero-art"><div className="party-disc">🎶</div><div className="party-live-orb"><span>🎤</span></div><i className="party-orbit-dot">✦</i></div></section>

      <label className="rm-search-wrap">
        <Search />
        <input
          value={roomSearch}
          onChange={e => setRoomSearch(e.target.value)}
          placeholder="Search rooms, hosts or topics…"
          aria-label="Search party rooms"
        />
        {roomSearch && (
          <button type="button" className="rm-search-clear" onClick={() => setRoomSearch('')} aria-label="Clear room search">
            <X size={14} />
          </button>
        )}
      </label>

      <div className="party-filter-row">{[{name:'Trending',icon:'🔥'},{name:'All Parties',icon:'🌟'},{name:'Global',icon:'🌐'},{name:'Pakistan',icon:'🇵🇰'}].map(f=><button key={f.name} className={roomFilter===f.name?'party-filter active':'party-filter'} onClick={()=>setRoomFilter(f.name)}>{f.icon} {f.name}</button>)}</div>

      <section className="party-section">
        <div className="party-section-head">
          <h2><Flame/> TOP HOSTS BY GIFTS</h2>
          <button className="party-mini-link" onClick={()=>{setLeaderCategory('Top Hosts');setShowLeaderboard(true);}}>View ranking <ChevronRight/></button>
        </div>
        {roomsLoading ? (
          <div className="rm-empty-box"><b>Loading active rooms…</b></div>
        ) : ranked.length > 0 ? (
          <div className="rm-top-list">
            {ranked.map((r: any, i: number) => {
              const members = Array.isArray(r.members) ? r.members : [];
              const seatedMembers = Array.isArray(r.seatedMembers)
                ? r.seatedMembers
                : members.filter((m: any) => !m?.isHost && m?.seat !== null && m?.seat !== undefined && Number(m.seat) > 0);
              const totalViewers = Math.max(1, Number(r.viewerCount ?? members.length ?? 1));
              const hostName = r.hostName || 'Pardais Host';
              const rankClass = i === 0 ? 'rank-1' : i === 1 ? 'rank-2' : i === 2 ? 'rank-3' : '';
              const rankLabel = i === 0 ? '👑 TOP 1' : i === 1 ? '🥈 TOP 2' : i === 2 ? '🥉 TOP 3' : `TOP ${i + 1}`;
              return (
                <button className={`rm-top-card ${rankClass}`} key={r.id} onClick={() => join(r)}>
                  <div className="rm-cover-bg">
                    {r.coverUrl && <img className="rm-cover-img" src={r.coverUrl} alt="" referrerPolicy="no-referrer" />}
                    <div className="rm-cover-scrim" />
                  </div>
                  <div className="rm-card-head">
                    <span className="rm-rank-ribbon">{rankLabel}</span>
                    <div className="rm-head-badges">
                      <span className="rm-viewer-eye-chip" title={`${totalViewers} viewers`}>
                        <Eye size={12} />
                        <span>{totalViewers.toLocaleString()}</span>
                      </span>
                      <span className="rm-gift-chip">🎁 {Number(r.hostGiftCoins || 0).toLocaleString()}</span>
                      <span className="rm-live-chip"><span className="rm-eq"><i/><i/><i/></span>LIVE</span>
                    </div>
                  </div>
                  <div className="rm-card-body">
                    <div className="rm-host-dp-ring">
                      <div className="rm-host-dp-inner">
                        {r.hostPhoto ? <img src={r.hostPhoto} alt={hostName} referrerPolicy="no-referrer" /> : getInitials(hostName)}
                      </div>
                      <span className="rm-host-mic-dot"><Mic2/></span>
                    </div>
                    <div className="rm-room-info">
                      <h3>{r.title || 'Party Room'}</h3>
                      <div className="rm-host-line">
                        <span>Host: {hostName}</span>
                        <VerifiedBadge verified={Boolean(r.hostVerified)} size="xs"/>
                        <em className="rm-lv-tag">Lv.{Number(r.hostLevel ?? 0)}</em>
                      </div>
                      {r.description && <p className="rm-room-desc">{r.description}</p>}
                    </div>
                  </div>
                  <div className="rm-card-foot">
                    <div className="rm-members-block">
                      {seatedMembers.length > 0 && (
                        <div className="rm-member-dps" title={`${seatedMembers.length} seated with host`}>
                          {seatedMembers.slice(0, 6).map((m: any, idx: number) => (
                            <span className="rm-member-dp" key={m.uid || idx} title={`${m.name || 'Guest'} · Seat ${m.seat || ''}`}>
                              {m.photoURL ? <img src={m.photoURL} alt={m.name || 'Guest'} referrerPolicy="no-referrer" /> : getInitials(m.name)}
                            </span>
                          ))}
                          {seatedMembers.length > 6 && <span className="rm-member-dp is-more">+{seatedMembers.length - 6}</span>}
                        </div>
                      )}
                      <span className="rm-seat-summary">{seatedMembers.length}/{r.seats || 8} On Seat</span>
                    </div>
                    <span className="rm-join-pill">Join →</span>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="rm-empty-box">
            <b>{roomSearch ? 'No matching party rooms' : `No active ${roomFilter === 'Global' ? 'Global ' : ''}rooms right now`}</b>
            <small>Start your own animated voice lounge with a cover photo and invite friends.</small>
            <button type="button" onClick={openCreate}>Create First Party</button>
          </div>
        )}
      </section>

      {remainingRooms.length > 0 && (
        <section className="party-section more-parties-section">
          <div className="party-section-head">
            <h2>MORE ACTIVE PARTY ROOMS</h2>
            <span>{remainingRooms.length} more</span>
          </div>
          <div className="rm-active-grid">
            {remainingRooms.map((r: any) => {
              const members = Array.isArray(r.members) ? r.members : [];
              const seatedMembers = Array.isArray(r.seatedMembers)
                ? r.seatedMembers
                : members.filter((m: any) => !m?.isHost && m?.seat !== null && m?.seat !== undefined && Number(m.seat) > 0);
              const totalViewers = Math.max(0, Number(r.viewerCount ?? members.length ?? 0));
              const hostName = r.hostName || 'Pardais Host';
              return (
                <button className="rm-grid-card" key={r.id} onClick={() => join(r)}>
                  <div className="rm-grid-cover">
                    {r.coverUrl && <img src={r.coverUrl} alt="" referrerPolicy="no-referrer" />}
                    <div className="rm-grid-top-badges">
                      <span className="rm-live-chip"><span className="rm-eq"><i/><i/><i/></span>LIVE</span>
                      <span className="rm-viewer-eye-chip" title={`${totalViewers} viewers`}>
                        <Eye size={12} />
                        <span>{totalViewers.toLocaleString()}</span>
                      </span>
                    </div>
                  </div>
                  <div className="rm-grid-body">
                    <div className="rm-grid-host-row">
                      <div className="rm-grid-host-dp">
                        <span>
                          {r.hostPhoto ? <img src={r.hostPhoto} alt={hostName} referrerPolicy="no-referrer" /> : getInitials(hostName)}
                        </span>
                      </div>
                      <span className="rm-gift-chip">🎁 {Number(r.hostGiftCoins || 0).toLocaleString()}</span>
                    </div>
                    <h4 className="rm-grid-title">{r.title || 'Party Room'}</h4>
                    <span className="rm-grid-host-name" style={{display:'inline-flex',alignItems:'center',gap:4}}>{hostName}<VerifiedBadge verified={Boolean(r.hostVerified)} size="xs"/></span>
                    <div className="rm-grid-foot">
                      {seatedMembers.length > 0 ? (
                        <div className="rm-member-dps" title={`${seatedMembers.length} seated with host`}>
                          {seatedMembers.slice(0, 4).map((m: any, idx: number) => (
                            <span className="rm-member-dp" key={m.uid || idx} title={`${m.name || 'Guest'} · Seat ${m.seat || ''}`}>
                              {m.photoURL ? <img src={m.photoURL} alt={m.name || 'Guest'} referrerPolicy="no-referrer" /> : getInitials(m.name)}
                            </span>
                          ))}
                          {seatedMembers.length > 4 && <span className="rm-member-dp is-more">+{seatedMembers.length - 4}</span>}
                        </div>
                      ) : (
                        <span className="rm-seated-empty">0/{r.seats || 8} on seat</span>
                      )}
                      <span className="rm-grid-region">{r.region === 'Global' ? '🌐 Global' : '🇵🇰 PK'}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <button className="create-room party-create-bottom" onClick={openCreate}><Plus/> Create Party</button>

      {showLeaderboard && (
        <div className="party-modal-backdrop" onClick={()=>setShowLeaderboard(false)}>
          <section className="party-modal" onClick={e=>e.stopPropagation()}>
            <div className="party-modal-head">
              <div><span className="eyebrow">PARDAIS PARTY · LIVE RANKING</span><h2><Trophy/> Leaderboard</h2></div>
              <button onClick={()=>setShowLeaderboard(false)} aria-label="Close leaderboard"><X/></button>
            </div>
            <div className="leader-period-tabs">{['Overall','Daily','Weekly','Monthly'].map(p=><button key={p} className={leaderPeriod===p?'selected':''} onClick={()=>setLeaderPeriod(p)}>{p}</button>)}</div>
            <div className="leader-category-tabs">{['Top Gifters','Top Hosts'].map(c=><button key={c} className={leaderCategory===c?'selected':''} onClick={()=>setLeaderCategory(c)}>{c==='Top Gifters'?<Gift/>:<Crown/>}{c}</button>)}</div>
            <p className="leaderboard-explainer">{leaderCategory==='Top Gifters'?'Ranked by Coins gifted':'Ranked by Gifts & Diamonds received'} · {leaderPeriod}</p>
            {leadersLoading ? (
              <div className="rm-empty-box"><b>Loading live rankings…</b></div>
            ) : partyLeaders.length > 0 ? (
              <>
                {podiumOrder.length > 0 && (
                  <div className="rm-podium">
                    {podiumOrder.map((u: any) => {
                      const slotClass = u.rank === 1 ? 'slot-1' : u.rank === 2 ? 'slot-2' : 'slot-3';
                      const medal = u.rank === 1 ? '👑 #1' : u.rank === 2 ? '🥈 #2' : '🥉 #3';
                      return (
                        <button
                          type="button"
                          key={u.uid}
                          className={`rm-podium-slot ${slotClass}`}
                          onClick={() => {
                            if (u.liveRoom) {
                              setShowLeaderboard(false);
                              join({ id: u.liveRoom.roomId, title: u.liveRoom.title, seats: u.liveRoom.seats });
                            } else {
                              setShowLeaderboard(false);
                              setSelectedPublicUser({ id: u.id, uid: u.uid, username: u.username, name: u.name, dp: u.photoURL || u.avatar, level: u.level, vip: u.vipLabel });
                            }
                          }}
                        >
                          <span className="rm-podium-crown">{medal}</span>
                          <div className="rm-podium-dp">
                            <span>{u.photoURL ? <img src={u.photoURL} alt={u.name} referrerPolicy="no-referrer" /> : u.avatar}</span>
                          </div>
                          <strong>{u.name}</strong>
                          <small>{Number(u.score || 0).toLocaleString()} {u.unit}</small>
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="rm-leader-rows">
                  {partyLeaders.slice(3).map((u: any) => (
                    <button
                      type="button"
                      className="rm-leader-row"
                      key={u.uid}
                      onClick={() => {
                        if (u.liveRoom) {
                          setShowLeaderboard(false);
                          join({ id: u.liveRoom.roomId, title: u.liveRoom.title, seats: u.liveRoom.seats });
                        } else {
                          setShowLeaderboard(false);
                          setSelectedPublicUser({ id: u.id, uid: u.uid, username: u.username, name: u.name, dp: u.photoURL || u.avatar, level: u.level, vip: u.vipLabel });
                        }
                      }}
                    >
                      <b className="rm-leader-num">#{u.rank}</b>
                      <span className="rm-leader-dp">
                        {u.photoURL ? <img src={u.photoURL} alt={u.name} referrerPolicy="no-referrer" /> : u.avatar}
                      </span>
                      <span className="rm-leader-meta">
                        <b>{u.name}{u.liveRoom && <em className="rm-live-mini-pill">LIVE</em>}</b>
                        <small>Lv.{u.level} · {u.vipLabel} · ID {u.id}</small>
                      </span>
                      <strong className="rm-leader-score">🎁 {Number(u.score || 0).toLocaleString()}</strong>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="rm-empty-box"><b>No ranking activity yet</b><small>Send gifts in party rooms to climb the live leaderboard.</small></div>
            )}
          </section>
        </div>
      )}
    </div>;
  };

  const handleConvertDiamonds = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) { notify('Please sign in first.'); return; }
    const amount = Math.floor(Number(convertDiamondsInput || 0));
    if (!Number.isSafeInteger(amount) || amount < 100) {
      notify('Enter at least 100 whole Diamonds to exchange.');
      return;
    }
    if (amount > sharedDiamondBalance) {
      notify('You do not have enough Earning Diamonds.');
      return;
    }
    if (!convertConfirmOpen) {
      setConvertConfirmOpen(true);
      return;
    }
    setConvertBusy(true);
    try {
      const firebaseToken = await user.getIdToken();
      const idempotencyKey = `ex_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const res = await api.post('/api/wallet/convert', { firebaseToken, diamonds: amount, idempotencyKey });
      setSharedCoinBalance(Number(res.data?.coinBalance ?? sharedCoinBalance + amount));
      setSharedDiamondBalance(Number(res.data?.earningDiamonds ?? sharedDiamondBalance - amount));
      setConvertConfirmOpen(false);
      notify(`Exchanged ${amount.toLocaleString()} Diamonds into ${amount.toLocaleString()} Gifting Coins (1:1)!`);
      void refreshWallet();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not exchange Diamonds.');
    } finally {
      setConvertBusy(false);
    }
  };

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) { notify('Please sign in first.'); return; }
    if (!withdrawEnabled) {
      notify('Withdrawals are currently paused by Super Admin.');
      return;
    }
    const diamonds = Math.floor(Number(withdrawDiamondsInput || 0));
    const minPkr = Math.floor(minWithdrawDiamonds / Math.max(1, withdrawDiamondsPerPkr));
    if (!Number.isSafeInteger(diamonds) || diamonds < minWithdrawDiamonds) {
      notify(`Minimum withdrawal is ${minWithdrawDiamonds.toLocaleString()} Diamonds (Rs. ${minPkr.toLocaleString()}).`);
      return;
    }
    if (diamonds > sharedDiamondBalance) {
      notify('Insufficient Earning Diamonds for this withdrawal.');
      return;
    }
    if (!withdrawAccountTitle.trim() || !withdrawAccountNumber.trim()) {
      notify('Enter your account holder name and payout number / IBAN.');
      return;
    }
    if (withdrawMethod === 'Bank Transfer' && !withdrawBankName.trim()) {
      notify('Enter your Bank Name for bank transfer.');
      return;
    }
    setWithdrawBusy(true);
    try {
      const firebaseToken = await user.getIdToken();
      const idempotencyKey = `wd_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const res = await api.post('/api/wallet/withdraw', {
        firebaseToken,
        diamonds,
        method: withdrawMethod,
        accountTitle: withdrawAccountTitle.trim(),
        accountNumber: withdrawAccountNumber.trim(),
        bankName: withdrawMethod === 'Bank Transfer' ? withdrawBankName.trim() : '',
        idempotencyKey,
      });
      setSharedDiamondBalance(Number(res.data?.earningDiamonds ?? Math.max(0, sharedDiamondBalance - diamonds)));
      const pkrOut = Number(res.data?.pkrAmount ?? Math.floor(diamonds / Math.max(1, withdrawDiamondsPerPkr)));
      notify(`Withdrawal request submitted for Rs. ${pkrOut.toLocaleString()} via ${withdrawMethod} (pending Admin review)!`);
      setWithdrawAccountNumber('');
      void refreshWallet();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not submit withdrawal request.');
    } finally {
      setWithdrawBusy(false);
    }
  };

  const handleCancelWithdrawal = async (requestId: string) => {
    const user = auth.currentUser;
    if (!user || cancelWithdrawBusyId) return;
    setCancelWithdrawBusyId(requestId);
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/wallet/withdraw/cancel', { firebaseToken, requestId });
      if (typeof res.data?.earningDiamonds === 'number') {
        setSharedDiamondBalance(res.data.earningDiamonds);
      }
      notify('Withdrawal request cancelled and Diamonds restored to your Earning Wallet.');
      void refreshWallet();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not cancel withdrawal request.');
    } finally {
      setCancelWithdrawBusyId(null);
    }
  };

  const handleSafepayCardCheckout = async () => {
    const user = auth.currentUser;
    if (!user) {
      notify('Please sign in first to purchase Coins.');
      return;
    }

    let payload: { firebaseToken?: string; packageId?: string; customCoins?: number } = {};
    if (customCoinsMode) {
      const cleaned = customCoinsInput.replace(/[^0-9]/g, '');
      const parsed = cleaned ? Number(cleaned) : 0;
      if (!Number.isSafeInteger(parsed) || parsed < 1000) {
        notify('Minimum custom purchase is 1,000 Coins (Rs. 100).');
        return;
      }
      if (parsed > 5_000_000) {
        notify('Maximum custom purchase is 5,000,000 Coins (Rs. 500,000).');
        return;
      }
      if (parsed % 10 !== 0) {
        notify('Custom Coins must be a multiple of 10 (10 Coins = Rs. 1).');
        return;
      }
      payload = { packageId: 'custom', customCoins: parsed };
    } else {
      const pkg =
        WALLET_COIN_PACKAGES.find((p) => `${p.coins} Coins` === selectedPackage) ||
        WALLET_COIN_PACKAGES[1];
      payload = { packageId: pkg.id };
    }

    setSafepayCheckoutBusy(true);
    setSafepayStatusBanner(null);
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/payments/safepay/checkout', {
        ...payload,
        firebaseToken,
      });
      const checkoutUrl = String(res.data?.checkoutUrl || '').trim();
      let parsedUrl: URL | null = null;
      try {
        parsedUrl = new URL(checkoutUrl);
      } catch {
        parsedUrl = null;
      }
      if (!parsedUrl || parsedUrl.protocol !== 'https:' || !parsedUrl.hostname.endsWith('getsafepay.com')) {
        throw new Error('Invalid Safepay checkout URL received from server.');
      }
      window.location.assign(parsedUrl.toString());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not open Safepay card checkout.';
      setSafepayStatusBanner({ tone: 'error', text: msg });
      notify(msg);
      setSafepayCheckoutBusy(false);
    }
  };

  const renderWalletScreen = () => {
    const safeRate = Math.max(1, withdrawDiamondsPerPkr);
    const minPkr = Math.floor(minWithdrawDiamonds / safeRate);
    const canWithdraw = withdrawEnabled && sharedDiamondBalance >= minWithdrawDiamonds;
    const withdrawProgressPct = Math.min(100, Math.floor((sharedDiamondBalance / Math.max(1, minWithdrawDiamonds)) * 100));
    const estimatedPkr = Math.floor(sharedDiamondBalance / safeRate);
    const requestedWithdrawDiamonds = Math.max(0, Math.floor(Number(withdrawDiamondsInput || 0)));
    const requestedWithdrawPkr = Math.floor(requestedWithdrawDiamonds / safeRate);
    const convertAmountPreview = Math.max(0, Math.floor(Number(convertDiamondsInput || 0)));
    const giftingHistoryList = giftingTransactions.length ? giftingTransactions : walletTransactions.filter((t) => Number(t.coinDelta || 0) !== 0);
    const earningHistoryList = earningTransactions.length ? earningTransactions : walletTransactions.filter((t) => Number(t.diamondDelta || 0) !== 0);
    return (
      <div className="wallet-screen">
        <div className="wallet-heading">
          <div>
            <span className="eyebrow">PARDAIS PARTY ACCOUNT</span>
            <h1><Wallet/> My Wallet</h1>
            <p>Gifting Coins · Earning Diamonds (60/40) · PKR Withdrawals</p>
          </div>
          <button
            type="button"
            className="wallet-security"
            onClick={() => { setSettingsSection('KYC Verification'); setSettingsOpen(true); }}
          >
            {isVerifiedTag ? <><VerifiedBadge verified size="xs"/> KYC Verified</> : <><ShieldCheck/> {kycStatus === 'pending' ? 'KYC Pending' : 'Verify KYC'}</>}
          </button>
        </div>

        <div className="wallet-type-tabs">
          <button className={walletType==='Gift Coins'?'active':''} onClick={()=>setWalletType('Gift Coins')}><Coins/> Gifting Wallet</button>
          <button className={walletType==='Earning Diamonds'?'active':''} onClick={()=>setWalletType('Earning Diamonds')}><Diamond/> Earning Wallet</button>
        </div>

        {walletType==='Gift Coins' ? (
          <>
            <section className="wallet-balance-card gift-wallet-card">
              <div className="wallet-brand-emblem"><PardaisPMark/></div>
              <span>GIFTING WALLET · AVAILABLE COINS</span>
              <strong><Coins/> {sharedCoinBalance.toLocaleString()}</strong>
              <small>Spend Coins on animated gifts in Party Rooms & Live · Strictly separate from Earning Diamonds</small>
              <div className="wallet-balance-actions">
                <button onClick={()=>document.getElementById('wallet-packages')?.scrollIntoView({behavior:'smooth'})}><Plus/> Buy Coins</button>
                <button onClick={()=>setWalletHistoryOpen(v=>!v)}><Clock/> {walletHistoryOpen ? 'Hide History' : `Gifting History (${giftingHistoryList.length})`}</button>
              </div>
            </section>

            {walletHistoryOpen && (
              <section className="wallet-section pp-wallet-ledger">
                <div className="wallet-section-title">
                  <div><h2>Gifting Wallet History</h2><p>Coin recharges, Diamond exchanges, and gifts sent</p></div>
                  <Clock/>
                </div>
                {giftingHistoryList.length ? (
                  <div className="pp-ledger-list">
                    {giftingHistoryList.slice(0, 25).map((tx: any) => (
                      <article key={tx.id} className="pp-ledger-row">
                        <div>
                          <b>{tx.description || tx.note || tx.type || 'Gifting transaction'}</b>
                          <small>
                            {tx.createdAt ? new Date(tx.createdAt).toLocaleString() : 'Recent'}
                            {typeof tx.previousBalance === 'number' && typeof tx.newBalance === 'number'
                              ? ` · Bal: ${tx.previousBalance.toLocaleString()} → ${tx.newBalance.toLocaleString()}`
                              : ''}
                          </small>
                        </div>
                        <strong className={Number(tx.coinDelta || 0) >= 0 ? 'is-plus' : 'is-minus'}>
                          {Number(tx.coinDelta || 0) > 0 ? '+' : ''}{Number(tx.coinDelta || 0).toLocaleString()} Coins
                        </strong>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="pp-ledger-empty">No Gifting Wallet transactions yet.</p>
                )}
              </section>
            )}

            <CoinStoreSection
              firebaseUser={firebaseUser}
              safepayConfig={safepayConfig}
              externalBanner={safepayStatusBanner}
              onDismissExternalBanner={() => setSafepayStatusBanner(null)}
              onBalanceUpdated={(nextBalance) => setSharedCoinBalance(nextBalance)}
              onRefreshWallet={refreshWallet}
              onOpenAgencyChat={(summary) => {
                setActive('Chat');
                notify(summary);
              }}
              notify={notify}
            />

            {!isPlayStoreAndroidApp() && (
              <section className="wallet-section">
                <div className="wallet-section-title">
                  <div><h2>Offline Coin Agencies</h2><p>Contact an official agency to buy Coins directly</p></div>
                  <Building2/>
                </div>
                <input className="wallet-agency-search" value={agencySearch} onChange={e=>setAgencySearch(e.target.value)} placeholder="Search coin agencies..."/>
                <div className="wallet-agency-list">
                  {dynamicAgencies
                    .filter((a) => a.category !== 'host_agency' && a.category !== 'host' && !/host/i.test(String(a.type || '')))
                    .filter((a) => {
                      const q = agencySearch.trim().toLowerCase();
                      return !q || String(a.name || '').toLowerCase().includes(q) || String(a.code || a.id || '').toLowerCase().includes(q);
                    })
                    .map((a) => (
                      <article key={a.id || a.code}>
                        <span>{a.initials || String(a.name || 'AG').slice(0, 2).toUpperCase()}</span>
                        <div>
                          <b>{a.name}</b>
                          <small>{a.code || a.id} · LV.{a.level || 1} Official Coin Agency</small>
                        </div>
                        <button onClick={() => { setActive('Chat'); notify('Opened Chat inbox — search for ' + a.name); }}>
                          <MessageCircle /> Inbox
                        </button>
                      </article>
                    ))}
                  {dynamicAgencies.filter((a) => a.category !== 'host_agency' && a.category !== 'host' && !/host/i.test(String(a.type || ''))).length === 0 && (
                    <div style={{ padding: '12px 4px', fontSize: 13, opacity: 0.78 }}>
                      No official coin agencies listed yet.
                    </div>
                  )}
                </div>
              </section>
            )}
          </>
        ) : (
          <>
            <section className="wallet-balance-card earning-wallet-card">
              <div className="wallet-brand-emblem"><PardaisPMark/></div>
              <span>EARNING WALLET · AVAILABLE DIAMONDS</span>
              <strong><Diamond/> {sharedDiamondBalance.toLocaleString()}</strong>
              <small>Cash Value: Rs. {estimatedPkr.toLocaleString()} · Withdrawal Rate: {safeRate.toLocaleString()} Diamonds = Rs. 1</small>
              <div className="wallet-balance-actions">
                <button onClick={()=>document.getElementById('wallet-withdraw-box')?.scrollIntoView({behavior:'smooth'})}><ArrowDownToLine/> Withdraw</button>
                <button onClick={()=>setWalletHistoryOpen(v=>!v)}><Clock/> {walletHistoryOpen ? 'Hide History' : `Earning History (${earningHistoryList.length})`}</button>
              </div>
            </section>

            {walletHistoryOpen && (
              <section className="wallet-section pp-wallet-ledger">
                <div className="wallet-section-title">
                  <div><h2>Earning Wallet History</h2><p>60% gift earnings, Diamond exchanges, withdrawals & refunds</p></div>
                  <Clock/>
                </div>
                {earningHistoryList.length ? (
                  <div className="pp-ledger-list">
                    {earningHistoryList.slice(0, 25).map((tx: any) => (
                      <article key={tx.id} className="pp-ledger-row">
                        <div>
                          <b>{tx.description || tx.note || tx.type || 'Earning transaction'}</b>
                          <small>
                            {tx.createdAt ? new Date(tx.createdAt).toLocaleString() : 'Recent'}
                            {typeof tx.previousBalance === 'number' && typeof tx.newBalance === 'number'
                              ? ` · Bal: ${tx.previousBalance.toLocaleString()} → ${tx.newBalance.toLocaleString()}`
                              : ''}
                          </small>
                        </div>
                        <strong className={Number(tx.diamondDelta || 0) >= 0 ? 'is-plus' : 'is-minus'}>
                          {Number(tx.diamondDelta || 0) > 0 ? '+' : ''}{Number(tx.diamondDelta || 0).toLocaleString()} 💎
                        </strong>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="pp-ledger-empty">No Earning Wallet transactions yet.</p>
                )}
              </section>
            )}

            {walletNotifications.length > 0 && (
              <section className="wallet-section pp-wallet-notifs">
                <div className="wallet-section-title">
                  <div><h2>Wallet Notifications</h2><p>Latest payout & withdrawal status updates</p></div>
                  <ShieldCheck/>
                </div>
                <div className="pp-ledger-list">
                  {walletNotifications.slice(0, 4).map((n: any) => (
                    <article key={n.id} className="pp-ledger-row">
                      <div>
                        <b>{n.title}</b>
                        <small>{n.message}</small>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            <section className="wallet-section">
              <div className="wallet-section-title">
                <div><h2>Host Earning Split</h2><p>Automatic server-side split on every gift</p></div>
                <Crown/>
              </div>
              <div className="wallet-split-bars">
                <div><span>Recipient Earning Share <b>60%</b></span><i><em style={{width:'60%'}}/></i></div>
                <div><span>App Platform Commission <b>40%</b></span><i><em style={{width:'40%'}}/></i></div>
              </div>
              <div className="wallet-conversion">
                <div><small>Viewer sends</small><b>100,000 Coins</b></div>
                <span>→</span>
                <div><small>Recipient earns (60%)</small><b>60,000 Diamonds</b></div>
              </div>
              <div className="wallet-rate-note">
                Exchange Rate: <b>1 Diamond = 1 Coin</b> · Withdrawal Rate: <b>{safeRate.toLocaleString()} Diamonds = Rs. 1</b> (Min {minWithdrawDiamonds.toLocaleString()} 💎 = Rs. {minPkr.toLocaleString()})
              </div>
            </section>

            <section className="wallet-section pp-convert-section">
              <div className="wallet-section-title">
                <div><h2>Exchange Diamonds → Gifting Coins</h2><p>Fixed 1 Diamond = 1 Coin · Does not increase user Level</p></div>
                <ArrowLeftRight/>
              </div>
              <form className="pp-wallet-inline-form" onSubmit={handleConvertDiamonds}>
                <label>
                  <span>Diamonds to exchange (Min 100 · Fixed 1:1 Rate)</span>
                  <input
                    type="number"
                    min={100}
                    max={Math.max(100, sharedDiamondBalance)}
                    step={100}
                    value={convertDiamondsInput}
                    onChange={(e)=>{ setConvertDiamondsInput(e.target.value); setConvertConfirmOpen(false); }}
                    placeholder="1000"
                  />
                </label>
                <div className="pp-quick-chips">
                  {[500, 1000, 5000, 10000].map(v=>(
                    <button type="button" key={v} onClick={()=>{ setConvertDiamondsInput(String(v)); setConvertConfirmOpen(false); }}>{v.toLocaleString()}</button>
                  ))}
                </div>
                {convertConfirmOpen && convertAmountPreview >= 100 && convertAmountPreview <= sharedDiamondBalance && (
                  <div className="pp-exchange-confirm-box">
                    <b>Confirm Diamond-to-Coin Exchange</b>
                    <div><span>Exchange Amount</span><strong>{convertAmountPreview.toLocaleString()} 💎 → {convertAmountPreview.toLocaleString()} Coins</strong></div>
                    <div><span>Earning Wallet (After)</span><b>{sharedDiamondBalance.toLocaleString()} → {(sharedDiamondBalance - convertAmountPreview).toLocaleString()} 💎</b></div>
                    <div><span>Gifting Wallet (After)</span><b>{sharedCoinBalance.toLocaleString()} → {(sharedCoinBalance + convertAmountPreview).toLocaleString()} Coins</b></div>
                    <small>Exchanging Diamonds into Coins is instant and does not affect your Level progression.</small>
                    <div className="pp-exchange-confirm-actions">
                      <button type="button" className="pp-cancel-chip" onClick={()=>setConvertConfirmOpen(false)} disabled={convertBusy}>Cancel</button>
                      <button type="submit" className="wallet-primary-action" disabled={convertBusy}>
                        <ArrowLeftRight/> {convertBusy ? 'Exchanging…' : 'Confirm Exchange'}
                      </button>
                    </div>
                  </div>
                )}
                {!convertConfirmOpen && (
                  <button
                    type="submit"
                    className="wallet-primary-action"
                    disabled={convertBusy || sharedDiamondBalance < 100 || convertAmountPreview < 100 || convertAmountPreview > sharedDiamondBalance}
                  >
                    <ArrowLeftRight/> Review Exchange ({convertAmountPreview.toLocaleString()} 💎 → {convertAmountPreview.toLocaleString()} Coins)
                  </button>
                )}
              </form>
            </section>

            <section className="wallet-section wallet-withdraw-section" id="wallet-withdraw-box">
              <div className="wallet-section-title">
                <div><h2>Withdraw Earnings</h2><p>Min: {minWithdrawDiamonds.toLocaleString()} Diamonds (Rs. {minPkr.toLocaleString()}) · Admin-reviewed payouts</p></div>
                <ArrowDownToLine/>
              </div>
              {!withdrawEnabled && (
                <div className="wallet-rate-note">Withdrawals are temporarily paused by Super Admin. Please check back soon.</div>
              )}
              <div className="wallet-withdraw-progress">
                <div>
                  <span>{sharedDiamondBalance.toLocaleString()} / {minWithdrawDiamonds.toLocaleString()} Diamonds</span>
                  <b>{withdrawProgressPct}%</b>
                </div>
                <i><em style={{width: withdrawProgressPct + '%'}}/></i>
                <small>
                  {canWithdraw
                    ? `Withdrawal unlocked! Available cash value: Rs. ${estimatedPkr.toLocaleString()} (${safeRate} Diamonds = Rs. 1)`
                    : `${Math.max(0, minWithdrawDiamonds - sharedDiamondBalance).toLocaleString()} more Diamonds needed to unlock Rs. ${minPkr.toLocaleString()} withdrawal`}
                </small>
              </div>

              <div className="wallet-payment-methods">
                {['Easypaisa','JazzCash','Bank Transfer'].map(m=>(
                  <button type="button" key={m} className={withdrawMethod===m?'selected':''} onClick={()=>setWithdrawMethod(m)}>
                    {m==='Bank Transfer'?<Building2/>:<Smartphone/>}{m}
                  </button>
                ))}
              </div>

              <form className="pp-withdraw-form" onSubmit={handleWithdrawSubmit}>
                <label>
                  <span>Diamonds to withdraw (Min {minWithdrawDiamonds.toLocaleString()} = Rs. {minPkr.toLocaleString()})</span>
                  <input
                    type="number"
                    min={minWithdrawDiamonds}
                    step={100}
                    value={withdrawDiamondsInput}
                    onChange={(e)=>setWithdrawDiamondsInput(e.target.value)}
                    placeholder={String(minWithdrawDiamonds)}
                  />
                  <small>Estimated payout: <b>Rs. {requestedWithdrawPkr.toLocaleString()}</b> (Rate: {safeRate} Diamonds = Rs. 1 · Verified by Admin)</small>
                </label>
                <label>
                  <span>Account Holder Full Name</span>
                  <input
                    value={withdrawAccountTitle}
                    onChange={(e)=>setWithdrawAccountTitle(e.target.value)}
                    placeholder="Full name registered on account"
                    required
                  />
                </label>
                {withdrawMethod === 'Bank Transfer' && (
                  <label>
                    <span>Bank Name</span>
                    <input
                      value={withdrawBankName}
                      onChange={(e)=>setWithdrawBankName(e.target.value)}
                      placeholder="e.g. Meezan Bank / HBL / UBL"
                      required
                    />
                  </label>
                )}
                <label>
                  <span>{withdrawMethod === 'Bank Transfer' ? 'IBAN / Account Number' : `${withdrawMethod} Mobile Number`}</span>
                  <input
                    value={withdrawAccountNumber}
                    onChange={(e)=>setWithdrawAccountNumber(e.target.value)}
                    placeholder={withdrawMethod === 'Bank Transfer' ? 'PK00 XXXX 0000 0000 0000 0000' : '03XX-XXXXXXX'}
                    required
                  />
                </label>
                <button
                  type="submit"
                  className="wallet-primary-action"
                  disabled={!canWithdraw || withdrawBusy}
                >
                  {canWithdraw ? (
                    <><ArrowDownToLine/> {withdrawBusy ? 'Submitting…' : `Request Rs. ${requestedWithdrawPkr.toLocaleString()} via ${withdrawMethod}`}</>
                  ) : (
                    <><Lock/> {!withdrawEnabled ? 'Withdrawals Paused' : `Unlock at ${minWithdrawDiamonds.toLocaleString()} Diamonds (Rs. ${minPkr.toLocaleString()})`}</>
                  )}
                </button>
              </form>

              {!isVerifiedTag && (
                <button
                  type="button"
                  className="pp-kyc-wallet-cta"
                  onClick={() => { setSettingsSection('KYC Verification'); setSettingsOpen(true); }}
                >
                  <ShieldCheck size={16}/>
                  <span>{kycStatus === 'pending' ? 'KYC Verification Pending (24h Admin Review)' : 'Complete KYC Verification in Settings for faster payouts & Green Verified Tag'}</span>
                  <ChevronRight size={16}/>
                </button>
              )}

              {withdrawRequests.length > 0 && (
                <div className="pp-withdraw-history">
                  <h3>Your Withdrawal Requests</h3>
                  {withdrawRequests.map((req: any) => (
                    <article key={req.id} className="pp-ledger-row pp-wd-item">
                      <div>
                        <b>Rs. {Number(req.pkrAmount || 0).toLocaleString()} · {req.method}</b>
                        <small>{req.accountNumber} · {Number(req.diamonds || 0).toLocaleString()} Diamonds</small>
                        {req.reason && <small className="pp-wd-note">Note: {req.reason}</small>}
                        {req.paymentReference && <small className="pp-wd-ref">Payment Ref: {req.paymentReference}</small>}
                      </div>
                      <div className="pp-wd-status-col">
                        <span className={`pp-kyc-status-pill is-${req.status || 'pending'}`}>
                          {String(req.status || 'pending').replace(/_/g, ' ').toUpperCase()}
                        </span>
                        {req.status === 'pending' && (
                          <button
                            type="button"
                            className="pp-wd-cancel-btn"
                            disabled={cancelWithdrawBusyId === req.id}
                            onClick={() => void handleCancelWithdrawal(req.id)}
                          >
                            {cancelWithdrawBusyId === req.id ? 'Cancelling…' : 'Cancel'}
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    );
  };

  const renderStoreScreen = () => (
    <div className="store-screen">
      <div className="store-topline">
        <div className="store-heading"><span className="store-bag"><ShoppingBag /></span><div><span className="eyebrow">PARDAIS PARTY EXCLUSIVE</span><h1>Store</h1></div></div>
        <button className="store-balance" onClick={() => setActive('Wallet')} aria-label="Open wallet and buy Coins"><Coins /><b>{sharedCoinBalance.toLocaleString()}</b><Plus /></button>
      </div>
      <section className="store-hero">
        <div className="store-hero-copy"><span className="store-crown">♛</span><h2>Make Your Presence<br/><em>Legendary</em></h2><p>Frames • VIP • Entries • Gifts • Privileges</p><button onClick={() => document.getElementById('store-frames')?.scrollIntoView({behavior:'smooth'})}> <ShoppingBag/> Explore Store <ChevronRight/></button></div>
        <div className="hero-frame-demo"><div className="hero-frame-ring"><span>P</span></div><b>VIP</b><div className="hero-gift">🎁</div></div>
      </section>

      <StoreShelf id="store-frames" icon={<Camera/>} title="Frames" subtitle="Stylish profile frames to show your vibe" items={[
        {name:'Classic Gold',price:'2,000',art:'gold',kind:'frame'},
        {name:'Royal Flame',price:'5,000',art:'fire',kind:'frame'},
        {name:'Diamond Aura',price:'8,000',art:'diamond',kind:'frame'}
      ]} onBuy={(name)=>notify(name+' frame preview selected')} notify={notify} />
      <StoreShelf icon={<Crown/>} title="VIP Frames" subtitle="Exclusive premium frames for VIP members" items={[
        {name:'VIP Gold',price:'15,000',art:'vipgold',kind:'vip'},
        {name:'VIP Purple',price:'20,000',art:'purple',kind:'vip'},
        {name:'VIP Royal',price:'30,000',art:'royal',kind:'vip'}
      ]} onBuy={(name)=>notify(name+' preview selected')} notify={notify} />
      <StoreShelf icon={<Flame/>} title="Special Entries" subtitle="Make a grand entrance in rooms & live" items={[
        {name:'Luxury Entry',price:'25,000',art:'car',kind:'entry'},
        {name:'Royal Entry',price:'40,000',art:'castle',kind:'entry'},
        {name:'Dragon Entry',price:'60,000',art:'dragon',kind:'entry'}
      ]} onBuy={(name)=>notify(name+' animation preview selected')} notify={notify} />
      <StoreShelf icon={<Gift/>} title="Custom Gifts" subtitle="Send unique animated gifts in live & party" items={[
        {name:'Dream Castle',price:'50,000',art:'castlegift',kind:'gift'},
        {name:'Love Storm',price:'18,000',art:'love',kind:'gift'},
        {name:'Lion King',price:'80,000',art:'lion',kind:'gift'},
        {name:'Luxury Yacht',price:'200,000',art:'yacht',kind:'gift'}
      ]} onBuy={(name)=>notify(name+' gift preview selected')} notify={notify} />
      <section className="store-shelf">
        <div className="store-shelf-head"><div className="store-shelf-title"><Diamond/><div><h2>Top Privileges</h2><p>Unlock powerful features & special rights</p></div></div><button onClick={()=>notify('All privileges preview')}>See All <ChevronRight/></button></div>
        <div className="privilege-row">
          {[['♛','VIP Membership'],['✪','Custom Badge'],['Aa','Name Color'],['✧','Profile Effects'],['▣','Room Privileges'],['✦','Exclusive Entry']].map(([symbol,label])=><button className="privilege-tile" key={label} onClick={()=>notify(label+' preview')}><span>{symbol}</span><b>{label}</b></button>)}
        </div>
      </section>
      <section className="store-shelf">
        <div className="store-shelf-head"><div className="store-shelf-title"><Sparkles/><div><h2>More Specials</h2><p>Bundles, passes & limited offers</p></div></div><button onClick={()=>notify('Special offers preview')}>See All <ChevronRight/></button></div>
        <div className="bundle-grid">
          {[['VIP Pack','Frame + Badge + Entry','120,000','♛','20%'],['Elite Bundle','Gifts + Frame + VIP','250,000','💎','30%'],['Pro Pass','All Privileges + More','500,000','✪','40%']].map(([name,desc,price,art,off])=><button className="bundle-card" key={name} onClick={()=>notify(name+' bundle preview')}><span className="bundle-discount">-{off}</span><span className="bundle-art">{art}</span><span className="bundle-copy"><b>{name}</b><small>{desc}</small><strong><Coins/>{price}</strong></span></button>)}
        </div>
      </section>
      <p className="store-demo-note">Animated demo previews · Purchases are not connected yet</p>
    </div>
  );

  const renderVipFrameGallery = () => <div className="level-badge-overlay vip-gallery-overlay" onClick={()=>setVipGalleryOpen(false)}><section className="level-badge-modal vip-gallery-modal" onClick={e=>e.stopPropagation()}>    <header><div><span className="eyebrow">PARDAIS PARTY EXCLUSIVE</span><h2><Crown/> VIP & Super VIP Frames</h2><p>Animated breathing profile frames · Select any unlocked design</p></div><button onClick={()=>setVipGalleryOpen(false)} aria-label="Close VIP frames"><X/></button></header>
    <div className="vip-gallery-preview"><div className="vip-avatar-stage"><VipFrameArt tone={(VIP_FRAMES.find(f=>f.id===selectedVipFrame)||VIP_FRAMES[0]).tone} large/><span className="vip-avatar-photo" style={profilePhoto?{backgroundImage:'url('+profilePhoto+')',backgroundSize:'cover',backgroundPosition:'center',fontSize:0}:undefined}>{profilePhoto?'':(profileName||'P').slice(0,1).toUpperCase()}</span></div><div><b>{VIP_FRAMES.find(f=>f.id===selectedVipFrame)?.name}</b><small>VIP {selectedVipFrame} · Unlock at Level {selectedVipFrame*6}</small><strong>{selectedVipFrame*6<=myLevel?'UNLOCKED':'LOCKED'}</strong></div></div>
    <h3 className="level-gallery-subtitle">16 VIP Frames · Every 6 Levels</h3><div className="vip-frame-grid">{VIP_FRAMES.map(frame=>{const unlocked=frame.unlock<=myLevel;return <button key={frame.id} className={'vip-frame-card '+frame.tone+(selectedVipFrame===frame.id?' selected':'')+(unlocked?' unlocked':' locked')} onClick={()=>{if(unlocked)setSelectedVipFrame(frame.id);}}><VipFrameArt tone={frame.tone}/><b>VIP {String(frame.id).padStart(2,'0')}</b><strong>{frame.name}</strong><small>Level {frame.unlock}</small><em>{unlocked?'UNLOCKED':'LOCKED'}</em></button>;})}</div>
    <h3 className="level-gallery-subtitle super-vip-heading">8 Super VIP · Extraordinary Collection</h3><div className="vip-frame-grid super-vip-grid">{SUPER_VIP_FRAMES.map(frame=><div key={frame.id} className={'vip-frame-card '+frame.tone+' locked'}><VipFrameArt tone={frame.tone}/><b>SUPER VIP {String(frame.id).padStart(2,'0')}</b><strong>{frame.name}</strong><small>Managed by Super Admin</small><em>LOCKED</em></div>)}</div>
    <p className="level-badge-note">Your current Level is {myLevel}. Advance levels by sending qualifying gifts in Live Streams and Party Rooms.</p>
  </section></div>;

  const renderLevelBadgeGallery = () => {
    const activeRows = levelTable.length === 101 ? levelTable : LEVEL_COIN_ROWS;
    const maxRow = activeRows[activeRows.length - 1] || LEVEL_COIN_ROWS[100];
    const maxTotalCoins = Number(maxRow.totalCoins ?? maxRow.cumulativeCoins ?? 100000000);
    const maxTotalPkr = Number(maxRow.pkrValue ?? Math.round(maxTotalCoins / 10));
    const safeSelected = Math.max(0, Math.min(100, Number(selectedLevel ?? 0)));
    const selectedRow = activeRows[safeSelected] || LEVEL_COIN_ROWS[safeSelected];
    const selectedStep = Number(selectedRow?.stepCoins ?? selectedRow?.coins ?? 0);
    const selectedCum = Number(selectedRow?.totalCoins ?? selectedRow?.cumulativeCoins ?? 0);
    const selectedPkr = Number(selectedRow?.pkrValue ?? Math.round(selectedCum / 10));
    const nextRow = safeSelected < 100 ? activeRows[safeSelected + 1] : null;
    const spent = Number(myLevelProgress?.totalQualifyingCoinsSpent || 0);
    const selectedUnlocked = myLevel >= safeSelected || spent >= selectedCum;
    const coinsNeededForSelected = Math.max(0, selectedCum - spent);

    const bandDefinitions = [
      { label: '1–10', start: 1, end: 10 },
      { label: '11–20', start: 11, end: 20 },
      { label: '21–30', start: 21, end: 30 },
      { label: '31–50', start: 31, end: 50 },
      { label: '51–70', start: 51, end: 70 },
      { label: '71–90', start: 71, end: 90 },
      { label: '91–100', start: 91, end: 100 },
    ];
    const levelBands = bandDefinitions.map((b) => {
      let totalInBand = 0;
      for (let lv = b.start; lv <= b.end; lv++) {
        totalInBand += Number(activeRows[lv]?.stepCoins ?? activeRows[lv]?.coins ?? 0);
      }
      const perLevel = Math.round(totalInBand / (b.end - b.start + 1));
      return {
        ...b,
        perLevel,
        totalInBand,
        pkrValue: Math.round(totalInBand / 10),
      };
    });
    const milestoneLevels = [10, 20, 30, 50, 70, 90, 100];
    const milestones = milestoneLevels.map((lv) => {
      const r = activeRows[lv] || LEVEL_COIN_ROWS[lv];
      const cum = Number(r?.totalCoins ?? r?.cumulativeCoins ?? 0);
      return {
        level: lv,
        cumulativeCoins: cum,
        pkrValue: Number(r?.pkrValue ?? Math.round(cum / 10)),
        reached: myLevel >= lv || spent >= cum,
      };
    });

    return <div className="level-badge-overlay" onClick={()=>setLevelBadgesOpen(false)}>
      <section className="level-badge-modal" onClick={e=>e.stopPropagation()}>
        <header><div><span className="eyebrow">PARDAIS PARTY · LEVEL &amp; COIN MANAGEMENT</span><h2><Medal/> Level Badges &amp; Coin Chart</h2><p>Official Conversion: 1,000 Coins = Rs. 100 (1 Coin = Rs. 0.10) · Cumulative eligible gifting spend from Level 0 to 100</p></div><button onClick={()=>setLevelBadgesOpen(false)} aria-label="Close level badges"><X/></button></header>
        <div className="level-economy-summary level-economy-summary-4">
          <span><small>Maximum Level</small><b>Level 100</b><em>0 → 100</em></span>
          <span><small>Level 100 Total</small><b>{maxTotalCoins.toLocaleString("en-PK")} Coins</b><em>Rs. {maxTotalPkr.toLocaleString("en-PK")} (1 Crore)</em></span>
          <span><small>Coin Conversion</small><b>1,000 Coins = Rs. 100</b><em>1 Coin = Rs. 0.10</em></span>
          <span><small>Your Eligible Spend</small><b>{spent.toLocaleString("en-PK")} Coins</b><em>Level {myLevel} · {myLevel < 100 ? `${Number(myLevelProgress?.progressPct || 0)}%` : 'MAX'}</em></span>
        </div>

        <div className="selected-level-detail">
          <div className="selected-level-art"><LevelBadge level={safeSelected} large/></div>
          <div className="selected-level-copy">
            <span className="eyebrow">SELECTED LEVEL · {selectedUnlocked ? 'UNLOCKED' : 'LOCKED'}</span>
            <h3>Level {safeSelected} · {getLevelTier(safeSelected).tier}</h3>
            <strong>
              {safeSelected === 0
                ? 'Starting Level (0 Coins)'
                : `Coins to reach Lv.${safeSelected}: ${selectedStep.toLocaleString("en-PK")} Coins`}
            </strong>
            <p>
              Cumulative: <b>{selectedCum.toLocaleString("en-PK")} Coins</b> · Equivalent: <b>Rs. {selectedPkr.toLocaleString("en-PK")}</b>
            </p>
            <small>
              {selectedUnlocked
                ? nextRow
                  ? `Next level (Lv.${safeSelected + 1}): +${Number(nextRow.stepCoins ?? nextRow.coins ?? 0).toLocaleString("en-PK")} Coins · Cumulative ${Number(nextRow.totalCoins ?? nextRow.cumulativeCoins ?? 0).toLocaleString("en-PK")} Coins`
                  : 'Maximum Level 100 Mythic badge unlocked!'
                : `${coinsNeededForSelected.toLocaleString("en-PK")} more qualifying gift Coins needed from your current spend`}
            </small>
          </div>
        </div>

        <h3 className="level-gallery-subtitle">Level Bands (Official Coin Tiers)</h3>
        <div className="level-bands-table">
          <div className="level-band-row level-band-head"><b>Levels</b><b>Coins / Level</b><b>Total in Band</b><b>PKR Value</b></div>
          {levelBands.map((band) => (
            <button
              key={band.label}
              type="button"
              className={"level-band-row " + (safeSelected >= band.start && safeSelected <= band.end ? "active-band" : "")}
              onClick={() => setSelectedLevel(band.end)}
            >
              <strong>{band.label}</strong>
              <span>{band.perLevel.toLocaleString("en-PK")}</span>
              <span>{band.totalInBand.toLocaleString("en-PK")}</span>
              <em>Rs. {band.pkrValue.toLocaleString("en-PK")}</em>
            </button>
          ))}
        </div>

        <h3 className="level-gallery-subtitle">Milestone Checkpoints</h3>
        <div className="level-milestones-grid">
          {milestones.map((m) => (
            <button
              key={m.level}
              type="button"
              className={"level-milestone-card " + (m.reached ? "reached " : "") + (safeSelected === m.level ? "selected" : "")}
              onClick={() => setSelectedLevel(m.level)}
            >
              <span className="milestone-lv">Lv.{m.level}</span>
              <b>{m.cumulativeCoins.toLocaleString("en-PK")}</b>
              <small>Rs. {m.pkrValue.toLocaleString("en-PK")}</small>
            </button>
          ))}
        </div>

        <h3 className="level-gallery-subtitle">All Level Badges (Level 0 to 100)</h3>
        <div className="level-badge-grid">{Array.from({length:101},(_,level)=><button type="button" className={"level-badge-card "+getLevelTier(level).tone+(safeSelected===level?" selected-level-badge":"")+(myLevel===level?" current-user-badge":"")} key={level} onClick={()=>setSelectedLevel(level)}><LevelBadge level={level}/><strong>{getLevelTier(level).tier}</strong><small>{getLevelTier(level).label}</small><em>Level {level}</em></button>)}</div>

        <h3 className="level-gallery-subtitle">Complete 0–100 Level &amp; Coin Table</h3>
        <div className="level-coin-table">
          <div className="level-coin-row level-coin-head"><b>Level</b><b>Coins to reach</b><b>Cumulative</b><b>PKR</b></div>
          {activeRows.map((row:any)=>{
            const cum = Number(row.totalCoins ?? row.cumulativeCoins ?? 0);
            const step = Number(row.stepCoins ?? row.coins ?? 0);
            const isCurr = row.level === myLevel;
            return <button type="button" className={"level-coin-row "+(row.level===safeSelected?"selected-coin-level ":"")+(isCurr?"current-user-level":"")} key={row.level} onClick={()=>setSelectedLevel(row.level)}>
              <span className="level-table-badge"><LevelBadge level={row.level}/><b>Lv.{row.level}{isCurr ? ' · You' : ''}</b></span>
              <span>{row.level === 0 ? '—' : step.toLocaleString("en-PK")}</span>
              <span>{cum.toLocaleString("en-PK")}</span>
              <strong>Rs. {Number(row.pkrValue ?? Math.round(cum / 10)).toLocaleString("en-PK")}</strong>
            </button>;
          })}
        </div>

        <div className="level-rules-card">
          <b>Coin Conversion &amp; Implementation Rules</b>
          <ul>
            <li>1,000 Coins = Rs. 100 (1 Coin = Rs. 0.10).</li>
            <li>Level progress is cumulative: each level requirement is added to eligible lifetime coins used for gifting in Live, PK &amp; Party rooms.</li>
            <li>Coins to reach is the additional amount needed for that level; cumulative coins are measured from Level 0.</li>
            <li>Calculated from eligible gifting transactions, not current wallet balance. Refunds ({levelEligibilityRules.refundsQualify ? 'qualify' : 'excluded'}), chargebacks ({levelEligibilityRules.chargebacksQualify ? 'qualify' : 'excluded'}), admin-added coins ({levelEligibilityRules.adminAddedCoinsQualify ? 'qualify' : 'excluded'}), and test coins ({levelEligibilityRules.testCoinsQualify ? 'qualify' : 'excluded'}) are governed by official rules.</li>
          </ul>
        </div>
      </section>
    </div>;
  };

  const renderProfileScreen = () => (
    <div className="profile-page profile-page--flat">
      <section className="profile-hero">
        <div className={'profile-cover '+(profileCover?'has-cover-photo':'')}>
          {profileCover ? (
            <img
              className="profile-cover-img"
              src={resolveMediaUrl(profileCover)}
              alt="Profile cover"
            />
          ) : (
            <div className="cover-art-glow" />
          )}
          <span className="cover-label">PROFILE COVER</span>
          <input ref={coverFileRef} className="profile-image-file-input" type="file" accept="image/*" disabled={profileImageBusy} onChange={e=>void uploadProfileImage(e,'cover')}/><button type="button" className="cover-upload" disabled={profileImageBusy} onClick={()=>{setProfileImageError('');coverFileRef.current?.click();}}><Camera/><span>{profileImageBusy&&profileImageStatus?'Saving…':'Edit cover'}</span></button>{profileImageBusy&&profileImageStatus&&<span className="cover-upload-status">{profileImageStatus}</span>}{profileImageError&&<span className="cover-upload-error">{profileImageError}</span>}
        </div>
        <div className="profile-top-actions">
          <button className="profile-round-action pp-bell-rel" onClick={() => { setNotificationTab('Activity'); setNotificationOpen(true); }} aria-label="Notifications"><Bell />{notifications.some(n=>!n.read)&&<i className="pp-bell-dot" />}</button>
          <button className="profile-round-action" onClick={() => {setSettingsSection('');setSettingsOpen(true);}} aria-label="Settings"><Settings /></button>
        </div>
        <div className="profile-identity">
          <div className="profile-avatar-wrap">
            <div className="profile-avatar-large">{profilePhoto ? <img className="profile-avatar-img" src={resolveMediaUrl(profilePhoto)} alt={profileName || 'Profile'} /> : 'P'}</div>
            <span className="profile-active-vip-frame"><VipFrameArt tone={(VIP_FRAMES.find(f=>f.id===selectedVipFrame)||VIP_FRAMES[0]).tone}/></span>
            <span className="avatar-level-frame"><Crown /></span>
            <span className="avatar-vip-tag">{myVipLabel}</span>
          </div>
          <div className="profile-main-actions">
            <button className="profile-edit-btn" onClick={() => setEditProfileOpen(true)}><Pencil /> {ui.editProfile}</button>
            <button className="profile-share-btn" onClick={() => setShareProfileOpen(true)}><Share2 /> {ui.share}</button>
          </div>
        </div>
        <div className="profile-name-block">
          <div className="profile-name-line"><h1>{profileName}</h1>{isVerifiedTag ? <VerifiedBadge verified size="md" showLabel/> : <button type="button" className="pp-verify-now-chip" onClick={()=>{setSettingsSection('KYC Verification');setSettingsOpen(true);}}><ShieldCheck size={12}/> {kycStatus==='pending'?'KYC Pending':'Verify KYC'}</button>}<button className="profile-featured-level" onClick={()=>{setSelectedLevel(myLevel);setLevelBadgesOpen(true);}} aria-label={`Open Level ${myLevel} badge and coin chart`}><LevelBadge level={myLevel}/><span><b>Level {myLevel}</b><small>{getLevelTier(myLevel).tier} Badge</small></span></button></div>
          {(() => {
            const effectiveCountryCode = resolveDisplayCountryCode({
              countryCode: profileCountryCode,
              loginCountryCode,
              registeredCountryCode,
            });
            const effectiveFlag = countryCodeToFlag(effectiveCountryCode);
            const effectiveCountryName = getCountryName(effectiveCountryCode);
            const loginDiffersFromReg =
              Boolean(registeredCountryCode && loginCountryCode && registeredCountryCode !== loginCountryCode);
            const flagTooltip = [
              effectiveCountryName,
              registeredCountryCode
                ? `${ui.registeredLocation}: ${countryCodeToFlag(registeredCountryCode)} ${getCountryName(registeredCountryCode)}`
                : '',
              loginCountryCode
                ? `${ui.currentLoginLocation}: ${countryCodeToFlag(loginCountryCode)} ${getCountryName(loginCountryCode)}`
                : '',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <div className="profile-id-line">
                <span>Permanent ID: {myPublicId || (firebaseUser?.uid ? `PP${firebaseUser.uid.slice(0, 8).toUpperCase()}` : '—')}</span>
                <button
                  type="button"
                  onClick={() => {
                    const idVal = myPublicId || (firebaseUser?.uid ? `PP${firebaseUser.uid.slice(0, 8).toUpperCase()}` : '');
                    if (!idVal) return;
                    navigator.clipboard?.writeText(idVal).then(() => notify('Permanent ID copied: ' + idVal)).catch(() => notify('ID: ' + idVal));
                  }}
                  aria-label="Copy Permanent ID"
                >
                  <Copy />
                </button>
                {effectiveFlag && (
                  <button
                    type="button"
                    className="profile-id-flag"
                    title={flagTooltip || effectiveCountryName}
                    aria-label={`${effectiveCountryName} — change country or language`}
                    onClick={() => {
                      setSettingsSection('Language & Country');
                      setSettingsOpen(true);
                    }}
                  >
                    <span className="pp-flag-emoji" aria-hidden="true">{effectiveFlag}</span>
                    <span>{effectiveCountryCode}</span>
                    {loginDiffersFromReg && (
                      <span className="profile-id-flag-sub" aria-hidden="true">
                        · {countryCodeToFlag(loginCountryCode)}
                      </span>
                    )}
                  </button>
                )}
              </div>
            );
          })()}
          {profileBio && <p className="profile-bio">{profileBio}</p>}
          <div className="profile-details-line"><span className="vip-chip"><Crown /> {myVipLabel}</span><span className="member-chip">Level {myLevel}</span></div>
        </div>
        <button type="button" className="couple-link-card" onClick={() => setCoupleOpen(true)}><span className="couple-hearts"><Heart /><Heart /></span><span><b>Couple space</b><small>{couplePartner ? `Coupled with ${couplePartner.displayName}` : 'Connect with a mutual friend'}</small></span><ChevronRight /></button>
        <div className="profile-stats">
          <div role="button" tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => void openConnectionsList('following')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') void openConnectionsList('following'); }}><b>{profileStats.followingCount.toLocaleString()}</b><span>{ui.following}</span></div>
          <div role="button" tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => void openConnectionsList('followers')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') void openConnectionsList('followers'); }}><b>{profileStats.followersCount.toLocaleString()}</b><span>{ui.followers}</span></div>
          <div role="button" tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setProfileVideoTab('Liked')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setProfileVideoTab('Liked'); }}><b>{profileStats.likesCount.toLocaleString()}</b><span>{ui.likes}</span></div>
        </div>
      </section>

      {isSuperAdmin && (
        <section className="pp-super-admin-entry-card">
          <button type="button" onClick={() => setSuperAdminOpen(true)}>
            <span className="pp-sa-entry-badge">
              <Crown size={20} />
            </span>
            <div className="pp-sa-entry-copy">
              <span className="pp-sa-entry-eyebrow">AUTHORIZED MASTER CONSOLE</span>
              <strong>Super Admin Panel</strong>
              <small>Dashboard · Users · Live &amp; Party · Reels · Store · Agencies · Gifts · Settings · APIs</small>
            </div>
            <span className="pp-sa-entry-cta">Open →</span>
          </button>
        </section>
      )}

      <section className="pp-share-earn-profile-card">
        <button type="button" className="pp-se-profile-trigger" onClick={() => setShareEarnOpen(true)}>
          <div className="pp-se-profile-top">
            <span className="pp-se-profile-icon">
              <Gift />
            </span>
            <div className="pp-se-profile-copy">
              <span className="pp-se-profile-eyebrow">SHARE &amp; EARN REWARDS</span>
              <strong>Invite 1 Friend → Get +500 💎 Diamonds</strong>
              <small>Credited directly to your Earning Wallet when they register</small>
            </div>
            <span className="pp-se-profile-cta">Invite →</span>
          </div>
          <div className="pp-se-profile-stats">
            <span>
              <Users size={13} /> <b>{referralSummary.referralCount}</b> Joined
            </span>
            <span>
              <Diamond size={13} /> <b>{referralSummary.totalEarnedDiamonds.toLocaleString()}</b> Earned
            </span>
            {referralSummary.referralCode && (
              <span className="pp-se-profile-code">Code: <b>{referralSummary.referralCode}</b></span>
            )}
          </div>
        </button>
      </section>

      <section className="pp-profile-pk-card">
        <button type="button" className="pp-pk-profile-trigger" onClick={() => setPkBoostersOpen(true)}>
          <div className="pp-pk-profile-top">
            <span className="pp-pk-profile-icon">🥊⚡</span>
            <div className="pp-pk-profile-copy">
              <span className="pp-pk-profile-eyebrow">1 VS 1 PK ARENA</span>
              <strong>My PK Boosters &amp; Win Streak</strong>
              <small>30s 3X Lightning Gloves · Host Win &amp; Gifter Milestone rewards</small>
            </div>
            <span className="pp-pk-profile-cta">Open →</span>
          </div>
          <div className="pp-pk-profile-stats">
            <span><Flame size={13} /> <b>{pkProfileData.stats.currentStreak}</b> Streak</span>
            <span><Trophy size={13} /> <b>{pkProfileData.stats.highestStreak}</b> Best</span>
            <span><Zap size={13} /> <b>{pkProfileData.hostWinBoosters}</b> Host</span>
            <span><Gift size={13} /> <b>{pkProfileData.gifterMilestoneBoosters}</b> Gifter</span>
          </div>
        </button>
      </section>

      <section className="profile-quick-grid">
        <button type="button" onClick={() => setAchievementVaultOpen(true)}><span className="quick-icon achievement"><Trophy /></span><b>Top Achievements</b><small>Badges, frames &amp; entries</small></button>
        <button type="button" onClick={() => setActive('Wallet')}><span className="quick-icon wallet"><Wallet /></span><b>My Wallet</b><small>Coins &amp; diamonds</small></button>
        <button type="button" onClick={() => setAgencyCenterOpen(true)}><span className="quick-icon agency"><Building2 /></span><b>Agency Center</b><small>Coin seller &amp; host agency</small></button>
        <button type="button" onClick={() => {setGlobalRankType('Top Gifters');setGlobalRankingOpen(true);}}><span className="quick-icon ranking"><Medal /></span><b>Ranking</b><small>Global Top 100</small></button>
      </section>

      <section className="profile-progress-panel">
        <div className="profile-section-heading"><div><span className="eyebrow">YOUR JOURNEY</span><h2>Levels &amp; VIP</h2></div><button type="button" onClick={() => setLevelBadgesOpen(true)}>View all <ChevronRight /></button></div>
        <div className="level-vip-row">
          <button type="button" className="level-profile-preview" onClick={()=>{setSelectedLevel(myLevel);setLevelBadgesOpen(true);}}>
            <LevelBadge level={myLevel}/>
            <span>
              <b>Level {myLevel} · {getLevelTier(myLevel).tier} tier</b>
              <small>Spent {Number(myLevelProgress?.totalQualifyingCoinsSpent || 0).toLocaleString()} qualifying gift Coins</small>
              <div className="level-progress"><i style={{ width: `${Math.max(2, Math.min(100, Number(myLevelProgress?.progressPct || 0)))}%` }} /></div>
              <small>
                {myLevel < 100
                  ? `${Number(myLevelProgress?.progressPct || 0)}% to Level ${myLevel + 1} · ${Number(myLevelProgress?.coinsRemainingForNext || 0).toLocaleString()} Coins remaining`
                  : 'Max Level 100 Reached'}
              </small>
            </span>
            <ChevronRight className="muted-chevron"/>
          </button>
        </div>
        <div className="vip-badge-row">
          <div className="vip-emblem"><Crown /></div>
          <div className="level-copy"><b>{myVipLabel}</b><small>{myLevel >= 6 ? 'VIP frames unlocked · Tap Explore Frames' : 'Reach Level 6 to unlock your first VIP frame'}</small></div>
          <span className="vip-current">{myLevel >= 6 ? 'UNLOCKED' : 'LV.0–5'}</span>
        </div>
        <div className="profile-badges-row">
          <div className="badge-collection">
            <span className="mini-badge bronze"><Medal /></span><span className="mini-badge silver"><ShieldCheck /></span><span className="mini-badge gold"><Crown /></span><span className="mini-badge ruby"><Flame /></span><span className="mini-badge more-badges">0–100</span>
          </div>
          <button type="button" className="badge-list-link" onClick={() => setLevelBadgesOpen(true)}>Explore level badge collection <ChevronRight /></button>
        </div>
        <div className="vip-collection-entry"><div><span className="eyebrow">PROFILE FRAME COLLECTION</span><b>VIP &amp; Super VIP Frames</b><small>16 VIP frames · 8 extraordinary Super VIP frames</small></div><button type="button" onClick={()=>setVipGalleryOpen(true)}>Explore Frames <ChevronRight/></button></div>
      </section>

      <section className="profile-videos-section">
        <div className="profile-section-heading"><div><span className="eyebrow">YOUR CONTENT</span><h2>Videos</h2></div><button type="button" onClick={() => setActive('Reels')}>Video feed <ChevronRight /></button></div>
        <div className="profile-video-tabs">
          {(['Public','Private','Liked','Saved'] as const).map((tab) => (
            <button key={tab} type="button" className={profileVideoTab === tab ? 'video-tab active' : 'video-tab'} onClick={() => setProfileVideoTab(tab)}>
              {tab === 'Public' ? <Globe /> : tab === 'Liked' ? <Heart /> : tab === 'Saved' ? <Bookmark /> : <Lock />}
              {tab}
            </button>
          ))}
        </div>
        <div className="profile-video-grid">
          {profileReelsLoading ? <div className="video-empty-card"><Video/><b>Loading your videos…</b></div> :
            profileReelsError ? <div className="video-empty-card"><Video/><b>Could not load videos</b><small>{profileReelsError}</small></div> :
            profileVideoTab === 'Public' || profileVideoTab === 'Private' ? (
              myProfileReels.filter(reel => (reel.privacy === 'Private') === (profileVideoTab === 'Private')).length ? (
                <div className="profile-reel-grid">
                  {myProfileReels.filter(reel => (reel.privacy === 'Private') === (profileVideoTab === 'Private')).map(reel => (
                    <button type="button" className="profile-reel-tile" key={reel.id} onClick={() => { setDeepLinkReelId(reel.id); setActive('Reels'); }}>
                      <video src={reel.videoUrl} muted playsInline preload="metadata"/>
                      <span className="profile-reel-tile-play"><PlaySquare/></span>
                      <small>{reel.caption || 'Pardais Party Reel'}</small>
                    </button>
                  ))}
                </div>
              ) : <div className="video-empty-card"><Video/><b>{profileVideoTab === 'Public' ? 'No public videos uploaded' : 'No private videos yet'}</b><small>{profileVideoTab === 'Public' ? 'Your published public Reels will appear here' : 'Only you can see videos in this section'}</small><button type="button" onClick={() => setActive('Reels')}><Plus/> Upload video</button></div>
            ) : profileVideoTab === 'Liked' ? (
              myLikedReels.length ? (
                <div className="profile-reel-grid">
                  {myLikedReels.map(reel => (
                    <button type="button" className="profile-reel-tile" key={`liked-${reel.id}`} onClick={() => { setDeepLinkReelId(reel.id); setActive('Reels'); }}>
                      <video src={reel.videoUrl} muted playsInline preload="metadata"/>
                      <span className="profile-reel-tile-play"><Heart/></span>
                      <small>{reel.caption || 'Liked Reel'}</small>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="video-empty-card"><Heart /><b>No liked videos yet</b><small>Videos you like will be collected here</small></div>
              )
            ) : (
              mySavedReels.length ? (
                <div className="profile-reel-grid">
                  {mySavedReels.map(reel => (
                    <button type="button" className="profile-reel-tile" key={`saved-${reel.id}`} onClick={() => { setDeepLinkReelId(reel.id); setActive('Reels'); }}>
                      <video src={reel.videoUrl} muted playsInline preload="metadata"/>
                      <span className="profile-reel-tile-play"><Bookmark/></span>
                      <small>{reel.caption || 'Saved Reel'}</small>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="video-empty-card"><Bookmark /><b>No saved videos</b><small>Keep your favorite videos close</small></div>
              )
            )}
        </div>
      </section>
    </div>
  );

  const renderActiveScreen = () => {
    switch (active) {
      case 'Home': return renderHomeScreen();
      case 'Live': return renderLiveScreen();
      case 'Rooms': return renderRoomsScreen();
      case 'Store': return renderStoreScreen();
      case 'Wallet': return renderWalletScreen();
      case 'Reels': return <ReelsScreen notify={notify} onBack={() => selectAppTab('Home')} onOpenGlobalSearch={() => setSearchOpen(true)} initialReelId={deepLinkReelId} onConsumedInitialReel={() => setDeepLinkReelId(null)} onVisitProfile={(p:any)=>{setSelectedPublicUser({id:p.id||p.uid,uid:p.uid||p.id,username:p.username||'',name:p.name||'Pardais Member',dp:p.dp||'P',level:Number(p.level??0),vip:p.vipLabel||''});}} />;
      case 'Chat': return <ChatScreenComponent notify={notify} onVisitProfile={(u)=>setSelectedPublicUser(u)} initialTarget={chatInitialTarget} onClearInitialTarget={()=>setChatInitialTarget(null)} onUnreadCountChange={setChatUnreadCount} onActiveThreadChange={setChatThreadOpen} onRegisterBackHandler={(fn)=>{ chatBackHandlerRef.current = fn; }} onStartVoiceCall={handleStartVoiceCall} activeCallPeerUid={activeVoiceCall?.peer.uid} />;
      case 'Profile': return renderProfileScreen();
      default: return renderHomeScreen();
    }
  };

  const profileShareUrl = getProfileShareUrl(profileUsername);

  return (
    <div
      className={
        'app-shell' +
        (entryStage === 'app' ? ' in-app-shell' : '') +
        (lightTheme ? ' theme-light' : '') +
        (active === 'Reels' ? ' reels-mode' : '') +
        (isLiveFullscreen ? ' live-active' : '') +
        (active === 'Chat' && chatThreadOpen ? ' chat-thread-active' : '') +
        (entryStage === 'app' && !isLiveFullscreen ? (navVisible ? ' nav-is-visible' : ' nav-is-hidden') : '')
      }
      onPointerDownCapture={handleAppShellPointerDown}
      onPointerUpCapture={handleAppShellPointerUp}
      onFocusCapture={handleAppShellFocusCapture}
      onScrollCapture={handleAppShellScrollCapture}
    >
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      {shareProfileOpen && <div className="profile-modal-backdrop" onClick={()=>setShareProfileOpen(false)}><section className="profile-editor-modal profile-share-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">PARDAIS PARTY</span><h2><Share2/> Share Profile</h2></div><button onClick={()=>setShareProfileOpen(false)}><X/></button></header><div className="share-profile-preview"><span>{profilePhoto?<img src={resolveMediaUrl(profilePhoto)} alt="Profile"/>:(profileName||'P').slice(0,1).toUpperCase()}</span><div><b>{profileName}</b><small>@{profileUsername} · Pardais Party</small></div></div><div className="share-link-copy"><span>{profileShareUrl}</span><button onClick={()=>{navigator.clipboard?.writeText(profileShareUrl).then(()=>notify('Profile link copied')).catch(()=>notify('Copy not available in this browser'));}}><Copy/></button></div><button className="share-external-action" onClick={async()=>{const data={title:profileName+' on Pardais Party',text:'Connect with '+profileName+' on Pardais Party',url:profileShareUrl};try{if(navigator.share)await navigator.share(data);else{await navigator.clipboard.writeText(profileShareUrl);notify('Profile link copied — paste it into WhatsApp or any app');}}catch(e){if((e as Error).name!=='AbortError')notify('Sharing is not supported here. Copy the profile link instead.');}}}><Share2/> Share to WhatsApp, Email or any app</button><h3>Send inside Pardais Inbox</h3><div className="share-inbox-list">{coupleMutualFriends.length > 0 ? coupleMutualFriends.map((friend:any)=><article key={friend.uid}><span>{friend.photoURL?<img src={resolveMediaUrl(friend.photoURL)} alt={friend.displayName} style={{width:'100%',height:'100%',objectFit:'cover',borderRadius:'50%'}}/>:(friend.displayName||'P').slice(0,2).toUpperCase()}</span><b>{friend.displayName}</b><button onClick={async()=>{try{const firebaseToken=await auth.currentUser?.getIdToken();if(!firebaseToken)return;await api.post('/api/chat/request',{firebaseToken,targetUid:friend.uid,text:`Check out my Pardais Party profile: ${profileShareUrl}`});notify('Profile link sent to '+friend.displayName);setShareProfileOpen(false);}catch(err){notify(err instanceof Error?err.message:'Could not send profile link.');}}}><Send/> Send</button></article>) : <p className="couple-preview-note">No mutual friends yet — follow members and follow back to share directly inside Pardais Inbox.</p>}</div></section></div>}
      {globalRankingOpen && <div className="profile-modal-backdrop" onClick={()=>setGlobalRankingOpen(false)}><section className="profile-editor-modal global-ranking-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">PARDAIS PARTY · WORLDWIDE</span><h2><Trophy/> Global Ranking</h2></div><button type="button" onClick={()=>setGlobalRankingOpen(false)}><X/></button></header><div className="global-ranking-brand"><span className="rank-brand-mark"><PardaisPMark/></span><span>THE PARDAIS PARTY LEADERBOARD</span></div><div className="global-rank-type-tabs">{['Top Gifters','Top Hosts','PK Rankings','Top Agencies'].map(t=><button type="button" key={t} className={globalRankType===t?'active':''} onClick={()=>setGlobalRankType(t)}>{t==='Top Gifters'?<Gift/>:t==='PK Rankings'?<Flame/>:t==='Top Agencies'?<Building2/>:<Crown/>}{t}</button>)}</div><div className="global-rank-period-tabs">{['Daily','Weekly','Monthly','All-time'].map(p=><button type="button" key={p} className={globalRankPeriod===p?'active':''} onClick={()=>setGlobalRankPeriod(p)}>{p}</button>)}</div><p className="global-ranking-caption">{globalRankType==='Top Gifters'?'Ranked by total Coins spent on gifts':globalRankType==='PK Rankings'?'Ranked by completed 1v1 PK wins':globalRankType==='Top Agencies'?'Ranked by official agency performance':'Ranked by total Diamonds earned from gifts'} · {globalRankPeriod}</p>{globalLeadersLoading ? <div className="rm-empty-box"><b>Loading global leaderboard…</b></div> : globalLeaders.length > 0 ? (<><div className="rm-podium">{[globalLeaders[1], globalLeaders[0], globalLeaders[2]].filter(Boolean).map((u:any)=>{const slotClass = u.rank === 1 ? 'slot-1' : u.rank === 2 ? 'slot-2' : 'slot-3'; const medal = u.rank === 1 ? '👑 #1' : u.rank === 2 ? '🥈 #2' : '🥉 #3'; return <button type="button" key={u.uid} className={`rm-podium-slot ${slotClass}`} onClick={()=>{if(globalRankType==='Top Agencies')return; setGlobalRankingOpen(false); if(u.liveRoom){setActivePartyId(u.liveRoom.roomId);setActivePartyTitle(u.liveRoom.title);setActivePartyLayout(u.liveRoom.seats||8);setActivePartyIsHost(Boolean(auth.currentUser?.uid && u.uid === auth.currentUser.uid));setActivePartyCover('');setActivePartyHost({uid:u.uid,name:u.name,photoURL:u.photoURL||'',level:Number(u.level??0),vipLabel:u.vipLabel||''});setLiveExperience('party');}else{setSelectedPublicUser({id:u.id,uid:u.uid,username:u.username,name:u.name,dp:u.photoURL||u.avatar,level:Number(u.level??0),vip:u.vipLabel});}}}><span className="rm-podium-crown">{medal}</span><div className="rm-podium-dp"><span>{u.photoURL ? <img src={u.photoURL} alt={u.name} referrerPolicy="no-referrer"/> : u.avatar}</span></div><strong>{u.name}</strong><small>{Number(u.score||0).toLocaleString()} {u.unit}</small></button>;})}</div><div className="rm-leader-rows">{globalLeaders.slice(3).map((u:any)=><button type="button" className="rm-leader-row" key={u.uid} onClick={()=>{if(globalRankType==='Top Agencies')return; setGlobalRankingOpen(false); if(u.liveRoom){setActivePartyId(u.liveRoom.roomId);setActivePartyTitle(u.liveRoom.title);setActivePartyLayout(u.liveRoom.seats||8);setActivePartyIsHost(Boolean(auth.currentUser?.uid && u.uid === auth.currentUser.uid));setActivePartyCover('');setActivePartyHost({uid:u.uid,name:u.name,photoURL:u.photoURL||'',level:Number(u.level??0),vipLabel:u.vipLabel||''});setLiveExperience('party');}else{setSelectedPublicUser({id:u.id,uid:u.uid,username:u.username,name:u.name,dp:u.photoURL||u.avatar,level:Number(u.level??0),vip:u.vipLabel});}}}><b className="rm-leader-num">#{u.rank}</b><span className="rm-leader-dp">{u.photoURL ? <img src={u.photoURL} alt={u.name} referrerPolicy="no-referrer"/> : u.avatar}</span><span className="rm-leader-meta"><b>{u.name}{u.liveRoom && <em className="rm-live-mini-pill">LIVE</em>}</b><small>Lv.{Number(u.level??0)} · {u.vipLabel} · ID {u.id}</small></span><strong className="rm-leader-score">🎁 {Number(u.score||0).toLocaleString()}</strong></button>)}</div></>) : <div className="rm-empty-box"><b>No rankings yet for {globalRankPeriod}</b><small>Live room gifts, PK victories, and agency activity update this leaderboard automatically.</small></div>}</section></div>}
      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        refreshSignal={directoryRefreshSignal}
        onVisitProfile={(member) => {
          setSelectedPublicUser(member);
        }}
        onMessageMember={(member) => {
          setSearchOpen(false);
          setChatInitialTarget({
            uid: member.uid,
            displayName: member.displayName,
            username: member.username,
            photoURL: member.photoURL,
            publicId: member.publicId,
            level: member.level,
            vipLabel: member.vipLabel,
            verifiedTag: member.verifiedTag,
            relationship: member.relationship,
            chatStatus: member.chatStatus,
            requestId: member.requestId,
          });
          setActive('Chat');
        }}
        notify={notify}
      />
      <PublicProfileModal
        user={selectedPublicUser}
        onClose={() => setSelectedPublicUser(null)}
        onOpenChat={(target) => {
          setSelectedPublicUser(null);
          setSearchOpen(false);
          setChatInitialTarget(target);
          setActive('Chat');
        }}
        onShare={() => {
          setShareProfileOpen(true);
          setSelectedPublicUser(null);
        }}
        onFollowChanged={() => setDirectoryRefreshSignal((n) => n + 1)}
        notify={notify}
      />
      {livePushBanner && (
        <div
          className="pp-live-push-banner"
          role="status"
          onClick={() => handleOpenNotificationAction(livePushBanner)}
        >
          <span className="pp-live-push-avatar">
            {livePushBanner.actorPhoto ? (
              <img src={resolveMediaUrl(livePushBanner.actorPhoto)} alt={livePushBanner.title || 'Alert'} referrerPolicy="no-referrer" />
            ) : livePushBanner.category === 'messages' ? (
              <MessageCircle size={18} />
            ) : livePushBanner.category === 'gifts' ? (
              <Gift size={18} />
            ) : livePushBanner.category === 'liveAndParty' ? (
              <Radio size={18} />
            ) : livePushBanner.category === 'walletAndLevel' ? (
              <Coins size={18} />
            ) : livePushBanner.category === 'reels' ? (
              <Heart size={18} />
            ) : (
              <Bell size={18} />
            )}
          </span>
          <div className="pp-live-push-copy">
            <div className="pp-live-push-head">
              <strong>{livePushBanner.title || 'Pardais Party'}</strong>
              <span>{livePushBanner.type || 'Live Alert'}</span>
            </div>
            <p>{livePushBanner.body}</p>
          </div>
          <button
            type="button"
            className="pp-live-push-close"
            aria-label="Dismiss notification"
            onClick={(e) => {
              e.stopPropagation();
              setLivePushBanner(null);
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {notificationOpen && (
        <div className="profile-modal-backdrop" onClick={() => setNotificationOpen(false)}>
          <section className="profile-editor-modal notifications-modal" onClick={(e) => e.stopPropagation()}>
            <header>
              <div>
                <span className="eyebrow">REAL-TIME ACTIVITY CENTRE</span>
                <h2><Bell /> Notifications</h2>
              </div>
              <button onClick={() => setNotificationOpen(false)}><X /></button>
            </header>

            <div className="pp-notif-tabs">
              <button
                type="button"
                className={notificationTab === 'Activity' ? 'active' : ''}
                onClick={() => setNotificationTab('Activity')}
              >
                Activity
                {notifications.filter((n) => !n.read).length > 0 && (
                  <em>{notifications.filter((n) => !n.read).length}</em>
                )}
              </button>
              <button
                type="button"
                className={notificationTab === 'Preferences' ? 'active' : ''}
                onClick={() => setNotificationTab('Preferences')}
              >
                <Settings size={13} /> Preferences
              </button>
            </div>

            {notificationTab === 'Activity' ? (
              <>
                {browserPushPerm !== 'granted' && browserPushPerm !== 'unsupported' && (
                  <div className="pp-push-enable-bar">
                    <div className="pp-push-enable-copy">
                      <b>Enable Phone Banner Notifications</b>
                      <small>
                        {browserPushPerm === 'denied'
                          ? 'Allow notifications in your browser/phone site settings to get alerts outside the app.'
                          : 'Get Live, Party & Chat banners outside the app and tap to join instantly.'}
                      </small>
                    </div>
                    {browserPushPerm === 'default' && (
                      <button
                        type="button"
                        disabled={pushEnableBusy}
                        onClick={async () => {
                          setPushEnableBusy(true);
                          try {
                            const res = await subscribeToDevicePush();
                            setBrowserPushPerm(res.permission);
                            notify(res.message);
                          } finally {
                            setPushEnableBusy(false);
                          }
                        }}
                      >
                        {pushEnableBusy ? 'Wait…' : 'Allow'}
                      </button>
                    )}
                  </div>
                )}
                <div className="notification-toolbar">
                  <span>{notifications.filter((n) => !n.read).length} unread</span>
                  <button type="button" onClick={() => void markAllRead()}>
                    <CheckCheck /> Mark all read
                  </button>
                </div>
                <div className="notification-list">
                  {notifications.map((n) => (
                    <article
                      key={n.id}
                      className={n.read ? 'read' : ''}
                      onClick={() => handleOpenNotificationAction(n)}
                    >
                      <span className="notification-kind">
                        {n.actorPhoto ? (
                          <img
                            src={resolveMediaUrl(n.actorPhoto)}
                            alt={n.actorName || n.title || 'Member'}
                            referrerPolicy="no-referrer"
                            className="pp-notif-actor-img"
                          />
                        ) : n.category === 'official' || n.type === 'Official' ? (
                          <ShieldCheck />
                        ) : n.category === 'walletAndLevel' || n.type === 'Coin Load' ? (
                          <Coins />
                        ) : n.category === 'gifts' || n.type === 'Gift Received' ? (
                          <Gift />
                        ) : n.category === 'reels' ? (
                          <Heart />
                        ) : n.category === 'messages' ? (
                          <MessageCircle />
                        ) : n.category === 'liveAndParty' ? (
                          <Radio />
                        ) : (
                          <UserRound />
                        )}
                      </span>
                      <div>
                        <b>{n.title}</b>
                        <p>{n.body}</p>
                        <small>{n.type || 'Activity'} · {new Date(n.createdAt).toLocaleString()}</small>
                      </div>
                      {!n.read && <i />}
                    </article>
                  ))}
                  {!notifications.length && (
                    <div className="video-empty-card">
                      <Bell />
                      <b>No notifications yet</b>
                      <small>Real-time messages, gifts, followers, live rooms &amp; rewards will appear here instantly.</small>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <NotificationPreferencesPanel
                preferences={notificationPrefs}
                onPreferencesChange={setNotificationPrefs}
                notify={notify}
              />
            )}
          </section>
        </div>
      )}
      {settingsOpen && (() => {
        const activeCountryCode = resolveDisplayCountryCode({
          countryCode: profileCountryCode,
          loginCountryCode,
          registeredCountryCode,
        });
        const activeCountryFlag = countryCodeToFlag(activeCountryCode);
        const activeCountryName = getCountryName(activeCountryCode) || 'Auto-detecting';
        const activeLangOpt = getLanguageOption(appLanguage);
        const settingsMenuItems = [
          {
            id: 'Account Information',
            label: 'Account Information',
            subtitle: `${myPublicId || 'Member'} · @${profileUsername}`,
            icon: UserRound,
            tone: 'default',
          },
          {
            id: 'Language & Country',
            label: ui.languageAndCountry,
            subtitle: `${activeCountryFlag ? `${activeCountryFlag} ${activeCountryName}` : activeCountryName} · ${activeLangOpt.nativeName}`,
            icon: Globe,
            tone: 'default',
          },
          {
            id: 'KYC Verification',
            label: 'KYC Verification',
            subtitle: isVerifiedTag ? 'Verified account' : kycStatus === 'pending' ? 'Pending review (24h)' : 'Verify identity & payouts',
            icon: ShieldCheck,
            tone: 'default',
          },
          {
            id: 'Wallet',
            label: 'Wallet',
            subtitle: `${sharedCoinBalance.toLocaleString()} Coins · ${sharedDiamondBalance.toLocaleString()} Diamonds`,
            icon: Wallet,
            tone: 'default',
          },
          {
            id: 'Notifications',
            label: 'Notifications',
            subtitle: 'Live, chat, gifts & push alerts',
            icon: Bell,
            tone: 'default',
          },
          {
            id: 'Appearance',
            label: 'Appearance',
            subtitle: lightTheme ? 'Light Mode' : 'Dark Mode',
            icon: lightTheme ? Sun : Moon,
            tone: 'default',
          },
          {
            id: 'Multiple Accounts',
            label: 'Multiple Accounts',
            subtitle: savedGoogleAccounts.length ? `${savedGoogleAccounts.length} saved Google account${savedGoogleAccounts.length > 1 ? 's' : ''}` : 'Switch or add Google accounts',
            icon: Users,
            tone: 'default',
          },
          {
            id: 'Moderator Management',
            label: 'Moderator Management',
            subtitle: 'Permanent party & live room mods',
            icon: Crown,
            tone: 'default',
          },
          {
            id: 'Blocked Users',
            label: 'Blocked Users',
            subtitle: 'Manage blocked & banned members',
            icon: Ban,
            tone: 'default',
          },
          {
            id: 'Official WhatsApp Channel',
            label: 'Official WhatsApp Channel',
            subtitle: 'Announcements, giveaways & offers',
            icon: MessageCircle,
            tone: 'default',
          },
          {
            id: 'Support',
            label: 'Support',
            subtitle: 'In-app help & payout assistance',
            icon: Headphones,
            tone: 'default',
          },
          {
            id: 'Legal & Safety',
            label: 'Legal & Safety',
            subtitle: 'Policies, safety & moderation tools',
            icon: Flag,
            tone: 'default',
          },
          {
            id: 'About App',
            label: 'About App',
            subtitle: `Version ${publicAboutApp?.version || '1.5.0'} · Install PWA`,
            icon: Smartphone,
            tone: 'default',
          },
          {
            id: 'Log out',
            label: 'Log out',
            subtitle: firebaseUser?.email || 'Sign out of this account',
            icon: ExternalLink,
            tone: 'warn',
          },
          {
            id: 'Delete Account',
            label: 'Delete Account',
            subtitle: 'Request 30-day account hold',
            icon: Ban,
            tone: 'danger',
          },
        ];

        const activeMenuItem = settingsMenuItems.find((item) => item.id === settingsSection) || null;
        const regFlag = countryCodeToFlag(registeredCountryCode);
        const loginFlag = countryCodeToFlag(loginCountryCode);

        return (
          <div className="profile-modal-backdrop" onClick={() => setSettingsOpen(false)}>
            <section className="profile-editor-modal settings-center-modal pp-settings-modal" onClick={(e) => e.stopPropagation()}>
              <header className="pp-settings-header">
                <div className="pp-settings-header-left">
                  {activeMenuItem ? (
                    <button
                      type="button"
                      className="pp-settings-back-btn"
                      aria-label="Back to Settings list"
                      onClick={() => setSettingsSection('')}
                    >
                      <ChevronLeft size={20} />
                    </button>
                  ) : null}
                  <div>
                    <span className="eyebrow">{activeMenuItem ? ui.settings.toUpperCase() : 'PARDAIS PARTY'}</span>
                    <h2>
                      {activeMenuItem ? (
                        activeMenuItem.label
                      ) : (
                        <>
                          <Settings /> {ui.settings} &amp; Support
                        </>
                      )}
                    </h2>
                  </div>
                </div>
                <button type="button" className="pp-settings-close-btn" aria-label="Close Settings" onClick={() => setSettingsOpen(false)}>
                  <X />
                </button>
              </header>

              <div className="pp-settings-body">
                {!activeMenuItem ? (
                  <>
                    <div className="settings-brand-header pp-settings-brand-compact">
                      <PardaisPMark />
                      <div>
                        <b>Pardais Party</b>
                        <small>{publicAboutApp?.tagline || 'LIVE · CONNECT · CELEBRATE'}</small>
                      </div>
                    </div>

                    {isSuperAdmin && (
                      <button
                        type="button"
                        className="pp-settings-sa-btn"
                        onClick={() => {
                          setSettingsOpen(false);
                          setSuperAdminOpen(true);
                        }}
                      >
                        <Crown size={15} /> Open Super Admin Console <ChevronRight size={15} />
                      </button>
                    )}

                    <div className="pp-settings-list" role="list">
                      {settingsMenuItems.map((item) => {
                        const RowIcon = item.icon;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            role="listitem"
                            className={`pp-settings-row ${item.tone === 'danger' ? 'is-danger' : item.tone === 'warn' ? 'is-warn' : ''}`}
                            onClick={() => setSettingsSection(item.id)}
                          >
                            <span className="pp-settings-row-icon">
                              <RowIcon size={17} />
                            </span>
                            <span className="pp-settings-row-text">
                              <b>{item.label}</b>
                              <small>{item.subtitle}</small>
                            </span>
                            <ChevronRight size={16} className="pp-settings-row-arrow" />
                          </button>
                        );
                      })}
                    </div>

                    <div className="settings-version-footer">
                      App version {publicAboutApp?.version || '1.5.0'} · Mobile PWA
                      {publicAboutApp?.copyright ? ` · ${publicAboutApp.copyright}` : ''}
                    </div>
                  </>
                ) : (
                  <div className="pp-settings-detail">
                    {settingsSection === 'About App' && (
                      <div className="settings-about-copy">
                        <p>
                          {publicAboutApp?.description ||
                            'Welcome to Pardais Party — connect with friends, enjoy live voice party rooms, share reels, send animated gifts, and celebrate together.'}
                        </p>
                        {publicAboutApp?.supportEmail && (
                          <small style={{ display: 'block', opacity: 0.75, marginBottom: 8 }}>
                            Support: {publicAboutApp.supportEmail}
                            {publicAboutApp.supportWhatsapp ? ` · WhatsApp: ${publicAboutApp.supportWhatsapp}` : ''}
                          </small>
                        )}
                        <PWAInstallButton onInstalledNotice={notify} />
                      </div>
                    )}

                    {settingsSection === 'Language & Country' && (
                      <div className="settings-locale-panel">
                        <div className="settings-locale-preview">
                          <div>
                            <small>Profile ID Flag Preview</small>
                            <b>
                              {myPublicId || (firebaseUser?.uid ? `PP${firebaseUser.uid.slice(0, 8).toUpperCase()}` : 'PP00000000')}{' '}
                              {activeCountryFlag && (
                                <span className="settings-locale-flag-chip">
                                  {activeCountryFlag} {activeCountryCode}
                                </span>
                              )}
                            </b>
                            <span>
                              {activeCountryName}
                              {profileCountryAuto ? ' · Auto-detected from location' : ' · Selected manually'}
                            </span>
                          </div>
                        </div>

                        <div className="settings-locale-locations">
                          <div>
                            <small>{ui.registeredLocation}</small>
                            <b>{regFlag ? `${regFlag} ${getCountryName(registeredCountryCode)}` : 'Detected on sign-up'}</b>
                          </div>
                          <div>
                            <small>{ui.currentLoginLocation}</small>
                            <b>{loginFlag ? `${loginFlag} ${getCountryName(loginCountryCode)}` : 'Detected on login'}</b>
                          </div>
                        </div>

                        <div className="settings-locale-field">
                          <label htmlFor="settings-country-select">
                            <Globe size={14} /> {ui.country}
                          </label>
                          <select
                            id="settings-country-select"
                            disabled={localeSaveBusy}
                            value={activeCountryCode}
                            onChange={(e) => void updateLocalePreferences({ countryCode: e.target.value })}
                          >
                            <option value="" disabled>Select country…</option>
                            {COUNTRY_OPTIONS.map((c) => (
                              <option key={c.code} value={c.code}>
                                {countryCodeToFlag(c.code)} {c.name} ({c.code})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="settings-locale-auto-btn"
                            disabled={localeSaveBusy}
                            onClick={() => void updateLocalePreferences({ countryCode: 'AUTO' })}
                          >
                            {localeSaveBusy ? 'Updating…' : ui.useDetectedLocation}
                          </button>
                        </div>

                        <div className="settings-locale-field">
                          <label>
                            <Globe size={14} /> {ui.language}
                          </label>
                          <div className="settings-lang-grid">
                            {LANGUAGE_OPTIONS.map((lang) => (
                              <button
                                key={lang.code}
                                type="button"
                                disabled={localeSaveBusy}
                                className={`settings-lang-option ${appLanguage === lang.code ? 'selected' : ''}`}
                                onClick={() => void updateLocalePreferences({ language: lang.code })}
                              >
                                <b>{lang.nativeName}</b>
                                <small>{lang.name}</small>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {settingsSection === 'Notifications' && (
                      <NotificationPreferencesPanel
                        preferences={notificationPrefs}
                        onPreferencesChange={setNotificationPrefs}
                        notify={notify}
                      />
                    )}

                    {settingsSection === 'Official WhatsApp Channel' && (
                      <div className="settings-support-list">
                        <p>
                          Join the official Pardais Party WhatsApp Channel for live events, giveaway alerts, coin offers, and community updates.
                        </p>
                        {publicAppSettings?.whatsappChannelEnabled &&
                        typeof publicAppSettings?.whatsappChannelUrl === 'string' &&
                        /^https:\/\//i.test(publicAppSettings.whatsappChannelUrl) ? (
                          <a
                            href={publicAppSettings.whatsappChannelUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="pp-whatsapp-channel-btn"
                          >
                            <MessageCircle size={16} />
                            <span>
                              <b>Open Official WhatsApp Channel</b>
                              <small>{publicAppSettings.whatsappChannelUrl}</small>
                            </span>
                            <ExternalLink size={15} />
                          </a>
                        ) : (
                          <p className="settings-security-note">
                            Official WhatsApp Channel link has not been enabled yet by the Pardais Party Admin team.
                          </p>
                        )}
                      </div>
                    )}

                    {settingsSection === 'KYC Verification' && (
                      <KycVerificationPanel
                        notify={notify}
                        onStatusChange={(st, v) => {
                          setKycStatus(st);
                          setIsVerifiedTag(v);
                        }}
                      />
                    )}

                    {settingsSection === 'Moderator Management' && (
                      <HostModerationManager mode="moderators" notify={notify} />
                    )}

                    {settingsSection === 'Blocked Users' && (
                      <HostModerationManager mode="blocks" notify={notify} />
                    )}

                    {settingsSection === 'Account Information' && (
                      <div className="settings-info-list">
                        {[
                          ['Permanent User ID', myPublicId || 'Generating…'],
                          ['Country', activeCountryCode ? `${activeCountryFlag} ${activeCountryName} (${activeCountryCode})` : 'Auto-detecting'],
                          [
                            'Registered / Login Location',
                            `${registeredCountryCode ? `${regFlag} ${getCountryName(registeredCountryCode)}` : '—'} / ${loginCountryCode ? `${loginFlag} ${getCountryName(loginCountryCode)}` : '—'}`,
                          ],
                          ['Language', `${activeLangOpt.nativeName} (${activeLangOpt.name})`],
                          ['Display Name', profileName],
                          ['Username', '@' + profileUsername],
                          ['Email', profileEmail],
                          ['Level', `Level ${myLevel} (${Number(myLevelProgress?.totalQualifyingCoinsSpent || 0).toLocaleString()} gift coins spent)`],
                          ['KYC Status', isVerifiedTag ? 'Verified ✓' : kycStatus === 'pending' ? 'Pending Admin Review (24h)' : 'Not verified'],
                          ['Date of Birth', profileDob || 'Not added'],
                          ['Bio', profileBio],
                          ['Account Status', firebaseUser ? 'Active' : 'Signed out'],
                        ].map(([k, v]) => (
                          <div key={k}>
                            <small>{k}</small>
                            <b>{v}</b>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsOpen(false);
                            setEditProfileOpen(true);
                          }}
                        >
                          <Pencil /> Edit Account Information
                        </button>
                        <button type="button" onClick={() => setSettingsSection('Language & Country')}>
                          <Globe /> {ui.languageAndCountry}
                        </button>
                        <button type="button" onClick={() => setSettingsSection('KYC Verification')}>
                          <ShieldCheck /> Open KYC Verification
                        </button>
                      </div>
                    )}

                    {settingsSection === 'Multiple Accounts' && (
                      <div className="settings-multi-accounts-panel">
                        <div className="settings-multi-accounts-heading">
                          <span>
                            <Users />
                          </span>
                          <div>
                            <b>Multiple Google Accounts</b>
                            <small>Up to 5 accounts on this device</small>
                          </div>
                        </div>
                        <div className="settings-current-account">
                          <small>Currently signed in</small>
                          <b>{firebaseUser?.email || 'Not signed in'}</b>
                        </div>
                        <div className="settings-saved-account-list">
                          {savedGoogleAccounts.map((email) => (
                            <article key={email} className={firebaseUser?.email === email ? 'current' : ''}>
                              <span className="settings-account-avatar">
                                <UserRound />
                              </span>
                              <div>
                                <b>{email}</b>
                                <small>{firebaseUser?.email === email ? 'Active account' : 'Saved account · Google sign-in required'}</small>
                              </div>
                              {firebaseUser?.email === email ? (
                                <em>ACTIVE</em>
                              ) : (
                                <button
                                  type="button"
                                  disabled={accountSwitchBusy}
                                  onClick={async () => {
                                    setAccountSwitchBusy(true);
                                    try {
                                      await signOutUnified();
                                      await signInWithGoogle();
                                    } catch (e) {
                                      notify(e instanceof Error ? e.message : 'Could not open Google account picker.');
                                    } finally {
                                      setAccountSwitchBusy(false);
                                    }
                                  }}
                                >
                                  Switch
                                </button>
                              )}
                            </article>
                          ))}
                          {!savedGoogleAccounts.length && (
                            <p className="settings-security-note">No saved accounts yet. Add another Google account below.</p>
                          )}
                        </div>
                        <button
                          type="button"
                          className="settings-add-account-btn"
                          disabled={accountSwitchBusy || savedGoogleAccounts.length >= 5}
                          onClick={async () => {
                            setAccountSwitchBusy(true);
                            try {
                              await signInWithGoogle();
                            } catch (e) {
                              notify(e instanceof Error ? e.message : 'Could not open Google sign-in.');
                            } finally {
                              setAccountSwitchBusy(false);
                            }
                          }}
                        >
                          <UserPlus />
                          {accountSwitchBusy ? 'Opening Google…' : 'Add Account'}
                        </button>
                        <small className="settings-multi-account-note">
                          Google securely verifies every account. Passwords and refresh tokens are never stored by this feature.
                        </small>
                      </div>
                    )}

                    {settingsSection === 'Log out' && (
                      <div className="settings-logout-panel">
                        <span>
                          <ExternalLink />
                        </span>
                        <h3>Log out of this account?</h3>
                        <p>{firebaseUser?.email || 'Current account'} will be signed out. Your saved account list remains on this device.</p>
                        <button
                          type="button"
                          className="settings-security-action"
                          onClick={async () => {
                            try {
                              await signOutUnified();
                              setSettingsOpen(false);
                              setEntryStage('welcome');
                              notify('You have been logged out.');
                            } catch (e) {
                              notify(e instanceof Error ? e.message : 'Could not log out.');
                            }
                          }}
                        >
                          <ExternalLink /> Log out now
                        </button>
                      </div>
                    )}

                    {settingsSection === 'Delete Account' && (
                      <div className="settings-delete-entry">
                        <span>
                          <Ban />
                        </span>
                        <h3>Delete current account</h3>
                        <p>This requests a 30-day hold for the currently signed-in account only.</p>
                        <button
                          type="button"
                          className="settings-security-action danger"
                          onClick={() => {
                            setDeleteAccountConfirm('');
                            setDeleteAccountOpen(true);
                          }}
                        >
                          <Ban /> Continue to Delete Account
                        </button>
                      </div>
                    )}

                    {settingsSection === 'Wallet' && (
                      <div className="settings-wallet-preview">
                        <article>
                          <Coins />
                          <span>
                            <small>Gifting Wallet</small>
                            <b>{sharedCoinBalance.toLocaleString()} Coins</b>
                          </span>
                        </article>
                        <article>
                          <Diamond />
                          <span>
                            <small>Earning Wallet</small>
                            <b>{sharedDiamondBalance.toLocaleString()} Diamonds</b>
                          </span>
                        </article>
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsOpen(false);
                            setActive('Wallet');
                          }}
                        >
                          Open Full Wallet <ChevronRight />
                        </button>
                      </div>
                    )}

                    {settingsSection === 'Appearance' && (
                      <div className="settings-appearance">
                        <h3>App Theme</h3>
                        <p>Choose how Pardais Party looks on this device (saved automatically).</p>
                        <div>
                          <button type="button" className={!lightTheme ? 'selected' : ''} onClick={() => setLightTheme(false)}>
                            <Moon /> Dark Mode
                          </button>
                          <button type="button" className={lightTheme ? 'selected' : ''} onClick={() => setLightTheme(true)}>
                            <Sun /> Light Mode
                          </button>
                        </div>
                      </div>
                    )}

                    {settingsSection === 'Support' && (
                      <div className="settings-support-list">
                        <p>Contact the Pardais Party team or open in-app help.</p>
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsOpen(false);
                            setActive('Chat');
                            notify('Opened Pardais Party Inbox');
                          }}
                        >
                          <MessageCircle /> In-App Support Inbox
                        </button>
                        <button type="button" onClick={() => setSettingsSection('KYC Verification')}>
                          <ShieldCheck /> KYC &amp; Payout Verification Help
                        </button>
                        {publicAppSettings?.whatsappChannelEnabled &&
                          typeof publicAppSettings?.whatsappChannelUrl === 'string' &&
                          /^https:\/\//i.test(publicAppSettings.whatsappChannelUrl) && (
                            <a
                              href={publicAppSettings.whatsappChannelUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="pp-whatsapp-channel-btn"
                            >
                              <MessageCircle size={16} />
                              <span>
                                <b>Official WhatsApp Channel</b>
                                <small>Open official channel</small>
                              </span>
                              <ExternalLink size={15} />
                            </a>
                          )}
                      </div>
                    )}

                    {settingsSection === 'Legal & Safety' && (
                      <div className="settings-legal-list">
                        <button type="button" onClick={() => setSettingsSection('KYC Verification')}>
                          KYC &amp; Payout Policy <ChevronRight />
                        </button>
                        <button type="button" onClick={() => setSettingsSection('Blocked Users')}>
                          Blocked &amp; Restricted Users <ChevronRight />
                        </button>
                        <button type="button" onClick={() => setSettingsSection('Moderator Management')}>
                          Host Moderator Management <ChevronRight />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        );
      })()}
      {deleteAccountOpen && <div className="profile-modal-backdrop" onClick={()=>setDeleteAccountOpen(false)}><section className="profile-editor-modal settings-delete-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">ACCOUNT SECURITY</span><h2><Ban/> Delete account</h2></div><button onClick={()=>setDeleteAccountOpen(false)}><X/></button></header><p>Your account will be put on hold for 30 days. It will not be permanently deleted immediately.</p><ul><li>You can recover it within 30 days by signing in again with the same Google account.</li><li>After verification, the hold can be cancelled.</li><li>After 30 days, the account becomes eligible for permanent deletion.</li></ul><label>Type DELETE to confirm<input value={deleteAccountConfirm} onChange={e=>setDeleteAccountConfirm(e.target.value)} placeholder="DELETE"/></label><button className="profile-save-btn danger" disabled={deleteAccountConfirm!=='DELETE'||deleteAccountBusy||!firebaseUser} onClick={async()=>{setDeleteAccountBusy(true);try{const token=await firebaseUser!.getIdToken();await api.post('/api/account/request-deletion',{firebaseToken:token});await signOutUnified();setDeleteAccountOpen(false);setSettingsOpen(false);setEntryStage('welcome');notify('Account placed on a 30-day hold. Sign in again within 30 days to recover.');}catch(e){notify(e instanceof Error?e.message:'Could not request account deletion.');}finally{setDeleteAccountBusy(false);}}}>{deleteAccountBusy?'Processing…':'Confirm 30-day hold'}</button></section></div>}
      {achievementVaultOpen && <AchievementVault onClose={()=>setAchievementVaultOpen(false)} notify={notify} level={myLevel} vipLabel={myVipLabel} spentCoins={Number(myLevelProgress?.totalQualifyingCoinsSpent || 0)}/>}
      {agencyCenterOpen && <AgencyCenter onClose={()=>setAgencyCenterOpen(false)} notify={notify}/>}
      {connectionsModal && (
        <div className="profile-modal-backdrop" onClick={() => setConnectionsModal(null)}>
          <section className="profile-editor-modal" onClick={(e) => e.stopPropagation()}>
            <header>
              <div>
                <span className="eyebrow">PARDAIS CONNECTIONS</span>
                <h2><Users /> {connectionsModal.type === 'followers' ? ui.followers : ui.following}</h2>
              </div>
              <button type="button" onClick={() => setConnectionsModal(null)}><X /></button>
            </header>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <button
                type="button"
                className={connectionsModal.type === 'followers' ? 'video-tab active' : 'video-tab'}
                onClick={() => void openConnectionsList('followers')}
              >
                {ui.followers} ({profileStats.followersCount})
              </button>
              <button
                type="button"
                className={connectionsModal.type === 'following' ? 'video-tab active' : 'video-tab'}
                onClick={() => void openConnectionsList('following')}
              >
                {ui.following} ({profileStats.followingCount})
              </button>
            </div>
            {connectionsModal.loading ? (
              <div className="video-empty-card"><Users /><b>Loading {connectionsModal.type}…</b></div>
            ) : connectionsModal.items.length === 0 ? (
              <div className="video-empty-card">
                <Users />
                <b>No {connectionsModal.type} yet</b>
                <small>{connectionsModal.type === 'followers' ? 'People who follow your profile will appear here.' : 'Creators and hosts you follow will appear here.'}</small>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '60vh', overflowY: 'auto' }}>
                {connectionsModal.items.map((person: any) => {
                  const flag = countryCodeToFlag(person.countryCode);
                  return (
                    <div
                      key={person.uid}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '8px 4px',
                        borderBottom: '1px solid rgba(148,163,184,0.16)',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setConnectionsModal(null);
                          setSelectedPublicUser({
                            id: person.id,
                            uid: person.uid,
                            username: person.username,
                            name: person.displayName,
                            dp: person.photoURL || person.displayName.slice(0, 1).toUpperCase(),
                            level: Number(person.level ?? 0),
                            vip: person.vipLabel || 'Member',
                            countryCode: person.countryCode || '',
                          });
                        }}
                        style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 'none', textAlign: 'left', flex: 1, cursor: 'pointer', color: 'inherit', padding: 0 }}
                      >
                        <span style={{ width: 40, height: 40, borderRadius: '50%', overflow: 'hidden', background: 'rgba(139,92,246,0.2)', display: 'grid', placeItems: 'center', fontWeight: 700, flexShrink: 0 }}>
                          {person.photoURL ? (
                            <img src={resolveMediaUrl(person.photoURL)} alt={person.displayName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            (person.displayName || 'P').slice(0, 1).toUpperCase()
                          )}
                        </span>
                        <span style={{ minWidth: 0 }}>
                          <b style={{ display: 'block', fontSize: 14 }}>
                            {person.displayName} {flag ? <span aria-hidden="true">{flag}</span> : null}
                          </b>
                          <small style={{ opacity: 0.72, fontSize: 12 }}>
                            Lv.{Number(person.level ?? 0)} · ID {person.id}{person.isFriend ? ' · Friend' : ''}
                          </small>
                        </span>
                      </button>
                      {!person.isSelf && (
                        <button
                          type="button"
                          className={person.isFollowing ? 'profile-share-btn' : 'profile-edit-btn'}
                          style={{ padding: '6px 12px', fontSize: 12 }}
                          onClick={async () => {
                            try {
                              const token = await firebaseUser?.getIdToken();
                              if (!token) return;
                              const res = await api.post('/api/reels/follow', { firebaseToken: token, ownerUid: person.uid });
                              const nextFollowing = Boolean(res.data?.following);
                              setConnectionsModal((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      items: prev.items.map((it) =>
                                        it.uid === person.uid
                                          ? { ...it, isFollowing: nextFollowing, isFriend: Boolean(res.data?.isFriend) }
                                          : it,
                                      ),
                                    }
                                  : prev,
                              );
                              setProfileStats((prev) => ({
                                ...prev,
                                followingCount: Math.max(0, prev.followingCount + (nextFollowing ? 1 : -1)),
                              }));
                            } catch (err) {
                              notify(err instanceof Error ? err.message : 'Could not update follow.');
                            }
                          }}
                        >
                          {person.isFollowing ? 'Following' : 'Follow'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
      {shareEarnOpen && (
        <ShareEarnModal
          summary={{ ...referralSummary, earningDiamonds: Math.max(sharedDiamondBalance, referralSummary.earningDiamonds) }}
          loading={referralLoading}
          onClose={() => setShareEarnOpen(false)}
          onRefresh={async () => {
            await Promise.all([refreshReferralSummary(), refreshWallet()]);
          }}
          onOpenWallet={() => {
            setShareEarnOpen(false);
            setWalletType('Earning Diamonds');
            setActive('Wallet');
          }}
          notify={notify}
        />
      )}
      {checkinModalOpen && (
        <div className="profile-modal-backdrop" onClick={() => setCheckinModalOpen(false)}>
          <section className="profile-editor-modal pp-home-sheet-modal pp-checkin-modal" onClick={e => e.stopPropagation()}>
            <header>
              <div>
                <span className="eyebrow">PARDAIS DAILY REWARDS</span>
                <h2><Gift /> Daily Check-In</h2>
              </div>
              <button type="button" aria-label="Close Daily Check-In" onClick={() => setCheckinModalOpen(false)}><X /></button>
            </header>
            <div className="pp-checkin-modal-body">
              <DailyCheckinCard
                alwaysExpanded
                signedIn={Boolean(firebaseUser)}
                onBalanceUpdated={setSharedCoinBalance}
                notify={notify}
              />
              <p className="pp-sheet-helper-note">
                Claim every 24 hours to progress from Day 1 (+50 Coins) up to Day 7 (+1,500 Coins). All rewarded coins are credited instantly to your Gifting Wallet.
              </p>
            </div>
          </section>
        </div>
      )}
      {agenciesModalOpen && (
        <div className="profile-modal-backdrop" onClick={() => setAgenciesModalOpen(false)}>
          <section className="profile-editor-modal pp-home-sheet-modal pp-agencies-modal" onClick={e => e.stopPropagation()}>
            <header>
              <div>
                <span className="eyebrow">OFFICIAL COIN SELLERS · {dynamicAgencies.length} ACTIVE</span>
                <h2><Crown /> Coin Seller Agencies</h2>
              </div>
              <button type="button" aria-label="Close Coin Seller Agencies" onClick={() => setAgenciesModalOpen(false)}><X /></button>
            </header>
            <div className="pp-agencies-modal-search">
              <Search size={16} />
              <input
                value={homeAgencyQuery}
                onChange={e => setHomeAgencyQuery(e.target.value)}
                placeholder="Search official agency name or ID..."
              />
            </div>
            <div className="pp-agencies-modal-list">
              {dynamicAgencies
                .filter(item => item.category !== 'host' && !/host/i.test(String(item.type || '')))
                .filter(item => {
                  const q = homeAgencyQuery.trim().toLowerCase();
                  return !q || String(item.name || '').toLowerCase().includes(q) || String(item.code || item.id || '').toLowerCase().includes(q);
                })
                .map(item => (
                <article key={item.id} className="official-agency-card pp-agency-sheet-card">
                  <div className="agency-card-top">
                    <div className="agency-logo">{item.initials}<span>✓</span></div>
                    <div className="agency-card-name">
                      <h3>{item.name}</h3>
                      <div className="agency-tags">
                        <b><ShieldCheck /> Official Coin Agency · LV.{item.level || 1}</b>
                        <small>⌗ {item.code || item.id}</small>
                      </div>
                    </div>
                    <span className="agency-active"><i />{item.status}</span>
                  </div>
                  <div className="agency-stock">
                    <span><Coins /></span>
                    <div>
                      <b>Get coins from official agency direct</b>
                      <small>Managed by Pardais Party App · Verified Coin Seller</small>
                    </div>
                    <strong>OFFICIAL</strong>
                  </div>
                  <div className="agency-contact-row">
                    <button
                      type="button"
                      className="agency-contact-inapp"
                      onClick={() => {
                        setAgenciesModalOpen(false);
                        setActive('Chat');
                        notify('Opened In-App inbox for ' + item.name);
                      }}
                    >
                      <MessageCircle /> CONTACT IN-APP
                    </button>
                    <button
                      type="button"
                      className="agency-contact-whatsapp"
                      onClick={() => notify(item.whatsapp ? `WhatsApp: ${item.whatsapp} (${item.name})` : 'WhatsApp contact for ' + item.name + ' (' + (item.code || item.id) + ')')}
                    >
                      <MessageCircle /> CONTACT ON WHATSAPP
                    </button>
                  </div>
                </article>
              ))}
              {dynamicAgencies
                .filter(item => item.category !== 'host' && !/host/i.test(String(item.type || '')))
                .filter(item => {
                  const q = homeAgencyQuery.trim().toLowerCase();
                  return !q || String(item.name || '').toLowerCase().includes(q) || String(item.code || item.id || '').toLowerCase().includes(q);
                }).length === 0 && (
                <div className="pp-agencies-empty">
                  {homeAgencyQuery.trim()
                    ? `No official agencies match “${homeAgencyQuery}”.`
                    : 'No official coin agencies active yet.'}
                  <div style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="profile-save-btn"
                      onClick={() => {
                        setAgenciesModalOpen(false);
                        setAgencyCenterOpen(true);
                      }}
                    >
                      Apply for Official Agency
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
      {isSuperAdmin && superAdminOpen && (
        <SuperAdminPanel
          onClose={() => setSuperAdminOpen(false)}
          onConfigUpdated={() => {
            void loadPublicConfig();
            void checkUserSession();
          }}
          notify={notify}
        />
      )}
      {editProfileOpen && <div className="profile-modal-backdrop" onClick={()=>setEditProfileOpen(false)}><section className="profile-editor-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">ACCOUNT SETTINGS</span><h2>Edit Profile</h2></div><button onClick={()=>setEditProfileOpen(false)}><X/></button></header><form onSubmit={saveProfileChanges}>
        <div className="profile-photo-picker"><span className="profile-photo-preview">{profilePhoto ? <img className="profile-avatar-img" src={resolveMediaUrl(profilePhoto)} alt={profileName || 'Profile'} /> : 'P'}</span><span><b>Profile picture</b><small>{profileImageBusy?profileImageStatus:'Saved permanently to Firestore · Change whenever you want'}</small></span><button type="button" disabled={profileImageBusy} onClick={()=>avatarFileRef.current?.click()}>{profileImageBusy?'Saving…':'Change photo'}</button><input ref={avatarFileRef} className="profile-image-file-input" type="file" accept="image/*" disabled={profileImageBusy} onChange={e=>void uploadProfileImage(e,'avatar')}/></div>{profileImageError&&<small className="profile-image-error">{profileImageError}</small>}
        <label>Display name<input value={profileName} maxLength={40} onChange={e=>setProfileName(e.target.value)} placeholder="Name with emojis is allowed"/><small>Emojis and stylish text are allowed · 7-day lock after change</small></label>
        <label>Username<input value={profileUsername} maxLength={24} onChange={e=>setProfileUsername(e.target.value.replace(/\s/g,''))} placeholder="username"/><small>Username can be changed once every 30 days</small></label>
        <label>Email address<input value={profileEmail} readOnly disabled/><small>Email is permanent and cannot be changed</small></label>
        <label>Date of birth<input type="date" value={profileDob} onChange={e=>setProfileDob(e.target.value)}/></label>
        <label>
          {ui.country}
          <select
            value={resolveDisplayCountryCode({ countryCode: profileCountryCode, loginCountryCode, registeredCountryCode })}
            onChange={(e) => {
              setProfileCountryCode(e.target.value);
              setProfileCountryAuto(false);
            }}
          >
            <option value="" disabled>Select country…</option>
            {COUNTRY_OPTIONS.map((c) => (
              <option key={c.code} value={c.code}>
                {countryCodeToFlag(c.code)} {c.name} ({c.code})
              </option>
            ))}
          </select>
          <small>Flag appears next to your Permanent ID · Auto-detected from registration/login location</small>
        </label>
        <label>
          {ui.language}
          <select
            value={appLanguage}
            onChange={(e) => setAppLanguage(normalizeLanguageCode(e.target.value))}
          >
            {LANGUAGE_OPTIONS.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.nativeName} ({lang.name})
              </option>
            ))}
          </select>
        </label>
        <label>Description<textarea value={profileBio} maxLength={160} onChange={e=>setProfileBio(e.target.value)} placeholder="Tell people about yourself"/></label>
        <div className="profile-password-box">
          <b><Lock/> Change password</b>
          {!otpStage ? (
            <>
              <small>We’ll email a 6-digit OTP to {profileEmail || 'your registered email'} before updating your password.</small>
              <button type="button" disabled={profileOtpBusy} onClick={() => void requestProfilePasswordOtp()}>
                {profileOtpBusy ? 'Sending OTP…' : 'Send Email OTP'}
              </button>
            </>
          ) : (
            <>
              {profileOtpHint && <small style={{ color: '#f0abfc', fontWeight: 700 }}>{profileOtpHint}</small>}
              <input
                inputMode="numeric"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Enter 6-digit email OTP"
              />
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min 6 characters)"
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" disabled={profileOtpBusy} onClick={() => void confirmProfilePasswordChange()}>
                  {profileOtpBusy ? 'Updating…' : 'Verify OTP & Update Password'}
                </button>
                <button type="button" disabled={profileOtpBusy} onClick={() => void requestProfilePasswordOtp()}>
                  Resend
                </button>
              </div>
            </>
          )}
        </div>
        <button className="profile-save-btn" type="submit">Save profile changes</button>
      </form></section></div>}
      {coupleOpen && (
        <div className="profile-modal-backdrop" onClick={() => setCoupleOpen(false)}>
          <section className="profile-editor-modal couple-modal" onClick={(e) => e.stopPropagation()}>
            <header>
              <div>
                <span className="eyebrow">TOGETHER ON PARDAIS</span>
                <h2>Couple Space</h2>
              </div>
              <button onClick={() => setCoupleOpen(false)}><X /></button>
            </header>
            <div className="couple-pair-preview">
              <div className="couple-person">
                <span>
                  {profilePhoto ? (
                    <img src={resolveMediaUrl(profilePhoto)} alt="Your profile" />
                  ) : (
                    (profileName || 'P').slice(0, 1).toUpperCase()
                  )}
                </span>
                <b>{profileName}</b>
              </div>
              <div className="couple-center-heart">
                💞
                <small>{couplePartner ? 'COUPLED' : 'YOUR COUPLE'}</small>
              </div>
              <div className="couple-person">
                <span>
                  {couplePartner ? (
                    couplePartner.photoURL ? (
                      <img src={resolveMediaUrl(couplePartner.photoURL)} alt={couplePartner.displayName} />
                    ) : (
                      (couplePartner.displayName || 'P').slice(0, 1).toUpperCase()
                    )
                  ) : (
                    '+'
                  )}
                </span>
                <b>{couplePartner ? couplePartner.displayName : 'No partner yet'}</b>
              </div>
            </div>

            {couplePartner ? (
              <button
                className="profile-save-btn"
                disabled={coupleBusy}
                onClick={async () => {
                  if (!auth.currentUser) return;
                  setCoupleBusy(true);
                  try {
                    const firebaseToken = await auth.currentUser.getIdToken();
                    await api.post('/api/couple/unlink', { firebaseToken });
                    notify('Couple Space unlinked.');
                    await loadCoupleStatus();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Could not unlink couple.');
                  } finally {
                    setCoupleBusy(false);
                  }
                }}
              >
                {coupleBusy ? 'Updating…' : 'Unlink couple'}
              </button>
            ) : (
              <>
                {coupleIncoming.length > 0 && (
                  <div className="couple-friend-list" style={{ marginBottom: 10 }}>
                    {coupleIncoming.map((req: any) => (
                      <article key={req.requestId}>
                        <span>
                          {req.photoURL ? (
                            <img src={resolveMediaUrl(req.photoURL)} alt={req.displayName} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
                          ) : (
                            (req.displayName || 'P').slice(0, 2).toUpperCase()
                          )}
                        </span>
                        <div>
                          <b>{req.displayName}</b>
                          <small>Incoming Couple Space request · Lv.{Number(req.level ?? 0)}</small>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            disabled={coupleBusy}
                            onClick={async () => {
                              if (!auth.currentUser) return;
                              setCoupleBusy(true);
                              try {
                                const firebaseToken = await auth.currentUser.getIdToken();
                                await api.post('/api/couple/respond', { firebaseToken, requestId: req.requestId, accept: true });
                                notify(`You are now coupled with ${req.displayName}!`);
                                await loadCoupleStatus();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Could not accept request.');
                              } finally {
                                setCoupleBusy(false);
                              }
                            }}
                          >
                            Accept
                          </button>
                          <button
                            disabled={coupleBusy}
                            onClick={async () => {
                              if (!auth.currentUser) return;
                              setCoupleBusy(true);
                              try {
                                const firebaseToken = await auth.currentUser.getIdToken();
                                await api.post('/api/couple/respond', { firebaseToken, requestId: req.requestId, accept: false });
                                notify('Couple request declined.');
                                await loadCoupleStatus();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Could not decline request.');
                              } finally {
                                setCoupleBusy(false);
                              }
                            }}
                          >
                            Decline
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}

                <label className="couple-search">
                  <Search />
                  <input
                    value={friendSearch}
                    onChange={(e) => setFriendSearch(e.target.value)}
                    placeholder="Search your mutual friends"
                  />
                </label>

                <div className="couple-friend-list">
                  {coupleLoading ? (
                    <div className="video-empty-card">
                      <b>Loading mutual friends…</b>
                    </div>
                  ) : (() => {
                    const q = friendSearch.trim().toLowerCase();
                    const filtered = coupleMutualFriends.filter(
                      (f: any) =>
                        !q ||
                        String(f.displayName || '').toLowerCase().includes(q) ||
                        String(f.username || '').toLowerCase().includes(q),
                    );
                    if (!filtered.length) {
                      return (
                        <div className="video-empty-card">
                          <Heart />
                          <b>{coupleMutualFriends.length === 0 ? 'No mutual friends yet' : 'No matching friends'}</b>
                          <small>
                            {coupleMutualFriends.length === 0
                              ? 'Follow each other with someone first so they appear in your Friends list.'
                              : 'Try searching another friend name.'}
                          </small>
                        </div>
                      );
                    }
                    return filtered.map((friend: any) => {
                      const alreadySent = coupleOutgoing.some((o: any) => o.uid === friend.uid);
                      return (
                        <article key={friend.uid}>
                          <span>
                            {friend.photoURL ? (
                              <img src={resolveMediaUrl(friend.photoURL)} alt={friend.displayName} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
                            ) : (
                              (friend.displayName || 'P').slice(0, 2).toUpperCase()
                            )}
                          </span>
                          <div>
                            <b>{friend.displayName}</b>
                            <small>Mutual friend · Lv.{Number(friend.level ?? 0)}</small>
                          </div>
                          <button
                            disabled={coupleBusy || alreadySent}
                            onClick={async () => {
                              if (!auth.currentUser) return;
                              setCoupleBusy(true);
                              try {
                                const firebaseToken = await auth.currentUser.getIdToken();
                                await api.post('/api/couple/request', { firebaseToken, targetUid: friend.uid });
                                notify(`Couple Space request sent to ${friend.displayName}`);
                                await loadCoupleStatus();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Could not send couple request.');
                              } finally {
                                setCoupleBusy(false);
                              }
                            }}
                          >
                            {alreadySent ? 'Request sent' : 'Send request'}
                          </button>
                        </article>
                      );
                    });
                  })()}
                </div>
              </>
            )}
          </section>
        </div>
      )}
      {entryStage !== 'app' ? (
        <section className={'entry-experience entry-' + entryStage}>
          <div className="entry-ribbon ribbon-one"/><div className="entry-ribbon ribbon-two"/>
          <div className="entry-particles" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/><i/></div>
          {entryStage === 'welcome' && <div className="entry-center welcome-intro">
            <div className="entry-logo-wrap welcome-logo"><img src="/resources/pardais-p-approved.png" alt="Pardais Party emblem" className="entry-logo" /></div>
            <p className="entry-welcome-small">WELCOME TO</p><h1>PARDAIS <em>PARTY</em></h1><p className="entry-tagline">Live • Connect • Celebrate</p>
            <div className="welcome-orbit-scene"><div className="orbit orbit-a"/><div className="orbit orbit-b"/><div className="orbit orbit-c"/>
              <div className="welcome-people"><span>♟</span><b>♟</b><span>♟</span></div>
              <div className="welcome-feature feature-video">▶</div><div className="welcome-feature feature-users">♧</div><div className="welcome-feature feature-music">♫</div><div className="welcome-feature feature-gift">✦</div><div className="welcome-mic">●</div>
            </div>
            <div
              className={`welcome-dots${authBootState !== 'signed_out' ? ' is-loading' : ''}`}
              aria-label={authBootState !== 'signed_out' ? 'Loading your account' : undefined}
            >
              <i className={authBootState === 'signed_out' ? 'active' : ''}/><i/><i/>
            </div>
            <p className="welcome-caption">
              {authBootState === 'signed_in' ? 'Opening your account…' : 'Your party starts here'}
            </p>
            {authBootState === 'signed_out' ? (
              <div className="welcome-cta-stack">
                <PWAInstallButton variant="entry" onInstalledNotice={notify} />
                <button className="entry-primary welcome-cta-reveal" onClick={()=>setEntryStage('auth')}>
                  {pwaInstall.isStandalone ? 'OPEN PARDAIS PARTY' : 'GET STARTED'} <span>→</span>
                </button>
              </div>
            ) : (
              <div className="welcome-loading-slot" aria-hidden="true" />
            )}
          </div>}
          {entryStage === 'auth' && <div className="auth-screen">
            <div className="auth-logo-wrap"><img src="/resources/pardais-p-approved.png" alt="Pardais Party emblem" className="entry-logo" /></div>
            <h1>{authMode==='signup'?'Create Account':authMode==='forgot'?'Recover / Reset Password':'Welcome Back'}</h1>
            <p className="auth-subtitle">{authMode==='signup'?'Join the party and meet your community':authMode==='forgot'?'Works for both Google & Email accounts — verifies your email via OTP and restores your exact same account, coins, level & data':'Sign in with Google or Email to access the same account'}</p>
            <div className="pp-auth-referral-box">
              <div className="pp-auth-referral-head">
                <Gift size={14} />
                <span>
                  {pendingReferralCode
                    ? `Friend invite code active (${pendingReferralCode}) · +500 💎 reward on sign-up`
                    : 'Have a friend’s invite code? (Optional)'}
                </span>
              </div>
              <input
                value={pendingReferralCode}
                maxLength={24}
                onChange={(e) => {
                  const cleaned = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                  setPendingReferralCode(cleaned);
                  try {
                    if (cleaned) localStorage.setItem('pardaisPendingReferralCode', cleaned);
                    else localStorage.removeItem('pardaisPendingReferralCode');
                  } catch {}
                }}
                placeholder="Enter invite code (e.g. PP7A9K2M)"
              />
            </div>
            {(pwaInstall.showIphoneInstall || pwaInstall.showAndroidInstall) && (
              <div className="pp-auth-install-wrap">
                <PWAInstallButton variant="entry" onInstalledNotice={notify} />
              </div>
            )}
            <button className="google-auth" onClick={handleGoogleLogin} disabled={authBusy}>{authBusy?<span>Connecting to Google…</span>:<><b>G</b> Continue with Google</>}</button>
            <div className="auth-divider"><span>OR CONTINUE WITH EMAIL</span></div>
            <form className="auth-form" onSubmit={submitEmailAuth}>
              {authOtpStep === 'otp' && (authMode === 'signup' || authMode === 'forgot') ? (
                <>
                  <div className="pp-auth-otp-banner">
                    <div>
                      <small>Verification code sent to</small>
                      <strong>{authEmail.trim().toLowerCase()}</strong>
                    </div>
                    <button
                      type="button"
                      className="pp-auth-otp-edit"
                      onClick={() => {
                        setAuthOtpStep('form');
                        setAuthOtpInput('');
                        setAuthPreviewOtp('');
                        setAuthError('');
                      }}
                    >
                      Change
                    </button>
                  </div>

                  {authPreviewOtp && (
                    <div className="pp-auth-preview-otp" role="status">
                      <span>Local Preview Test OTP:</span>
                      <strong>{authPreviewOtp}</strong>
                    </div>
                  )}

                  <label className="auth-input pp-auth-otp-input">
                    <span>#</span>
                    <input
                      autoFocus
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={authOtpInput}
                      onChange={(e) => setAuthOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="Enter 6-digit OTP"
                    />
                  </label>

                  {authMode === 'forgot' && (
                    <>
                      <label className="auth-input">
                        <span>♙</span>
                        <input
                          type={showAuthPassword ? 'text' : 'password'}
                          value={authPassword}
                          onChange={(e) => setAuthPassword(e.target.value)}
                          placeholder="New Password (min 6 chars)"
                          autoComplete="new-password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAuthPassword((v) => !v)}
                          aria-label="Toggle password visibility"
                        >
                          {showAuthPassword ? '◉' : '◎'}
                        </button>
                      </label>
                      <label className="auth-input">
                        <span>♙</span>
                        <input
                          type={showAuthPassword ? 'text' : 'password'}
                          value={authConfirm}
                          onChange={(e) => setAuthConfirm(e.target.value)}
                          placeholder="Confirm New Password"
                          autoComplete="new-password"
                        />
                      </label>
                    </>
                  )}

                  <div className="pp-auth-resend-row">
                    <span>Didn’t receive the email?</span>
                    <button
                      type="button"
                      disabled={authBusy || authOtpCooldown > 0}
                      onClick={() => void requestAuthOtp(authMode === 'forgot' ? 'forgot' : 'signup')}
                    >
                      {authOtpCooldown > 0 ? `Resend in ${authOtpCooldown}s` : 'Resend OTP'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {authMode === 'signup' && (
                    <label className="auth-input">
                      <span>♙</span>
                      <input
                        value={authName}
                        onChange={(e) => setAuthName(e.target.value)}
                        placeholder="Full Name"
                        autoComplete="name"
                      />
                    </label>
                  )}
                  <label className="auth-input">
                    <span>✉</span>
                    <input
                      type="email"
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      placeholder="Email Address"
                      autoComplete="email"
                    />
                  </label>
                  {authMode !== 'forgot' && (
                    <label className="auth-input">
                      <span>♙</span>
                      <input
                        type={showAuthPassword ? 'text' : 'password'}
                        value={authPassword}
                        onChange={(e) => setAuthPassword(e.target.value)}
                        placeholder={authMode === 'signup' ? 'Create Password (min 6 chars)' : 'Password'}
                        autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                      />
                      <button
                        type="button"
                        onClick={() => setShowAuthPassword((v) => !v)}
                        aria-label="Toggle password visibility"
                      >
                        {showAuthPassword ? '◉' : '◎'}
                      </button>
                    </label>
                  )}
                  {authMode === 'signup' && (
                    <label className="auth-input">
                      <span>♙</span>
                      <input
                        type={showAuthPassword ? 'text' : 'password'}
                        value={authConfirm}
                        onChange={(e) => setAuthConfirm(e.target.value)}
                        placeholder="Confirm Password"
                        autoComplete="new-password"
                      />
                    </label>
                  )}
                  {authMode !== 'forgot' && (
                    <div className="auth-remember-row">
                      <label>
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                        />
                        <span>Remember me</span>
                      </label>
                      <small>{rememberMe ? 'Keep me signed in on this device' : 'Sign out when session ends'}</small>
                    </div>
                  )}
                  {authMode === 'login' && (
                    <button
                      type="button"
                      className="forgot-link"
                      onClick={() => switchAuthMode('forgot')}
                    >
                      Forgot Password?
                    </button>
                  )}
                </>
              )}

              {authInfo && <p className="auth-info" role="status">{authInfo}</p>}
              {authError && (
                <div className="auth-error" role="alert">
                  <div>{authError}</div>
                  {authMode !== 'forgot' && /recover|forgot|google/i.test(authError) && (
                    <button
                      type="button"
                      className="forgot-link"
                      style={{ marginTop: 6, fontSize: 13.5, padding: 0, textDecoration: 'underline' }}
                      onClick={() => switchAuthMode('forgot')}
                    >
                      Recover / Set Password with Email OTP →
                    </button>
                  )}
                </div>
              )}

              <button className="entry-primary auth-submit" type="submit" disabled={authBusy}>
                {authBusy
                  ? 'PLEASE WAIT…'
                  : authMode === 'signup'
                    ? authOtpStep === 'otp'
                      ? 'VERIFY OTP & CREATE ACCOUNT'
                      : 'SEND VERIFICATION OTP'
                    : authMode === 'forgot'
                      ? authOtpStep === 'otp'
                        ? 'VERIFY OTP & RESET PASSWORD'
                        : 'SEND RECOVERY OTP'
                      : 'LOG IN'}
              </button>
            </form>
            <button
              type="button"
              className="auth-switch"
              onClick={() => switchAuthMode(authMode === 'login' ? 'signup' : 'login')}
            >
              {authMode === 'login'
                ? 'New to Pardais Party? Create account'
                : 'Already have an account? Log In'}
            </button>
            <div className="auth-consents">
              <label><input type="checkbox" checked={acceptTerms} onChange={e=>setAcceptTerms(e.target.checked)}/><span>I agree to the <button type="button" onClick={()=>setLegalDocModal('terms')}>Terms &amp; Conditions</button></span></label>
              <label><input type="checkbox" checked={acceptPrivacy} onChange={e=>setAcceptPrivacy(e.target.checked)}/><span>I agree to the <button type="button" onClick={()=>setLegalDocModal('privacy')}>Privacy Policy</button></span></label>
            </div>
            <p className="auth-legal-note">By continuing, you agree to keep Pardais Party safe and respectful.</p>
            {legalDocModal && (
              <div className="profile-modal-backdrop" onClick={() => setLegalDocModal(null)}>
                <section className="profile-editor-modal" onClick={(e) => e.stopPropagation()}>
                  <header>
                    <div>
                      <span className="eyebrow">PARDAIS PARTY LEGAL</span>
                      <h2>{legalDocModal === 'terms' ? 'Terms & Conditions' : 'Privacy Policy'}</h2>
                    </div>
                    <button type="button" onClick={() => setLegalDocModal(null)}><X /></button>
                  </header>
                  {legalDocModal === 'terms' ? (
                    <div style={{ fontSize: 13.5, lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <p><b>1. Community Conduct:</b> Pardais Party is a safe live social community. Harassment, hate speech, nudity, fraud, or spam results in immediate moderation or permanent suspension.</p>
                      <p><b>2. Virtual Economy:</b> Coins purchased in-app are virtual items used for gifts and store goods. Host Diamonds earned from gifts follow Pardais Party&apos;s official conversion and KYC payout rules.</p>
                      <p><b>3. Account Security:</b> You are responsible for keeping your Google or Email login credentials private. Accounts are tied to one permanent Pardais Party ID.</p>
                    </div>
                  ) : (
                    <div style={{ fontSize: 13.5, lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <p><b>1. Data We Protect:</b> We store your profile details, country/language preferences, uploaded media, wallet ledger, and social connections securely using encrypted cloud storage.</p>
                      <p><b>2. Camera &amp; Microphone:</b> Audio and video permissions are used strictly when you broadcast live, join a voice party seat, make a call, or upload a reel/story.</p>
                      <p><b>3. Your Controls:</b> You can update your privacy settings, block users, manage notifications, or request a 30-day account deletion hold anytime inside Settings.</p>
                    </div>
                  )}
                  <button
                    type="button"
                    className="profile-save-btn"
                    style={{ marginTop: 14 }}
                    onClick={() => {
                      if (legalDocModal === 'terms') setAcceptTerms(true);
                      else setAcceptPrivacy(true);
                      setLegalDocModal(null);
                    }}
                  >
                    Accept &amp; Close
                  </button>
                </section>
              </div>
            )}
          </div>}
        </section>
      ) : (
        <>
      <PullToRefresh
        disabled={isLiveFullscreen || superAdminOpen}
        source="app-main"
        onRefresh={handlePullRefresh}
      />
      {active !== 'Home' && active !== 'Reels' && renderHeader()}
      <main className="main-content">{renderActiveScreen()}</main>
      {!liveExperience && (
        <nav
          className={'bottom-nav' + (navVisible ? ' is-visible' : ' is-hidden')}
          aria-hidden={!navVisible}
        >
          {tabs.map(({ label, icon: Icon }) => (
            <button
              key={label}
              type="button"
              tabIndex={navVisible ? 0 : -1}
              className={active === label ? 'nav-item selected' : 'nav-item'}
              onClick={(e) => {
                e.stopPropagation();
                handleBottomNavTabPress(label);
              }}
            >
              <span className="pp-nav-icon-wrap">
                <Icon />
                {label === 'Chat' && chatUnreadCount > 0 && (
                  <em className="pp-nav-unread-badge">{chatUnreadCount > 99 ? '99+' : chatUnreadCount}</em>
                )}
              </span>
              <span>
                {label === 'Home'
                  ? ui.home
                  : label === 'Reels'
                    ? ui.videos
                    : label === 'Rooms'
                      ? ui.party
                      : label === 'Chat'
                        ? ui.inbox
                        : label === 'Profile'
                          ? ui.profile
                          : label}
              </span>
            </button>
          ))}
        </nav>
      )}
      {!liveExperience && !navVisible && (
        <button
          type="button"
          className="pp-nav-reveal-zone"
          aria-label="Show navigation bar"
          title="Tap to show navigation"
          onClick={(e) => {
            e.stopPropagation();
            showNavTemporarily(3800);
          }}
        >
          <span className="pp-nav-reveal-pill" />
        </button>
      )}
      {goLiveOpen && <div className="party-modal-backdrop" onClick={()=>setGoLiveOpen(false)}><section className="party-modal solo-live-modal" onClick={e=>e.stopPropagation()}><div className="party-modal-head"><div><span className="eyebrow">PARDAIS PARTY BROADCAST</span><h2><Video/> Start Solo Live</h2></div><button onClick={()=>setGoLiveOpen(false)}><X/></button></div><div className="solo-live-preview"><div className="solo-live-rings"><Video/></div><b>Your camera & microphone preview</b><small>Your profile name will appear automatically</small></div><div className="party-form-section"><label>What is your live about?</label><input autoFocus className="party-room-name-input" value={soloLiveTitle} onChange={e=>setSoloLiveTitle(e.target.value)} maxLength={55} placeholder="e.g. Music, Friendly Chat, Q&A..."/><small className="party-input-hint">{soloLiveTitle.length}/55 characters</small></div><div className="party-create-summary"><span>SOLO LIVE</span><span>Profile name automatic</span><span>Public broadcast</span></div><button className="party-submit-create" onClick={()=>{if(!soloLiveTitle.trim()){notify('Please enter a title for your live broadcast');return;}setGoLiveOpen(false);setLiveExperience('solo');}}><Radio/> Start Solo Live</button><p className="leader-demo-note">When you start, other users can find and watch your live in real time.</p></section></div>}
      {showCreateParty && <div className="party-modal-backdrop" onClick={()=>setShowCreateParty(false)}><section className="party-modal create-party-modal" onClick={e=>e.stopPropagation()}><div className="party-modal-head"><div><span className="eyebrow">START YOUR LOUNGE</span><h2><Radio/> Create Party</h2></div><button onClick={()=>setShowCreateParty(false)}><X/></button></div><div className="party-form-section"><label>1. Choose privacy & region</label><div className="privacy-choice"><button type="button" className={partyPrivacy==='Public'?'chosen':''} onClick={()=>setPartyPrivacy('Public')}><Users/><b>Public Party</b><small>Anyone can find and join</small></button><button type="button" className={partyPrivacy==='Private'?'chosen':''} onClick={()=>setPartyPrivacy('Private')}><Lock/><b>Private Party</b><small>Invite-only room</small></button></div><div className="privacy-choice" style={{marginTop:8}}><button type="button" className={partyRegion==='Pakistan'?'chosen':''} onClick={()=>setPartyRegion('Pakistan')}><b>🇵🇰 Pakistan</b><small>Pakistan party lounge</small></button><button type="button" className={partyRegion==='Global'?'chosen':''} onClick={()=>setPartyRegion('Global')}><b>🌐 Global</b><small>Worldwide discovery</small></button></div></div><div className="party-form-section"><label>2. Select room size</label><div className="room-style-grid">{['4 Seats','8 Seats','12 Seats','16 Seats'].map((s,i)=><button type="button" key={s} className={partyRoomStyle===s?'chosen':''} onClick={()=>setPartyRoomStyle(s)}><span>{['◫','▦','▩','▦'][i]}</span><b>{s} + Host</b><small>{['Compact lounge','Popular lounge','Large lounge','Mega lounge'][i]}</small></button>)}</div></div><div className="party-form-section"><label>3. Choose room cover</label><label className="party-cover-picker">{partyCover?<img src={partyCover} alt="Selected cover"/>:<span className="cover-placeholder"><Camera/><b>Select cover from gallery</b><small>Shows as animated cover on your room card</small></span>}<input type="file" accept="image/*" onChange={async e=>{const f=e.target.files?.[0];if(f){try{const compressed=await compressRoomCover(f);setPartyCover(compressed);}catch(err){notify(err instanceof Error?err.message:'Could not load cover photo');}}}}/></label></div><div className="party-form-section"><label htmlFor="party-room-name-root">4. Room name</label><input autoFocus id="party-room-name-root" className="party-room-name-input" maxLength={80} value={partyRoomName} onChange={e=>setPartyRoomName(e.target.value)} placeholder="Enter your party name..."/><small className="party-input-hint">{partyRoomName.length}/80 characters</small></div><div className="party-form-section"><label htmlFor="party-room-description-root">5. Room description</label><textarea id="party-room-description-root" className="party-room-description-input" rows={4} maxLength={500} value={partyRoomDescription} onChange={e=>setPartyRoomDescription(e.target.value)} placeholder="Describe your party, music, topic and what members can expect…"/><small className="party-input-hint">{partyRoomDescription.length}/500 characters</small></div><div className="party-create-summary"><span>{partyPrivacy} · {partyRegion}</span><span>{partyRoomStyle}</span><span>{partyCover?'Cover ready':'Host cover'}</span></div><button className="party-submit-create" disabled={partyRoomName.trim().length<3} onClick={async()=>{if(partyRoomName.trim().length<3){notify('Room name must be at least 3 characters');return;}try{const firebaseToken=await auth.currentUser?.getIdToken();if(!firebaseToken)throw new Error('Please sign in first');const r=await api.post('/api/party/room/create',{firebaseToken,title:partyRoomName.trim(),description:partyRoomDescription.trim(),privacy:partyPrivacy,region:partyRegion,coverUrl:partyCover,seats:Number(partyRoomStyle.split(' ')[0])||8});api.get('/api/party/rooms').then(res=>{const items=Array.isArray(res.data?.rooms)?res.data.rooms:[];setPartyRooms(items.filter((room:any)=>room.privacy!=='Private'));}).catch(()=>undefined);setActivePartyId(r.data.roomId);setActivePartyTitle(r.data.title);setActivePartyLayout(r.data.seats);setActivePartyIsHost(true);setActivePartyCover(String(r.data.coverUrl || partyCover || ''));setActivePartyHost({uid:auth.currentUser?.uid || '',name:profileName || auth.currentUser?.displayName || 'Host',photoURL:profilePhoto || auth.currentUser?.photoURL || '',level:myLevel,vipLabel:myVipLabel === 'Member' ? '' : myVipLabel});setShowCreateParty(false);setLiveExperience('party');}catch(e){notify(e instanceof Error?e.message:'Could not create party room');}}}><Plus/> Create Room</button></section></div>}
      {levelBadgesOpen && renderLevelBadgeGallery()}
      {vipGalleryOpen && renderVipFrameGallery()}
      {pkBoostersOpen && (
        <div className="party-modal-backdrop" onClick={() => setPkBoostersOpen(false)}>
          <section className="party-modal pp-pk-profile-modal" onClick={(e) => e.stopPropagation()}>
            <div className="party-modal-head">
              <div>
                <span className="eyebrow">1 VS 1 PK BATTLE INVENTORY</span>
                <h2><Swords size={18} /> My PK Boosters &amp; Streaks</h2>
              </div>
              <button type="button" onClick={() => setPkBoostersOpen(false)} aria-label="Close"><X /></button>
            </div>

            <div className="pp-booster-streak-strip">
              <div><span>Current Streak</span><strong>🔥 {pkProfileData.stats.currentStreak}</strong></div>
              <div><span>Highest Streak</span><strong>🏆 {pkProfileData.stats.highestStreak}</strong></div>
              <div><span>Matches</span><strong>{pkProfileData.stats.totalWins}W · {pkProfileData.stats.totalLosses}L · {pkProfileData.stats.totalDraws}D</strong></div>
            </div>

            <div className="pp-booster-card">
              <div className="pp-booster-glove-icon">🥊⚡</div>
              <div className="pp-booster-card-body">
                <div className="pp-booster-card-title">
                  <b>Host Win 3X Glove Boosters</b>
                  <span className="pp-booster-count-pill">{pkProfileData.hostWinBoosters} Available</span>
                </div>
                <p>Earned by winning a completed 1 vs 1 PK match with strictly <b>&gt; 10,000</b> base gift Coins. Activate from Host Live Controls for 30s of 3X PK Score.</p>
              </div>
            </div>

            <div className="pp-booster-card">
              <div className="pp-booster-glove-icon is-gifter">⚡🎁</div>
              <div className="pp-booster-card-body">
                <div className="pp-booster-card-title">
                  <b>Gifter Milestone 3X Glove Boosters</b>
                  <span className="pp-booster-count-pill">{pkProfileData.gifterMilestoneBoosters} Available</span>
                </div>
                <p>Earned once per match when you gift <b>50,000+ actual Coins</b> in a single PK match. Activate from the Viewer Gift Drawer (PK Boosters tab) for any host.</p>
              </div>
            </div>

            {pkProfileData.history.length > 0 && (
              <div className="pp-booster-history">
                <h4>Booster Activity History</h4>
                {pkProfileData.history.slice(0, 8).map((h: any) => (
                  <div key={h.id} className="pp-booster-hist-row">
                    <span className={`pp-bh-tag is-${h.action}`}>{h.action === 'earned' ? '+1 Earned' : 'Activated'}</span>
                    <p>{h.detail}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="pp-booster-history">
              <h4>Recent PK Match History</h4>
              {pkProfileData.matchHistory.length === 0 ? (
                <p className="pp-pk-empty-note">No completed 1 vs 1 PK matches yet. Go Solo Live and invite a host to start your winning streak!</p>
              ) : (
                pkProfileData.matchHistory.slice(0, 8).map((m: any) => (
                  <div key={m.id} className="pp-booster-hist-row">
                    <span className={`pp-bh-tag is-${m.outcome}`}>{String(m.outcome || '').toUpperCase()}</span>
                    <p>
                      vs <b>{m.opponentName || 'Host'}</b> · {Number(m.myScore || 0).toLocaleString()} - {Number(m.opponentScore || 0).toLocaleString()}
                      {m.hostWinBoosterAwarded ? ' · 🥊 +1 Booster' : ''}
                    </p>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
      {liveExperience && (
        <div className={`live-experience-backdrop${liveMinimized ? ' is-minimized' : ''}`}>
          {liveExperience === 'solo' ? (
            <LiveBroadcast
              title={soloLiveTitle || 'Pardais Party Live'}
              onMinimize={() => {
                setLiveMinimized(true);
                notify('Live broadcast minimized — audio & stream stay active!');
              }}
              onClose={closeLiveExperience}
              onVisitProfile={(u) => {
                setLiveMinimized(true);
                setSelectedPublicUser(u);
              }}
              onOpenChat={() => {
                setLiveMinimized(true);
                setActive('Chat');
              }}
              notify={notify}
            />
          ) : liveExperience === 'viewer' ? (
            <LiveViewerConnected
              live={viewerHost}
              onMinimize={() => {
                setLiveMinimized(true);
                notify('Live stream minimized — audio stays active!');
              }}
              onClose={closeLiveExperience}
              onOpenWallet={() => {
                setLiveMinimized(true);
                setActive('Wallet');
              }}
              onVisitProfile={(u) => {
                setLiveMinimized(true);
                setSelectedPublicUser(u);
              }}
              onOpenChat={() => {
                setLiveMinimized(true);
                setActive('Chat');
              }}
              notify={notify}
            />
          ) : (
            <PartyRoomConnected
              roomId={activePartyId}
              roomTitle={activePartyTitle}
              layout={activePartyLayout}
              initialIsHost={activePartyIsHost}
              initialCoverUrl={activePartyCover}
              initialHost={activePartyHost}
              onMinimize={() => {
                setLiveMinimized(true);
                notify('Party Room minimized — voice stays active!');
              }}
              onClose={closeLiveExperience}
              onOpenWallet={() => {
                setLiveMinimized(true);
                setActive('Wallet');
              }}
              onVisitProfile={(u) => {
                setLiveMinimized(true);
                setSelectedPublicUser(u);
              }}
              onOpenChat={() => {
                setLiveMinimized(true);
                setActive('Chat');
              }}
              notify={notify}
            />
          )}
        </div>
      )}
      {liveExperience && liveMinimized && (
        <LiveMiniPlayerDock
          mode={liveExperience}
          title={
            liveExperience === 'party'
              ? activePartyTitle || 'Party Room'
              : liveExperience === 'solo'
                ? soloLiveTitle || 'My Live Broadcast'
                : viewerHost?.title || viewerHost?.name || 'Live Broadcast'
          }
          subtitle={
            liveExperience === 'party'
              ? `Host: ${activePartyHost?.name || 'Party Host'} · Tap to expand`
              : liveExperience === 'solo'
                ? 'Broadcasting live · Tap to return'
                : `Host: ${viewerHost?.name || 'Live Host'} · Tap to expand`
          }
          avatarUrl={
            liveExperience === 'party'
              ? activePartyHost?.photoURL || activePartyCover || ''
              : liveExperience === 'solo'
                ? profilePhoto || ''
                : viewerHost?.host?.photoURL || viewerHost?.dp || ''
          }
          onExpand={() => setLiveMinimized(false)}
          onPopOutPip={() => void handlePopOutSystemPip()}
          onClose={closeLiveExperience}
        />
      )}
      <VoiceCallOverlay
        activeCall={activeVoiceCall}
        onUpdateCall={setActiveVoiceCall}
        notify={notify}
      />
      <GlobalKeyboardDock />
      {entryStage === 'app' && !liveExperience && mediaOnboardingOpen && (
        <div
          className="pp-media-access-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Allow Microphone and Camera"
        >
          <div className="pp-media-access-card">
            <div className="pp-media-access-icons">
              <span><Mic2 size={24} /></span>
              <span><Camera size={24} /></span>
            </div>
            <h3>{mediaOnboardingIframeBlocked ? 'Open Directly for Live Mic' : 'Allow Microphone & Camera'}</h3>
            <p>
              {mediaOnboardingIframeBlocked
                ? 'Your device permission is ready, but this embedded preview frame restricts browser microphone access. Launch Pardais Party directly in Chrome/Safari to activate live voice & camera.'
                : 'Allow once so your microphone and camera connect automatically in Party Rooms, Solo/PK Live, and Voice Calls without asking again.'}
            </p>
            {mediaOnboardingDenied && !mediaOnboardingIframeBlocked && (
              <ol className="pp-media-access-steps">
                {getSettingsInstructions('microphone').steps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
            )}
            {mediaOnboardingError && (
              <p className="pp-media-access-err">{mediaOnboardingError}</p>
            )}
            <div className="pp-media-access-actions">
              {mediaOnboardingIframeBlocked && typeof window !== 'undefined' ? (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="pp-media-access-primary"
                  onClick={() => {
                    markMediaOnboardingDone();
                    setMediaOnboardingOpen(false);
                  }}
                >
                  <ExternalLink size={16} />
                  <span>Open Full App in Browser</span>
                </a>
              ) : (
                <button
                  type="button"
                  className="pp-media-access-primary"
                  disabled={mediaOnboardingBusy}
                  onClick={() => void handleGrantInitialMediaAccess()}
                >
                  <Mic2 size={16} />
                  <span>
                    {mediaOnboardingBusy
                      ? 'Requesting Access…'
                      : mediaOnboardingDenied
                        ? 'Retry Access'
                        : 'Allow Mic & Camera'}
                  </span>
                </button>
              )}
              {mediaOnboardingIframeBlocked && (
                <button
                  type="button"
                  className="pp-media-access-skip"
                  disabled={mediaOnboardingBusy}
                  onClick={() => void handleGrantInitialMediaAccess()}
                >
                  {mediaOnboardingBusy ? 'Checking…' : 'Retry Inside Preview'}
                </button>
              )}
              <button
                type="button"
                className="pp-media-access-skip"
                onClick={() => {
                  markMediaOnboardingDone();
                  setMediaOnboardingOpen(false);
                }}
              >
                {mediaOnboardingIframeBlocked ? 'Continue Inside Preview' : 'Not Now'}
              </button>
            </div>
          </div>
        </div>
      )}
      {entryStage === 'app' && !isSuperAdmin && sessionRestrictions && (sessionRestrictions.banned || sessionRestrictions.suspended || sessionRestrictions.deviceBlocked || sessionRestrictions.maintenanceMode) && (
        <div className="pp-restricted-gate" role="alertdialog" aria-modal="true">
          <div className="pp-restricted-card">
            <span className="pp-restricted-icon">
              <Ban size={32} />
            </span>
            <h2>
              {sessionRestrictions.deviceBlocked
                ? 'Device Blocked'
                : sessionRestrictions.banned
                  ? 'Account Banned'
                  : sessionRestrictions.suspended
                    ? 'Account Suspended'
                    : 'Maintenance Mode'}
            </h2>
            <p>
              {sessionRestrictions.deviceBlocked
                ? 'This device has been restricted from accessing Pardais Party by Super Admin.'
                : sessionRestrictions.banned
                  ? (sessionRestrictions.banReason || 'Your account has been permanently banned by Super Admin.')
                  : sessionRestrictions.suspended
                    ? (sessionRestrictions.suspendedUntil
                        ? `Your account is temporarily suspended until ${new Date(sessionRestrictions.suspendedUntil).toLocaleString()}.`
                        : 'Your account is currently suspended by Super Admin.')
                    : (sessionRestrictions.maintenanceMessage || 'Pardais Party is undergoing scheduled maintenance. Please check back shortly.')}
            </p>
            {publicAboutApp?.supportEmail && (
              <small>Support: {publicAboutApp.supportEmail}</small>
            )}
            <button
              type="button"
              onClick={async () => {
                try {
                  await signOutUnified();
                  setEntryStage('welcome');
                } catch {}
              }}
            >
              Sign Out
            </button>
          </div>
        </div>
      )}
      {notice && (
        <div className="preview-toast" role="status">
          {notice}
        </div>
      )}
        </>
      )}
    </div>
  );
}

export default App;

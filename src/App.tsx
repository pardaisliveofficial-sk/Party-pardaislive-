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
import { PublicProfileModal } from './components/PublicProfileModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ShareEarnModal, type ReferralSummary } from './components/ShareEarnModal';
import { SuperAdminPanel } from './components/SuperAdminPanel';
import { VerifiedBadge } from './components/VerifiedBadge';
import { isSuperAdminEmail } from './lib/superAdmin';
import { useTheme } from './lib/ThemeContext';
import { useScreenWakeLock } from './lib/wakeLock';
import { api, resolveMediaUrl } from './lib/apiClient';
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
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  auth,
  ensureUserProfile,
  loadProfileMediaFromFirestore,
  saveProfileMediaToFirestore,
  signInWithGoogle,
  updateUserProfile,
} from './firebase';

type Tab = 'Home' | 'Live' | 'Rooms' | 'Store' | 'Wallet' | 'Reels' | 'Chat' | 'Profile';

const tabs: { label: Tab; icon: typeof Home }[] = [
  { label: 'Home', icon: Home },
  { label: 'Rooms', icon: Radio },
  { label: 'Store', icon: ShoppingBag },
  { label: 'Reels', icon: PlaySquare },
  { label: 'Chat', icon: MessageCircle },
  { label: 'Profile', icon: UserRound },
];

const rooms = [
  {
    title: 'Late Night Lounge',
    host: 'Royal Host',
    people: 128,
    tag: 'Music',
    color: 'rose',
  },
  {
    title: 'Friends Forever',
    host: 'Star Queen',
    people: 86,
    tag: 'Chat',
    color: 'violet',
  },
  {
    title: 'Desi Beats Live',
    host: 'DJ Salman',
    people: 214,
    tag: 'Party',
    color: 'amber',
  },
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

const OFFICIAL_AGENCIES = [
  { name: 'Pardais Party Official Agency', id: 'PP-AG1024', initials: 'PP', status: 'ACTIVE' },
  { name: 'Royal Star Coin Agency', id: 'PP-AG1025', initials: 'RS', status: 'ACTIVE' },
  { name: 'Elite Coins Agency', id: 'PP-AG1026', initials: 'EC', status: 'ACTIVE' },
  { name: 'Global Top-up Agency', id: 'PP-AG1027', initials: 'GT', status: 'ACTIVE' },
  { name: 'Diamond Club Agency', id: 'PP-AG1028', initials: 'DC', status: 'ACTIVE' },
];

const WALLET_COIN_PACKAGES = [
  { coins: '5,000', rawCoins: 5000, price: 'Rs. 500' },
  { coins: '10,000', rawCoins: 10000, price: 'Rs. 1,000' },
  { coins: '25,000', rawCoins: 25000, price: 'Rs. 2,500' },
  { coins: '50,000', rawCoins: 50000, price: 'Rs. 5,000' },
  { coins: '100,000', rawCoins: 100000, price: 'Rs. 10,000' },
  { coins: '250,000', rawCoins: 250000, price: 'Rs. 25,000' },
];

const WALLET_OFFLINE_AGENCIES = [
  { name: 'Pardais Party Official Agency', code: 'PP-AG1024', initials: 'PP' },
  { name: 'Royal Star Coin Agency', code: 'PP-AG1025', initials: 'RS' },
  { name: 'Elite Coins Agency', code: 'PP-AG1026', initials: 'EC' },
  { name: 'Global Top-up Agency', code: 'PP-AG1027', initials: 'GT' },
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
    if (level <= 1) return 0;
    if (level <= 10) return Math.round(10000 + (level - 2) * 10000);
    if (level <= 20) return Math.round(100000 + (level - 11) * 15000);
    if (level <= 35) return Math.round(250000 + (level - 21) * 25000);
    if (level <= 50) return Math.round(650000 + (level - 36) * 45000);
    if (level <= 70) return Math.round(1400000 + (level - 51) * 80000);
    if (level <= 85) return Math.round(3100000 + (level - 71) * 140000);
    return Math.round(5200000 + (level - 86) * 240000);
  };
  let runningTotal = 0;
  return Array.from({ length: 100 }, (_, index) => {
    const level = index + 1;
    const coins = stepForLevel(level);
    runningTotal += coins;
    const badge = LEVEL_TIERS.find(item => item.level === level);
    return {
      level,
      stepCoins: coins,
      coins,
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
  return (
    <section className="store-shelf" id={id}>
      <div className="store-shelf-head"><div className="store-shelf-title">{icon}<div><h2>{title}</h2><p>{subtitle}</p></div></div><button onClick={() => notify('More ' + title + ' coming soon')}>See All <ChevronRight /></button></div>
      <div className={'store-product-grid ' + (items.length === 4 ? 'four-products' : '')}>
        {items.map(item => <button className="store-product-card" key={item.name} onClick={() => onBuy(item.name)}><span className={'product-art ' + item.art}><i className="orbit orbit-one" /><i className="orbit orbit-two" /><span className="product-symbol">{item.kind === 'frame' || item.kind === 'vip' ? '♛' : item.art === 'car' ? '🏎️' : item.art === 'castle' || item.art === 'castlegift' ? '🏰' : item.art === 'dragon' ? '🐉' : item.art === 'love' ? '💖' : item.art === 'lion' ? '🦁' : item.art === 'yacht' ? '🛥️' : '✦'}</span>{item.kind === 'vip' && <b className="vip-ribbon">VIP</b>}</span><b className="product-name">{item.name}</b><span className="product-price"><Coins />{item.price}</span></button>)}
      </div>
    </section>
  );
}

function AchievementVault({ onClose, notify }: { onClose: () => void; notify: (m: string) => void }) {
  const [filter, setFilter] = useState('All'), [badge, setBadge] = useState('Gold Level 26'), [frame, setFrame] = useState('Royal Flame'), [entry, setEntry] = useState('Royal Arrival');
  const items = [{ n: 'Gold Level 26', t: 'Badge', i: '🏅', d: 'Level 26 reward' }, { n: 'Silver Level 18', t: 'Badge', i: '🥈', d: 'Level 18 reward' }, { n: 'Royal Flame', t: 'Frame', i: '👑', d: 'VIP frame' }, { n: 'Diamond Aura', t: 'Frame', i: '💎', d: 'VIP frame' }, { n: 'Royal Arrival', t: 'Entry', i: '🚀', d: 'Grand entrance' }, { n: 'Golden Spotlight', t: 'Entry', i: '✨', d: 'Arrival effect' }, { n: 'Super VIP Crown', t: 'Frame', i: '♛', d: 'Super VIP reward' }];
  const list = filter === 'All' ? items : items.filter(x => x.t === filter);
  const apply = (x: typeof items[number]) => { if (x.t === 'Badge') setBadge(x.n); if (x.t === 'Frame') setFrame(x.n); if (x.t === 'Entry') setEntry(x.n); notify(x.n + ' equipped in preview'); };
  return <div className="profile-modal-backdrop" onClick={onClose}><section className="profile-editor-modal achievement-vault" onClick={e => e.stopPropagation()}><header><div><span className="eyebrow">YOUR PERSONAL COLLECTION</span><h2><Trophy /> Top Achievements</h2></div><button onClick={onClose}><X /></button></header>
    <div className="vault-hero"><div className="vault-logo"><PardaisPMark /></div><span className="eyebrow">ACHIEVEMENT VAULT</span><h3>Your rewards. Your style.</h3><p>Every unlocked badge, VIP frame and entry effect is collected here. Equip your favourites whenever you want.</p><div className="vault-counts"><span><b>2</b>Badges</span><span><b>3</b>Frames</span><span><b>2</b>Entries</span></div></div>
    <div className="vault-loadout"><b>MY ACTIVE PROFILE LOOK</b><span>🏅 {badge}</span><span>👑 {frame}</span><span>✨ {entry}</span></div>
    <div className="vault-filters">{['All', 'Badge', 'Frame', 'Entry'].map(x => <button className={filter === x ? 'active' : ''} key={x} onClick={() => setFilter(x)}>{x === 'All' ? 'All Items' : x === 'Frame' ? 'VIP Frames' : x + 's'}</button>)}</div>
    <div className="vault-grid">{list.map(x => <article key={x.n}><div className="vault-art">{x.i}</div><small>{x.t} · UNLOCKED</small><b>{x.n}</b><span>{x.d}</span><button onClick={() => apply(x)}>{(x.t === 'Badge' && badge === x.n) || (x.t === 'Frame' && frame === x.n) || (x.t === 'Entry' && entry === x.n) ? 'Equipped' : 'Apply to Profile'}</button></article>)}</div>
    <small className="agency-note">Sample unlocked items. Applying changes this preview only; permanent inventory and profile sync require backend integration.</small></section></div>;
}

function AgencyCenter({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState('Coin Seller'), [pin, setPin] = useState(''), [balance, setBalance] = useState(250000), [search, setSearch] = useState(''), [user, setUser] = useState(''), [amount, setAmount] = useState('10000'), [history, setHistory] = useState<{ id: string; amount: number }[]>([]);
  const [hours, setHours] = useState('40'), [target, setTarget] = useState('500000'), [commission, setCommission] = useState('10');
  const [requests, setRequests] = useState([{ name: 'Ayesha Khan', id: 'PP80274619', status: 'Pending' }, { name: 'Rayan Ahmed', id: 'PP80274756', status: 'Pending' }]);
  const [hosts, setHosts] = useState([{ name: 'Sana Malik', id: 'PP80274881' }]);
  const [notice, setNotice] = useState('');
  const find = () => { if (pin.length !== 4) { setNotice('Create your 4-digit agency PIN before searching users'); return; } if (search.trim()) { setUser(search.trim().toUpperCase().startsWith('PP') ? search.trim().toUpperCase() : 'PP80274619'); setNotice('Demo directory match loaded. Live account lookup is not connected.'); } else setNotice('Enter email, User ID or Unique ID'); };
  const send = () => { const n = Number(amount); if (pin.length !== 4) { setNotice('A valid 4-digit agency PIN is required'); return; } if (!user || n <= 0 || n > balance) { setNotice('Verify user and enter a valid amount within agency balance'); return; } setBalance(v => v - n); setHistory(v => [{ id: user, amount: n }, ...v]); setUser(''); setSearch(''); setNotice('Demo transfer added to this session history. No real wallet was credited.'); };
  const accept = (id: string) => { const h = requests.find(x => x.id === id); if (h) setHosts(v => [...v, { name: h.name, id: h.id }]); setRequests(v => v.map(x => x.id === id ? { ...x, status: 'Accepted' } : x)); setNotice('Host accepted with the displayed target terms (preview)'); };
  return <div className="profile-modal-backdrop" onClick={onClose}><section className="profile-editor-modal agency-center-modal" onClick={e => e.stopPropagation()}><header><div><span className="eyebrow">PARDAIS PARTY BUSINESS</span><h2><Building2 /> Agency Center</h2></div><button onClick={onClose}><X /></button></header>
    <div className="agency-tabs">{['Coin Seller', 'Host Agency'].map(x => <button className={tab === x ? 'active' : ''} onClick={() => { setTab(x); setNotice('') }} key={x}>{x === 'Coin Seller' ? <Coins /> : <Crown />}{x}</button>)}</div>
    {tab === 'Coin Seller' ? <div className="agency-content"><div className="agency-balance"><small>PRELOADED AGENCY COINS</small><b><Coins /> {balance.toLocaleString()}</b></div><label>Agency 4-digit PIN<input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="Create PIN" /></label><div className="agency-box"><h3><Search /> Search app user</h3><p>Email, user ID or unique ID</p><div className="agency-search"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Enter user details" /><button onClick={find}>Search</button></div></div>{user && <div className="agency-user"><b>Found user · Pardais Member</b><small>{user} · Demo directory result</small><label>Coins to transfer<input inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value.replace(/\D/g, ''))} /></label><button onClick={send}>Transfer Coins</button></div>}<div className="agency-box"><h3><Clock /> Transfer History</h3>{history.length ? history.map((h, i) => <p key={i}>{h.id} <b>−{h.amount.toLocaleString()} Coins</b></p>) : <p>No transfers yet</p>}</div><small className="agency-note">Preview only: secure PIN storage, advance coin loading, actual user search, wallet credit and transaction ledger need backend services.</small></div> : <div className="agency-content"><div className="agency-balance host"><small>HOST AGENCY ROSTER</small><b><Users /> {hosts.length} Hosts</b></div><div className="agency-box"><h3>Set terms before accepting a host</h3><div className="agency-fields"><label>Monthly hours<input value={hours} onChange={e => setHours(e.target.value.replace(/\D/g, ''))} /></label><label>Coin earning target<input value={target} onChange={e => setTarget(e.target.value.replace(/\D/g, ''))} /></label><label>Commission %<input value={commission} onChange={e => setCommission(e.target.value.replace(/\D/g, ''))} /></label></div></div><div className="agency-box"><h3><Bell /> Incoming Host Requests</h3>{requests.map(x => <p className="agency-row" key={x.id}><span><b>{x.name}</b><small>{x.id} · {x.status}</small><small>Target: {Number(target).toLocaleString()} Coins · {hours} hrs/month · {commission}% commission</small></span>{x.status === 'Pending' ? <><button onClick={() => accept(x.id)}>Accept terms</button><button className="agency-decline" onClick={() => setRequests(v => v.map(r => r.id === x.id ? { ...r, status: 'Declined' } : r))}>Decline</button></> : <em>{x.status}</em>}</p>)}</div><div className="agency-box"><h3><Users /> My Hosts</h3>{hosts.map(x => <p className="agency-row" key={x.id}><span><b>{x.name}</b><small>{x.id}</small></span><em>ACTIVE</em></p>)}</div><small className="agency-note">Requests, acceptance, targets and commission are local preview only. Real host invitations, consent and agency membership need backend roles and database workflows.</small></div>}
    {notice && <div className="agency-notice">{notice}</div>}</section></div>;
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
  useEffect(()=>{void load();const t=window.setInterval(()=>void load(),30000);return()=>window.clearInterval(t);},[load]);
  const mine=feed.filter(s=>s.ownerUid===ownUid);
  const grouped=Array.from(new Map(feed.map(s=>[s.ownerUid,s])).values()).filter(s=>s.ownerUid!==ownUid);
  const publish=async()=>{if(!auth.currentUser)return notify('Please sign in to post a story');if(!storyFile&&!storyText.trim())return notify('Add a photo, video, audio or message');setUploading(true);try{const firebaseToken=await auth.currentUser.getIdToken();let key='';let type='text';if(storyFile){if(storyFile.size>35*1024*1024)throw new Error('Story media must be 35 MB or smaller');type=storyFile.type.startsWith('image/')?'image':storyFile.type.startsWith('video/')?'video':'audio';const signed=await api.post('/api/stories/upload-url',{firebaseToken,contentType:storyFile.type,size:storyFile.size});key=signed.data.key;const put=await fetch(signed.data.uploadUrl,{method:'PUT',headers:{'Content-Type':storyFile.type},body:storyFile});if(!put.ok)throw new Error('Story media upload failed ('+put.status+')');}await api.post('/api/stories/create',{firebaseToken,key,text:storyText,type});setStoryText('');setStoryFile(null);setCreateOpen(false);await load();notify('Your story is live for 24 hours');}catch(e){notify(e instanceof Error?e.message:'Could not publish story');}finally{setUploading(false);}};
  const liveFor=(uid:string)=>lives.find(l=>l.ownerUid===uid);
  return <section className='alpha-friends'><div className='alpha-friends-head'><h2>FRIENDS <em>STORIES</em></h2><span>{lives.length} Live · {feed.length} Stories</span></div><div className='alpha-story-tray'><button className='alpha-story' onClick={()=>setCreateOpen(true)}><span><img src='/resources/pardais-party-app-icon.png' alt=''/><i>+</i></span><b>You</b><small>{mine.length?'Your story':'Add story'}</small></button>{grouped.map(s=>{const live=liveFor(s.ownerUid);return <button className='alpha-story' key={s.ownerUid} onClick={()=>live?onJoinLive(live):setViewing(s)}><span className={live?'story-live-ring':''}>{s.ownerPhoto?<img src={s.ownerPhoto} alt=''/>:<b>{(s.ownerName||'P')[0]}</b>}{live&&<i className='story-live-dot'>●</i>}</span><b>{s.ownerName}</b><small>{live?'LIVE NOW':'View story'}</small></button>;})}</div>
  {createOpen&&<div className='profile-modal-backdrop' onClick={()=>setCreateOpen(false)}><section className='profile-editor-modal story-create-modal' onClick={e=>e.stopPropagation()}><header><div><span className='eyebrow'>24-HOUR STORY</span><h2>Create Story</h2></div><button onClick={()=>setCreateOpen(false)}><X/></button></header><label className='story-media-picker'>Add photo, video or audio<input type='file' accept='image/*,video/*,audio/*' onChange={e=>setStoryFile(e.target.files?.[0]||null)}/></label>{storyFile&&<small>{storyFile.name} · {(storyFile.size/1048576).toFixed(1)} MB</small>}<textarea value={storyText} onChange={e=>setStoryText(e.target.value)} maxLength={500} placeholder='Write a message for your story…'/><button className='profile-save-btn' disabled={uploading} onClick={()=>void publish()}>{uploading?'Uploading…':'Share Story · 24 hours'}</button></section></div>}
  {viewing&&<div className='profile-modal-backdrop story-view-backdrop' onClick={()=>setViewing(null)}><section className='profile-editor-modal story-view-card' onClick={e=>e.stopPropagation()}><header><b>{viewing.ownerName} · Story</b><button onClick={()=>setViewing(null)}><X/></button></header>{viewing.type==='image'&&viewing.mediaUrl&&<img src={viewing.mediaUrl} alt='Story'/>}{viewing.type==='video'&&viewing.mediaUrl&&<video src={viewing.mediaUrl} controls autoPlay playsInline/>}{viewing.type==='audio'&&viewing.mediaUrl&&<audio src={viewing.mediaUrl} controls autoPlay/>}<p>{viewing.text}</p><small>Expires {viewing.expiresAt?new Date(viewing.expiresAt).toLocaleString(): 'in 24 hours'}</small></section></div>}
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

function SoloLiveExperience({ onClose, notify, liveTitle }: { onClose: () => void; notify: (message: string) => void; liveTitle: string }) {
  const [cameraOn,setCameraOn]=useState(true);
  const [micOn,setMicOn]=useState(true);
  const [quality,setQuality]=useState('HD');
  const [filter,setFilter]=useState('Natural');
  const [filterOpen,setFilterOpen]=useState(false);
  const [moreOpen,setMoreOpen]=useState(false);
  const [rankingOpen,setRankingOpen]=useState(false);
  const [exitConfirm,setExitConfirm]=useState(false);
  const [commentsLocked,setCommentsLocked]=useState(false);
  const [comment,setComment]=useState('');
  const [replyTo,setReplyTo]=useState('');
  const [comments,setComments]=useState([{name:'System',text:'Welcome to Pardais Party Live!'},{name:'Party Bot',text:'Enjoy the live stream 🎉'}]);
  const gifters=[
    {name:'Ayesha',avatar:'A',role:'Viewer',coins:'12.8K',gifts:[{name:'Golden Lion',count:2},{name:'Rose',count:14}]},
    {name:'Rayan',avatar:'R',role:'Host',coins:'9.6K',gifts:[{name:'Castle',count:1},{name:'Diamond',count:8}]},
    {name:'Sana',avatar:'S',role:'Viewer',coins:'7.2K',gifts:[{name:'Crown',count:3},{name:'Rose',count:6}]},
    {name:'Hamza',avatar:'H',role:'Viewer',coins:'4.5K',gifts:[{name:'Diamond',count:5}]},
    {name:'Mina',avatar:'M',role:'Host',coins:'2.1K',gifts:[{name:'Rose',count:21}]},
    {name:'Zain',avatar:'Z',role:'Viewer',coins:'850',gifts:[{name:'Heart',count:17}]}
  ];
  const sendComment=(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();if(commentsLocked||!comment.trim())return;setComments(v=>[...v,{name:replyTo?'Host ↳ '+replyTo:'You (Host)',text:comment.trim()}]);setComment('');setReplyTo('');};
  return <section className="live-experience solo-experience solo-host-broadcast">
    <div className="solo-camera-backdrop">{cameraOn?<><div className="solo-camera-glow"/><div className="solo-camera-person"><div className="solo-person-head"/><div className="solo-person-body"/></div><div className="solo-camera-shade"/></>:<div className="solo-camera-off-avatar"><div className="solo-off-avatar-ring">P</div><b>Pardais Host</b><small>Camera is off</small></div>}</div>
    <header className="experience-top solo-host-top"><div className="solo-host-identity"><div className="solo-host-avatar">P</div><div><b>Pardais Host <Crown/></b><small>Level 26 · VIP 8</small></div></div><button className="solo-top-three-trigger" onClick={()=>setRankingOpen(true)} aria-label="Open this live stream's gifter list">{gifters.slice(0,3).map((g,i)=><span className="solo-top-three-avatar" key={g.name} style={{zIndex:3-i}}><i>{g.avatar}</i><em>{i+1}</em></span>)}</button><div className="solo-host-top-actions"><button onClick={()=>notify('Broadcast share preview opened')}><Share2/></button><button className="solo-exit-button" onClick={()=>setExitConfirm(true)}><X/></button></div></header>
    <div className="solo-live-meta"><span className="live-pill-red">● LIVE</span><span className="live-hd">{quality} · {filter}</span><span className="live-viewers"><Users/> 0</span><button className="solo-rank-button" onClick={()=>setRankingOpen(true)}><Trophy/> Ranking</button></div>
    <div className="solo-live-title-chip"><b>{liveTitle}</b></div>
    <div className="solo-live-comments solo-host-comments">{comments.map((c,i)=><div key={i} onClick={()=>setReplyTo(c.name)}><b>{c.name}</b><span>{c.text}</span><button onClick={e=>{e.stopPropagation();setReplyTo(c.name);}}>Reply</button></div>)}</div>
    <div className="solo-host-control-panel">
      {filterOpen&&<div className="solo-filter-drawer"><b>Choose Live Filter</b>{['Natural','Warm','Glow','Vintage','Cinema','Soft'].map(f=><button key={f} className={filter===f?'active':''} onClick={()=>{setFilter(f);setFilterOpen(false);}}>{f}</button>)}</div>}
      {moreOpen&&<div className="solo-more-menu"><b>More Live Options</b><button onClick={()=>setCommentsLocked(v=>!v)}><ShieldCheck/> {commentsLocked?'Unlock viewer comments':'Lock viewer comments'}</button><button onClick={()=>setComments([])}><X/> Clear chat history</button><button onClick={()=>notify('Camera effects preview')}><Sparkles/> Camera effects</button><button onClick={()=>notify('Live settings preview')}><Settings/> Live settings</button><button onClick={()=>notify('Safety options preview')}><Flag/> Safety & report</button></div>}
      <div className="solo-host-controls"><button className={cameraOn?'':'control-off'} onClick={()=>setCameraOn(v=>!v)}><Camera/><small>{cameraOn?'Camera On':'Camera Off'}</small></button><button onClick={()=>setQuality(v=>v==='HD'?'Ultra HD':v==='Ultra HD'?'Auto':'HD')}><Video/><small>{quality==='HD'?'Upgrade HD':quality}</small></button><button className={micOn?'':'control-off'} onClick={()=>setMicOn(v=>!v)}><Mic2/><small>{micOn?'Mic On':'Mic Off'}</small></button><button onClick={()=>{setFilterOpen(v=>!v);setMoreOpen(false);}}><Sparkles/><small>Filters</small></button><button onClick={()=>notify('Broadcast share preview opened')}><Share2/><small>Share</small></button><button onClick={()=>{setMoreOpen(v=>!v);setFilterOpen(false);}}><MoreHorizontal/><small>More</small></button></div>
      {commentsLocked&&<div className="solo-host-chat-locked"><Lock/> Viewer comments are locked</div>}<form className="solo-host-comment-form" onSubmit={sendComment}><input disabled={commentsLocked} value={comment} onChange={e=>setComment(e.target.value)} placeholder={commentsLocked?'Viewer comments are locked':replyTo?'Reply to '+replyTo+'...':'Comment as host...'}/><button disabled={commentsLocked||!comment.trim()}><Send/></button></form>{replyTo&&<button className="solo-reply-cancel" onClick={()=>setReplyTo('')}>Replying to {replyTo} · Cancel</button>}
      <small className="experience-disclaimer">Host controls preview · Real camera, microphone, broadcast and live ranking need service integration</small>
    </div>
    {rankingOpen&&<div className="solo-overlay-modal solo-gifter-list-overlay" onClick={()=>setRankingOpen(false)}><section onClick={e=>e.stopPropagation()}><header><b><Trophy/> This Live · Gifter List</b><button onClick={()=>setRankingOpen(false)}><X/></button></header><div className="solo-gifter-summary"><span><strong>{gifters.length}</strong><small>Total gifters</small></span><span><strong>2</strong><small>Hosts gifted</small></span><span><strong>4</strong><small>Viewers gifted</small></span></div><p>Ranked by total gifts sent during this stream</p><div className="solo-gifter-list">{gifters.map((g,i)=><article className="solo-gifter-detail-row" key={g.name}><strong className="solo-gifter-detail-rank">{i+1}</strong><span className="solo-gifter-detail-avatar">{g.avatar}</span><div className="solo-gifter-detail-main"><b>{g.name}</b><small>{g.role} · {g.coins} coins</small><div className="solo-gift-history">{g.gifts.map(gift=><span key={gift.name}>{gift.name} × {gift.count}</span>)}</div></div></article>)}</div><small className="solo-gifter-data-note">Preview data only · Live gifter totals and gift history will come from the live gift service</small></section></div>}
    {exitConfirm&&<div className="solo-overlay-modal" onClick={()=>setExitConfirm(false)}><section className="solo-exit-confirm" onClick={e=>e.stopPropagation()}><div className="solo-exit-icon"><Radio/></div><b>Do you want to close this live stream?</b><p>If you close it, your broadcast will end.</p><div><button onClick={()=>setExitConfirm(false)}>No, Continue Live</button><button className="confirm-end-live" onClick={()=>{setExitConfirm(false);onClose();notify('Live stream closed in preview');}}>Yes, End Live</button></div></section></div>}
  </section>;
}
function SoloLiveViewerExperience({host,onClose,notify}:{host:{name:string;title:string;level:number;vip:string;dp:string};onClose:()=>void;notify:(m:string)=>void}){
 const [following,setFollowing]=useState(false),[comment,setComment]=useState(''),[replyTo,setReplyTo]=useState(''),[editingId,setEditingId]=useState<number|null>(null),[editText,setEditText]=useState(''),[giftOpen,setGiftOpen]=useState(false),[rankingOpen,setRankingOpen]=useState(false);
 const [comments,setComments]=useState([{id:1,name:'System',text:'Welcome to '+host.name+' Live!',level:0,vip:'',own:false,kind:'system'},{id:2,name:'Ayesha',text:'Just joined the live 👋',level:18,vip:'VIP 3',own:false,kind:'join'},{id:3,name:'Rayan',text:'Amazing stream!',level:32,vip:'VIP 5',own:false,kind:'comment'}]);
 const gifters=[{name:'Ayesha',avatar:'A',coins:'12.8K'},{name:'Rayan',avatar:'R',coins:'9.6K'},{name:'Sana',avatar:'S',coins:'7.2K'}];
 const send=(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();if(!comment.trim())return;setComments(v=>[...v,{id:Date.now(),name:replyTo?'You ↳ '+replyTo:'You',text:comment.trim(),level:26,vip:'VIP 8',own:true,kind:'comment'}]);setComment('');setReplyTo('');};
 return <section className="live-experience solo-experience solo-host-broadcast solo-viewer-broadcast"><div className="solo-camera-backdrop"><div className="solo-camera-glow"/><div className="solo-camera-person"><div className="solo-person-head"/><div className="solo-person-body"/></div><div className="solo-camera-shade"/></div>
 <header className="experience-top solo-host-top"><div className="solo-host-identity"><div className="solo-host-avatar">{host.dp}</div><div><b>{host.name} <Crown/></b><small>Level {host.level} · {host.vip}</small></div><button className={'solo-follow-button '+(following?'following':'')} onClick={()=>{setFollowing(v=>!v);notify(following?'Unfollowed host':'Following '+host.name);}}>{following?'Following':'+ Follow'}</button></div><button className="solo-top-three-trigger" onClick={()=>setRankingOpen(true)}>{gifters.map((g,i)=><span className="solo-top-three-avatar" key={g.name}><i>{g.avatar}</i><em>{i+1}</em></span>)}</button><div className="solo-host-top-actions"><button onClick={()=>notify('Broadcast share preview opened')}><Share2/></button><button className="solo-exit-button" onClick={onClose}><X/></button></div></header>
 <div className="solo-live-meta"><span className="live-pill-red">● LIVE</span><span className="live-hd">HD · Natural</span><span className="live-viewers"><Users/> 128</span><button className="solo-rank-button" onClick={()=>setRankingOpen(true)}><Trophy/> Ranking</button></div><div className="solo-live-title-chip"><b>{host.title}</b></div>
 <div className="solo-live-comments solo-host-comments solo-viewer-comments">{comments.map(c=><div key={c.id} className={'solo-viewer-comment '+(c.kind==='join'?'join-event':'')} onClick={()=>{if(c.kind==='comment')setReplyTo(c.name);}}>{c.kind==='join'?<><span className="solo-join-avatar">{c.name[0]}</span><span><b>{c.name}</b> joined the live <em>Lv.{c.level} · {c.vip}</em></span></>:<><b>{c.name}</b><span>{c.text}</span>{c.own&&<span className="solo-comment-actions"><button onClick={e=>{e.stopPropagation();setEditingId(c.id);setEditText(c.text);}}>Edit</button><button onClick={e=>{e.stopPropagation();setComments(v=>v.filter(x=>x.id!==c.id));}}>Delete</button></span>}</>}</div>)}</div>
 <div className="solo-viewer-control-panel">{giftOpen&&<div className="solo-viewer-gift-drawer"><b>Send a Gift</b>{[['🌹','Rose'],['💎','Diamond'],['🦁','Lion'],['👑','Crown']].map(([em,n])=><button key={n} onClick={()=>{notify(n+' gift selected · gift service integration required');setGiftOpen(false);}}><strong>{em}</strong><small>{n}</small></button>)}</div>}
 {editingId!==null&&<form className="solo-viewer-edit-form" onSubmit={e=>{e.preventDefault();setComments(v=>v.map(c=>c.id===editingId?{...c,text:editText}:c));setEditingId(null);}}><input value={editText} onChange={e=>setEditText(e.target.value)}/><button>Save</button><button type="button" onClick={()=>setEditingId(null)}>Cancel</button></form>}
 {replyTo&&<button className="solo-reply-cancel" onClick={()=>setReplyTo('')}>Replying to {replyTo} · Cancel</button>}<form className="solo-viewer-comment-form" onSubmit={send}><input value={comment} onChange={e=>setComment(e.target.value)} placeholder={replyTo?'Reply to '+replyTo+'...':'Write a comment...'}/><button type="submit" disabled={!comment.trim()}><Send/></button><button type="button" className="solo-viewer-gift-button" onClick={()=>setGiftOpen(v=>!v)}><Gift/></button><button type="button" className="solo-viewer-share-button" onClick={()=>notify('Broadcast share preview opened')}><Share2/></button></form><small className="experience-disclaimer">Viewer controls · No camera or microphone controls</small></div>
 {rankingOpen&&<div className="solo-overlay-modal solo-gifter-list-overlay" onClick={()=>setRankingOpen(false)}><section onClick={e=>e.stopPropagation()}><header><b><Trophy/> This Live · Top Gifters</b><button onClick={()=>setRankingOpen(false)}><X/></button></header><div className="solo-gifter-summary"><span><strong>{gifters.length}</strong><small>Total gifters</small></span><span><strong>1</strong><small>Hosts gifted</small></span><span><strong>2</strong><small>Viewers gifted</small></span></div>{gifters.map((g,i)=><article className="solo-gifter-detail-row" key={g.name}><strong className="solo-gifter-detail-rank">{i+1}</strong><span className="solo-gifter-detail-avatar">{g.avatar}</span><div className="solo-gifter-detail-main"><b>{g.name}</b><small>{g.coins} coins</small></div></article>)}</section></div>}</section>;
}

function PartyRoomExperience({ onClose, notify, roomTitle, roomLayout }: { onClose: () => void; notify: (message: string) => void; roomTitle: string; roomLayout: number }) {
  const [layout,setLayout]=useState(roomLayout);
  const [mic,setMic]=useState(true);
  const [speaker,setSpeaker]=useState(true);
  const [mySeat,setMySeat]=useState<number|null>(null);
  const [chat,setChat]=useState('');
  const [messages,setMessages]=useState([{name:'Pardais Bot',text:'Welcome to the voice party!'}, {name:'Sana',text:'Assalam-o-Alaikum everyone ✨'}, {name:'Asif',text:'Let’s enjoy the music 🎶'}]);
  const [giftPanel,setGiftPanel]=useState(false);
  const [toolsOpen,setToolsOpen]=useState(false);
  const [seatRequests,setSeatRequests]=useState<number[]>([]);  const seats=Array.from({length:layout},(_,i)=>i);
  const members=[{name:'Pardais Host',dp:'P',level:26,vip:'VIP 8',host:true},{name:'Asif',dp:'A',level:55,vip:'VIP 10'},{name:'Sana',dp:'S',level:42,vip:'VIP 9'},{name:'Raza',dp:'R',level:36,vip:'VIP 6'}];
  const sendMessage=(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();if(chat.trim()){setMessages(v=>[...v,{name:'You',text:chat.trim()}]);setChat('');}};
  const joinSeat=(i:number)=>{if(i===0){notify('Host seat is reserved');return;}if(mySeat===i){setMySeat(null);setSeatRequests(v=>v.filter(n=>n!==i));notify('You left the seat');return;}setMySeat(i);setSeatRequests(v=>[...v.filter(n=>n!==i),i]);notify('You joined Seat '+(i+1)+' in this room preview');};
  return <section className="live-experience party-room-experience party-room-premium">
    <header className="party-premium-top"><button className="party-round-btn" onClick={onClose}><X/></button><div className="party-room-heading"><b><Crown/> Pardais Party</b><small>VOICE PARTY ROOM · ID 784532</small></div><div className="party-top-actions"><span><Users/> 4.2K</span><button className="party-round-btn" onClick={()=>notify('Room share preview opened')}><Share2/></button><button className="party-round-btn" onClick={()=>setToolsOpen(v=>!v)}><MoreHorizontal/></button></div></header>
    <div className="party-premium-banner"><span className="party-banner-note">✦ OFFICIAL VOICE LOUNGE ✦</span><h2>{roomTitle}</h2><p>Talk • Sing • Connect • Celebrate</p><div className="party-banner-stats"><span><i/> ROOM OPEN</span><span><Users/> 4 MEMBERS</span><span><Headphones/> AUDIO ONLY</span></div></div>
    <div className="party-room-owner premium-owner"><div className="party-owner-avatar">P</div><div><b>Pardais Host <Crown/></b><small>HOST · LEVEL 26 · VIP 8</small></div><span className="host-live-tag">HOST</span></div>
    <div className="party-seat-toolbar premium-seat-toolbar"><div><b>VOICE SEATS</b><small>Choose a seat layout</small></div><div>{[4,8,15].map(n=><button key={n} className={layout===n?'active':''} onClick={()=>{setLayout(n);setMySeat(null);}}>{n}<small>Seats</small></button>)}</div></div>
    <div className={'party-seat-grid premium-seat-grid seats-'+layout}>{seats.map(i=>{const member=i===0?members[0]:i===1?members[1]:i===3?members[2]:i===5?members[3]:null;const isMine=mySeat===i;return <button type="button" key={i} className={'party-seat premium-party-seat '+(member?'occupied ':'')+(isMine?'my-seat ':'')+(seatRequests.includes(i)?'seat-requested':'')} onClick={()=>member?notify(member.name+' · Level '+member.level+' · '+member.vip):joinSeat(i)}><span className="seat-ring premium-seat-ring">{member?<span className="premium-seat-avatar">{member.dp}</span>:<Plus/>}</span>{member&&<i className="seat-mic-indicator"><Mic2/></i>}<small>{member?member.name:isMine?'You · Seat '+(i+1):'Seat '+(i+1)}</small>{member&&<em>Lv.{member.level} · {member.vip}</em>}{!member&&<em>{isMine?'REQUESTED':'TAP TO JOIN'}</em>}</button>;})}</div>
    <div className="party-room-lower-grid"><section className="party-room-chat premium-room-chat"><div className="party-chat-title"><b><MessageCircle/> ROOM CHAT</b><span>Preview chat</span></div><div className="party-chat-messages">{messages.map((m,i)=><p key={i}><b>{m.name}</b> {m.text}</p>)}</div>{giftPanel&&<div className="party-gift-picker">{[['🌹','Rose'],['💎','Diamond'],['🦁','Lion'],['🏰','Castle']].map(([e,n])=><button key={n} onClick={()=>{notify(n+' gift preview selected');setGiftPanel(false);}}><b>{e}</b><small>{n}</small></button>)}</div>}</section>
      <aside className="party-room-tools"><b>ROOM TOOLS</b><button onClick={()=>setToolsOpen(v=>!v)}><Sparkles/> Room Effects <ChevronRight/></button><button onClick={()=>setGiftPanel(v=>!v)}><Gift/> Gift Gallery <ChevronRight/></button><button onClick={()=>notify('Room invite preview opened')}><UserPlus/> Invite Friends <ChevronRight/></button><button onClick={()=>notify('Room ranking preview opened')}><Trophy/> Room Ranking <ChevronRight/></button>{toolsOpen&&<div className="party-tools-extra"><button onClick={()=>notify('Room is open to everyone in this preview')}><Lock/> Room Privacy: Public</button><button onClick={()=>notify('Room settings preview opened')}><Settings/> Room Settings</button></div>}</aside></div>
    <form className="party-room-composer premium-room-composer" onSubmit={sendMessage}><input value={chat} onChange={e=>setChat(e.target.value)} placeholder="Say something to the room..."/><button type="submit" aria-label="Send message"><Send/></button></form>
    <footer className="party-room-controls premium-room-controls"><button onClick={()=>setMic(v=>!v)} className={mic?'':'control-off'}><Mic2/><small>{mic?'Mic On':'Mic Off'}</small></button><button onClick={()=>setSpeaker(v=>!v)} className={speaker?'':'control-off'}><Headphones/><small>{speaker?'Audio On':'Audio Off'}</small></button><button onClick={()=>setGiftPanel(v=>!v)}><Gift/><small>Gifts</small></button><button onClick={()=>notify('Invite preview opened')}><Users/><small>Invite</small></button><button onClick={onClose} className="leave-room"><X/><small>Leave</small></button></footer>
    
  </section>;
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
  const [viewerHost, setViewerHost] = useState<any>({id:'',name:'Pardais Member',title:'Pardais Party Live',level:1,vip:'',dp:'P'});
  const [profileVideoTab, setProfileVideoTab] = useState<'Public' | 'Private' | 'Liked' | 'Saved'>('Public');
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [settingsSection,setSettingsSection]=useState('About App');
  const [savedGoogleAccounts,setSavedGoogleAccounts]=useState<string[]>(()=>{try{return JSON.parse(localStorage.getItem('pardaisPartyGoogleAccounts')||'[]').slice(0,5);}catch{return [];}});
  const [accountSwitchBusy,setAccountSwitchBusy]=useState(false);
  const [deleteAccountOpen,setDeleteAccountOpen]=useState(false);
  const [deleteAccountBusy,setDeleteAccountBusy]=useState(false);
  const [deleteAccountConfirm,setDeleteAccountConfirm]=useState('');
  const { lightTheme, setLightTheme } = useTheme();
  const [notificationOpen,setNotificationOpen]=useState(false);
  const [searchOpen,setSearchOpen]=useState(false);
  const [directoryRefreshSignal,setDirectoryRefreshSignal]=useState(0);
  const [chatInitialTarget,setChatInitialTarget]=useState<ChatPerson | null>(null);
  const [selectedPublicUser,setSelectedPublicUser]=useState<any>(null);
  const [followingUsers,setFollowingUsers]=useState<string[]>(['ayesha.khan','zain.shah']);
  const [blockedUsers,setBlockedUsers]=useState<string[]>([]);
  const [reportedUsers,setReportedUsers]=useState<string[]>([]);
  const [notifications,setNotifications]=useState(()=>{try{const saved=JSON.parse(localStorage.getItem('pardaisNotifications')||'[]');return saved.filter((n:any)=>Date.now()-n.createdAt<86400000);}catch{return [{id:1,type:'Official',title:'Welcome to Pardais Party',body:'Stay connected with the official Pardais Party community.',createdAt:Date.now(),read:false},{id:2,type:'Coin Load',title:'Coins wallet update',body:'Your wallet activity will appear here.',createdAt:Date.now(),read:false},{id:3,type:'Gift Received',title:'Gift activity',body:'Gifts received during live sessions will appear here.',createdAt:Date.now(),read:false}];}});
  const [levelBadgesOpen, setLevelBadgesOpen] = useState(false);
  const [selectedLevel, setSelectedLevel] = useState(1);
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
  const [profileBio, setProfileBio] = useState('Living the moment ✨ Music, friends & good vibes.');
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [coupleOpen, setCoupleOpen] = useState(false);
  const [friendSearch, setFriendSearch] = useState('');
  const [coupleRequest, setCoupleRequest] = useState('');
  const [couplePartner, setCouplePartner] = useState<{name:string;dp:string}|null>(null);
  const [otpStage, setOtpStage] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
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
  const [paymentMethod, setPaymentMethod] = useState('Bank Card');
  const [selectedPackage, setSelectedPackage] = useState('100,000 Coins');
  const [withdrawMethod, setWithdrawMethod] = useState('Easypaisa');
  const [agencySearch, setAgencySearch] = useState('');
  const [entryStage, setEntryStage] = useState<'welcome' | 'auth' | 'app'>('welcome');
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'forgot'>('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState(() => { try { return JSON.parse(localStorage.getItem('pardaisPartyRememberedCredentials') || '{}').email || ''; } catch { return ''; } });
  const [authPassword, setAuthPassword] = useState(() => { try { return JSON.parse(localStorage.getItem('pardaisPartyRememberedCredentials') || '{}').password || ''; } catch { return ''; } });
  const [rememberMe, setRememberMe] = useState(() => { try { return Boolean(JSON.parse(localStorage.getItem('pardaisPartyRememberedCredentials') || '{}').remember); } catch { return false; } });
  const [authConfirm, setAuthConfirm] = useState('');
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [authError, setAuthError] = useState('');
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
  const [profileReelsLoading, setProfileReelsLoading] = useState(false);
  const [profileReelsError, setProfileReelsError] = useState('');
  const [activeLiveStreams, setActiveLiveStreams] = useState<any[]>([]);
  const [homeCardType, setHomeCardType] = useState('Room');
  const [superAdminOpen, setSuperAdminOpen] = useState(false);
  const [sessionRestrictions, setSessionRestrictions] = useState<any>(null);
  const [myPublicId, setMyPublicId] = useState<string>('');
  const [myLevel, setMyLevel] = useState<number>(1);
  const [myLevelProgress, setMyLevelProgress] = useState<any>({
    level: 1,
    nextLevel: 2,
    totalQualifyingCoinsSpent: 0,
    currentLevelMinCoins: 0,
    nextLevelMinCoins: 10000,
    coinsRemainingForNext: 10000,
    progressPct: 0,
    isMaxLevel: false,
  });
  const [levelTable, setLevelTable] = useState<any[]>(LEVEL_COIN_ROWS);
  const [myVipLabel, setMyVipLabel] = useState<string>('Member');
  const [dynamicAgencies, setDynamicAgencies] = useState<any[]>(OFFICIAL_AGENCIES);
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
        const nextLives = Array.isArray(response.data?.lives) ? response.data.lives : [];
        setActiveLiveStreams(prev => (sameSerialized(prev, nextLives) ? prev : nextLives));
      }).catch(error => { if (alive) console.warn('Live stream feed unavailable', error); })
        .finally(() => { inFlight = false; });
    };
    void loadLives();
    const refresh = window.setInterval(loadLives, 8000);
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
        const publicRooms = items.filter((room: any) => room.privacy !== 'Private');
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
    const refresh = window.setInterval(loadPartyRooms, 8000);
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
        if (Array.isArray(data.agencies) && data.agencies.length > 0) {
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
          lvRes.value.data.levels.map((r: any) => ({
            ...r,
            coins: Number(r.stepCoins ?? r.coins ?? 0),
            value: Number(r.pkrValue ?? Math.round(Number(r.totalCoins || 0) / 10)),
          })),
        );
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
      if (Number.isFinite(Number(data.level)) && Number(data.level) >= 1) {
        setMyLevel(Number(data.level));
      }
      if (data.levelProgress && typeof data.levelProgress === 'object') {
        setMyLevelProgress(data.levelProgress);
      }
      if (typeof data.vipLabel === 'string' && data.vipLabel.trim()) {
        setMyVipLabel(data.vipLabel.trim());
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
        const freshMedia = await loadProfileMediaFromFirestore(user.uid);
        if (freshMedia.avatarDataUrl) {
          profilePhotoVersionRef.current = freshMedia.avatarVersion || serverPhotoVersion;
          setProfilePhoto(freshMedia.avatarDataUrl);
        } else if (serverPhotoUrl && !isBrokenR2(serverPhotoUrl) && serverPhotoVersion && serverPhotoVersion !== profilePhotoVersionRef.current) {
          profilePhotoVersionRef.current = serverPhotoVersion;
          setProfilePhoto(serverPhotoUrl);
        }
        if (freshMedia.coverDataUrl) {
          profileCoverVersionRef.current = freshMedia.coverVersion || serverCoverVersion;
          setProfileCover(freshMedia.coverDataUrl);
        } else if (serverCoverUrl && !isBrokenR2(serverCoverUrl) && serverCoverVersion && serverCoverVersion !== profileCoverVersionRef.current) {
          profileCoverVersionRef.current = serverCoverVersion;
          setProfileCover(serverCoverUrl);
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

  // Mobile hardware / browser back button navigation stack
  const navBackRef = useRef({
    liveExperience,
    superAdminOpen,
    settingsOpen,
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
  });
  navBackRef.current = {
    liveExperience,
    superAdminOpen,
    settingsOpen,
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
  };
  useEffect(() => {
    if (entryStage !== 'app') return;
    if (typeof window === 'undefined') return;
    window.history.pushState({ pardaisNav: true }, '');
    const onPopState = () => {
      const s = navBackRef.current;
      if (s.superAdminOpen) { setSuperAdminOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.shareEarnOpen) { setShareEarnOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.checkinModalOpen) { setCheckinModalOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.agenciesModalOpen) { setAgenciesModalOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.settingsOpen) { setSettingsOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.editProfileOpen) { setEditProfileOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.showCreateParty) { setShowCreateParty(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.goLiveOpen) { setGoLiveOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.showLeaderboard) { setShowLeaderboard(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.globalRankingOpen) { setGlobalRankingOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.searchOpen) { setSearchOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.notificationOpen) { setNotificationOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.selectedPublicUser) { setSelectedPublicUser(null); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.shareProfileOpen) { setShareProfileOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.levelBadgesOpen) { setLevelBadgesOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.vipGalleryOpen) { setVipGalleryOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.achievementVaultOpen) { setAchievementVaultOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.agencyCenterOpen) { setAgencyCenterOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.coupleOpen) { setCoupleOpen(false); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.liveExperience) { setLiveExperience(null); window.history.pushState({ pardaisNav: true }, ''); return; }
      if (s.active !== 'Home') { setActive('Home'); window.history.pushState({ pardaisNav: true }, ''); return; }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [entryStage]);
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async user => {
      setFirebaseUser(user);
      if (!user) {
        profilePhotoVersionRef.current = '';
        profileCoverVersionRef.current = '';
        setEntryStage('welcome');
        return;
      }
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
        if (typeof profile.publicId === 'string' && profile.publicId.trim()) {
          setMyPublicId(profile.publicId.trim());
        }
        if (Number.isFinite(Number(profile.level)) && Number(profile.level) >= 1) {
          setMyLevel(Number(profile.level));
        }
        if (profile.levelProgress && typeof profile.levelProgress === 'object') {
          setMyLevelProgress(profile.levelProgress);
        }
        if (typeof profile.vipLabel === 'string' && profile.vipLabel.trim()) {
          setMyVipLabel(profile.vipLabel.trim());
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
    return unsubscribe;
  }, []);
  useEffect(() => {
    if (active !== 'Profile' || !firebaseUser) return;
    let alive = true;
    const loadMyReels = async () => {
      setProfileReelsLoading(true);
      setProfileReelsError('');
      try {
        const token = await firebaseUser.getIdToken();
        const response = await api.post('/api/reels/profile', { firebaseToken: token });
        if (alive) setMyProfileReels(Array.isArray(response.data?.reels) ? response.data.reels : []);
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
    try {
      await signInWithGoogle();
    } catch (error) {
      console.error('Pardais Party Google sign-in failed', error);
      const code = (error as { code?: string })?.code || '';
      setAuthError(code === 'auth/unauthorized-domain'
        ? `This domain (${window.location.hostname}) is not authorized in Firebase Authentication. Add it under Authorized domains in the Firebase Console.`
        : code === 'auth/popup-closed-by-user'
          ? 'Google sign-in was cancelled. Please try again.'
          : 'Google sign-in could not complete. Check that Google is enabled in Firebase Authentication and try again.');
    } finally {
      setAuthBusy(false);
    }
  };
  const submitAuthPreview = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthError(authMode === 'forgot'
      ? 'Email password reset will be connected in the next authentication phase.'
      : 'Email OTP registration and login will be connected to the existing Railway + Resend service next. Google sign-in is enabled first.');
  };
  const [search, setSearch] = useState('');
  const [liked, setLiked] = useState<number[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState('');

  const noticeTimerRef = useRef<number | null>(null);

  useEffect(()=>{try{localStorage.setItem('pardaisNotifications',JSON.stringify(notifications));}catch{}},[notifications]);
  useEffect(()=>{const timer=window.setInterval(()=>setNotifications(v=>{const next=v.filter(n=>Date.now()-n.createdAt<86400000);return next.length===v.length?v:next;}),60000);return()=>window.clearInterval(timer);},[]);
  const addNotification=(type:string,title:string,body:string)=>setNotifications(v=>[{id:Date.now()+Math.random(),type,title,body,createdAt:Date.now(),read:false},...v]);
  const markAllRead=()=>setNotifications(v=>v.map(n=>({...n,read:true})));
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
      await updateUserProfile(firebaseUser, {
        displayName: profileName.trim(),
        username: profileUsername.trim().replace(/^@+/, '').toLowerCase(),
        bio: profileBio,
        dateOfBirth: profileDob,
      });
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
              level: Number(card.hostLevel || 1),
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
            {isRoom && <span className="rm-grid-seats-pill">{roomMembers.length}/{card.seats || 8}</span>}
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
              <div className="rm-member-dps">
                {roomMembers.slice(0, 4).map((m:any, idx:number) => {
                  const mName = String(m?.name || 'M');
                  const mInit = mName.trim().slice(0, 1).toUpperCase() || 'M';
                  return <span className="rm-member-dp" key={m?.uid || idx} title={mName}>{m?.photoURL ? <img src={m.photoURL} alt={mName} referrerPolicy="no-referrer" /> : mInit}</span>;
                })}
                {roomMembers.length > 4 && <span className="rm-member-dp is-more">+{roomMembers.length - 4}</span>}
              </div>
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
        return <button key={live.id} className="rm-home-card" onClick={()=>{setViewerHost({id:live.id,name:hostName,title:live.title||'Live',level:live.hostLevel||1,vip:live.hostVip||'',dp:live.hostPhoto||initials});setLiveExperience('viewer');}}>
          <div className="rm-cover-bg">
            {live.coverUrl && <img className="rm-cover-img" src={live.coverUrl} alt="" referrerPolicy="no-referrer" />}
            <div className="rm-cover-scrim" />
          </div>
          <div className="rm-home-card-top"><span className="rm-live-chip"><span className="rm-eq"><i/><i/><i/></span>LIVE</span></div>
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
        (Array.isArray(b.members) ? b.members.length : 0) - (Array.isArray(a.members) ? a.members.length : 0),
      )
      .slice(0, 5);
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
        level: Number(room.hostLevel || 1),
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
                        <em className="rm-lv-tag">Lv.{Number(r.hostLevel || 1)}</em>
                      </div>
                      {r.description && <p className="rm-room-desc">{r.description}</p>}
                    </div>
                  </div>
                  <div className="rm-card-foot">
                    <div className="rm-members-block">
                      <div className="rm-member-dps">
                        {members.length > 0 ? (
                          <>
                            {members.slice(0, 6).map((m: any, idx: number) => (
                              <span className="rm-member-dp" key={m.uid || idx} title={m.name || 'Member'}>
                                {m.photoURL ? <img src={m.photoURL} alt={m.name || 'Member'} referrerPolicy="no-referrer" /> : getInitials(m.name)}
                              </span>
                            ))}
                            {members.length > 6 && <span className="rm-member-dp is-more">+{members.length - 6}</span>}
                          </>
                        ) : (
                          <span className="rm-member-dp" title={hostName}>
                            {r.hostPhoto ? <img src={r.hostPhoto} alt={hostName} referrerPolicy="no-referrer" /> : getInitials(hostName)}
                          </span>
                        )}
                      </div>
                      <span className="rm-seat-summary">{members.length}/{r.seats || 8} Seats</span>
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

      <section className="party-section more-parties-section">
        <div className="party-section-head">
          <h2>ACTIVE PARTY ROOMS</h2>
          <span>{filtered.length} active</span>
        </div>
        {filtered.length > 0 ? (
          <div className="rm-active-grid">
            {filtered.map((r: any) => {
              const members = Array.isArray(r.members) ? r.members : [];
              const hostName = r.hostName || 'Pardais Host';
              return (
                <button className="rm-grid-card" key={r.id} onClick={() => join(r)}>
                  <div className="rm-grid-cover">
                    {r.coverUrl && <img src={r.coverUrl} alt="" referrerPolicy="no-referrer" />}
                    <div className="rm-grid-top-badges">
                      <span className="rm-live-chip"><span className="rm-eq"><i/><i/><i/></span>LIVE</span>
                      <span className="rm-grid-seats-pill">{members.length}/{r.seats || 8}</span>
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
                      <div className="rm-member-dps">
                        {members.slice(0, 4).map((m: any, idx: number) => (
                          <span className="rm-member-dp" key={m.uid || idx} title={m.name || 'Member'}>
                            {m.photoURL ? <img src={m.photoURL} alt={m.name || 'Member'} referrerPolicy="no-referrer" /> : getInitials(m.name)}
                          </span>
                        ))}
                        {members.length > 4 && <span className="rm-member-dp is-more">+{members.length - 4}</span>}
                      </div>
                      <span className="rm-grid-region">{r.region === 'Global' ? '🌐 Global' : '🇵🇰 PK'}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="rm-empty-box">
            <b>No rooms found</b>
            <small>Try switching filters or create a new party room.</small>
          </div>
        )}
      </section>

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

            <section className="wallet-section" id="wallet-packages">
              <div className="wallet-section-title">
                <div><h2>Buy Coins</h2><p>Official PKR Coin packages</p></div>
                <span>100,000 Coins = Rs. 10,000</span>
              </div>
              <div className="wallet-package-grid">
                {WALLET_COIN_PACKAGES.map(p=>(
                  <button
                    key={p.coins}
                    className={'wallet-package '+(selectedPackage===p.coins+' Coins'?'selected':'')}
                    onClick={()=>setSelectedPackage(p.coins+' Coins')}
                  >
                    <span><Coins/></span>
                    <b>{p.coins}</b>
                    <small>Coins</small>
                    <strong>{p.price}</strong>
                  </button>
                ))}
              </div>
              <div className="wallet-payment-box">
                <h3>Choose payment method</h3>
                <div className="wallet-payment-methods">
                  {['Easypaisa','JazzCash','Bank Transfer'].map(m=>(
                    <button key={m} className={paymentMethod===m?'selected':''} onClick={()=>setPaymentMethod(m)}>
                      {m==='Bank Transfer'?<Building2/>:<Smartphone/>}{m}
                    </button>
                  ))}
                </div>
                <button
                  className="wallet-primary-action"
                  onClick={()=>{
                    setActive('Chat');
                    notify(`Selected ${selectedPackage} via ${paymentMethod}. Message an Official Coin Agency in Chat to complete recharge.`);
                  }}
                >
                  <CreditCard/> Order {selectedPackage} via {paymentMethod}
                </button>
                <small>Official rate: Rs. 1,000 = 10,000 Coins · Rs. 10,000 = 100,000 Coins.</small>
              </div>
            </section>

            <section className="wallet-section">
              <div className="wallet-section-title">
                <div><h2>Offline Coin Agencies</h2><p>Contact an official agency to buy Coins directly</p></div>
                <Building2/>
              </div>
              <input className="wallet-agency-search" value={agencySearch} onChange={e=>setAgencySearch(e.target.value)} placeholder="Search coin agencies..."/>
              <div className="wallet-agency-list">
                {WALLET_OFFLINE_AGENCIES.filter(a=>a.name.toLowerCase().includes(agencySearch.toLowerCase())).map(a=>(
                  <article key={a.code}>
                    <span>{a.initials}</span>
                    <div><b>{a.name}</b><small>{a.code} · Official Coin Seller</small></div>
                    <button onClick={()=>{setActive('Chat');notify('Opened Chat inbox — search for '+a.name);}}><MessageCircle/> Inbox</button>
                  </article>
                ))}
              </div>
            </section>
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
    const activeRows = levelTable.length >= 100 ? levelTable : LEVEL_COIN_ROWS;
    const maxRow = activeRows[activeRows.length - 1] || LEVEL_COIN_ROWS[99];
    const safeSelected = Math.max(1, Math.min(100, selectedLevel || 1));
    const nextRow = safeSelected < 100 ? activeRows[safeSelected] : null;
    const spent = Number(myLevelProgress?.totalQualifyingCoinsSpent || 0);
    return <div className="level-badge-overlay" onClick={()=>setLevelBadgesOpen(false)}>
      <section className="level-badge-modal" onClick={e=>e.stopPropagation()}>
        <header><div><span className="eyebrow">PARDAIS PARTY 100-LEVEL SYSTEM</span><h2><Medal/> Level Badges &amp; Coin Chart</h2><p>Official Economy: 100,000 Coins = PKR 10,000 · Only qualifying Live &amp; Party gift spending increases your level</p></div><button onClick={()=>setLevelBadgesOpen(false)} aria-label="Close level badges"><X/></button></header>
        <div className="level-economy-summary"><span><small>Official Rate</small><b>100,000 Coins = Rs. 10,000</b></span><span><small>Your Qualifying Spend</small><b>{spent.toLocaleString("en-PK")} Coins</b></span><span><small>Level 100 Target</small><b>Rs. {Number(maxRow.pkrValue || Math.round(maxRow.totalCoins / 10)).toLocaleString("en-PK")}</b></span></div>
        <h3 className="level-gallery-subtitle">All 100 Individual Level Badges</h3>
        <div className="level-badge-grid">{Array.from({length:100},(_,idx)=>{const level=idx+1; return <button type="button" className={"level-badge-card "+getLevelTier(level).tone+(safeSelected===level?" selected-level-badge":"")} key={level} onClick={()=>setSelectedLevel(level)}><LevelBadge level={level}/><strong>{getLevelTier(level).tier}</strong><small>{getLevelTier(level).label}</small><em>Level {level}</em></button>;})}</div>
        <div className="selected-level-detail"><div className="selected-level-art"><LevelBadge level={safeSelected} large/></div><div className="selected-level-copy"><span className="eyebrow">SELECTED LEVEL BADGE</span><h3>Level {safeSelected} · {getLevelTier(safeSelected).tier}</h3>{nextRow?<><p>Next level: Level {safeSelected+1}</p><strong>{Number(nextRow.stepCoins ?? nextRow.coins ?? 0).toLocaleString("en-PK")} Coins step</strong><small>Cumulative: {Number(nextRow.totalCoins || 0).toLocaleString("en-PK")} Coins · Rs. {Number(nextRow.pkrValue ?? Math.round((nextRow.totalCoins || 0) / 10)).toLocaleString("en-PK")}</small></>:<><p>Maximum level reached</p><strong>Level 100 Mythic badge unlocked</strong></>}</div></div>
        <h3 className="level-gallery-subtitle">Complete 100-Level &amp; Coin Chart</h3>
        <div className="level-coin-table"><div className="level-coin-row level-coin-head"><b>Badge / Level</b><b>Step Coins</b><b>Cumulative</b><b>PKR Value</b></div>{activeRows.map((row:any)=><button type="button" className={"level-coin-row "+(row.level===safeSelected?"selected-coin-level":"")} key={row.level} onClick={()=>setSelectedLevel(row.level)}><span className="level-table-badge"><LevelBadge level={row.level}/><b>{row.level}</b></span><span>{Number(row.stepCoins ?? row.coins ?? 0).toLocaleString("en-PK")}</span><span>{Number(row.totalCoins || 0).toLocaleString("en-PK")}</span><strong>Rs. {Number(row.pkrValue ?? Math.round((row.totalCoins || 0) / 10)).toLocaleString("en-PK")}</strong></button>)}</div>
        <p className="level-badge-note">Official rate: 100,000 Coins = PKR 10,000. Only qualifying Coins spent on Live Stream gifts and Party Room gifts advance your level. Admin credits, free wallet bonuses, and daily check-in coins do not change level progress.</p>
      </section>
    </div>;
  };

  const renderProfileScreen = () => (
    <div className="profile-page">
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
          <button className="profile-round-action" onClick={() => setNotificationOpen(true)} aria-label="Notifications"><Bell /></button>
          <button className="profile-round-action" onClick={() => {setSettingsSection('About App');setSettingsOpen(true);}} aria-label="Settings"><Settings /></button>
        </div>
        <div className="profile-identity">
          <div className="profile-avatar-wrap">
            <div className="profile-avatar-large">{profilePhoto ? <img className="profile-avatar-img" src={resolveMediaUrl(profilePhoto)} alt={profileName || 'Profile'} /> : 'P'}</div>
            <span className="profile-active-vip-frame"><VipFrameArt tone={(VIP_FRAMES.find(f=>f.id===selectedVipFrame)||VIP_FRAMES[0]).tone}/></span>
            <span className="avatar-level-frame"><Crown /></span>
            <span className="avatar-vip-tag">{myVipLabel}</span>
          </div>
          <div className="profile-main-actions">
            <button className="profile-edit-btn" onClick={() => setEditProfileOpen(true)}><Pencil /> Edit Profile</button>
            <button className="profile-share-btn" onClick={() => setShareProfileOpen(true)}><Share2 /> Share</button>
          </div>
        </div>
        <div className="profile-name-block">
          <div className="profile-name-line"><h1>{profileName}</h1>{isVerifiedTag ? <VerifiedBadge verified size="md" showLabel/> : <button type="button" className="pp-verify-now-chip" onClick={()=>{setSettingsSection('KYC Verification');setSettingsOpen(true);}}><ShieldCheck size={12}/> {kycStatus==='pending'?'KYC Pending':'Verify KYC'}</button>}<button className="profile-featured-level" onClick={()=>{setSelectedLevel(myLevel);setLevelBadgesOpen(true);}} aria-label={`Open Level ${myLevel} badge and coin chart`}><LevelBadge level={myLevel}/><span><b>Level {myLevel}</b><small>{getLevelTier(myLevel).tier} Badge</small></span></button></div>
          <div className="profile-id-line">Permanent ID: {myPublicId || (firebaseUser?.uid ? `PP${firebaseUser.uid.slice(0, 8).toUpperCase()}` : '—')} <button onClick={() => {const idVal = myPublicId || (firebaseUser?.uid ? `PP${firebaseUser.uid.slice(0, 8).toUpperCase()}` : ''); if (!idVal) return; navigator.clipboard?.writeText(idVal).then(()=>notify('Permanent ID copied: '+idVal)).catch(()=>notify('ID: '+idVal));}}><Copy /></button></div>
          <p className="profile-bio">{profileBio}</p>
          <div className="profile-details-line"><span><MapPin /> Lahore, Pakistan</span><span className="vip-chip"><Crown /> {myVipLabel}</span><span className="member-chip">Level {myLevel}</span></div>
          <button className="couple-link-card" onClick={() => setCoupleOpen(true)}><span className="couple-hearts"><Heart /><Heart /></span><span><b>Couple space</b><small>{couplePartner?'Coupled with '+couplePartner.name:'Find a mutual friend and send a request'}</small></span><ChevronRight /></button>
        </div>
        <div className="profile-stats">
          <div><b>128</b><span>Following</span></div>
          <div><b>2.8K</b><span>Followers</span></div>
          <div><b>18.6K</b><span>Likes</span></div>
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
        <button onClick={() => setAchievementVaultOpen(true)}><span className="quick-icon achievement"><Trophy /></span><b>Top Achievements</b><small>Badges, frames & entries</small></button>
        <button onClick={() => setActive('Wallet')}><span className="quick-icon wallet"><Wallet /></span><b>My Wallet</b><small>Coins & diamonds</small></button>
        <button onClick={() => setAgencyCenterOpen(true)}><span className="quick-icon agency"><Building2 /></span><b>Agency Center</b><small>Coin seller & host agency</small></button>
        <button onClick={() => {setGlobalRankType('Top Gifters');setGlobalRankingOpen(true);}}><span className="quick-icon ranking"><Medal /></span><b>Ranking</b><small>Global Top 100</small></button>
      </section>

      <section className="profile-progress-panel">
        <div className="profile-section-heading"><div><span className="eyebrow">YOUR JOURNEY</span><h2>Levels & VIP</h2></div><button onClick={() => setLevelBadgesOpen(true)}>View all <ChevronRight /></button></div>
        <div className="level-vip-row">
          <button className="level-profile-preview" onClick={()=>{setSelectedLevel(myLevel);setLevelBadgesOpen(true);}}>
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
          <div className="level-copy"><b>{myVipLabel}</b><small>VIP frame active · Royal glow</small></div>
          <span className="vip-current">ACTIVE</span>
        </div>
        <div className="badge-collection">
          <span className="mini-badge bronze"><Medal /></span><span className="mini-badge silver"><ShieldCheck /></span><span className="mini-badge gold"><Crown /></span><span className="mini-badge ruby"><Flame /></span><span className="mini-badge more-badges">+12</span>
        </div>
        <button className="badge-list-link" onClick={() => setLevelBadgesOpen(true)}>Explore level badge collection <ChevronRight /></button>
        <div className="vip-collection-entry"><div><span className="eyebrow">PROFILE FRAME COLLECTION</span><b>VIP & Super VIP Frames</b><small>16 VIP frames · 8 extraordinary Super VIP frames</small></div><button onClick={()=>setVipGalleryOpen(true)}>Explore Frames <ChevronRight/></button></div>
      </section>

      <section className="profile-videos-section">
        <div className="profile-section-heading"><div><span className="eyebrow">YOUR CONTENT</span><h2>Videos</h2></div><button onClick={() => setActive('Reels')}>Video feed <ChevronRight /></button></div>
        <div className="profile-video-tabs">
          {(['Public','Private','Liked','Saved'] as const).map((tab) => (
            <button key={tab} className={profileVideoTab === tab ? 'video-tab active' : 'video-tab'} onClick={() => setProfileVideoTab(tab)}>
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
                    <button type="button" className="profile-reel-tile" key={reel.id} onClick={() => setActive('Reels')}>
                      <video src={reel.videoUrl} muted playsInline preload="metadata"/>
                      <span className="profile-reel-tile-play"><PlaySquare/></span>
                      <small>{reel.caption || 'Pardais Party Reel'}</small>
                    </button>
                  ))}
                </div>
              ) : <div className="video-empty-card"><Video/><b>{profileVideoTab === 'Public' ? 'No public videos uploaded' : 'No private videos yet'}</b><small>{profileVideoTab === 'Public' ? 'Your published public Reels will appear here' : 'Only you can see videos in this section'}</small><button onClick={() => setActive('Reels')}><Plus/> Upload video</button></div>
            ) : profileVideoTab === 'Liked' ? (
              <div className="video-empty-card"><Heart /><b>No liked videos yet</b><small>Videos you like will be collected here</small></div>
            ) : (
              <div className="video-empty-card"><Bookmark /><b>No saved videos</b><small>Keep your favorite videos close</small></div>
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
      case 'Reels': return <ReelsScreen notify={notify} onBack={() => setActive('Home')} onOpenGlobalSearch={() => setSearchOpen(true)} onVisitProfile={(p:any)=>{setSelectedPublicUser({id:p.id||p.uid,uid:p.uid||p.id,username:p.username||'',name:p.name||'Pardais Member',dp:p.dp||'P',level:p.level||1,vip:p.vipLabel||''});}} />;
      case 'Chat': return <ChatScreenComponent notify={notify} onVisitProfile={(u)=>setSelectedPublicUser(u)} initialTarget={chatInitialTarget} onClearInitialTarget={()=>setChatInitialTarget(null)} />;
      case 'Profile': return renderProfileScreen();
      default: return renderHomeScreen();
    }
  };

  const profileShareUrl = getProfileShareUrl(profileUsername);

  return (
    <div className={'app-shell '+(lightTheme?'theme-light':'')+(active === 'Reels' ? ' reels-mode' : '')}>
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      {shareProfileOpen && <div className="profile-modal-backdrop" onClick={()=>setShareProfileOpen(false)}><section className="profile-editor-modal profile-share-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">PARDAIS PARTY</span><h2><Share2/> Share Profile</h2></div><button onClick={()=>setShareProfileOpen(false)}><X/></button></header><div className="share-profile-preview"><span>{profilePhoto?<img src={profilePhoto} alt="Profile"/>:'P'}</span><div><b>{profileName}</b><small>@{profileUsername} · Pardais Party</small></div></div><div className="share-link-copy"><span>{profileShareUrl}</span><button onClick={()=>{navigator.clipboard?.writeText(profileShareUrl).then(()=>notify('Profile link copied')).catch(()=>notify('Copy not available in this browser'));}}><Copy/></button></div><button className="share-external-action" onClick={async()=>{const data={title:profileName+' on Pardais Party',text:'Connect with '+profileName+' on Pardais Party',url:profileShareUrl};try{if(navigator.share)await navigator.share(data);else{await navigator.clipboard.writeText(profileShareUrl);notify('Profile link copied — paste it into WhatsApp or any app');}}catch(e){if((e as Error).name!=='AbortError')notify('Sharing is not supported here. Copy the profile link instead.');}}}><Share2/> Share to WhatsApp, Email or any app</button><h3>Send inside Pardais Inbox</h3><div className="share-inbox-list">{[{name:'Ayesha Khan',dp:'AK'},{name:'Sana Malik',dp:'SM'},{name:'Rayan Ahmed',dp:'RA'},{name:'Hira Noor',dp:'HN'}].map(friend=><article key={friend.name}><span>{friend.dp}</span><b>{friend.name}</b><button onClick={()=>{notify('Profile share sent to '+friend.name+' in preview. Real inbox delivery needs backend integration.');setShareProfileOpen(false);}}><Send/> Send</button></article>)}</div><small className="couple-preview-note">Universal profile links and app-open routing require Android App Links / iOS Universal Links and server-side profile resolution.</small></section></div>}
      {globalRankingOpen && <div className="profile-modal-backdrop" onClick={()=>setGlobalRankingOpen(false)}><section className="profile-editor-modal global-ranking-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">PARDAIS PARTY · WORLDWIDE</span><h2><Trophy/> Global Ranking</h2></div><button onClick={()=>setGlobalRankingOpen(false)}><X/></button></header><div className="global-ranking-brand"><span className="rank-brand-mark"><PardaisPMark/></span><span>THE PARDAIS PARTY LEADERBOARD</span></div><div className="global-rank-type-tabs">{['Top Gifters','Top Hosts'].map(t=><button key={t} className={globalRankType===t?'active':''} onClick={()=>setGlobalRankType(t)}>{t==='Top Gifters'?<Gift/>:<Crown/>}{t}</button>)}</div><div className="global-rank-period-tabs">{['Daily','Weekly','Monthly','All-time'].map(p=><button key={p} className={globalRankPeriod===p?'active':''} onClick={()=>setGlobalRankPeriod(p)}>{p}</button>)}</div><p className="global-ranking-caption">{globalRankType==='Top Gifters'?'Ranked by total Coins spent on gifts':'Ranked by total Diamonds earned from gifts'} · {globalRankPeriod}</p>{globalLeadersLoading ? <div className="rm-empty-box"><b>Loading global leaderboard…</b></div> : globalLeaders.length > 0 ? (<><div className="rm-podium">{[globalLeaders[1], globalLeaders[0], globalLeaders[2]].filter(Boolean).map((u:any)=>{const slotClass = u.rank === 1 ? 'slot-1' : u.rank === 2 ? 'slot-2' : 'slot-3'; const medal = u.rank === 1 ? '👑 #1' : u.rank === 2 ? '🥈 #2' : '🥉 #3'; return <button type="button" key={u.uid} className={`rm-podium-slot ${slotClass}`} onClick={()=>{setGlobalRankingOpen(false); if(u.liveRoom){setActivePartyId(u.liveRoom.roomId);setActivePartyTitle(u.liveRoom.title);setActivePartyLayout(u.liveRoom.seats||8);setActivePartyIsHost(Boolean(auth.currentUser?.uid && u.uid === auth.currentUser.uid));setActivePartyCover('');setActivePartyHost({uid:u.uid,name:u.name,photoURL:u.photoURL||'',level:Number(u.level||1),vipLabel:u.vipLabel||''});setLiveExperience('party');}else{setSelectedPublicUser({id:u.id,uid:u.uid,username:u.username,name:u.name,dp:u.photoURL||u.avatar,level:u.level,vip:u.vipLabel});}}}><span className="rm-podium-crown">{medal}</span><div className="rm-podium-dp"><span>{u.photoURL ? <img src={u.photoURL} alt={u.name} referrerPolicy="no-referrer"/> : u.avatar}</span></div><strong>{u.name}</strong><small>{Number(u.score||0).toLocaleString()} {u.unit}</small></button>;})}</div><div className="rm-leader-rows">{globalLeaders.slice(3).map((u:any)=><button type="button" className="rm-leader-row" key={u.uid} onClick={()=>{setGlobalRankingOpen(false); if(u.liveRoom){setActivePartyId(u.liveRoom.roomId);setActivePartyTitle(u.liveRoom.title);setActivePartyLayout(u.liveRoom.seats||8);setActivePartyIsHost(Boolean(auth.currentUser?.uid && u.uid === auth.currentUser.uid));setActivePartyCover('');setActivePartyHost({uid:u.uid,name:u.name,photoURL:u.photoURL||'',level:Number(u.level||1),vipLabel:u.vipLabel||''});setLiveExperience('party');}else{setSelectedPublicUser({id:u.id,uid:u.uid,username:u.username,name:u.name,dp:u.photoURL||u.avatar,level:u.level,vip:u.vipLabel});}}}><b className="rm-leader-num">#{u.rank}</b><span className="rm-leader-dp">{u.photoURL ? <img src={u.photoURL} alt={u.name} referrerPolicy="no-referrer"/> : u.avatar}</span><span className="rm-leader-meta"><b>{u.name}{u.liveRoom && <em className="rm-live-mini-pill">LIVE</em>}</b><small>Lv.{u.level} · {u.vipLabel} · ID {u.id}</small></span><strong className="rm-leader-score">🎁 {Number(u.score||0).toLocaleString()}</strong></button>)}</div></>) : <div className="rm-empty-box"><b>No rankings yet</b><small>Gift activity in live rooms updates this leaderboard automatically.</small></div>}</section></div>}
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
      {notificationOpen && <div className="profile-modal-backdrop" onClick={()=>setNotificationOpen(false)}><section className="profile-editor-modal notifications-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">ACTIVITY CENTRE</span><h2><Bell/> Notifications</h2></div><button onClick={()=>setNotificationOpen(false)}><X/></button></header><div className="notification-toolbar"><span>{notifications.filter(n=>!n.read).length} unread</span><button onClick={markAllRead}><CheckCheck/> Mark all read</button></div><div className="notification-list">{notifications.map(n=><article key={n.id} className={n.read?'read':''} onClick={()=>setNotifications(v=>v.map(x=>x.id===n.id?{...x,read:true}:x))}><span className="notification-kind">{n.type==='Official'?<ShieldCheck/>:n.type==='Coin Load'?<Coins/>:n.type==='Gift Received'?<Gift/>:n.type==='Video Like'?<Heart/>:n.type==='Video Comment'?<MessageCircle/>:n.type==='Live On'?<Radio/>:<UserRound/>}</span><div><b>{n.title}</b><p>{n.body}</p><small>{new Date(n.createdAt).toLocaleString()} · Expires after 24 hours</small></div>{!n.read&&<i/>}</article>)}{!notifications.length&&<div className="video-empty-card"><Bell/><b>No notifications</b><small>New activity will appear here.</small></div>}</div><small className="couple-preview-note">Notifications expire automatically after 24 hours.</small></section></div>}
      {settingsOpen && <div className="profile-modal-backdrop" onClick={()=>setSettingsOpen(false)}><section className="profile-editor-modal settings-center-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">PARDAIS PARTY</span><h2><Settings/> Settings & Support</h2></div><button onClick={()=>setSettingsOpen(false)}><X/></button></header><div className="settings-layout"><div className="settings-brand-header"><PardaisPMark/><div><b>Pardais Party</b><small>{publicAboutApp?.tagline || 'LIVE · CONNECT · CELEBRATE'}</small></div></div>{isSuperAdmin && <button type="button" className="pp-settings-sa-btn" onClick={()=>{setSettingsOpen(false);setSuperAdminOpen(true);}}><Crown size={15}/> Open Super Admin Console <ChevronRight size={15}/></button>}{publicAppSettings?.whatsappChannelEnabled && typeof publicAppSettings?.whatsappChannelUrl === 'string' && /^https:\/\//i.test(publicAppSettings.whatsappChannelUrl) && <a href={publicAppSettings.whatsappChannelUrl} target="_blank" rel="noopener noreferrer" className="pp-whatsapp-channel-btn"><MessageCircle size={16}/><span><b>Official WhatsApp Channel</b><small>Join official announcements &amp; updates</small></span><ExternalLink size={15}/></a>}<nav>{['About App','Official WhatsApp Channel','KYC Verification','Account Information','Moderator Management','Blocked Users','Multiple Accounts','Wallet','Appearance','Support','Legal & Safety','Log out','Delete Account'].map(s=><button key={s} className={settingsSection===s?'active':''} onClick={()=>setSettingsSection(s)}>{s}</button>)}</nav><div className="settings-content">{settingsSection==='About App'&&<div className="settings-about-copy"><p>{publicAboutApp?.description || 'Welcome to Pardais Party — connect with friends, enjoy live voice party rooms, share reels, send animated gifts, and celebrate together.'}</p>{publicAboutApp?.supportEmail && <small style={{display:'block',opacity:0.75,marginBottom:8}}>Support: {publicAboutApp.supportEmail}{publicAboutApp.supportWhatsapp ? ` · WhatsApp: ${publicAboutApp.supportWhatsapp}` : ''}</small>}<PWAInstallButton onInstalledNotice={notify}/></div>}{settingsSection==='Official WhatsApp Channel'&&<div className="settings-support-list"><p>Join the official Pardais Party WhatsApp Channel for live events, giveaway alerts, coin offers, and community updates.</p>{publicAppSettings?.whatsappChannelEnabled && typeof publicAppSettings?.whatsappChannelUrl === 'string' && /^https:\/\//i.test(publicAppSettings.whatsappChannelUrl) ? <a href={publicAppSettings.whatsappChannelUrl} target="_blank" rel="noopener noreferrer" className="pp-whatsapp-channel-btn"><MessageCircle size={16}/><span><b>Open Official WhatsApp Channel</b><small>{publicAppSettings.whatsappChannelUrl}</small></span><ExternalLink size={15}/></a> : <p className="settings-security-note">Official WhatsApp Channel link has not been enabled yet by the Pardais Party Admin team.</p>}</div>}{settingsSection==='KYC Verification'&&<KycVerificationPanel notify={notify} onStatusChange={(st, v)=>{setKycStatus(st);setIsVerifiedTag(v);}}/>}{settingsSection==='Moderator Management'&&<HostModerationManager mode="moderators" notify={notify}/>}{settingsSection==='Blocked Users'&&<HostModerationManager mode="blocks" notify={notify}/>}{settingsSection==='Account Information'&&<div className="settings-info-list">{[['Permanent User ID',myPublicId || 'Generating…'],['Display Name',profileName],['Username','@'+profileUsername],['Email',profileEmail],['Level',`Level ${myLevel} (${Number(myLevelProgress?.totalQualifyingCoinsSpent || 0).toLocaleString()} gift coins spent)`],['KYC Status',isVerifiedTag?'Verified ✓':kycStatus==='pending'?'Pending Admin Review (24h)':'Not verified'],['Date of Birth',profileDob||'Not added'],['Bio',profileBio],['Account Status',firebaseUser?'Active':'Signed out']].map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}<button onClick={()=>{setSettingsOpen(false);setEditProfileOpen(true);}}><Pencil/> Edit Account Information</button><button onClick={()=>setSettingsSection('KYC Verification')}><ShieldCheck/> Open KYC Verification</button></div>}{settingsSection==='Multiple Accounts'&&<div className="settings-multi-accounts-panel"><div className="settings-multi-accounts-heading"><span><Users/></span><div><b>Multiple Google Accounts</b><small>Up to 5 accounts on this device</small></div></div><div className="settings-current-account"><small>Currently signed in</small><b>{firebaseUser?.email||'Not signed in'}</b></div><div className="settings-saved-account-list">{savedGoogleAccounts.map(email=><article key={email} className={firebaseUser?.email===email?'current':''}><span className="settings-account-avatar"><UserRound/></span><div><b>{email}</b><small>{firebaseUser?.email===email?'Active account':'Saved account · Google sign-in required'}</small></div>{firebaseUser?.email===email?<em>ACTIVE</em>:<button disabled={accountSwitchBusy} onClick={async()=>{setAccountSwitchBusy(true);try{await signOut(auth);await signInWithGoogle();}catch(e){notify(e instanceof Error?e.message:'Could not open Google account picker.');}finally{setAccountSwitchBusy(false);}}}>Switch</button>}</article>)}{!savedGoogleAccounts.length&&<p className="settings-security-note">No saved accounts yet. Add another Google account below.</p>}</div><button className="settings-add-account-btn" disabled={accountSwitchBusy||savedGoogleAccounts.length>=5} onClick={async()=>{setAccountSwitchBusy(true);try{await signInWithGoogle();}catch(e){notify(e instanceof Error?e.message:'Could not open Google sign-in.');}finally{setAccountSwitchBusy(false);}}}><UserPlus/>{accountSwitchBusy?'Opening Google…':'Add Account'}</button><small className="settings-multi-account-note">Google securely verifies every account. Passwords and refresh tokens are never stored by this feature.</small></div>}{settingsSection==='Log out'&&<div className="settings-logout-panel"><span><ExternalLink/></span><h3>Log out of this account?</h3><p>{firebaseUser?.email||'Current account'} will be signed out. Your saved account list remains on this device.</p><button className="settings-security-action" onClick={async()=>{try{await signOut(auth);setSettingsOpen(false);setEntryStage('welcome');notify('You have been logged out.');}catch(e){notify(e instanceof Error?e.message:'Could not log out.');}}}><ExternalLink/> Log out now</button></div>}{settingsSection==='Delete Account'&&<div className="settings-delete-entry"><span><Ban/></span><h3>Delete current account</h3><p>This requests a 30-day hold for the currently signed-in account only.</p><button className="settings-security-action danger" onClick={()=>{setDeleteAccountConfirm('');setDeleteAccountOpen(true);}}><Ban/> Continue to Delete Account</button></div>}{settingsSection==='Wallet'&&<div className="settings-wallet-preview"><article><Coins/><span><small>Gifting Wallet</small><b>{sharedCoinBalance.toLocaleString()} Coins</b></span></article><article><Diamond/><span><small>Earning Wallet</small><b>{sharedDiamondBalance.toLocaleString()} Diamonds</b></span></article><button onClick={()=>{setSettingsOpen(false);setActive('Wallet');}}>Open Full Wallet <ChevronRight/></button></div>}{settingsSection==='Appearance'&&<div className="settings-appearance"><h3>App Theme</h3><p>Choose how Pardais Party looks on this device (saved automatically).</p><div><button className={!lightTheme?'selected':''} onClick={()=>setLightTheme(false)}><Moon/> Dark Mode</button><button className={lightTheme?'selected':''} onClick={()=>setLightTheme(true)}><Sun/> Light Mode</button></div></div>}{settingsSection==='Support'&&<div className="settings-support-list"><p>Contact the Pardais Party team or open in-app help.</p><button onClick={()=>{setSettingsOpen(false);setActive('Chat');notify('Opened Pardais Party Inbox');}}><MessageCircle/> In-App Support Inbox</button><button onClick={()=>setSettingsSection('KYC Verification')}><ShieldCheck/> KYC & Payout Verification Help</button>{publicAppSettings?.whatsappChannelEnabled && typeof publicAppSettings?.whatsappChannelUrl === 'string' && /^https:\/\//i.test(publicAppSettings.whatsappChannelUrl) && <a href={publicAppSettings.whatsappChannelUrl} target="_blank" rel="noopener noreferrer" className="pp-whatsapp-channel-btn"><MessageCircle size={16}/><span><b>Official WhatsApp Channel</b><small>Open official channel</small></span><ExternalLink size={15}/></a>}</div>}{settingsSection==='Legal & Safety'&&<div className="settings-legal-list"><button onClick={()=>setSettingsSection('KYC Verification')}>KYC & Payout Policy <ChevronRight/></button><button onClick={()=>setSettingsSection('Blocked Users')}>Blocked & Restricted Users <ChevronRight/></button><button onClick={()=>setSettingsSection('Moderator Management')}>Host Moderator Management <ChevronRight/></button></div>}</div><div className="settings-version-footer">App version {publicAboutApp?.version || '1.5.0'} · Mobile PWA{publicAboutApp?.copyright ? ` · ${publicAboutApp.copyright}` : ''}</div></div></section></div>}
      {deleteAccountOpen && <div className="profile-modal-backdrop" onClick={()=>setDeleteAccountOpen(false)}><section className="profile-editor-modal settings-delete-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">ACCOUNT SECURITY</span><h2><Ban/> Delete account</h2></div><button onClick={()=>setDeleteAccountOpen(false)}><X/></button></header><p>Your account will be put on hold for 30 days. It will not be permanently deleted immediately.</p><ul><li>You can recover it within 30 days by signing in again with the same Google account.</li><li>After verification, the hold can be cancelled.</li><li>After 30 days, the account becomes eligible for permanent deletion.</li></ul><label>Type DELETE to confirm<input value={deleteAccountConfirm} onChange={e=>setDeleteAccountConfirm(e.target.value)} placeholder="DELETE"/></label><button className="profile-save-btn danger" disabled={deleteAccountConfirm!=='DELETE'||deleteAccountBusy||!firebaseUser} onClick={async()=>{setDeleteAccountBusy(true);try{const token=await firebaseUser!.getIdToken();await api.post('/api/account/request-deletion',{firebaseToken:token});await signOut(auth);setDeleteAccountOpen(false);setSettingsOpen(false);setEntryStage('welcome');notify('Account placed on a 30-day hold. Sign in again within 30 days to recover.');}catch(e){notify(e instanceof Error?e.message:'Could not request account deletion.');}finally{setDeleteAccountBusy(false);}}}>{deleteAccountBusy?'Processing…':'Confirm 30-day hold'}</button></section></div>}
      {achievementVaultOpen && <AchievementVault onClose={()=>setAchievementVaultOpen(false)} notify={notify}/>}
      {agencyCenterOpen && <AgencyCenter onClose={()=>setAgencyCenterOpen(false)}/>}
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
              {dynamicAgencies.filter(item => {
                const q = homeAgencyQuery.trim().toLowerCase();
                return !q || String(item.name || '').toLowerCase().includes(q) || String(item.id || '').toLowerCase().includes(q);
              }).map(item => (
                <article key={item.id} className="official-agency-card pp-agency-sheet-card">
                  <div className="agency-card-top">
                    <div className="agency-logo">{item.initials}<span>✓</span></div>
                    <div className="agency-card-name">
                      <h3>{item.name}</h3>
                      <div className="agency-tags">
                        <b><ShieldCheck /> Official Coin Seller Agency</b>
                        <small>⌗ {item.id}</small>
                      </div>
                    </div>
                    <span className="agency-active"><i />{item.status}</span>
                  </div>
                  <div className="agency-stock">
                    <span><Coins /></span>
                    <div>
                      <b>Get coins from official agency direct</b>
                      <small>Managed by Pardais Party App · Available Stock verified</small>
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
                      onClick={() => notify(item.whatsapp ? `WhatsApp: ${item.whatsapp} (${item.name})` : 'WhatsApp contact for ' + item.name + ' (' + item.id + ')')}
                    >
                      <MessageCircle /> CONTACT ON WHATSAPP
                    </button>
                  </div>
                </article>
              ))}
              {dynamicAgencies.filter(item => {
                const q = homeAgencyQuery.trim().toLowerCase();
                return !q || String(item.name || '').toLowerCase().includes(q) || String(item.id || '').toLowerCase().includes(q);
              }).length === 0 && (
                <div className="pp-agencies-empty">No official agencies match “{homeAgencyQuery}”.</div>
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
        <label>Description<textarea value={profileBio} maxLength={160} onChange={e=>setProfileBio(e.target.value)} placeholder="Tell people about yourself"/></label>
        <div className="profile-password-box"><b><Lock/> Change password</b>{!otpStage?<><small>Request an OTP to your registered email before setting a new password</small><button type="button" onClick={()=>{setOtpStage(true);notify('OTP delivery requires connected email authentication');}}>Request OTP</button></>:<><input value={otpCode} onChange={e=>setOtpCode(e.target.value)} placeholder="Enter email OTP"/><input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="New password"/><button type="button" onClick={()=>notify('Password update requires server-side OTP verification')}>Verify OTP & update password</button></>}</div>
        <button className="profile-save-btn" type="submit">Save profile changes</button>
      </form></section></div>}
      {coupleOpen && <div className="profile-modal-backdrop" onClick={()=>setCoupleOpen(false)}><section className="profile-editor-modal couple-modal" onClick={e=>e.stopPropagation()}><header><div><span className="eyebrow">TOGETHER ON PARDAIS</span><h2>Couple Space</h2></div><button onClick={()=>setCoupleOpen(false)}><X/></button></header>
        <div className="couple-pair-preview"><div className="couple-person"><span>{profilePhoto?<img src={resolveMediaUrl(profilePhoto)} alt="Your profile"/>:'P'}</span><b>{profileName}</b></div><div className="couple-center-heart">💞<small>{couplePartner?'COUPLED':'YOUR COUPLE'}</small></div><div className="couple-person"><span>{couplePartner?couplePartner.dp:'+'}</span><b>{couplePartner?couplePartner.name:'Add partner'}</b></div></div>
        {couplePartner?<button className="profile-save-btn" onClick={()=>{setCouplePartner(null);notify('Couple link removed in preview');}}>Unlink couple</button>:<><label className="couple-search"><Search/><input value={friendSearch} onChange={e=>setFriendSearch(e.target.value)} placeholder="Search mutual friends"/></label><div className="couple-friend-list">{[{name:'Ayesha Khan',dp:'AK'},{name:'Sana Malik',dp:'SM'},{name:'Hira Noor',dp:'HN'},{name:'Zoya Ali',dp:'ZA'}].filter(f=>f.name.toLowerCase().includes(friendSearch.toLowerCase())).map(friend=><article key={friend.name}><span>{friend.dp}</span><div><b>{friend.name}</b><small>Mutual friend · Following each other</small></div><button onClick={()=>setCoupleRequest(friend.name)}>{coupleRequest===friend.name?'Request sent':'Send request'}</button></article>)}</div><small className="couple-preview-note">Sample mutual friends · Real friend list, incoming requests and acceptance need backend connection</small></>}
      </section></div>}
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
            <div className="welcome-dots"><i className="active"/><i/><i/></div><p className="welcome-caption">Your party starts here</p>
            <button className="entry-primary" onClick={()=>setEntryStage('auth')}>GET STARTED <span>→</span></button>
          </div>}
          {entryStage === 'auth' && <div className="auth-screen">
            <div className="auth-logo-wrap"><img src="/resources/pardais-p-approved.png" alt="Pardais Party emblem" className="entry-logo" /></div>
            <h1>{authMode==='signup'?'Create Account':authMode==='forgot'?'Reset Password':'Welcome Back'}</h1>
            <p className="auth-subtitle">{authMode==='signup'?'Join the party and meet your community':authMode==='forgot'?'We’ll help you get back into your account':'Sign in or create your account'}</p>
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
            <button className="google-auth" onClick={handleGoogleLogin} disabled={authBusy}>{authBusy?<span>Connecting to Google…</span>:<><b>G</b> Continue with Google</>}</button>
            <div className="auth-divider"><span>OR CONTINUE WITH EMAIL</span></div>
            <form className="auth-form" onSubmit={submitAuthPreview}>
              {authMode==='signup' && <label className="auth-input"><span>♙</span><input value={authName} onChange={e=>setAuthName(e.target.value)} placeholder="Full Name" autoComplete="name"/></label>}
              <label className="auth-input"><span>✉</span><input type="text" value={authEmail} onChange={e=>setAuthEmail(e.target.value)} placeholder="Email Address" autoComplete="email"/></label>
              {authMode!=='forgot' && <label className="auth-input"><span>♙</span><input type={showAuthPassword?'text':'password'} value={authPassword} onChange={e=>setAuthPassword(e.target.value)} placeholder="Password" autoComplete={authMode==='signup'?'new-password':'current-password'}/><button type="button" onClick={()=>setShowAuthPassword(v=>!v)} aria-label="Toggle password visibility">{showAuthPassword?'◉':'◎'}</button></label>}
              {authMode==='signup' && <label className="auth-input"><span>♙</span><input type={showAuthPassword?'text':'password'} value={authConfirm} onChange={e=>setAuthConfirm(e.target.value)} placeholder="Confirm Password" autoComplete="new-password"/></label>}
              {authMode!=='forgot' && <div className="auth-remember-row"><label><input type="checkbox" checked={rememberMe} onChange={e=>setRememberMe(e.target.checked)}/><span>Remember me</span></label><small>{rememberMe ? 'This device will remember your login' : 'Login details will not be saved'}</small></div>}
              {authMode==='login' && <button type="button" className="forgot-link" onClick={()=>{setAuthMode('forgot');setAuthError('');}}>Forgot Password?</button>}
              {authError && <p className="auth-error" role="alert">{authError}</p>}
              <button className="entry-primary auth-submit" type="submit">{authMode==='signup'?'CREATE ACCOUNT':authMode==='forgot'?'SEND RESET LINK':'LOG IN'}</button>
            </form>
            <button className="auth-switch" onClick={()=>{setAuthMode(authMode==='signup'?'login':'signup');setAuthError('');}}>{authMode==='signup'?'Already have an account? Log In':'New to Pardais Party? Create account'}</button>
            <div className="auth-consents">
              <label><input type="checkbox" checked={acceptTerms} onChange={e=>setAcceptTerms(e.target.checked)}/><span>I agree to the <button type="button" onClick={()=>notify('Terms & Conditions page will open when legal pages are connected')}>Terms & Conditions</button></span></label>
              <label><input type="checkbox" checked={acceptPrivacy} onChange={e=>setAcceptPrivacy(e.target.checked)}/><span>I agree to the <button type="button" onClick={()=>notify('Privacy Policy page will open when legal pages are connected')}>Privacy Policy</button></span></label>
            </div>
            <p className="auth-legal-note">By continuing, you agree to keep Pardais Party safe and respectful.</p>
          </div>}
        </section>
      ) : (
        <>
      {active !== 'Home' && active !== 'Reels' && renderHeader()}
      <main className="main-content">{renderActiveScreen()}</main>
      {!liveExperience && <nav className="bottom-nav">
        {tabs.map(({ label, icon: Icon }) => (
          <button
            key={label}
            className={active === label ? 'nav-item selected' : 'nav-item'}
            onClick={() => setActive(label)}
          >
            <Icon />
            <span>{label}</span>
          </button>
        ))}
      </nav>}
      {goLiveOpen && <div className="party-modal-backdrop" onClick={()=>setGoLiveOpen(false)}><section className="party-modal solo-live-modal" onClick={e=>e.stopPropagation()}><div className="party-modal-head"><div><span className="eyebrow">PARDAIS PARTY BROADCAST</span><h2><Video/> Start Solo Live</h2></div><button onClick={()=>setGoLiveOpen(false)}><X/></button></div><div className="solo-live-preview"><div className="solo-live-rings"><Video/></div><b>Your camera & microphone preview</b><small>Your profile name will appear automatically</small></div><div className="party-form-section"><label>What is your live about?</label><input autoFocus className="party-room-name-input" value={soloLiveTitle} onChange={e=>setSoloLiveTitle(e.target.value)} maxLength={55} placeholder="e.g. Music, Friendly Chat, Q&A..."/><small className="party-input-hint">{soloLiveTitle.length}/55 characters</small></div><div className="party-create-summary"><span>SOLO LIVE</span><span>Profile name automatic</span><span>Public broadcast</span></div><button className="party-submit-create" onClick={()=>{if(!soloLiveTitle.trim()){notify('Please enter a title for your live broadcast');return;}setGoLiveOpen(false);setLiveExperience('solo');}}><Radio/> Start Solo Live</button><p className="leader-demo-note">When you start, other users can find and watch your live in real time.</p></section></div>}
      {showCreateParty && <div className="party-modal-backdrop" onClick={()=>setShowCreateParty(false)}><section className="party-modal create-party-modal" onClick={e=>e.stopPropagation()}><div className="party-modal-head"><div><span className="eyebrow">START YOUR LOUNGE</span><h2><Radio/> Create Party</h2></div><button onClick={()=>setShowCreateParty(false)}><X/></button></div><div className="party-form-section"><label>1. Choose privacy & region</label><div className="privacy-choice"><button type="button" className={partyPrivacy==='Public'?'chosen':''} onClick={()=>setPartyPrivacy('Public')}><Users/><b>Public Party</b><small>Anyone can find and join</small></button><button type="button" className={partyPrivacy==='Private'?'chosen':''} onClick={()=>setPartyPrivacy('Private')}><Lock/><b>Private Party</b><small>Invite-only room</small></button></div><div className="privacy-choice" style={{marginTop:8}}><button type="button" className={partyRegion==='Pakistan'?'chosen':''} onClick={()=>setPartyRegion('Pakistan')}><b>🇵🇰 Pakistan</b><small>Pakistan party lounge</small></button><button type="button" className={partyRegion==='Global'?'chosen':''} onClick={()=>setPartyRegion('Global')}><b>🌐 Global</b><small>Worldwide discovery</small></button></div></div><div className="party-form-section"><label>2. Select room size</label><div className="room-style-grid">{['4 Seats','8 Seats','12 Seats','16 Seats'].map((s,i)=><button type="button" key={s} className={partyRoomStyle===s?'chosen':''} onClick={()=>setPartyRoomStyle(s)}><span>{['◫','▦','▩','▦'][i]}</span><b>{s} + Host</b><small>{['Compact lounge','Popular lounge','Large lounge','Mega lounge'][i]}</small></button>)}</div></div><div className="party-form-section"><label>3. Choose room cover</label><label className="party-cover-picker">{partyCover?<img src={partyCover} alt="Selected cover"/>:<span className="cover-placeholder"><Camera/><b>Select cover from gallery</b><small>Shows as animated cover on your room card</small></span>}<input type="file" accept="image/*" onChange={async e=>{const f=e.target.files?.[0];if(f){try{const compressed=await compressRoomCover(f);setPartyCover(compressed);}catch(err){notify(err instanceof Error?err.message:'Could not load cover photo');}}}}/></label></div><div className="party-form-section"><label htmlFor="party-room-name-root">4. Room name</label><input autoFocus id="party-room-name-root" className="party-room-name-input" maxLength={80} value={partyRoomName} onChange={e=>setPartyRoomName(e.target.value)} placeholder="Enter your party name..."/><small className="party-input-hint">{partyRoomName.length}/80 characters</small></div><div className="party-form-section"><label htmlFor="party-room-description-root">5. Room description</label><textarea id="party-room-description-root" className="party-room-description-input" rows={4} maxLength={500} value={partyRoomDescription} onChange={e=>setPartyRoomDescription(e.target.value)} placeholder="Describe your party, music, topic and what members can expect…"/><small className="party-input-hint">{partyRoomDescription.length}/500 characters</small></div><div className="party-create-summary"><span>{partyPrivacy} · {partyRegion}</span><span>{partyRoomStyle}</span><span>{partyCover?'Cover ready':'Host cover'}</span></div><button className="party-submit-create" disabled={partyRoomName.trim().length<3} onClick={async()=>{if(partyRoomName.trim().length<3){notify('Room name must be at least 3 characters');return;}try{const firebaseToken=await auth.currentUser?.getIdToken();if(!firebaseToken)throw new Error('Please sign in first');const r=await api.post('/api/party/room/create',{firebaseToken,title:partyRoomName.trim(),description:partyRoomDescription.trim(),privacy:partyPrivacy,region:partyRegion,coverUrl:partyCover,seats:Number(partyRoomStyle.split(' ')[0])||8});api.get('/api/party/rooms').then(res=>{const items=Array.isArray(res.data?.rooms)?res.data.rooms:[];setPartyRooms(items.filter((room:any)=>room.privacy!=='Private'));}).catch(()=>undefined);setActivePartyId(r.data.roomId);setActivePartyTitle(r.data.title);setActivePartyLayout(r.data.seats);setActivePartyIsHost(true);setActivePartyCover(String(r.data.coverUrl || partyCover || ''));setActivePartyHost({uid:auth.currentUser?.uid || '',name:profileName || auth.currentUser?.displayName || 'Host',photoURL:profilePhoto || auth.currentUser?.photoURL || '',level:1,vipLabel:''});setShowCreateParty(false);setLiveExperience('party');}catch(e){notify(e instanceof Error?e.message:'Could not create party room');}}}><Plus/> Create Room</button></section></div>}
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
      {liveExperience && <div className="live-experience-backdrop">{liveExperience==='solo' ? <LiveBroadcast title={soloLiveTitle || 'Pardais Party Live'} onClose={()=>setLiveExperience(null)} onVisitProfile={(u)=>setSelectedPublicUser(u)} onOpenChat={()=>{setLiveExperience(null);setActive('Chat');}} notify={notify}/> : liveExperience==='viewer' ? <LiveViewerConnected live={viewerHost} onClose={()=>setLiveExperience(null)} onVisitProfile={(u)=>setSelectedPublicUser(u)} onOpenChat={()=>{setLiveExperience(null);setActive('Chat');}} notify={notify}/> : <PartyRoomConnected roomId={activePartyId} roomTitle={activePartyTitle} layout={activePartyLayout} initialIsHost={activePartyIsHost} initialCoverUrl={activePartyCover} initialHost={activePartyHost} onClose={()=>setLiveExperience(null)} onOpenWallet={()=>{setLiveExperience(null);setActive('Wallet');}} onVisitProfile={(u)=>setSelectedPublicUser(u)} onOpenChat={()=>{setLiveExperience(null);setActive('Chat');}} notify={notify}/>}</div>}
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
                  await signOut(auth);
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

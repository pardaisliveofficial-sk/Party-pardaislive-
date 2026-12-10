import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Ban,
  Building2,
  Check,
  ChevronRight,
  Coins,
  Crown,
  Diamond,
  Film,
  Flame,
  Gift,
  Info,
  KeyRound,
  LayoutDashboard,
  Lock,
  Medal,
  Megaphone,
  Menu,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Snowflake,
  Sparkles,
  Swords,
  Trash2,
  TrendingUp,
  Trophy,
  Unlock,
  Users,
  Video,
  Volume2,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { auth } from '../firebase';
import { api } from '../lib/apiClient';
import { isSuperAdminEmail } from '../lib/superAdmin';
import GiftManagementStudio from './GiftManagementStudio';
import EntryEffectStudio, { type AdminEntryEffectRecord } from './EntryEffectStudio';
import FunnySoundStudio from './FunnySoundStudio';
import CoinPaymentsStudio from './CoinPaymentsStudio';
import AgencyCenterStudio from './AgencyCenterStudio';
import { PullToRefresh, dispatchPullRefreshEvent } from './PullToRefresh';
import type { FunnySoundRecord } from '../lib/funnySoundPlayer';
import { COUNTRY_OPTIONS, LANGUAGE_OPTIONS, countryCodeToFlag } from '../lib/localeCatalog';

type AdminTab =
  | 'dashboard'
  | 'finance'
  | 'coin_payments'
  | 'users'
  | 'live_party'
  | 'pk_battles'
  | 'reels'
  | 'stories_reports'
  | 'store'
  | 'agencies'
  | 'gifts'
  | 'entry_effects'
  | 'funny_sounds'
  | 'levels'
  | 'ads'
  | 'kyc_payouts'
  | 'settings'
  | 'apis'
  | 'about';

type Props = {
  onClose: () => void;
  onConfigUpdated?: () => void;
  notify: (msg: string) => void;
};

const TABS: { id: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'finance', label: 'Finance', icon: TrendingUp },
  { id: 'coin_payments', label: 'Coins & Billing', icon: Coins },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'levels', label: 'Levels', icon: Medal },
  { id: 'ads', label: 'Ads', icon: Megaphone },
  { id: 'live_party', label: 'Live & Party', icon: Radio },
  { id: 'pk_battles', label: 'PK Battles', icon: Swords },
  { id: 'reels', label: 'Reels', icon: Film },
  { id: 'stories_reports', label: 'Stories & Reports', icon: ShieldAlert },
  { id: 'store', label: 'Store', icon: ShoppingBag },
  { id: 'agencies', label: 'Agencies', icon: Building2 },
  { id: 'gifts', label: 'Gifts', icon: Gift },
  { id: 'entry_effects', label: 'Entry Effects', icon: Crown },
  { id: 'funny_sounds', label: 'Funny Sounds', icon: Volume2 },
  { id: 'kyc_payouts', label: 'KYC & Payouts', icon: ShieldCheck },
  { id: 'settings', label: 'App Settings', icon: Settings },
  { id: 'apis', label: 'APIs', icon: KeyRound },
  { id: 'about', label: 'About', icon: Info },
];

export function SuperAdminPanel({ onClose, onConfigUpdated, notify }: Props) {
  const currentUser = auth.currentUser;
  const authorized = isSuperAdminEmail(currentUser?.email);

  const [tab, setTab] = useState<AdminTab>('dashboard');
  const [menuOpen, setMenuOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const saBodyRef = useRef<HTMLDivElement | null>(null);
  const activeTabMeta = TABS.find((item) => item.id === tab) || TABS[0];
  const ActiveTabIcon = activeTabMeta.icon;

  const selectAdminTab = useCallback((nextTab: AdminTab) => {
    setTab(nextTab);
    setMenuOpen(false);
    saBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Dashboard
  const [stats, setStats] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // Users Management
  const [users, setUsers] = useState<any[]>([]);
  const [userSummary, setUserSummary] = useState<any>(null);
  const [userPage, setUserPage] = useState(1);
  const [userTotalPages, setUserTotalPages] = useState(1);
  const [userTotalFiltered, setUserTotalFiltered] = useState(0);
  const [userQuery, setUserQuery] = useState('');
  const [userFilter, setUserFilter] = useState('all');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'controls' | 'history' | 'videos'>('controls');
  const [userDetail, setUserDetail] = useState<any>(null);
  const [userDetailLoading, setUserDetailLoading] = useState(false);
  const [banReason, setBanReason] = useState('');
  const [suspendHours, setSuspendHours] = useState('24');
  const [editLevel, setEditLevel] = useState('0');
  const [editVipLevel, setEditVipLevel] = useState('0');
  const [editVipLabel, setEditVipLabel] = useState('');
  const [editIsSvip, setEditIsSvip] = useState(false);
  const [editEntryEffectId, setEditEntryEffectId] = useState('');
  const [editCountryCode, setEditCountryCode] = useState('PK');
  const [editVerified, setEditVerified] = useState(false);
  const [editProfileForm, setEditProfileForm] = useState({ displayName: '', username: '', agencyName: '', bio: '' });
  const [coinAmount, setCoinAmount] = useState('1000');
  const [coinReason, setCoinReason] = useState('');
  const [allowNegativeCoins, setAllowNegativeCoins] = useState(true);
  const [diamondAmount, setDiamondAmount] = useState('500');
  const [freeWalletAmount, setFreeWalletAmount] = useState('5000');

  // 0-100 Level Economy Manager
  const [levelRows, setLevelRows] = useState<any[]>([]);
  const [levelRange, setLevelRange] = useState<'0-25' | '26-50' | '51-75' | '76-100'>('0-25');
  const [levelsSaving, setLevelsSaving] = useState(false);
  const [levelEligibilityRules, setLevelEligibilityRules] = useState({
    refundsQualify: false,
    chargebacksQualify: false,
    adminAddedCoinsQualify: false,
    testCoinsQualify: false,
  });

  // Ads Manager
  const [adsList, setAdsList] = useState<any[]>([]);
  const [editingAdId, setEditingAdId] = useState<string | null>(null);
  const [confirmDeleteAdId, setConfirmDeleteAdId] = useState<string | null>(null);
  const [adForm, setAdForm] = useState({
    title: '',
    subtitle: '',
    mediaUrl: '',
    targetUrl: '',
    placement: 'home_banner',
    priority: '10',
    active: true,
    startDate: '',
    endDate: '',
  });

  // Live & Party
  const [partyRooms, setPartyRooms] = useState<any[]>([]);
  const [liveStreams, setLiveStreams] = useState<any[]>([]);

  // PK Battles Management
  const [pkOverview, setPkOverview] = useState<any>(null);
  const [pkConfigForm, setPkConfigForm] = useState({
    matchDurationSec: '300',
    auto3xStartElapsedSec: '120',
    auto3xDurationSec: '60',
    auto3xMultiplier: '3',
    doubleTapBasePoints: '1',
    boosterDurationSec: '30',
    boosterMultiplier: '3',
    maxMultiplier: '3',
    hostWinBoosterThresholdCoins: '10000',
    gifterMilestoneCoins: '50000',
    gloveAssetUrl: '',
  });
  const [pkConfigSaving, setPkConfigSaving] = useState(false);

  // Reels
  const [reels, setReels] = useState<any[]>([]);

  // Store
  const [storeItems, setStoreItems] = useState<any[]>([]);
  const [newStore, setNewStore] = useState({ name: '', category: 'VIP Frames', coins: '25000', badge: 'VIP', description: '' });

  // Agencies are managed live inside AgencyCenterStudio

  // Gifts, Entry Effects & Funny Sounds
  const [gifts, setGifts] = useState<any[]>([]);
  const [entryEffects, setEntryEffects] = useState<AdminEntryEffectRecord[]>([]);
  const [funnySounds, setFunnySounds] = useState<FunnySoundRecord[]>([]);

  // Stories & Moderation Reports
  const [storiesList, setStoriesList] = useState<any[]>([]);
  const [reportsList, setReportsList] = useState<any[]>([]);
  const [reportStatusFilter, setReportStatusFilter] = useState<'all' | 'open' | 'resolved' | 'dismissed'>('all');

  // KYC & Withdrawals
  const [kycSubmissions, setKycSubmissions] = useState<any[]>([]);
  const [withdrawals, setWithdrawals] = useState<any[]>([]);
  const [wdQuery, setWdQuery] = useState('');
  const [wdStatusFilter, setWdStatusFilter] = useState('all');
  const [wdMethodFilter, setWdMethodFilter] = useState('all');
  const [wdReasonMap, setWdReasonMap] = useState<Record<string, string>>({});
  const [wdRefMap, setWdRefMap] = useState<Record<string, string>>({});
  const [expandedWdId, setExpandedWdId] = useState<string | null>(null);

  // Finance Report
  const [financePeriod, setFinancePeriod] = useState<'today' | 'yesterday' | '7d' | '30d' | 'all' | 'custom'>('30d');
  const [financeStartDate, setFinanceStartDate] = useState('');
  const [financeEndDate, setFinanceEndDate] = useState('');
  const [financeUserFilter, setFinanceUserFilter] = useState('');
  const [financeTxFilter, setFinanceTxFilter] = useState('');
  const [financeReport, setFinanceReport] = useState<any>(null);

  // Config: App Settings, APIs, About
  const [appSettings, setAppSettings] = useState<any>({
    appName: 'Pardais Party',
    maintenanceMode: false,
    maintenanceMessage: '',
    liveEnabled: true,
    partyEnabled: true,
    reelsEnabled: true,
    storiesEnabled: true,
    dailyCheckinEnabled: true,
    vipEntryBannersEnabled: true,
    entryAnimationsEnabled: true,
    profileFlagsEnabled: true,
    customCoinsEnabled: true,
    minCustomCoins: 1000,
    maxCustomCoins: 5000000,
    pkRankingsEnabled: true,
    agencyRankingsEnabled: true,
    defaultLanguage: 'en',
    defaultCountryCode: 'PK',
    shareEarnRewardDiamonds: 500,
    minWithdrawDiamonds: 10000,
    withdrawDiamondsPerPkr: 10,
    withdrawEnabled: true,
    coinRateLabel: 'Rs. 10,000 = 100,000 Coins',
    announcementBanner: '',
    whatsappChannelUrl: '',
    whatsappChannelEnabled: false,
  });
  const [apisConfig, setApisConfig] = useState<any>({
    agoraEnabled: true,
    r2MediaEnabled: true,
    pwaEnabled: true,
    pushNotificationsEnabled: true,
    officialWebsite: '',
    cdnBaseUrl: '',
    webhookUrl: '',
  });
  const [systemApis, setSystemApis] = useState<any>(null);
  const [aboutApp, setAboutApp] = useState<any>({
    version: '1.5.0',
    tagline: 'LIVE · CONNECT · CELEBRATE',
    description: '',
    supportEmail: 'pardaislive@gmail.com',
    supportWhatsapp: '',
    termsUrl: '',
    privacyUrl: '',
    copyright: '',
  });

  const adminPost = useCallback(async (url: string, payload: Record<string, any> = {}) => {
    const user = auth.currentUser;
    if (!user) throw new Error('Sign in required.');
    const firebaseToken = await user.getIdToken();
    return api.post(url, { firebaseToken, ...payload });
  }, []);

  const loadTab = useCallback(
    async (targetTab: AdminTab) => {
      if (!authorized) return;
      setLoading(true);
      setLoadError('');
      try {
        if (targetTab === 'dashboard') {
          const res = await adminPost('/api/super-admin/dashboard');
          setStats(res.data?.stats || null);
          setAuditLogs(Array.isArray(res.data?.auditLogs) ? res.data.auditLogs : []);
        } else if (targetTab === 'finance') {
          const res = await adminPost('/api/super-admin/finance/report', {
            period: financePeriod,
            startDate: financeStartDate || undefined,
            endDate: financeEndDate || undefined,
            userId: financeUserFilter || undefined,
            transactionId: financeTxFilter || undefined,
          });
          setFinanceReport(res.data || null);
        } else if (targetTab === 'users') {
          const [res, effRes] = await Promise.all([
            adminPost('/api/super-admin/users/list', {
              query: userQuery,
              filter: userFilter,
              page: userPage,
              pageSize: 25,
            }),
            adminPost('/api/super-admin/entry-effects/list').catch(() => ({ data: { effects: [] } })),
          ]);
          setUsers(Array.isArray(res.data?.users) ? res.data.users : []);
          setUserSummary(res.data?.summary || null);
          setUserTotalPages(Math.max(1, Number(res.data?.totalPages || 1)));
          setUserTotalFiltered(Number(res.data?.totalFiltered || 0));
          if (Array.isArray(effRes.data?.effects)) setEntryEffects(effRes.data.effects);
        } else if (targetTab === 'levels') {
          const res = await adminPost('/api/super-admin/levels/get');
          setLevelRows(Array.isArray(res.data?.levels) ? res.data.levels : []);
          if (res.data?.eligibilityRules && typeof res.data.eligibilityRules === 'object') {
            setLevelEligibilityRules({
              refundsQualify: Boolean(res.data.eligibilityRules.refundsQualify),
              chargebacksQualify: Boolean(res.data.eligibilityRules.chargebacksQualify),
              adminAddedCoinsQualify: Boolean(res.data.eligibilityRules.adminAddedCoinsQualify),
              testCoinsQualify: Boolean(res.data.eligibilityRules.testCoinsQualify),
            });
          }
        } else if (targetTab === 'ads') {
          const res = await adminPost('/api/super-admin/ads/list');
          setAdsList(Array.isArray(res.data?.ads) ? res.data.ads : []);
        } else if (targetTab === 'live_party') {
          const [lpRes, cfgRes] = await Promise.all([
            adminPost('/api/super-admin/live-party/list'),
            adminPost('/api/super-admin/config/get'),
          ]);
          setPartyRooms(Array.isArray(lpRes.data?.partyRooms) ? lpRes.data.partyRooms : []);
          setLiveStreams(Array.isArray(lpRes.data?.liveStreams) ? lpRes.data.liveStreams : []);
          if (cfgRes.data?.appSettings) setAppSettings(cfgRes.data.appSettings);
        } else if (targetTab === 'pk_battles') {
          const res = await adminPost('/api/super-admin/pk/overview');
          setPkOverview(res.data || null);
          const cfg = res.data?.pkConfig;
          if (cfg) {
            setPkConfigForm({
              matchDurationSec: String(cfg.matchDurationSec ?? 300),
              auto3xStartElapsedSec: String(cfg.auto3xStartElapsedSec ?? 120),
              auto3xDurationSec: String(cfg.auto3xDurationSec ?? 60),
              auto3xMultiplier: String(cfg.auto3xMultiplier ?? 3),
              doubleTapBasePoints: String(cfg.doubleTapBasePoints ?? 1),
              boosterDurationSec: String(cfg.boosterDurationSec ?? 30),
              boosterMultiplier: String(cfg.boosterMultiplier ?? 3),
              maxMultiplier: String(cfg.maxMultiplier ?? 3),
              hostWinBoosterThresholdCoins: String(cfg.hostWinBoosterThresholdCoins ?? 10000),
              gifterMilestoneCoins: String(cfg.gifterMilestoneCoins ?? 50000),
              gloveAssetUrl: String(cfg.gloveAssetUrl || ''),
            });
          }
        } else if (targetTab === 'reels') {
          const res = await adminPost('/api/super-admin/reels/list');
          setReels(Array.isArray(res.data?.reels) ? res.data.reels : []);
        } else if (targetTab === 'store') {
          const res = await adminPost('/api/super-admin/store/list');
          setStoreItems(Array.isArray(res.data?.items) ? res.data.items : []);
        } else if (targetTab === 'agencies' || targetTab === 'coin_payments') {
          dispatchPullRefreshEvent('super-admin');
        } else if (targetTab === 'gifts') {
          const res = await adminPost('/api/super-admin/gifts/list');
          const list = Array.isArray(res.data?.gifts) ? res.data.gifts : [];
          setGifts(list);
        } else if (targetTab === 'entry_effects') {
          const res = await adminPost('/api/super-admin/entry-effects/list');
          setEntryEffects(Array.isArray(res.data?.effects) ? res.data.effects : []);
        } else if (targetTab === 'funny_sounds') {
          const res = await adminPost('/api/super-admin/funny-sounds/list');
          setFunnySounds(Array.isArray(res.data?.sounds) ? res.data.sounds : []);
        } else if (targetTab === 'stories_reports') {
          const [sRes, rRes] = await Promise.all([
            adminPost('/api/super-admin/stories/list'),
            adminPost('/api/super-admin/reports/list', { status: reportStatusFilter }),
          ]);
          setStoriesList(Array.isArray(sRes.data?.stories) ? sRes.data.stories : []);
          setReportsList(Array.isArray(rRes.data?.reports) ? rRes.data.reports : []);
        } else if (targetTab === 'kyc_payouts') {
          const [kycRes, wdRes] = await Promise.all([
            adminPost('/api/admin/kyc/list'),
            adminPost('/api/super-admin/withdrawals/list', {
              query: wdQuery,
              status: wdStatusFilter,
              method: wdMethodFilter,
            }),
          ]);
          setKycSubmissions(Array.isArray(kycRes.data?.submissions) ? kycRes.data.submissions : []);
          setWithdrawals(Array.isArray(wdRes.data?.requests) ? wdRes.data.requests : []);
        } else if (targetTab === 'settings' || targetTab === 'apis' || targetTab === 'about') {
          const res = await adminPost('/api/super-admin/config/get');
          if (res.data?.appSettings) setAppSettings(res.data.appSettings);
          if (res.data?.apisConfig) setApisConfig(res.data.apisConfig);
          if (res.data?.aboutApp) setAboutApp(res.data.aboutApp);
          if (res.data?.systemApis) setSystemApis(res.data.systemApis);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Failed to load Super Admin data.';
        setLoadError(msg);
        notify(msg);
      } finally {
        setLoading(false);
      }
    },
    [
      authorized,
      adminPost,
      userQuery,
      userFilter,
      userPage,
      financePeriod,
      financeStartDate,
      financeEndDate,
      financeUserFilter,
      financeTxFilter,
      wdQuery,
      wdStatusFilter,
      wdMethodFilter,
      reportStatusFilter,
      notify,
    ],
  );

  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const loadUserDetail = useCallback(
    async (targetUid: string) => {
      setUserDetailLoading(true);
      try {
        const res = await adminPost('/api/super-admin/users/detail', { targetUid });
        setUserDetail(res.data || null);
      } catch (e) {
        notify(e instanceof Error ? e.message : 'Could not load user drill-down details.');
      } finally {
        setUserDetailLoading(false);
      }
    },
    [adminPost, notify],
  );

  if (!authorized) {
    return null;
  }

  const selectedUser = users.find((u) => u.uid === selectedUserId) || userDetail?.user || null;

  const openUserInspector = (u: any) => {
    setSelectedUserId(u.uid);
    setInspectorTab('controls');
    setBanReason(u.banReason || '');
    setEditLevel(String(Number(u.level ?? 0)));
    setEditVipLevel(String(u.vipLevel || 0));
    setEditVipLabel(u.vipLabel || '');
    setEditIsSvip(Boolean(u.isSvip));
    setEditEntryEffectId(String(u.equippedEntryEffectId || ''));
    setEditCountryCode(String(u.countryCode || 'PK').toUpperCase());
    setEditVerified(Boolean(u.verifiedTag));
    setEditProfileForm({
      displayName: String(u.displayName || ''),
      username: String(u.username || ''),
      agencyName: String(u.agencyName || ''),
      bio: String(u.bio || ''),
    });
    setCoinReason('');
    void loadUserDetail(u.uid);
  };

  const runUserAction = async (targetUid: string, payload: Record<string, any>) => {
    const key = `${targetUid}:${payload.action}`;
    setBusyKey(key);
    try {
      const idempotencyKey = `sa_${payload.action}_${targetUid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await adminPost('/api/super-admin/users/moderate', {
        targetUid,
        idempotencyKey,
        ...payload,
      });
      notify(String(res.data?.message || 'User updated.'));
      await Promise.all([loadTab('users'), loadUserDetail(targetUid)]);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setBusyKey('');
    }
  };

  const saveConfigSection = async (section: 'appSettings' | 'apisConfig' | 'aboutApp', data: Record<string, any>) => {
    setBusyKey(`config:${section}`);
    try {
      await adminPost('/api/super-admin/config/save', { section, data });
      notify(`${section === 'appSettings' ? 'App Settings' : section === 'apisConfig' ? 'API Configuration' : 'About App'} saved!`);
      onConfigUpdated?.();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save settings.');
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="profile-modal-backdrop pp-sa-backdrop" onClick={onClose}>
      <section className="pp-sa-shell" onClick={(e) => e.stopPropagation()}>
        <header className="pp-sa-header">
          <div className="pp-sa-brand">
            <button
              type="button"
              className="pp-sa-menu-btn"
              aria-label="Open Super Admin Menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <Menu size={20} />
            </button>
            <div className="pp-sa-title-block">
              <span className="pp-sa-eyebrow">SUPER ADMIN · MASTER CONTROL</span>
              <h2 className="pp-sa-active-title">
                <ActiveTabIcon size={16} />
                <span>{activeTabMeta.label}</span>
              </h2>
              <small>{currentUser?.email}</small>
            </div>
          </div>
          <div className="pp-sa-header-actions">
            <button
              type="button"
              aria-label="Refresh"
              disabled={loading}
              onClick={() => void loadTab(tab)}
            >
              <RefreshCw size={16} className={loading ? 'pp-spin' : ''} />
            </button>
            <button
              type="button"
              className="pp-sa-close-btn"
              aria-label="Close Super Admin"
              title="Close"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        {menuOpen && (
          <div
            className="pp-sa-drawer-backdrop"
            onClick={() => setMenuOpen(false)}
          >
            <aside
              className="pp-sa-drawer"
              aria-label="Super Admin Navigation Menu"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pp-sa-drawer-header">
                <div className="pp-sa-drawer-brand">
                  <span className="pp-sa-crown">
                    <Crown size={17} />
                  </span>
                  <div>
                    <strong>Super Admin Menu</strong>
                    <small>{TABS.length} Control Sections</small>
                  </div>
                </div>
                <button
                  type="button"
                  className="pp-sa-drawer-close"
                  aria-label="Close menu"
                  onClick={() => setMenuOpen(false)}
                >
                  <X size={18} />
                </button>
              </div>
              <nav className="pp-sa-drawer-list" aria-label="Super Admin Sections">
                {TABS.map(({ id, label, icon: Icon }) => {
                  const isActive = tab === id;
                  return (
                    <button
                      type="button"
                      key={id}
                      className={`pp-sa-drawer-item ${isActive ? 'active' : ''}`}
                      onClick={() => selectAdminTab(id)}
                    >
                      <span className="pp-sa-drawer-item-left">
                        <Icon size={17} />
                        <span>{label}</span>
                      </span>
                      <ChevronRight size={15} className="pp-sa-drawer-chevron" />
                    </button>
                  );
                })}
              </nav>
            </aside>
          </div>
        )}

        <div className="pp-sa-body" ref={saBodyRef}>
          <PullToRefresh
            targetRef={saBodyRef}
            source="super-admin"
            topOffset={76}
            onRefresh={async () => {
              await loadTab(tab);
            }}
          />
          {loadError && (
            <div className="pp-sa-error-banner" role="alert">
              <span>{loadError}</span>
              <button type="button" onClick={() => void loadTab(tab)}>
                Retry
              </button>
            </div>
          )}
          {/* ==================== 1. DASHBOARD ==================== */}
          {tab === 'dashboard' && (
            <div className="pp-sa-section">
              <div className="pp-sa-kpi-grid">
                <button type="button" className="pp-sa-kpi is-blue" onClick={() => { setUserFilter('all'); setUserPage(1); setTab('users'); }}>
                  <Users size={16} />
                  <strong>{(stats?.totalUsers ?? 0).toLocaleString()}</strong>
                  <small>Total Registered</small>
                </button>
                <button type="button" className="pp-sa-kpi is-emerald" onClick={() => { setUserFilter('online'); setUserPage(1); setTab('users'); }}>
                  <Activity size={16} />
                  <strong>{(stats?.onlineUsers ?? 0).toLocaleString()} / {(stats?.offlineUsers ?? 0).toLocaleString()}</strong>
                  <small>Online / Offline</small>
                </button>
                <button type="button" className="pp-sa-kpi is-cyan" onClick={() => { setUserFilter('all'); setUserPage(1); setTab('users'); }}>
                  <Sparkles size={16} />
                  <strong>{(stats?.newRegistrations24h ?? 0).toLocaleString()}</strong>
                  <small>New Sign-Ups (24h)</small>
                </button>
                <button type="button" className="pp-sa-kpi is-red" onClick={() => { setUserFilter('banned'); setUserPage(1); setTab('users'); }}>
                  <Ban size={16} />
                  <strong>{(stats?.bannedUsers ?? 0) + (stats?.suspendedUsers ?? 0)}</strong>
                  <small>Banned / Suspended</small>
                </button>
                <button type="button" className="pp-sa-kpi is-purple" onClick={() => setTab('live_party')}>
                  <Radio size={16} />
                  <strong>{(stats?.activePartyRooms ?? 0) + (stats?.activeLives ?? 0)}</strong>
                  <small>Active Party &amp; Live</small>
                </button>
                <button type="button" className="pp-sa-kpi is-pink" onClick={() => setTab('reels')}>
                  <Film size={16} />
                  <strong>{(stats?.totalReels ?? 0).toLocaleString()}</strong>
                  <small>Total Reels</small>
                </button>
                <button type="button" className="pp-sa-kpi is-amber" onClick={() => setTab('users')}>
                  <Coins size={16} />
                  <strong>{(stats?.totalCoins ?? 0).toLocaleString()}</strong>
                  <small>Coins in Circulation</small>
                </button>
                <button type="button" className="pp-sa-kpi is-cyan" onClick={() => setTab('kyc_payouts')}>
                  <Diamond size={16} />
                  <strong>{(stats?.totalDiamonds ?? 0).toLocaleString()}</strong>
                  <small>Earning Diamonds</small>
                </button>
                <button type="button" className="pp-sa-kpi is-emerald" onClick={() => setTab('kyc_payouts')}>
                  <ShieldCheck size={16} />
                  <strong>{(stats?.pendingKyc ?? 0) + (stats?.pendingWithdrawals ?? 0)}</strong>
                  <small>Pending KYC / Payouts</small>
                </button>
                <button type="button" className="pp-sa-kpi is-gold" onClick={() => setTab('ads')}>
                  <Megaphone size={16} />
                  <strong>{(stats?.activeAds ?? 0)} / {(stats?.totalAds ?? 0)}</strong>
                  <small>Active Ads ({(stats?.totalAdImpressions ?? 0).toLocaleString()} views)</small>
                </button>
              </div>

              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4><Activity size={15} /> Recent Super Admin Audit Log</h4>
                  <span>{auditLogs.length} actions</span>
                </div>
                {auditLogs.length ? (
                  <div className="pp-sa-list">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="pp-sa-audit-row">
                        <div>
                          <b>{log.action.replace(/_/g, ' ').toUpperCase()}</b>
                          <p>{log.details}</p>
                          <small>
                            {log.adminEmail} · {log.createdAt ? new Date(log.createdAt).toLocaleString() : 'Just now'}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No Super Admin actions logged yet.</p>
                )}
              </div>
            </div>
          )}

          {/* ==================== 2. USERS MANAGEMENT ==================== */}
          {tab === 'users' && (
            <div className="pp-sa-section">
              {userSummary && (
                <div className="pp-sa-user-summary-strip">
                  <div><small>Registered</small><b>{Number(userSummary.totalRegistered || 0).toLocaleString()}</b></div>
                  <div className="is-online"><small>Online</small><b>{Number(userSummary.onlineCount || 0).toLocaleString()}</b></div>
                  <div><small>Offline</small><b>{Number(userSummary.offlineCount || 0).toLocaleString()}</b></div>
                  <div className="is-warn"><small>Suspended/Ban</small><b>{Number(userSummary.suspendedCount || 0) + Number(userSummary.bannedCount || 0)}</b></div>
                  <div className="is-new"><small>New 24h</small><b>+{Number(userSummary.newRegistrations24h || 0)}</b></div>
                </div>
              )}

              <div className="pp-sa-search-bar">
                <Search size={15} />
                <input
                  value={userQuery}
                  onChange={(e) => { setUserQuery(e.target.value); setUserPage(1); }}
                  placeholder="Search name, email, Permanent ID (PP...), username, device..."
                />
                <button type="button" onClick={() => { setUserPage(1); void loadTab('users'); }}>Search</button>
              </div>

              <div className="pp-sa-filter-row">
                {[
                  ['all', 'All'],
                  ['online', 'Online'],
                  ['offline', 'Offline'],
                  ['banned', 'Banned'],
                  ['suspended', 'Suspended'],
                  ['device_blocked', 'Device Blocked'],
                  ['frozen', 'Frozen Wallet'],
                  ['verified', 'Verified'],
                ].map(([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    className={userFilter === key ? 'active' : ''}
                    onClick={() => { setUserFilter(key); setUserPage(1); }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {selectedUser && (
                <div className="pp-sa-inspector">
                  <div className="pp-sa-inspector-head">
                    <div>
                      <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className={`pp-sa-presence-dot ${selectedUser.isOnline ? 'is-online' : 'is-offline'}`} />
                        {selectedUser.displayName}
                      </strong>
                      <small>{selectedUser.email || selectedUser.uid} · Permanent ID: {selectedUser.publicId}</small>
                      <small>
                        Registered: {selectedUser.createdAt ? new Date(selectedUser.createdAt).toLocaleDateString() : '—'}
                        {' · '}Last Active: {selectedUser.lastActiveAt ? new Date(selectedUser.lastActiveAt).toLocaleString() : '—'}
                      </small>
                      {selectedUser.lastDeviceId && (
                        <small className="pp-sa-mono">Device: {selectedUser.lastDeviceId}</small>
                      )}
                    </div>
                    <button type="button" onClick={() => { setSelectedUserId(null); setUserDetail(null); }}><X size={16} /></button>
                  </div>

                  <div className="pp-sa-user-metrics">
                    <span>🪙 <b>{Number(selectedUser.coinBalance || 0).toLocaleString()}</b> Coins</span>
                    <span>💎 <b>{Number(selectedUser.earningDiamonds || 0).toLocaleString()}</b> Diamonds</span>
                    <span>⭐ <b>Lv.{Number(selectedUser.level ?? 0)}</b> · {selectedUser.vipLabel || 'Member'}</span>
                    <span>🎁 Spent: <b>{Number(selectedUser.totalQualifyingCoinsSpent || 0).toLocaleString()}</b></span>
                  </div>

                  <div className="pp-sa-inspector-subtabs">
                    <button type="button" className={inspectorTab === 'controls' ? 'active' : ''} onClick={() => setInspectorTab('controls')}>
                      Controls &amp; Profile
                    </button>
                    <button type="button" className={inspectorTab === 'history' ? 'active' : ''} onClick={() => setInspectorTab('history')}>
                      Wallet / Gift / Level History
                    </button>
                    <button type="button" className={inspectorTab === 'videos' ? 'active' : ''} onClick={() => setInspectorTab('videos')}>
                      Videos &amp; Social ({userDetail?.uploadedVideos?.length ?? 0})
                    </button>
                  </div>

                  {inspectorTab === 'controls' && (
                    <>
                      {/* 0. Edit Profile Info */}
                      <div className="pp-sa-control-group">
                        <h5><Pencil size={14} /> Edit User Profile &amp; Agency</h5>
                        <div className="pp-sa-btn-grid">
                          <input
                            className="pp-sa-input"
                            value={editProfileForm.displayName}
                            onChange={(e) => setEditProfileForm({ ...editProfileForm, displayName: e.target.value })}
                            placeholder="Display Name"
                          />
                          <input
                            className="pp-sa-input"
                            value={editProfileForm.username}
                            onChange={(e) => setEditProfileForm({ ...editProfileForm, username: e.target.value })}
                            placeholder="Username"
                          />
                        </div>
                        <div className="pp-sa-btn-grid">
                          <input
                            className="pp-sa-input"
                            value={editProfileForm.agencyName}
                            onChange={(e) => setEditProfileForm({ ...editProfileForm, agencyName: e.target.value })}
                            placeholder="Agency Name (optional)"
                          />
                          <input
                            className="pp-sa-input"
                            value={editProfileForm.bio}
                            onChange={(e) => setEditProfileForm({ ...editProfileForm, bio: e.target.value })}
                            placeholder="Bio"
                          />
                        </div>
                        <button
                          type="button"
                          className="pp-sa-btn is-primary"
                          disabled={Boolean(busyKey)}
                          onClick={() =>
                            void runUserAction(selectedUser.uid, {
                              action: 'edit_profile',
                              ...editProfileForm,
                            })
                          }
                        >
                          <Save size={14} /> Save Profile Details
                        </button>
                      </div>

                      {/* A. Account Ban, Suspend, Device Block */}
                      <div className="pp-sa-control-group">
                        <h5><ShieldAlert size={14} /> Account Security &amp; Device Controls</h5>
                        <input
                          className="pp-sa-input"
                          value={banReason}
                          onChange={(e) => setBanReason(e.target.value)}
                          placeholder="Ban / block reason (optional)"
                        />
                        <div className="pp-sa-btn-grid">
                          <button
                            type="button"
                            className={selectedUser.banned ? 'pp-sa-btn is-success' : 'pp-sa-btn is-danger'}
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: selectedUser.banned ? 'unban' : 'ban',
                                reason: banReason,
                              })
                            }
                          >
                            <Ban size={14} /> {selectedUser.banned ? 'Unban User' : 'Ban User'}
                          </button>

                          <button
                            type="button"
                            className={selectedUser.deviceBlocked ? 'pp-sa-btn is-success' : 'pp-sa-btn is-danger'}
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: selectedUser.deviceBlocked ? 'device_unblock' : 'device_block',
                                reason: banReason || 'Device blocked by Super Admin',
                              })
                            }
                          >
                            <Smartphone size={14} /> {selectedUser.deviceBlocked ? 'Unblock Device' : 'Device Block'}
                          </button>
                        </div>

                        <div className="pp-sa-inline-row">
                          <select
                            className="pp-sa-input"
                            value={suspendHours}
                            onChange={(e) => setSuspendHours(e.target.value)}
                          >
                            <option value="24">Suspend 24 Hours</option>
                            <option value="72">Suspend 3 Days</option>
                            <option value="168">Suspend 7 Days</option>
                            <option value="720">Suspend 30 Days</option>
                            <option value="0">Suspend Indefinitely</option>
                          </select>
                          <button
                            type="button"
                            className={selectedUser.suspended ? 'pp-sa-btn is-success' : 'pp-sa-btn is-warn'}
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: selectedUser.suspended ? 'unsuspend' : 'suspend',
                                durationHours: Number(suspendHours),
                              })
                            }
                          >
                            {selectedUser.suspended ? 'Unsuspend ID' : 'Suspend ID'}
                          </button>
                        </div>
                      </div>

                      {/* B. Live On/Off & Party On/Off */}
                      <div className="pp-sa-control-group">
                        <h5><Radio size={14} /> Live &amp; Party Access Controls</h5>
                        <div className="pp-sa-btn-grid">
                          <button
                            type="button"
                            className={selectedUser.liveDisabled ? 'pp-sa-btn is-danger' : 'pp-sa-btn is-success'}
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: 'toggle_live',
                                enabled: selectedUser.liveDisabled,
                              })
                            }
                          >
                            <Video size={14} /> Live: {selectedUser.liveDisabled ? 'OFF (Tap ON)' : 'ON (Tap OFF)'}
                          </button>
                          <button
                            type="button"
                            className={selectedUser.partyDisabled ? 'pp-sa-btn is-danger' : 'pp-sa-btn is-success'}
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: 'toggle_party',
                                enabled: selectedUser.partyDisabled,
                              })
                            }
                          >
                            <Radio size={14} /> Party: {selectedUser.partyDisabled ? 'OFF (Tap ON)' : 'ON (Tap OFF)'}
                          </button>
                        </div>
                      </div>

                      {/* C. Level, VIP & Verified Management */}
                      <div className="pp-sa-control-group">
                        <h5><Crown size={14} /> Level, VIP &amp; Verification</h5>
                        <div className="pp-sa-three-col">
                          <label>
                            <span>Level (0-100)</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              className="pp-sa-input"
                              value={editLevel}
                              onChange={(e) => setEditLevel(e.target.value)}
                            />
                          </label>
                          <label>
                            <span>VIP (0-16)</span>
                            <input
                              type="number"
                              min={0}
                              max={16}
                              className="pp-sa-input"
                              value={editVipLevel}
                              onChange={(e) => setEditVipLevel(e.target.value)}
                            />
                          </label>
                          <label>
                            <span>VIP Title</span>
                            <input
                              className="pp-sa-input"
                              value={editVipLabel}
                              onChange={(e) => setEditVipLabel(e.target.value)}
                              placeholder="VIP 8 / Super VIP"
                            />
                          </label>
                        </div>
                        <label className="pp-sa-check-row">
                          <input
                            type="checkbox"
                            checked={editIsSvip}
                            onChange={(e) => setEditIsSvip(e.target.checked)}
                          />
                          <span>Super VIP (SVIP Royal Winged Banner + VIP No.)</span>
                        </label>
                        <div className="pp-sa-btn-grid">
                          <label>
                            <span>Assigned Entry Animation</span>
                            <select
                              className="pp-sa-input"
                              value={editEntryEffectId}
                              onChange={(e) => setEditEntryEffectId(e.target.value)}
                            >
                              <option value="">Auto-match by VIP / SVIP Tier</option>
                              {entryEffects.map((eff) => (
                                <option key={eff.id} value={eff.id}>
                                  {eff.name} ({eff.category} · {eff.animationType.toUpperCase()})
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>Profile Country Flag</span>
                            <select
                              className="pp-sa-input"
                              value={editCountryCode}
                              onChange={(e) => setEditCountryCode(e.target.value)}
                            >
                              {COUNTRY_OPTIONS.map((c) => (
                                <option key={c.code} value={c.code}>
                                  {countryCodeToFlag(c.code)} {c.name} ({c.code})
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <label className="pp-sa-check-row">
                          <input
                            type="checkbox"
                            checked={editVerified}
                            onChange={(e) => setEditVerified(e.target.checked)}
                          />
                          <span>Green Verified Badge (KYC Approved)</span>
                        </label>
                        <button
                          type="button"
                          className="pp-sa-btn is-primary"
                          disabled={Boolean(busyKey)}
                          onClick={() =>
                            void runUserAction(selectedUser.uid, {
                              action: 'set_level_vip',
                              level: Number(editLevel),
                              vipLevel: Number(editVipLevel),
                              vipLabel: editVipLabel,
                              isSvip: editIsSvip,
                              equippedEntryEffectId: editEntryEffectId,
                              countryCode: editCountryCode,
                              verifiedTag: editVerified,
                            })
                          }
                        >
                          <Save size={14} /> Save Level, VIP, SVIP &amp; Entry Effect
                        </button>
                      </div>

                      {/* D. Coins Add / Deduct / Minus Coins */}
                      <div className="pp-sa-control-group">
                        <h5><Coins size={14} /> Coins (Permanent Atomic Wallet · Does NOT Change Level)</h5>
                        <div className="pp-sa-btn-grid">
                          <input
                            type="number"
                            className="pp-sa-input"
                            value={coinAmount}
                            onChange={(e) => setCoinAmount(e.target.value)}
                            placeholder="Coin amount"
                          />
                          <input
                            className="pp-sa-input"
                            value={coinReason}
                            onChange={(e) => setCoinReason(e.target.value)}
                            placeholder="Audit reason (e.g. Agency Recharge)"
                          />
                        </div>
                        <label className="pp-sa-check-row">
                          <input
                            type="checkbox"
                            checked={allowNegativeCoins}
                            onChange={(e) => setAllowNegativeCoins(e.target.checked)}
                          />
                          <span>Allow Minus / Negative Coin Balance on deduction</span>
                        </label>
                        <div className="pp-sa-btn-grid">
                          <button
                            type="button"
                            className="pp-sa-btn is-success"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: 'adjust_coins',
                                amount: Math.abs(Math.floor(Number(coinAmount) || 0)),
                                allowNegative: false,
                                reason: coinReason.trim() || 'Super Admin coin credit',
                              })
                            }
                          >
                            <Plus size={14} /> Add Coins
                          </button>
                          <button
                            type="button"
                            className="pp-sa-btn is-danger"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: 'adjust_coins',
                                amount: -Math.abs(Math.floor(Number(coinAmount) || 0)),
                                allowNegative: allowNegativeCoins,
                                reason: coinReason.trim() || 'Super Admin coin deduction',
                              })
                            }
                          >
                            − Deduct / Minus Coins
                          </button>
                        </div>
                      </div>

                      {/* E. Earning Diamonds Add / Deduct */}
                      <div className="pp-sa-control-group">
                        <h5><Diamond size={14} /> Earning Diamonds Wallet</h5>
                        <input
                          type="number"
                          className="pp-sa-input"
                          value={diamondAmount}
                          onChange={(e) => setDiamondAmount(e.target.value)}
                          placeholder="Enter diamond amount"
                        />
                        <div className="pp-sa-btn-grid">
                          <button
                            type="button"
                            className="pp-sa-btn is-primary"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: 'adjust_diamonds',
                                amount: Math.abs(Math.floor(Number(diamondAmount) || 0)),
                                reason: coinReason.trim() || 'Super Admin diamond adjustment',
                              })
                            }
                          >
                            + Add Diamonds
                          </button>
                          <button
                            type="button"
                            className="pp-sa-btn is-warn"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: 'adjust_diamonds',
                                amount: -Math.abs(Math.floor(Number(diamondAmount) || 0)),
                                reason: coinReason.trim() || 'Super Admin diamond deduction',
                              })
                            }
                          >
                            − Deduct Diamonds
                          </button>
                        </div>
                      </div>

                      {/* F. Freeze Wallet & Free Wallet */}
                      <div className="pp-sa-control-group">
                        <h5><Wallet size={14} /> Freeze Wallet &amp; Free Wallet Controls</h5>
                        <button
                          type="button"
                          className={selectedUser.walletFrozen ? 'pp-sa-btn is-success' : 'pp-sa-btn is-danger'}
                          disabled={Boolean(busyKey)}
                          onClick={() =>
                            void runUserAction(selectedUser.uid, {
                              action: selectedUser.walletFrozen ? 'unfreeze_wallet' : 'freeze_wallet',
                            })
                          }
                        >
                          {selectedUser.walletFrozen ? <Unlock size={14} /> : <Snowflake size={14} />}
                          {selectedUser.walletFrozen ? 'Unfreeze Wallet' : 'Freeze Wallet (Lock Spending & Withdraw)'}
                        </button>

                        <div className="pp-sa-inline-row">
                          <input
                            type="number"
                            className="pp-sa-input"
                            value={freeWalletAmount}
                            onChange={(e) => setFreeWalletAmount(e.target.value)}
                            placeholder="Free coins bonus"
                          />
                          <button
                            type="button"
                            className="pp-sa-btn is-gold"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void runUserAction(selectedUser.uid, {
                                action: 'free_wallet',
                                walletMode: 'grant',
                                amount: Math.abs(Math.floor(Number(freeWalletAmount) || 0)),
                                reason: coinReason.trim() || 'Super Admin Free Wallet bonus',
                              })
                            }
                          >
                            <Sparkles size={14} /> Free Wallet +Coins
                          </button>
                        </div>
                        <button
                          type="button"
                          className="pp-sa-btn is-muted"
                          disabled={Boolean(busyKey)}
                          onClick={() =>
                            void runUserAction(selectedUser.uid, {
                              action: 'free_wallet',
                              walletMode: 'zero',
                              reason: coinReason.trim() || 'Super Admin reset coin balance to 0',
                            })
                          }
                        >
                          Zero / Reset Coin Wallet to 0
                        </button>
                      </div>
                    </>
                  )}

                  {inspectorTab === 'history' && (
                    <div className="pp-sa-control-group">
                      {userDetailLoading ? (
                        <p className="pp-sa-empty">Loading persistent user history…</p>
                      ) : (
                        <>
                          <h5><Wallet size={14} /> Wallet Ledger ({userDetail?.walletHistory?.length ?? 0})</h5>
                          <div className="pp-sa-history-scroll">
                            {(userDetail?.walletHistory || []).slice(0, 25).map((tx: any) => (
                              <div key={tx.id} className="pp-sa-history-row">
                                <div>
                                  <b>{tx.reason || tx.note || tx.type}</b>
                                  <small>
                                    {tx.previousBalance !== undefined ? `${Number(tx.previousBalance).toLocaleString()} → ${Number(tx.newBalance).toLocaleString()} · ` : ''}
                                    {tx.adminEmail ? `By ${tx.adminEmail} · ` : ''}
                                    {tx.createdAt ? new Date(tx.createdAt).toLocaleString() : 'Recent'}
                                  </small>
                                </div>
                                <strong className={Number(tx.coinDelta || 0) >= 0 && Number(tx.diamondDelta || 0) >= 0 ? 'is-plus' : 'is-minus'}>
                                  {tx.coinDelta ? `${tx.coinDelta > 0 ? '+' : ''}${Number(tx.coinDelta).toLocaleString()} 🪙` : ''}
                                  {tx.diamondDelta ? `${tx.coinDelta ? ' · ' : ''}${tx.diamondDelta > 0 ? '+' : ''}${Number(tx.diamondDelta).toLocaleString()} 💎` : ''}
                                </strong>
                              </div>
                            ))}
                            {!(userDetail?.walletHistory || []).length && <p className="pp-sa-empty">No wallet transactions yet.</p>}
                          </div>

                          <h5 style={{ marginTop: 10 }}><Gift size={14} /> Gift History ({userDetail?.giftHistory?.length ?? 0})</h5>
                          <div className="pp-sa-history-scroll">
                            {(userDetail?.giftHistory || []).slice(0, 20).map((g: any) => (
                              <div key={g.id} className="pp-sa-history-row">
                                <div>
                                  <b>{g.giftName || 'Gift'} · {g.senderUid === selectedUser.uid ? 'Sent' : 'Received'}</b>
                                  <small>{g.createdAt ? new Date(g.createdAt).toLocaleString() : ''}</small>
                                </div>
                                <strong>{Number(g.totalCoins || g.coins || 0).toLocaleString()} 🪙</strong>
                              </div>
                            ))}
                            {!(userDetail?.giftHistory || []).length && <p className="pp-sa-empty">No gift records yet.</p>}
                          </div>

                          <h5 style={{ marginTop: 10 }}><Medal size={14} /> Level-Up History ({userDetail?.levelHistory?.length ?? 0})</h5>
                          <div className="pp-sa-history-scroll">
                            {(userDetail?.levelHistory || []).slice(0, 15).map((lv: any) => (
                              <div key={lv.id} className="pp-sa-history-row">
                                <div>
                                  <b>Level {lv.previousLevel} → Level {lv.newLevel}</b>
                                  <small>
                                    Total Qualifying Spend: {Number(lv.totalQualifyingCoinsSpent || 0).toLocaleString()} Coins
                                    {lv.createdAt ? ` · ${new Date(lv.createdAt).toLocaleString()}` : ''}
                                  </small>
                                </div>
                                <strong className="is-plus">Lv.{lv.newLevel}</strong>
                              </div>
                            ))}
                            {!(userDetail?.levelHistory || []).length && <p className="pp-sa-empty">No level-ups recorded yet.</p>}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {inspectorTab === 'videos' && (
                    <div className="pp-sa-control-group">
                      {userDetailLoading ? (
                        <p className="pp-sa-empty">Loading social &amp; video records…</p>
                      ) : (
                        <>
                          <div className="pp-sa-user-metrics">
                            <span>Followers: <b>{Number(userDetail?.user?.followersCount ?? selectedUser.followersCount ?? 0).toLocaleString()}</b></span>
                            <span>Following: <b>{Number(userDetail?.user?.followingCount ?? selectedUser.followingCount ?? 0).toLocaleString()}</b></span>
                            <span>Gifts Sent: <b>{Number(userDetail?.user?.totalGiftsSent ?? selectedUser.totalGiftsSent ?? 0).toLocaleString()}</b></span>
                            <span>Gifts Received: <b>{Number(userDetail?.user?.totalGiftsReceived ?? selectedUser.totalGiftsReceived ?? 0).toLocaleString()}</b></span>
                          </div>
                          <h5><Film size={14} /> Uploaded Reels / Videos ({userDetail?.uploadedVideos?.length ?? 0})</h5>
                          <div className="pp-sa-history-scroll">
                            {(userDetail?.uploadedVideos || []).map((v: any) => (
                              <div key={v.id} className="pp-sa-history-row">
                                <div>
                                  <b>{v.caption || 'Untitled Video'}</b>
                                  <small>{v.privacy || 'Public'} · {String(v.status || 'published').toUpperCase()} · ❤ {Number(v.likes || 0)}</small>
                                </div>
                                <small>{v.createdAt ? new Date(v.createdAt).toLocaleDateString() : ''}</small>
                              </div>
                            ))}
                            {!(userDetail?.uploadedVideos || []).length && <p className="pp-sa-empty">This user has not uploaded any videos yet.</p>}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="pp-sa-list">
                {users.map((u) => (
                  <button
                    type="button"
                    key={u.uid}
                    className={`pp-sa-user-row${selectedUserId === u.uid ? ' is-selected' : ''}`}
                    onClick={() => openUserInspector(u)}
                  >
                    <span className="pp-sa-avatar">
                      {u.photoURL ? (
                        <img src={u.photoURL} alt={u.displayName} referrerPolicy="no-referrer" />
                      ) : (
                        (u.displayName || 'P').slice(0, 1).toUpperCase()
                      )}
                      <i className={`pp-sa-presence-badge ${u.isOnline ? 'is-online' : 'is-offline'}`} />
                    </span>
                    <div className="pp-sa-user-meta">
                      <strong>
                        {u.displayName}
                        {u.isSuperAdmin && <em className="pp-sa-tag is-gold">ADMIN</em>}
                        {u.verifiedTag && <em className="pp-sa-tag is-green">✓</em>}
                        {u.isOnline && <em className="pp-sa-tag is-green">ONLINE</em>}
                      </strong>
                      <small>{u.email || u.username} · ID {u.publicId}{u.agencyName ? ` · ${u.agencyName}` : ''}</small>
                      <div className="pp-sa-mini-tags">
                        <span>Lv.{u.level}</span>
                        <span>{u.vipLabel}</span>
                        <span>🪙 {Number(u.coinBalance || 0).toLocaleString()}</span>
                        <span>💎 {Number(u.earningDiamonds || 0).toLocaleString()}</span>
                        {u.banned && <em className="pp-sa-tag is-red">BANNED</em>}
                        {u.suspended && <em className="pp-sa-tag is-warn">SUSPENDED</em>}
                        {u.deviceBlocked && <em className="pp-sa-tag is-red">DEV BLOCK</em>}
                        {u.walletFrozen && <em className="pp-sa-tag is-cyan">FROZEN</em>}
                        {u.liveDisabled && <em className="pp-sa-tag is-warn">LIVE OFF</em>}
                        {u.partyDisabled && <em className="pp-sa-tag is-warn">PARTY OFF</em>}
                      </div>
                    </div>
                  </button>
                ))}
                {!loading && users.length === 0 && <p className="pp-sa-empty">No matching users found.</p>}
              </div>

              {userTotalPages > 1 && (
                <div className="pp-sa-pagination">
                  <button
                    type="button"
                    disabled={userPage <= 1 || loading}
                    onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                  >
                    ← Prev
                  </button>
                  <span>
                    Page <b>{userPage}</b> of <b>{userTotalPages}</b> ({userTotalFiltered.toLocaleString()} users)
                  </span>
                  <button
                    type="button"
                    disabled={userPage >= userTotalPages || loading}
                    onClick={() => setUserPage((p) => Math.min(userTotalPages, p + 1))}
                  >
                    Next →
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ==================== 2B. 0–100 LEVEL ECONOMY MANAGER ==================== */}
          {tab === 'levels' && (() => {
            let runningAll = 0;
            const computedAll = levelRows.map((row: any, idx: number) => {
              const lvl = Number(row.level ?? idx);
              const step = lvl === 0 ? 0 : Math.max(100, Math.floor(Number(row.stepCoins || 0)));
              runningAll += step;
              return { ...row, level: lvl, stepCoins: step, totalCoins: runningAll, pkrValue: Math.round(runningAll / 10) };
            });
            const lv100Row = computedAll[100];
            const bandRanges = [
              { label: '1–10', start: 1, end: 10 },
              { label: '11–20', start: 11, end: 20 },
              { label: '21–30', start: 21, end: 30 },
              { label: '31–50', start: 31, end: 50 },
              { label: '51–70', start: 51, end: 70 },
              { label: '71–90', start: 71, end: 90 },
              { label: '91–100', start: 91, end: 100 },
            ];
            const bandSummaries = bandRanges.map((b) => {
              let bandTotal = 0;
              for (let lv = b.start; lv <= b.end; lv++) {
                bandTotal += Number(computedAll[lv]?.stepCoins || 0);
              }
              return {
                ...b,
                perLevel: Math.round(bandTotal / (b.end - b.start + 1)),
                bandTotal,
                pkrValue: Math.round(bandTotal / 10),
              };
            });
            const milestoneLevels = [10, 20, 30, 50, 70, 90, 100];
            const [startStr, endStr] = levelRange.split('-');
            const start = Number(startStr);
            const end = Number(endStr);

            return (
              <div className="pp-sa-section">
                <div className="pp-sa-card">
                  <div className="pp-sa-card-head">
                    <h4><Medal size={15} /> 0–100 Level Spending Economy</h4>
                    <span>1,000 Coins = Rs. 100 · Lv.100 = {Number(lv100Row?.totalCoins || 100000000).toLocaleString()} Coins</span>
                  </div>
                  <p className="pp-sa-helper-copy">
                    Official Chart: 1,000 Coins = Rs. 100 (1 Coin = Rs. 0.10) · Max Level 100 = {Number(lv100Row?.totalCoins || 100000000).toLocaleString()} Coins (Rs. {Number(lv100Row?.pkrValue || 10000000).toLocaleString()}). Progress is calculated from eligible cumulative lifetime gifting spend starting at Level 0, never from wallet balance.
                  </p>

                  {/* Official Level Bands Summary */}
                  <div className="pp-sa-level-table" style={{ marginBottom: 12 }}>
                    <div className="pp-sa-level-row is-head">
                      <b>Band</b>
                      <b>Coins/Lvl</b>
                      <b>Band Total</b>
                      <b>PKR Value</b>
                    </div>
                    {bandSummaries.map((b) => (
                      <div key={b.label} className="pp-sa-level-row">
                        <strong>{b.label}</strong>
                        <span>{b.perLevel.toLocaleString()}</span>
                        <span>{b.bandTotal.toLocaleString()}</span>
                        <em>Rs. {b.pkrValue.toLocaleString()}</em>
                      </div>
                    ))}
                  </div>

                  {/* Milestone Checkpoints */}
                  <div className="pp-sa-kpi-grid" style={{ marginBottom: 12 }}>
                    {milestoneLevels.map((lv) => {
                      const row = computedAll[lv];
                      return (
                        <div key={lv} className="pp-sa-kpi-card">
                          <span>Level {lv} Checkpoint</span>
                          <strong>{Number(row?.totalCoins || 0).toLocaleString()} Coins</strong>
                          <small>Rs. {Number(row?.pkrValue || 0).toLocaleString()}</small>
                        </div>
                      );
                    })}
                  </div>

                  {/* Eligibility Policy Rules */}
                  <div className="pp-sa-subcard" style={{ marginBottom: 12 }}>
                    <strong style={{ display: 'block', fontSize: 12, marginBottom: 6 }}>
                      Coin Eligibility Policy (Wallet Balance Always Excluded)
                    </strong>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 8 }}>
                      {(
                        [
                          ['refundsQualify', 'Refunded coins qualify'],
                          ['chargebacksQualify', 'Chargeback coins qualify'],
                          ['adminAddedCoinsQualify', 'Admin-added coins qualify'],
                          ['testCoinsQualify', 'Test coins qualify'],
                        ] as const
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' }}
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(levelEligibilityRules[key])}
                            onChange={(e) =>
                              setLevelEligibilityRules((prev) => ({ ...prev, [key]: e.target.checked }))
                            }
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="pp-sa-filter-row">
                    {(['0-25', '26-50', '51-75', '76-100'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={levelRange === r ? 'active' : ''}
                        onClick={() => setLevelRange(r)}
                      >
                        Levels {r}
                      </button>
                    ))}
                  </div>

                  <div className="pp-sa-level-table">
                    <div className="pp-sa-level-row is-head">
                      <b>Lvl</b>
                      <b>Coins to Reach</b>
                      <b>Cumulative</b>
                      <b>PKR Value</b>
                    </div>
                    {computedAll
                      .filter((r: any) => r.level >= start && r.level <= end)
                      .map((r: any) => (
                        <div key={r.level} className="pp-sa-level-row">
                          <strong>Lv.{r.level}</strong>
                          <input
                            type="number"
                            min={r.level === 0 ? 0 : 100}
                            disabled={r.level === 0}
                            className="pp-sa-coin-mini-input"
                            style={{ width: '100%' }}
                            value={r.stepCoins}
                            onChange={(e) => {
                              const nextVal = Math.max(0, Math.floor(Number(e.target.value) || 0));
                              setLevelRows((prev) =>
                                prev.map((item) => (Number(item.level) === r.level ? { ...item, stepCoins: nextVal } : item)),
                              );
                            }}
                          />
                          <span>{r.totalCoins.toLocaleString()}</span>
                          <em>Rs. {r.pkrValue.toLocaleString()}</em>
                        </div>
                      ))}
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                    <button
                      type="button"
                      className="pp-sa-btn is-primary"
                      disabled={levelsSaving || !levelRows.length}
                      onClick={async () => {
                        setLevelsSaving(true);
                        try {
                          const res = await adminPost('/api/super-admin/levels/save', {
                            levels: levelRows,
                            eligibilityRules: levelEligibilityRules,
                          });
                          if (Array.isArray(res.data?.levels)) setLevelRows(res.data.levels);
                          if (res.data?.eligibilityRules) {
                            setLevelEligibilityRules({
                              refundsQualify: Boolean(res.data.eligibilityRules.refundsQualify),
                              chargebacksQualify: Boolean(res.data.eligibilityRules.chargebacksQualify),
                              adminAddedCoinsQualify: Boolean(res.data.eligibilityRules.adminAddedCoinsQualify),
                              testCoinsQualify: Boolean(res.data.eligibilityRules.testCoinsQualify),
                            });
                          }
                          notify('0–100 Level thresholds & eligibility rules saved and synced across the app!');
                          onConfigUpdated?.();
                        } catch (e) {
                          notify(e instanceof Error ? e.message : 'Could not save level thresholds.');
                        } finally {
                          setLevelsSaving(false);
                        }
                      }}
                    >
                      <Save size={14} /> {levelsSaving ? 'Saving 0–100 Level Config…' : 'Save 0–100 Level Thresholds'}
                    </button>
                    <button
                      type="button"
                      className="pp-sa-btn"
                      disabled={levelsSaving}
                      onClick={async () => {
                        setLevelsSaving(true);
                        try {
                          const res = await adminPost('/api/super-admin/levels/save', { resetToOfficial: true });
                          if (Array.isArray(res.data?.levels)) setLevelRows(res.data.levels);
                          if (res.data?.eligibilityRules) {
                            setLevelEligibilityRules({
                              refundsQualify: Boolean(res.data.eligibilityRules.refundsQualify),
                              chargebacksQualify: Boolean(res.data.eligibilityRules.chargebacksQualify),
                              adminAddedCoinsQualify: Boolean(res.data.eligibilityRules.adminAddedCoinsQualify),
                              testCoinsQualify: Boolean(res.data.eligibilityRules.testCoinsQualify),
                            });
                          }
                          notify('Official 0–100 Level Chart (Lv.0 = 0, Lv.100 = 100M Coins) applied & synced!');
                          onConfigUpdated?.();
                        } catch (e) {
                          notify(e instanceof Error ? e.message : 'Could not reset level chart.');
                        } finally {
                          setLevelsSaving(false);
                        }
                      }}
                    >
                      Load Official 0–100 Chart
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* ==================== 2C. PERSISTENT ADS MANAGER ==================== */}
          {tab === 'ads' && (
            <div className="pp-sa-section">
              <form
                className="pp-sa-card pp-sa-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!adForm.title.trim()) return;
                  setBusyKey('ads:save');
                  try {
                    await adminPost('/api/super-admin/ads/save', {
                      id: editingAdId || undefined,
                      title: adForm.title.trim(),
                      subtitle: adForm.subtitle.trim(),
                      mediaUrl: adForm.mediaUrl.trim(),
                      targetUrl: adForm.targetUrl.trim(),
                      placement: adForm.placement,
                      priority: Number(adForm.priority || 10),
                      active: adForm.active,
                      startDate: adForm.startDate || null,
                      endDate: adForm.endDate || null,
                    });
                    notify(editingAdId ? 'Ad campaign updated (impressions/clicks preserved)!' : 'New Ad campaign created!');
                    setEditingAdId(null);
                    setAdForm({
                      title: '',
                      subtitle: '',
                      mediaUrl: '',
                      targetUrl: '',
                      placement: 'home_banner',
                      priority: '10',
                      active: true,
                      startDate: '',
                      endDate: '',
                    });
                    onConfigUpdated?.();
                    await loadTab('ads');
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Could not save ad campaign.');
                  } finally {
                    setBusyKey('');
                  }
                }}
              >
                <div className="pp-sa-card-head">
                  <h4><Megaphone size={14} /> {editingAdId ? 'Edit Ad Campaign' : 'Create Persistent Ad Campaign'}</h4>
                  {editingAdId && (
                    <button
                      type="button"
                      className="pp-sa-mini-btn"
                      onClick={() => {
                        setEditingAdId(null);
                        setAdForm({
                          title: '',
                          subtitle: '',
                          mediaUrl: '',
                          targetUrl: '',
                          placement: 'home_banner',
                          priority: '10',
                          active: true,
                          startDate: '',
                          endDate: '',
                        });
                      }}
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
                <input
                  className="pp-sa-input"
                  value={adForm.title}
                  onChange={(e) => setAdForm({ ...adForm, title: e.target.value })}
                  placeholder="Campaign Title (e.g. Ramadan Gala Festival)"
                  required
                />
                <input
                  className="pp-sa-input"
                  value={adForm.subtitle}
                  onChange={(e) => setAdForm({ ...adForm, subtitle: e.target.value })}
                  placeholder="Short description / call to action"
                />
                <div className="pp-sa-btn-grid">
                  <input
                    className="pp-sa-input"
                    value={adForm.mediaUrl}
                    onChange={(e) => setAdForm({ ...adForm, mediaUrl: e.target.value })}
                    placeholder="Banner Image URL (HTTPS)"
                  />
                  <input
                    className="pp-sa-input"
                    value={adForm.targetUrl}
                    onChange={(e) => setAdForm({ ...adForm, targetUrl: e.target.value })}
                    placeholder="Target Link URL (HTTPS)"
                  />
                </div>
                <div className="pp-sa-btn-grid">
                  <select
                    className="pp-sa-input"
                    value={adForm.placement}
                    onChange={(e) => setAdForm({ ...adForm, placement: e.target.value })}
                  >
                    <option value="home_banner">Home Banner</option>
                    <option value="rooms_banner">Party Rooms Banner</option>
                    <option value="store_banner">Store Banner</option>
                    <option value="global_promo">Global Promo</option>
                  </select>
                  <input
                    type="number"
                    className="pp-sa-input"
                    value={adForm.priority}
                    onChange={(e) => setAdForm({ ...adForm, priority: e.target.value })}
                    placeholder="Priority (1-100)"
                  />
                </div>
                <div className="pp-sa-btn-grid">
                  <label>
                    <span>Start Date (Optional)</span>
                    <input
                      type="date"
                      className="pp-sa-input"
                      value={adForm.startDate}
                      onChange={(e) => setAdForm({ ...adForm, startDate: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>End Date (Optional)</span>
                    <input
                      type="date"
                      className="pp-sa-input"
                      value={adForm.endDate}
                      onChange={(e) => setAdForm({ ...adForm, endDate: e.target.value })}
                    />
                  </label>
                </div>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={adForm.active}
                    onChange={(e) => setAdForm({ ...adForm, active: e.target.checked })}
                  />
                  <span>Campaign Active (Visible to app users)</span>
                </label>
                <button type="submit" className="pp-sa-btn is-primary" disabled={Boolean(busyKey)}>
                  <Save size={14} /> {editingAdId ? 'Update Ad Campaign' : 'Save Ad Campaign'}
                </button>
              </form>

              <div className="pp-sa-list">
                {adsList.map((ad) => {
                  const views = Number(ad.impressions || 0);
                  const clicks = Number(ad.clicks || 0);
                  const ctr = views > 0 ? ((clicks / views) * 100).toFixed(1) : '0.0';
                  return (
                    <div key={ad.id} className="pp-sa-item-row">
                      <div>
                        <b>
                          {ad.title}{' '}
                          <em className={`pp-sa-tag ${ad.active ? 'is-green' : 'is-warn'}`}>
                            {ad.active ? 'ACTIVE' : 'PAUSED'}
                          </em>
                        </b>
                        <small>
                          {ad.placement} · Priority {ad.priority ?? 10} · 👁 {views.toLocaleString()} · 👆 {clicks.toLocaleString()} ({ctr}% CTR)
                        </small>
                      </div>
                      <div className="pp-sa-row-actions">
                        <button
                          type="button"
                          className="pp-sa-mini-btn"
                          onClick={() => {
                            setEditingAdId(ad.id);
                            setAdForm({
                              title: ad.title || '',
                              subtitle: ad.subtitle || '',
                              mediaUrl: ad.mediaUrl || '',
                              targetUrl: ad.targetUrl || '',
                              placement: ad.placement || 'home_banner',
                              priority: String(ad.priority ?? 10),
                              active: ad.active !== false,
                              startDate: ad.startDate ? String(ad.startDate).slice(0, 10) : '',
                              endDate: ad.endDate ? String(ad.endDate).slice(0, 10) : '',
                            });
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="pp-sa-mini-btn"
                          onClick={async () => {
                            await adminPost('/api/super-admin/ads/save', { ...ad, active: !ad.active });
                            notify(`Ad ${ad.active ? 'paused' : 'activated'}.`);
                            onConfigUpdated?.();
                            void loadTab('ads');
                          }}
                        >
                          {ad.active ? 'Pause' : 'On'}
                        </button>
                        {confirmDeleteAdId === ad.id ? (
                          <button
                            type="button"
                            className="pp-sa-mini-btn is-danger"
                            onClick={async () => {
                              await adminPost('/api/super-admin/ads/delete', { id: ad.id });
                              setConfirmDeleteAdId(null);
                              notify('Ad permanently deleted.');
                              onConfigUpdated?.();
                              void loadTab('ads');
                            }}
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="pp-sa-mini-btn is-danger"
                            onClick={() => setConfirmDeleteAdId(ad.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {!loading && adsList.length === 0 && (
                  <p className="pp-sa-empty">No ad campaigns saved yet. All saved ads and stats persist across updates.</p>
                )}
              </div>
            </div>
          )}

          {/* ==================== 3. LIVE & PARTY MANAGEMENT ==================== */}
          {tab === 'live_party' && (
            <div className="pp-sa-section">
              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4>Global Broadcast Switches</h4>
                </div>
                <div className="pp-sa-btn-grid">
                  <button
                    type="button"
                    className={appSettings.liveEnabled ? 'pp-sa-btn is-success' : 'pp-sa-btn is-danger'}
                    onClick={() => {
                      const next = { ...appSettings, liveEnabled: !appSettings.liveEnabled };
                      setAppSettings(next);
                      void saveConfigSection('appSettings', next);
                    }}
                  >
                    <Video size={14} /> Global Live: {appSettings.liveEnabled ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    className={appSettings.partyEnabled ? 'pp-sa-btn is-success' : 'pp-sa-btn is-danger'}
                    onClick={() => {
                      const next = { ...appSettings, partyEnabled: !appSettings.partyEnabled };
                      setAppSettings(next);
                      void saveConfigSection('appSettings', next);
                    }}
                  >
                    <Radio size={14} /> Global Party: {appSettings.partyEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4>Active Party Rooms ({partyRooms.length})</h4>
                </div>
                {partyRooms.length ? (
                  <div className="pp-sa-list">
                    {partyRooms.map((r) => (
                      <div key={r.id} className="pp-sa-item-row">
                        <div>
                          <b>{r.title}</b>
                          <small>Host: {r.hostName} · {r.seats} Seats · {r.region} · {r.viewers} in room</small>
                        </div>
                        <button
                          type="button"
                          className="pp-sa-mini-btn is-danger"
                          onClick={async () => {
                            await adminPost('/api/super-admin/live-party/end', { kind: 'party', id: r.id });
                            notify(`Closed Party Room: ${r.title}`);
                            void loadTab('live_party');
                          }}
                        >
                          Force End
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No active Party Rooms right now.</p>
                )}
              </div>

              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4>Active Live Streams ({liveStreams.length})</h4>
                </div>
                {liveStreams.length ? (
                  <div className="pp-sa-list">
                    {liveStreams.map((l) => (
                      <div key={l.id} className="pp-sa-item-row">
                        <div>
                          <b>{l.title}</b>
                          <small>Host: {l.hostName} · {l.viewers} viewers</small>
                        </div>
                        <button
                          type="button"
                          className="pp-sa-mini-btn is-danger"
                          onClick={async () => {
                            await adminPost('/api/super-admin/live-party/end', { kind: 'live', id: l.id });
                            notify(`Ended Live Stream: ${l.title}`);
                            void loadTab('live_party');
                          }}
                        >
                          Force End
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No active Solo Live broadcasts right now.</p>
                )}
              </div>
            </div>
          )}

          {/* ==================== 4. REELS MANAGEMENT ==================== */}
          {tab === 'reels' && (
            <div className="pp-sa-section">
              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4>Uploaded Reels ({reels.length})</h4>
                </div>
                {reels.length ? (
                  <div className="pp-sa-list">
                    {reels.map((reel) => (
                      <div key={reel.id} className="pp-sa-item-row">
                        <div>
                          <b>{reel.caption || 'Untitled Reel'}</b>
                          <small>
                            By {reel.creatorName} · {reel.privacy} · {reel.status.toUpperCase()} · ❤ {reel.likes}
                          </small>
                        </div>
                        <div className="pp-sa-row-actions">
                          <button
                            type="button"
                            className="pp-sa-mini-btn"
                            onClick={async () => {
                              const nextAction = reel.status === 'hidden' ? 'publish' : 'hide';
                              await adminPost('/api/super-admin/reels/action', { reelId: reel.id, action: nextAction });
                              notify(`Reel ${nextAction === 'hide' ? 'hidden' : 'restored'}.`);
                              void loadTab('reels');
                            }}
                          >
                            {reel.status === 'hidden' ? 'Restore' : 'Hide'}
                          </button>
                          <button
                            type="button"
                            className="pp-sa-mini-btn is-danger"
                            onClick={async () => {
                              await adminPost('/api/super-admin/reels/action', { reelId: reel.id, action: 'delete' });
                              notify('Reel permanently deleted.');
                              void loadTab('reels');
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No Reels uploaded yet.</p>
                )}
              </div>
            </div>
          )}

          {/* ==================== 5. STORE MANAGEMENT ==================== */}
          {tab === 'store' && (
            <div className="pp-sa-section">
              <form
                className="pp-sa-card pp-sa-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newStore.name.trim()) return;
                  await adminPost('/api/super-admin/store/save', {
                    ...newStore,
                    coins: Number(newStore.coins || 1000),
                    active: true,
                  });
                  setNewStore({ name: '', category: 'VIP Frames', coins: '25000', badge: 'VIP', description: '' });
                  notify('Store item added!');
                  onConfigUpdated?.();
                  void loadTab('store');
                }}
              >
                <h4><Plus size={14} /> Add New Store Item</h4>
                <input
                  className="pp-sa-input"
                  value={newStore.name}
                  onChange={(e) => setNewStore({ ...newStore, name: e.target.value })}
                  placeholder="Item Name (e.g. Imperial Dragon Frame)"
                  required
                />
                <div className="pp-sa-btn-grid">
                  <select
                    className="pp-sa-input"
                    value={newStore.category}
                    onChange={(e) => setNewStore({ ...newStore, category: e.target.value })}
                  >
                    <option value="VIP Frames">VIP Frames</option>
                    <option value="Entry Effects">Entry Effects</option>
                    <option value="Room Themes">Room Themes</option>
                    <option value="Badges">Badges</option>
                    <option value="Special Packs">Special Packs</option>
                  </select>
                  <input
                    type="number"
                    className="pp-sa-input"
                    value={newStore.coins}
                    onChange={(e) => setNewStore({ ...newStore, coins: e.target.value })}
                    placeholder="Price in Coins"
                  />
                </div>
                <input
                  className="pp-sa-input"
                  value={newStore.description}
                  onChange={(e) => setNewStore({ ...newStore, description: e.target.value })}
                  placeholder="Short description"
                />
                <button type="submit" className="pp-sa-btn is-primary">Add Store Item</button>
              </form>

              <div className="pp-sa-list">
                {storeItems.map((item) => (
                  <div key={item.id} className="pp-sa-item-row">
                    <div>
                      <b>{item.name}</b>
                      <small>{item.category} · 🪙 {Number(item.coins || 0).toLocaleString()} Coins · {item.active !== false ? 'ACTIVE' : 'HIDDEN'}</small>
                    </div>
                    <div className="pp-sa-row-actions">
                      <button
                        type="button"
                        className="pp-sa-mini-btn"
                        onClick={async () => {
                          await adminPost('/api/super-admin/store/save', { ...item, active: item.active === false });
                          notify('Store item status updated.');
                          onConfigUpdated?.();
                          void loadTab('store');
                        }}
                      >
                        {item.active !== false ? 'Hide' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        className="pp-sa-mini-btn is-danger"
                        onClick={async () => {
                          await adminPost('/api/super-admin/store/delete', { id: item.id });
                          notify('Store item deleted.');
                          onConfigUpdated?.();
                          void loadTab('store');
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ==================== 6. AGENCY MANAGEMENT ==================== */}
          {tab === 'agencies' && (
            <AgencyCenterStudio
              adminPost={adminPost}
              notify={notify}
              onConfigUpdated={onConfigUpdated}
            />
          )}

          {/* ==================== 7. GIFT MANAGEMENT ==================== */}
          {tab === 'gifts' && (
            <GiftManagementStudio
              gifts={gifts}
              adminPost={adminPost}
              onReload={() => loadTab('gifts')}
              notify={notify}
            />
          )}

          {/* ==================== 7B. ENTRY EFFECTS STUDIO ==================== */}
          {tab === 'entry_effects' && (
            <EntryEffectStudio
              effects={entryEffects}
              adminPost={adminPost}
              onReload={() => loadTab('entry_effects')}
              notify={notify}
            />
          )}

          {/* ==================== 7B2. FUNNY SOUNDS STUDIO ==================== */}
          {tab === 'funny_sounds' && (
            <FunnySoundStudio
              sounds={funnySounds}
              adminPost={adminPost}
              onReload={() => loadTab('funny_sounds')}
              notify={notify}
            />
          )}

          {/* ==================== 7C. STORIES & REPORTS MODERATION ==================== */}
          {tab === 'stories_reports' && (
            <div className="pp-sa-section">
              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4><ShieldAlert size={15} /> Content &amp; User Reports ({reportsList.length})</h4>
                  <div className="pp-sa-filter-row" style={{ margin: 0 }}>
                    {(['all', 'open', 'resolved', 'dismissed'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        className={reportStatusFilter === st ? 'active' : ''}
                        onClick={() => setReportStatusFilter(st)}
                      >
                        {st.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
                {reportsList.length ? (
                  <div className="pp-sa-list">
                    {reportsList.map((rep) => (
                      <div key={rep.id} className="pp-sa-item-row">
                        <div>
                          <b>
                            [{String(rep.type || 'content').toUpperCase()}] {rep.reason} · {String(rep.status || 'open').toUpperCase()}
                          </b>
                          <small>
                            Reporter: {rep.reporterName}
                            {rep.targetId ? ` · Target: ${rep.targetId}` : ''}
                            {rep.createdAt ? ` · ${new Date(rep.createdAt).toLocaleString()}` : ''}
                          </small>
                          {rep.details && <small>{rep.details}</small>}
                        </div>
                        <div className="pp-sa-row-actions">
                          {rep.reelId && rep.status === 'open' && (
                            <button
                              type="button"
                              className="pp-sa-mini-btn is-danger"
                              onClick={async () => {
                                await adminPost('/api/super-admin/reports/resolve', {
                                  reportId: rep.id,
                                  status: 'resolved',
                                  removeReel: true,
                                  resolutionNote: 'Removed reported reel by Super Admin',
                                });
                                notify('Reported reel removed & report resolved.');
                                void loadTab('stories_reports');
                              }}
                            >
                              Remove Reel
                            </button>
                          )}
                          {rep.status === 'open' && (
                            <>
                              <button
                                type="button"
                                className="pp-sa-mini-btn is-success"
                                onClick={async () => {
                                  await adminPost('/api/super-admin/reports/resolve', {
                                    reportId: rep.id,
                                    status: 'resolved',
                                    resolutionNote: 'Resolved by Super Admin',
                                  });
                                  notify('Report marked resolved.');
                                  void loadTab('stories_reports');
                                }}
                              >
                                Resolve
                              </button>
                              <button
                                type="button"
                                className="pp-sa-mini-btn"
                                onClick={async () => {
                                  await adminPost('/api/super-admin/reports/resolve', {
                                    reportId: rep.id,
                                    status: 'dismissed',
                                    resolutionNote: 'Dismissed by Super Admin',
                                  });
                                  notify('Report dismissed.');
                                  void loadTab('stories_reports');
                                }}
                              >
                                Dismiss
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No moderation reports in this filter.</p>
                )}
              </div>

              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4><Sparkles size={15} /> Active 24h Stories ({storiesList.length})</h4>
                  <button type="button" className="pp-sa-mini-btn" onClick={() => void loadTab('stories_reports')}>
                    <RefreshCw size={12} /> Refresh
                  </button>
                </div>
                {storiesList.length ? (
                  <div className="pp-sa-list">
                    {storiesList.map((st) => (
                      <div key={st.id} className="pp-sa-item-row">
                        <div>
                          <b>
                            {st.ownerName} {st.active ? '(LIVE 24h)' : '(EXPIRED)'}
                          </b>
                          <small>
                            {st.text ? st.text.slice(0, 90) : `[${st.type} story]`} · {st.viewsCount} views
                            {st.createdAt ? ` · ${new Date(st.createdAt).toLocaleString()}` : ''}
                          </small>
                        </div>
                        <div className="pp-sa-row-actions">
                          <button
                            type="button"
                            className="pp-sa-mini-btn is-danger"
                            onClick={async () => {
                              await adminPost('/api/super-admin/stories/delete', { storyId: st.id });
                              notify(`Deleted story by ${st.ownerName}`);
                              void loadTab('stories_reports');
                            }}
                          >
                            <Trash2 size={12} /> Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No user stories found.</p>
                )}
              </div>
            </div>
          )}

          {/* ==================== 8. KYC & PAYOUTS ==================== */}
          {tab === 'kyc_payouts' && (
            <div className="pp-sa-section">
              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4>KYC Verification Queue ({kycSubmissions.length})</h4>
                </div>
                {kycSubmissions.length ? (
                  <div className="pp-sa-list">
                    {kycSubmissions.map((sub) => (
                      <div key={sub.uid} className="pp-sa-item-row">
                        <div>
                          <b>{sub.fullName || sub.displayName} ({sub.status.toUpperCase()})</b>
                          <small>CNIC: {sub.cnicNumber} · {sub.payoutMethod}: {sub.payoutMobile}</small>
                        </div>
                        <div className="pp-sa-row-actions">
                          <button
                            type="button"
                            className="pp-sa-mini-btn is-success"
                            onClick={async () => {
                              await adminPost('/api/admin/kyc/review', { targetUid: sub.uid, decision: 'approve' });
                              notify(`KYC Approved for ${sub.fullName}`);
                              void loadTab('kyc_payouts');
                            }}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className="pp-sa-mini-btn is-danger"
                            onClick={async () => {
                              await adminPost('/api/admin/kyc/review', { targetUid: sub.uid, decision: 'reject' });
                              notify(`KYC Rejected for ${sub.fullName}`);
                              void loadTab('kyc_payouts');
                            }}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No KYC submissions yet.</p>
                )}
              </div>

              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4>Diamond Withdrawal Management ({withdrawals.length})</h4>
                  <button type="button" className="pp-sa-mini-btn" onClick={() => void loadTab('kyc_payouts')}>
                    <RefreshCw size={12} /> Filter
                  </button>
                </div>
                <div className="pp-sa-wd-filters">
                  <input
                    className="pp-sa-input"
                    value={wdQuery}
                    onChange={(e) => setWdQuery(e.target.value)}
                    placeholder="Search User ID, username, email, account, ref…"
                  />
                  <select className="pp-sa-input" value={wdStatusFilter} onChange={(e) => setWdStatusFilter(e.target.value)}>
                    <option value="all">All Statuses</option>
                    <option value="pending">Pending</option>
                    <option value="under_review">Under Review</option>
                    <option value="approved">Approved</option>
                    <option value="processing">Processing</option>
                    <option value="paid">Paid</option>
                    <option value="rejected">Rejected</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                  <select className="pp-sa-input" value={wdMethodFilter} onChange={(e) => setWdMethodFilter(e.target.value)}>
                    <option value="all">All Methods</option>
                    <option value="Easypaisa">Easypaisa</option>
                    <option value="JazzCash">JazzCash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>
                {withdrawals.length ? (
                  <div className="pp-sa-list">
                    {withdrawals.map((req) => {
                      const isTerminal = ['paid', 'rejected', 'cancelled'].includes(String(req.status || ''));
                      const isExpanded = expandedWdId === req.id;
                      const reviewAction = async (nextStatus: string) => {
                        const reason = (wdReasonMap[req.id] || '').trim();
                        const paymentReference = (wdRefMap[req.id] || '').trim();
                        if ((nextStatus === 'rejected' || nextStatus === 'cancelled') && !reason) {
                          notify(`Enter a reason before marking "${nextStatus}".`);
                          return;
                        }
                        try {
                          await adminPost('/api/super-admin/withdrawals/review', {
                            requestId: req.id,
                            status: nextStatus,
                            reason,
                            paymentReference,
                          });
                          notify(`Withdrawal marked ${nextStatus.replace(/_/g, ' ').toUpperCase()}.`);
                          void loadTab('kyc_payouts');
                        } catch (err) {
                          notify(err instanceof Error ? err.message : 'Withdrawal update failed.');
                        }
                      };
                      return (
                        <div key={req.id} className="pp-sa-wd-card">
                          <div className="pp-sa-item-row">
                            <div>
                              <b>
                                {req.displayName} ({req.publicId}) · Rs. {Number(req.pkrAmount || 0).toLocaleString()}
                              </b>
                              <small>
                                {Number(req.diamonds || 0).toLocaleString()} 💎 · {req.method} · {req.accountTitle} ({req.accountNumber}){req.bankName ? ` · ${req.bankName}` : ''}
                              </small>
                              <small>
                                Status: <b>{String(req.status || 'pending').replace(/_/g, ' ').toUpperCase()}</b>
                                {req.refunded ? ' · Diamonds Refunded' : ''}
                                {req.paymentReference ? ` · Ref: ${req.paymentReference}` : ''}
                                {req.reason ? ` · Note: ${req.reason}` : ''}
                              </small>
                            </div>
                            <button
                              type="button"
                              className="pp-sa-mini-btn"
                              onClick={() => setExpandedWdId(isExpanded ? null : req.id)}
                            >
                              {isExpanded ? 'Hide' : 'Manage'}
                            </button>
                          </div>
                          {isExpanded && (
                            <div className="pp-sa-wd-controls">
                              {!isTerminal ? (
                                <>
                                  <div className="pp-sa-btn-grid">
                                    <input
                                      className="pp-sa-input"
                                      value={wdRefMap[req.id] || ''}
                                      onChange={(e) => setWdRefMap((m) => ({ ...m, [req.id]: e.target.value }))}
                                      placeholder="Payment Reference / Tx ID (for Processing / Paid)"
                                    />
                                    <input
                                      className="pp-sa-input"
                                      value={wdReasonMap[req.id] || ''}
                                      onChange={(e) => setWdReasonMap((m) => ({ ...m, [req.id]: e.target.value }))}
                                      placeholder="Reason / Admin Note (required for Reject / Cancel)"
                                    />
                                  </div>
                                  <div className="pp-sa-row-actions">
                                    {req.status === 'pending' && (
                                      <button type="button" className="pp-sa-mini-btn" onClick={() => void reviewAction('under_review')}>
                                        Under Review
                                      </button>
                                    )}
                                    {(req.status === 'pending' || req.status === 'under_review') && (
                                      <button type="button" className="pp-sa-mini-btn" onClick={() => void reviewAction('approved')}>
                                        Approve
                                      </button>
                                    )}
                                    {(req.status === 'pending' || req.status === 'under_review' || req.status === 'approved') && (
                                      <button type="button" className="pp-sa-mini-btn" onClick={() => void reviewAction('processing')}>
                                        Processing
                                      </button>
                                    )}
                                    <button type="button" className="pp-sa-mini-btn is-success" onClick={() => void reviewAction('paid')}>
                                      Mark Paid
                                    </button>
                                    <button type="button" className="pp-sa-mini-btn is-danger" onClick={() => void reviewAction('rejected')}>
                                      Reject & Refund
                                    </button>
                                    {req.status !== 'processing' && (
                                      <button type="button" className="pp-sa-mini-btn is-danger" onClick={() => void reviewAction('cancelled')}>
                                        Cancel & Refund
                                      </button>
                                    )}
                                  </div>
                                </>
                              ) : (
                                <small className="pp-sa-terminal-note">
                                  Finalized ({String(req.status).toUpperCase()}). Terminal withdrawals cannot be paid twice or re-refunded.
                                </small>
                              )}
                              {Array.isArray(req.statusHistory) && req.statusHistory.length > 0 && (
                                <div className="pp-sa-wd-history">
                                  <b>Status History</b>
                                  {req.statusHistory.map((h: any, idx: number) => (
                                    <small key={idx}>
                                      • {String(h.status || '').toUpperCase()} {h.actorEmail ? `by ${h.actorEmail}` : ''} {h.at ? `(${new Date(h.at).toLocaleString()})` : ''}{h.note ? ` — ${h.note}` : ''}
                                    </small>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No withdrawal requests match these filters.</p>
                )}
              </div>
            </div>
          )}

          {/* ==================== FINANCE & COMMISSION REPORT ==================== */}
          {tab === 'finance' && (
            <div className="pp-sa-section">
              <div className="pp-sa-card">
                <div className="pp-sa-card-head">
                  <h4>Gift Revenue, 60/40 Commission & Payout Report</h4>
                  <button type="button" className="pp-sa-mini-btn" onClick={() => void loadTab('finance')}>
                    <RefreshCw size={12} /> Refresh
                  </button>
                </div>
                <div className="pp-sa-finance-periods">
                  {([
                    ['today', 'Today'],
                    ['yesterday', 'Yesterday'],
                    ['7d', 'Last 7d'],
                    ['30d', 'Last 30d'],
                    ['all', 'All Time'],
                    ['custom', 'Custom'],
                  ] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`pp-sa-mini-btn ${financePeriod === id ? 'is-success' : ''}`}
                      onClick={() => setFinancePeriod(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {financePeriod === 'custom' && (
                  <div className="pp-sa-btn-grid">
                    <label>
                      <span>Start Date</span>
                      <input type="date" className="pp-sa-input" value={financeStartDate} onChange={(e) => setFinanceStartDate(e.target.value)} />
                    </label>
                    <label>
                      <span>End Date</span>
                      <input type="date" className="pp-sa-input" value={financeEndDate} onChange={(e) => setFinanceEndDate(e.target.value)} />
                    </label>
                  </div>
                )}
                <div className="pp-sa-btn-grid">
                  <input
                    className="pp-sa-input"
                    value={financeUserFilter}
                    onChange={(e) => setFinanceUserFilter(e.target.value)}
                    placeholder="Filter by User UID / Name…"
                  />
                  <input
                    className="pp-sa-input"
                    value={financeTxFilter}
                    onChange={(e) => setFinanceTxFilter(e.target.value)}
                    placeholder="Filter by Transaction ID…"
                  />
                </div>
                <button type="button" className="pp-sa-primary-btn" onClick={() => void loadTab('finance')}>
                  <Search size={14} /> Apply Financial Report Filters
                </button>
              </div>

              {financeReport?.summary && (
                <div className="pp-sa-kpi-grid">
                  <div className="pp-sa-kpi">
                    <span>Total Coins Spent on Gifts</span>
                    <strong>{Number(financeReport.summary.totalCoinsSpentOnGifts || 0).toLocaleString()}</strong>
                  </div>
                  <div className="pp-sa-kpi">
                    <span>60% Recipient Diamonds Credited</span>
                    <strong>{Number(financeReport.summary.totalDiamondsCredited || 0).toLocaleString()} 💎</strong>
                  </div>
                  <div className="pp-sa-kpi">
                    <span>40% Platform Commission Earned</span>
                    <strong>{Number(financeReport.summary.totalPlatformCommissionCoins || 0).toLocaleString()} Coins</strong>
                  </div>
                  <div className="pp-sa-kpi">
                    <span>Gift Tx (Combo / Multi)</span>
                    <strong>
                      {Number(financeReport.summary.totalGiftTransactions || 0).toLocaleString()} ({Number(financeReport.summary.comboGiftTransactions || 0)} / {Number(financeReport.summary.multiRecipientTransactions || 0)})
                    </strong>
                  </div>
                  <div className="pp-sa-kpi">
                    <span>Diamonds Exchanged → Coins</span>
                    <strong>{Number(financeReport.summary.totalDiamondsExchangedToCoins || 0).toLocaleString()} 💎</strong>
                  </div>
                  <div className="pp-sa-kpi">
                    <span>Withdrawals Pending / Active</span>
                    <strong>
                      {Number(financeReport.summary.totalDiamondsWithdrawnPending || 0).toLocaleString()} 💎 (Rs. {Number(financeReport.summary.totalWithdrawPkrPending || 0).toLocaleString()})
                    </strong>
                  </div>
                  <div className="pp-sa-kpi">
                    <span>Withdrawals Paid</span>
                    <strong>
                      {Number(financeReport.summary.totalDiamondsWithdrawnPaid || 0).toLocaleString()} 💎 (Rs. {Number(financeReport.summary.totalWithdrawPkrPaid || 0).toLocaleString()})
                    </strong>
                  </div>
                  <div className="pp-sa-kpi">
                    <span>Withdrawals Rejected / Cancelled</span>
                    <strong>{Number(financeReport.summary.totalDiamondsWithdrawnRejected || 0).toLocaleString()} 💎</strong>
                  </div>
                </div>
              )}

              <div className="pp-sa-card">
                <h4>Recorded Gift Commission Ledger ({financeReport?.recentGiftTransactions?.length || 0})</h4>
                <small>All figures are aggregated directly from recorded database ledger entries (never recalculated).</small>
                {Array.isArray(financeReport?.recentGiftTransactions) && financeReport.recentGiftTransactions.length > 0 ? (
                  <div className="pp-sa-list">
                    {financeReport.recentGiftTransactions.map((tx: any) => (
                      <div key={tx.id} className="pp-sa-item-row">
                        <div>
                          <b>
                            {tx.giftName} x{tx.comboQuantity} ({tx.recipientCount} rec) · {tx.roomType.toUpperCase()}
                          </b>
                          <small>
                            By {tx.senderName} · Tx: {tx.transactionId.slice(0, 12)} · {tx.createdAt ? new Date(tx.createdAt).toLocaleString() : '—'}
                          </small>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <b>{Number(tx.totalCoins || 0).toLocaleString()} Coins</b>
                          <small>
                            60%: {Number(tx.recipientDiamonds || 0).toLocaleString()} 💎 · 40%: {Number(tx.platformCommission || 0).toLocaleString()}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No gift transactions recorded in this period.</p>
                )}
              </div>
            </div>
          )}

          {/* ==================== 9. APP SETTINGS ==================== */}
          {tab === 'settings' && (
            <form
              className="pp-sa-section pp-sa-card pp-sa-form"
              onSubmit={(e) => {
                e.preventDefault();
                void saveConfigSection('appSettings', appSettings);
              }}
            >
              <h4>Global App Settings</h4>
              <label>
                <span>App Name</span>
                <input
                  className="pp-sa-input"
                  value={appSettings.appName || ''}
                  onChange={(e) => setAppSettings({ ...appSettings, appName: e.target.value })}
                />
              </label>
              <label>
                <span>Global Announcement Banner</span>
                <input
                  className="pp-sa-input"
                  value={appSettings.announcementBanner || ''}
                  onChange={(e) => setAppSettings({ ...appSettings, announcementBanner: e.target.value })}
                  placeholder="Optional banner shown to users"
                />
              </label>
              <div className="pp-sa-btn-grid">
                <label>
                  <span>Referral Reward (💎)</span>
                  <input
                    type="number"
                    className="pp-sa-input"
                    value={appSettings.shareEarnRewardDiamonds ?? 500}
                    onChange={(e) => setAppSettings({ ...appSettings, shareEarnRewardDiamonds: Number(e.target.value) })}
                  />
                </label>
                <label>
                  <span>Min Withdraw (💎)</span>
                  <input
                    type="number"
                    className="pp-sa-input"
                    value={appSettings.minWithdrawDiamonds ?? 10000}
                    onChange={(e) => setAppSettings({ ...appSettings, minWithdrawDiamonds: Number(e.target.value) })}
                  />
                </label>
              </div>
              <div className="pp-sa-btn-grid">
                <label>
                  <span>Withdrawal Rate (Diamonds per 1 PKR)</span>
                  <input
                    type="number"
                    min={1}
                    className="pp-sa-input"
                    value={appSettings.withdrawDiamondsPerPkr ?? 10}
                    onChange={(e) => setAppSettings({ ...appSettings, withdrawDiamondsPerPkr: Math.max(1, Number(e.target.value)) })}
                  />
                </label>
                <label className="pp-sa-check-row" style={{ alignSelf: 'end', paddingBottom: 8 }}>
                  <input
                    type="checkbox"
                    checked={appSettings.withdrawEnabled !== false}
                    onChange={(e) => setAppSettings({ ...appSettings, withdrawEnabled: e.target.checked })}
                  />
                  <span>Enable Withdrawals</span>
                </label>
              </div>
              <small style={{ opacity: 0.72 }}>
                Withdrawal rate only controls Diamond-to-PKR payouts. Diamond-to-Coin exchange remains fixed at 1 Diamond = 1 Coin.
              </small>
              <label className="pp-sa-check-row">
                <input
                  type="checkbox"
                  checked={Boolean(appSettings.maintenanceMode)}
                  onChange={(e) => setAppSettings({ ...appSettings, maintenanceMode: e.target.checked })}
                />
                <span>Maintenance Mode (Non-admin users see maintenance screen)</span>
              </label>
              <input
                className="pp-sa-input"
                value={appSettings.maintenanceMessage || ''}
                onChange={(e) => setAppSettings({ ...appSettings, maintenanceMessage: e.target.value })}
                placeholder="Maintenance notice message"
              />
              <label className="pp-sa-check-row">
                <input
                  type="checkbox"
                  checked={appSettings.liveEnabled !== false}
                  onChange={(e) => setAppSettings({ ...appSettings, liveEnabled: e.target.checked })}
                />
                <span>Live Broadcasting Enabled</span>
              </label>
              <label className="pp-sa-check-row">
                <input
                  type="checkbox"
                  checked={appSettings.partyEnabled !== false}
                  onChange={(e) => setAppSettings({ ...appSettings, partyEnabled: e.target.checked })}
                />
                <span>Party Rooms Enabled</span>
              </label>
              <label className="pp-sa-check-row">
                <input
                  type="checkbox"
                  checked={appSettings.reelsEnabled !== false}
                  onChange={(e) => setAppSettings({ ...appSettings, reelsEnabled: e.target.checked })}
                />
                <span>Reels Uploads Enabled</span>
              </label>
              <label className="pp-sa-check-row">
                <input
                  type="checkbox"
                  checked={appSettings.dailyCheckinEnabled !== false}
                  onChange={(e) => setAppSettings({ ...appSettings, dailyCheckinEnabled: e.target.checked })}
                />
                <span>Daily Check-In Enabled</span>
              </label>

              <div className="pp-sa-control-group" style={{ marginTop: 6 }}>
                <h5><Crown size={14} /> VIP Entry Banners, Stories, Flags &amp; Feature Controls</h5>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={appSettings.vipEntryBannersEnabled !== false}
                    onChange={(e) => setAppSettings({ ...appSettings, vipEntryBannersEnabled: e.target.checked })}
                  />
                  <span>VIP / SVIP Winged Entry Banners Enabled (Party, Solo &amp; PK)</span>
                </label>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={appSettings.entryAnimationsEnabled !== false}
                    onChange={(e) => setAppSettings({ ...appSettings, entryAnimationsEnabled: e.target.checked })}
                  />
                  <span>Entry Ride Animations Enabled (Lower-30% Car / Horse / WebM / SVGA / PNG)</span>
                </label>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={appSettings.storiesEnabled !== false}
                    onChange={(e) => setAppSettings({ ...appSettings, storiesEnabled: e.target.checked })}
                  />
                  <span>24-Hour Stories Feature Enabled</span>
                </label>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={appSettings.profileFlagsEnabled !== false}
                    onChange={(e) => setAppSettings({ ...appSettings, profileFlagsEnabled: e.target.checked })}
                  />
                  <span>Show User Country Flags on Profile &amp; Entry Banners</span>
                </label>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={appSettings.customCoinsEnabled !== false}
                    onChange={(e) => setAppSettings({ ...appSettings, customCoinsEnabled: e.target.checked })}
                  />
                  <span>Wallet Custom Coin Amount Recharge Enabled</span>
                </label>
                <div className="pp-sa-btn-grid">
                  <label>
                    <span>Min Custom Coins</span>
                    <input
                      type="number"
                      min={100}
                      className="pp-sa-input"
                      value={appSettings.minCustomCoins ?? 1000}
                      onChange={(e) => setAppSettings({ ...appSettings, minCustomCoins: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    <span>Max Custom Coins</span>
                    <input
                      type="number"
                      min={1000}
                      className="pp-sa-input"
                      value={appSettings.maxCustomCoins ?? 5000000}
                      onChange={(e) => setAppSettings({ ...appSettings, maxCustomCoins: Number(e.target.value) })}
                    />
                  </label>
                </div>
                <div className="pp-sa-btn-grid">
                  <label className="pp-sa-check-row">
                    <input
                      type="checkbox"
                      checked={appSettings.pkRankingsEnabled !== false}
                      onChange={(e) => setAppSettings({ ...appSettings, pkRankingsEnabled: e.target.checked })}
                    />
                    <span>PK Rankings Leaderboard</span>
                  </label>
                  <label className="pp-sa-check-row">
                    <input
                      type="checkbox"
                      checked={appSettings.agencyRankingsEnabled !== false}
                      onChange={(e) => setAppSettings({ ...appSettings, agencyRankingsEnabled: e.target.checked })}
                    />
                    <span>Top Agencies Leaderboard</span>
                  </label>
                </div>
                <div className="pp-sa-btn-grid">
                  <label>
                    <span>Default App Language</span>
                    <select
                      className="pp-sa-input"
                      value={appSettings.defaultLanguage || 'en'}
                      onChange={(e) => setAppSettings({ ...appSettings, defaultLanguage: e.target.value })}
                    >
                      {LANGUAGE_OPTIONS.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.nativeName} ({l.name})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Default User Country</span>
                    <select
                      className="pp-sa-input"
                      value={appSettings.defaultCountryCode || 'PK'}
                      onChange={(e) => setAppSettings({ ...appSettings, defaultCountryCode: e.target.value })}
                    >
                      {COUNTRY_OPTIONS.map((c) => (
                        <option key={c.code} value={c.code}>
                          {countryCodeToFlag(c.code)} {c.name} ({c.code})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              <div className="pp-sa-control-group" style={{ marginTop: 6 }}>
                <h5>Official WhatsApp Channel (User Settings)</h5>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={Boolean(appSettings.whatsappChannelEnabled)}
                    onChange={(e) => setAppSettings({ ...appSettings, whatsappChannelEnabled: e.target.checked })}
                  />
                  <span>Enable Official WhatsApp Channel Button in Settings</span>
                </label>
                <input
                  className="pp-sa-input"
                  value={appSettings.whatsappChannelUrl || ''}
                  onChange={(e) => setAppSettings({ ...appSettings, whatsappChannelUrl: e.target.value })}
                  placeholder="https://whatsapp.com/channel/..."
                />
              </div>

              <button type="submit" className="pp-sa-btn is-primary" disabled={Boolean(busyKey)}>
                <Save size={14} /> Save App Settings
              </button>
            </form>
          )}

          {/* ==================== 10. APIs & INTEGRATIONS ==================== */}
          {tab === 'apis' && (
            <div className="pp-sa-section">
              <div className="pp-sa-card">
                <h4><Lock size={14} /> Connected Server APIs (Secrets Protected Server-Side)</h4>
                <div className="pp-sa-kv-list">
                  <div><small>Firebase Project</small><b>{systemApis?.firebaseProject || '—'}</b></div>
                  <div><small>Firestore Mode</small><b>{systemApis?.firestoreMode || '—'}</b></div>
                  <div><small>Agora Live Audio/Video</small><b>{systemApis?.agoraConfigured ? `Configured (${systemApis.agoraAppIdMasked})` : 'Not Configured'}</b></div>
                  <div><small>Cloudflare R2 Media</small><b>{systemApis?.r2Configured ? `Configured (${systemApis.r2Bucket})` : 'Not Configured'}</b></div>
                  <div><small>Server Uptime</small><b>{systemApis?.uptimeSeconds ?? 0}s · Node {systemApis?.nodeVersion || ''}</b></div>
                </div>
              </div>

              <form
                className="pp-sa-card pp-sa-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveConfigSection('apisConfig', apisConfig);
                }}
              >
                <h4>Public Endpoints &amp; Service Toggles</h4>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={apisConfig.agoraEnabled !== false}
                    onChange={(e) => setApisConfig({ ...apisConfig, agoraEnabled: e.target.checked })}
                  />
                  <span>Agora RTC Audio/Video Enabled</span>
                </label>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={apisConfig.r2MediaEnabled !== false}
                    onChange={(e) => setApisConfig({ ...apisConfig, r2MediaEnabled: e.target.checked })}
                  />
                  <span>R2 Media Storage Enabled</span>
                </label>
                <label className="pp-sa-check-row">
                  <input
                    type="checkbox"
                    checked={apisConfig.pwaEnabled !== false}
                    onChange={(e) => setApisConfig({ ...apisConfig, pwaEnabled: e.target.checked })}
                  />
                  <span>Mobile PWA Install Enabled</span>
                </label>
                <label>
                  <span>Official Website URL (HTTPS)</span>
                  <input
                    className="pp-sa-input"
                    value={apisConfig.officialWebsite || ''}
                    onChange={(e) => setApisConfig({ ...apisConfig, officialWebsite: e.target.value })}
                    placeholder="https://pardaisparty.com"
                  />
                </label>
                <label>
                  <span>Public Media CDN Base URL (HTTPS)</span>
                  <input
                    className="pp-sa-input"
                    value={apisConfig.cdnBaseUrl || ''}
                    onChange={(e) => setApisConfig({ ...apisConfig, cdnBaseUrl: e.target.value })}
                    placeholder="https://cdn.pardaisparty.com"
                  />
                </label>
                <button type="submit" className="pp-sa-btn is-primary" disabled={Boolean(busyKey)}>
                  <Save size={14} /> Save API Config
                </button>
              </form>
            </div>
          )}

          {/* ==================== 11. ABOUT APP ==================== */}
          {tab === 'about' && (
            <form
              className="pp-sa-section pp-sa-card pp-sa-form"
              onSubmit={(e) => {
                e.preventDefault();
                void saveConfigSection('aboutApp', aboutApp);
              }}
            >
              <h4>About Pardais Party Configuration</h4>
              <div className="pp-sa-btn-grid">
                <label>
                  <span>App Version</span>
                  <input
                    className="pp-sa-input"
                    value={aboutApp.version || ''}
                    onChange={(e) => setAboutApp({ ...aboutApp, version: e.target.value })}
                  />
                </label>
                <label>
                  <span>Tagline</span>
                  <input
                    className="pp-sa-input"
                    value={aboutApp.tagline || ''}
                    onChange={(e) => setAboutApp({ ...aboutApp, tagline: e.target.value })}
                  />
                </label>
              </div>
              <label>
                <span>About Description</span>
                <textarea
                  rows={4}
                  className="pp-sa-input"
                  value={aboutApp.description || ''}
                  onChange={(e) => setAboutApp({ ...aboutApp, description: e.target.value })}
                />
              </label>
              <div className="pp-sa-btn-grid">
                <label>
                  <span>Support Email</span>
                  <input
                    className="pp-sa-input"
                    value={aboutApp.supportEmail || ''}
                    onChange={(e) => setAboutApp({ ...aboutApp, supportEmail: e.target.value })}
                  />
                </label>
                <label>
                  <span>Support WhatsApp</span>
                  <input
                    className="pp-sa-input"
                    value={aboutApp.supportWhatsapp || ''}
                    onChange={(e) => setAboutApp({ ...aboutApp, supportWhatsapp: e.target.value })}
                    placeholder="+92..."
                  />
                </label>
              </div>
              <label>
                <span>Copyright Text</span>
                <input
                  className="pp-sa-input"
                  value={aboutApp.copyright || ''}
                  onChange={(e) => setAboutApp({ ...aboutApp, copyright: e.target.value })}
                />
              </label>
              <button type="submit" className="pp-sa-btn is-primary" disabled={Boolean(busyKey)}>
                <Save size={14} /> Save About Info
              </button>
            </form>
          )}

          {/* ==================== 12. PK BATTLES MANAGEMENT ==================== */}
          {tab === 'pk_battles' && (
            <div className="pp-sa-section">
              <div className="pp-sa-stats-grid">
                <div className="pp-sa-stat-card">
                  <span><Swords size={14} /> Active PK Matches</span>
                  <strong>{Number(pkOverview?.kpis?.activeMatchesCount || 0).toLocaleString()}</strong>
                </div>
                <div className="pp-sa-stat-card">
                  <span><Trophy size={14} /> Completed / Cancelled</span>
                  <strong>
                    {Number(pkOverview?.kpis?.completedMatchesCount || 0).toLocaleString()} / {Number(pkOverview?.kpis?.cancelledMatchesCount || 0).toLocaleString()}
                  </strong>
                </div>
                <div className="pp-sa-stat-card">
                  <span><Coins size={14} /> Total PK Gift Coins</span>
                  <strong>{Number(pkOverview?.kpis?.totalPkGiftCoins || 0).toLocaleString()}</strong>
                </div>
                <div className="pp-sa-stat-card">
                  <span><Sparkles size={14} /> Double Tap Score</span>
                  <strong>
                    {Number(pkOverview?.kpis?.totalDoubleTapScore || 0).toLocaleString()}
                    <small style={{ display: 'block', fontSize: 11, opacity: 0.72 }}>
                      {Number(pkOverview?.kpis?.totalDoubleTapEvents || 0).toLocaleString()} valid taps
                    </small>
                  </strong>
                </div>
                <div className="pp-sa-stat-card">
                  <span><Zap size={14} /> 3X Bonus Score</span>
                  <strong>{Number(pkOverview?.kpis?.total3xBonusScore || 0).toLocaleString()}</strong>
                </div>
                <div className="pp-sa-stat-card">
                  <span><Flame size={14} /> Boosters Issued / Used</span>
                  <strong>
                    {Number(pkOverview?.kpis?.boostersIssued || 0).toLocaleString()} / {Number(pkOverview?.kpis?.boostersActivated || 0).toLocaleString()}
                  </strong>
                </div>
              </div>

              {/* Super Admin PK Rules Configuration */}
              <form
                className="pp-sa-card pp-sa-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setPkConfigSaving(true);
                  try {
                    const res = await adminPost('/api/super-admin/pk/config/save', {
                      matchDurationSec: Number(pkConfigForm.matchDurationSec),
                      auto3xStartElapsedSec: Number(pkConfigForm.auto3xStartElapsedSec),
                      auto3xDurationSec: Number(pkConfigForm.auto3xDurationSec),
                      auto3xMultiplier: Number(pkConfigForm.auto3xMultiplier),
                      doubleTapBasePoints: Number(pkConfigForm.doubleTapBasePoints),
                      boosterDurationSec: Number(pkConfigForm.boosterDurationSec),
                      boosterMultiplier: Number(pkConfigForm.boosterMultiplier),
                      maxMultiplier: Number(pkConfigForm.maxMultiplier),
                      hostWinBoosterThresholdCoins: Number(pkConfigForm.hostWinBoosterThresholdCoins),
                      gifterMilestoneCoins: Number(pkConfigForm.gifterMilestoneCoins),
                      gloveAssetUrl: pkConfigForm.gloveAssetUrl.trim(),
                    });
                    notify('PK Battle rules saved permanently!');
                    if (res.data?.pkConfig) {
                      setPkOverview((prev: any) => (prev ? { ...prev, pkConfig: res.data.pkConfig } : prev));
                    }
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Failed to save PK config.');
                  } finally {
                    setPkConfigSaving(false);
                  }
                }}
              >
                <h4>Super Admin PK Rules &amp; Booster Configuration</h4>
                <small className="pp-sa-muted">
                  Controls PK timing, Auto 3X window, 30s Glove Boosters, and thresholds. Financial 60% Host / 40% Platform wallet rules remain locked and unaffected by PK multipliers.
                </small>
                <div className="pp-sa-btn-grid">
                  <label>
                    <span>PK Match Duration (sec · default 300)</span>
                    <input
                      type="number"
                      min={60}
                      max={3600}
                      className="pp-sa-input"
                      value={pkConfigForm.matchDurationSec}
                      onChange={(e) => setPkConfigForm({ ...pkConfigForm, matchDurationSec: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>Auto 3X Start Elapsed (sec · default 120 = 03:00 left)</span>
                    <input
                      type="number"
                      min={0}
                      max={3500}
                      className="pp-sa-input"
                      value={pkConfigForm.auto3xStartElapsedSec}
                      onChange={(e) => setPkConfigForm({ ...pkConfigForm, auto3xStartElapsedSec: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>Auto 3X Duration (sec · default 60)</span>
                    <input
                      type="number"
                      min={0}
                      max={600}
                      className="pp-sa-input"
                      value={pkConfigForm.auto3xDurationSec}
                      onChange={(e) => setPkConfigForm({ ...pkConfigForm, auto3xDurationSec: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>Glove Booster Duration (sec · default 30)</span>
                    <input
                      type="number"
                      min={5}
                      max={300}
                      className="pp-sa-input"
                      value={pkConfigForm.boosterDurationSec}
                      onChange={(e) => setPkConfigForm({ ...pkConfigForm, boosterDurationSec: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>Host Win Booster Threshold (Coins · strictly &gt; 10,000)</span>
                    <input
                      type="number"
                      min={0}
                      className="pp-sa-input"
                      value={pkConfigForm.hostWinBoosterThresholdCoins}
                      onChange={(e) => setPkConfigForm({ ...pkConfigForm, hostWinBoosterThresholdCoins: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>Gifter Milestone Booster (Coins · &gt;= 50,000)</span>
                    <input
                      type="number"
                      min={100}
                      className="pp-sa-input"
                      value={pkConfigForm.gifterMilestoneCoins}
                      onChange={(e) => setPkConfigForm({ ...pkConfigForm, gifterMilestoneCoins: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>Max Multiplier Cap (No Stacking · default 3)</span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      className="pp-sa-input"
                      value={pkConfigForm.maxMultiplier}
                      onChange={(e) => setPkConfigForm({ ...pkConfigForm, maxMultiplier: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>Double Tap Base Points (default 3)</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      className="pp-sa-input"
                      value={pkConfigForm.doubleTapBasePoints}
                      onChange={(e) => setPkConfigForm({ ...pkConfigForm, doubleTapBasePoints: e.target.value })}
                    />
                  </label>
                </div>
                <label>
                  <span>Optional Custom Lightning Glove Asset URL (HTTPS)</span>
                  <input
                    className="pp-sa-input"
                    value={pkConfigForm.gloveAssetUrl}
                    onChange={(e) => setPkConfigForm({ ...pkConfigForm, gloveAssetUrl: e.target.value })}
                    placeholder="https://... (leave blank for built-in electric lightning glove)"
                  />
                </label>
                <button type="submit" className="pp-sa-btn is-primary" disabled={pkConfigSaving}>
                  <Save size={14} /> {pkConfigSaving ? 'Saving PK Rules…' : 'Save PK Configuration'}
                </button>
              </form>

              {/* Recent PK Matches */}
              <div className="pp-sa-card">
                <h4>PK Matches (Active · Completed · Cancelled)</h4>
                {!pkOverview?.matches?.length ? (
                  <p className="pp-sa-empty">No PK matches recorded yet.</p>
                ) : (
                  <div className="pp-sa-list">
                    {pkOverview.matches.slice(0, 25).map((m: any) => (
                      <div key={m.id} className="pp-sa-row">
                        <div className="pp-sa-row-main">
                          <b>
                            {m.leftHostName} ({Number(m.leftScore).toLocaleString()}) VS {m.rightHostName} ({Number(m.rightScore).toLocaleString()})
                          </b>
                          <small>
                            Status: <b>{m.status}</b>
                            {m.winnerSide ? ` · Winner: ${m.winnerSide}` : ''}
                            {m.hostWinBoosterAwarded ? ' · 🥊 Host Booster Awarded' : ''}
                            {' · '}Gift Coins: {(Number(m.leftGiftCoins) + Number(m.rightGiftCoins)).toLocaleString()}
                            {' · '}Double Taps: {(Number(m.leftDoubleTapEvents) + Number(m.rightDoubleTapEvents)).toLocaleString()} (Score {(Number(m.leftDoubleTapScore) + Number(m.rightDoubleTapScore)).toLocaleString()})
                            {' · '}3X Bonus: {(Number(m.leftBonus3xScore) + Number(m.rightBonus3xScore)).toLocaleString()}
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Winning Streaks */}
              <div className="pp-sa-card">
                <h4>Host Winning Streaks Leaderboard</h4>
                {!pkOverview?.winningStreaks?.length ? (
                  <p className="pp-sa-empty">No host winning streak records yet.</p>
                ) : (
                  <div className="pp-sa-list">
                    {pkOverview.winningStreaks.slice(0, 20).map((s: any) => (
                      <div key={s.uid} className="pp-sa-row">
                        <div className="pp-sa-row-main">
                          <b>{s.displayName}</b>
                          <small>
                            🔥 Current Streak: <b>{s.currentStreak}</b> · 🏆 Highest: <b>{s.highestStreak}</b> · {s.totalWins}W / {s.totalLosses}L / {s.totalDraws}D
                          </small>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Booster Issuance & Activation Records */}
              <div className="pp-sa-card">
                <h4>Host Win &amp; Gifter Milestone Booster Records</h4>
                {!(pkOverview?.hostWinBoosterRecords?.length || pkOverview?.gifterMilestoneRecords?.length || pkOverview?.boosterActivations?.length) ? (
                  <p className="pp-sa-empty">No booster rewards or activations recorded yet.</p>
                ) : (
                  <div className="pp-sa-list">
                    {[
                      ...(pkOverview?.hostWinBoosterRecords || []),
                      ...(pkOverview?.gifterMilestoneRecords || []),
                      ...(pkOverview?.boosterActivations || []),
                    ]
                      .sort((a: any, b: any) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0))
                      .slice(0, 30)
                      .map((ev: any) => (
                        <div key={ev.id} className="pp-sa-row">
                          <div className="pp-sa-row-main">
                            <b>
                              {ev.displayName} · {ev.boosterType === 'host_win' ? '🥊 Host Win Booster' : '⚡ Gifter Milestone Booster'} ({ev.action})
                            </b>
                            <small>
                              {ev.action === 'activated'
                                ? `Activated ${ev.durationSec}s 3X for ${ev.targetHostName || ev.targetSide}`
                                : ev.boosterType === 'host_win'
                                  ? `Won with ${Number(ev.winningBaseGiftCoins || 0).toLocaleString()} base gift Coins`
                                  : `Gifted ${Number(ev.cumulativeActualCoins || 0).toLocaleString()} actual Coins in match`}
                              {ev.createdAt ? ` · ${new Date(ev.createdAt).toLocaleString()}` : ''}
                            </small>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'coin_payments' && (
            <CoinPaymentsStudio notify={notify} />
          )}
        </div>
      </section>
    </div>
  );
}

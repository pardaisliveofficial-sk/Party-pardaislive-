import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  Building2,
  Check,
  Coins,
  Crown,
  Diamond,
  Film,
  Gift,
  Info,
  KeyRound,
  LayoutDashboard,
  Lock,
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
  Trash2,
  Unlock,
  Users,
  Video,
  Wallet,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { api } from '../lib/apiClient';
import { isSuperAdminEmail } from '../lib/superAdmin';

type AdminTab =
  | 'dashboard'
  | 'users'
  | 'live_party'
  | 'reels'
  | 'store'
  | 'agencies'
  | 'gifts'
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
  { id: 'users', label: 'Users', icon: Users },
  { id: 'live_party', label: 'Live & Party', icon: Radio },
  { id: 'reels', label: 'Reels', icon: Film },
  { id: 'store', label: 'Store', icon: ShoppingBag },
  { id: 'agencies', label: 'Agencies', icon: Building2 },
  { id: 'gifts', label: 'Gifts', icon: Gift },
  { id: 'kyc_payouts', label: 'KYC & Payouts', icon: ShieldCheck },
  { id: 'settings', label: 'App Settings', icon: Settings },
  { id: 'apis', label: 'APIs', icon: KeyRound },
  { id: 'about', label: 'About', icon: Info },
];

export function SuperAdminPanel({ onClose, onConfigUpdated, notify }: Props) {
  const currentUser = auth.currentUser;
  const authorized = isSuperAdminEmail(currentUser?.email);

  const [tab, setTab] = useState<AdminTab>('dashboard');
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState('');

  // Dashboard
  const [stats, setStats] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  // Users Management
  const [users, setUsers] = useState<any[]>([]);
  const [userQuery, setUserQuery] = useState('');
  const [userFilter, setUserFilter] = useState('all');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [banReason, setBanReason] = useState('');
  const [suspendHours, setSuspendHours] = useState('24');
  const [editLevel, setEditLevel] = useState('1');
  const [editVipLevel, setEditVipLevel] = useState('0');
  const [editVipLabel, setEditVipLabel] = useState('');
  const [editVerified, setEditVerified] = useState(false);
  const [coinAmount, setCoinAmount] = useState('1000');
  const [allowNegativeCoins, setAllowNegativeCoins] = useState(true);
  const [diamondAmount, setDiamondAmount] = useState('500');
  const [freeWalletAmount, setFreeWalletAmount] = useState('5000');

  // Live & Party
  const [partyRooms, setPartyRooms] = useState<any[]>([]);
  const [liveStreams, setLiveStreams] = useState<any[]>([]);

  // Reels
  const [reels, setReels] = useState<any[]>([]);

  // Store
  const [storeItems, setStoreItems] = useState<any[]>([]);
  const [newStore, setNewStore] = useState({ name: '', category: 'VIP Frames', coins: '25000', badge: 'VIP', description: '' });

  // Agencies
  const [agencies, setAgencies] = useState<any[]>([]);
  const [newAgency, setNewAgency] = useState({ name: '', code: '', initials: '', type: 'Coin Seller', whatsapp: '' });

  // Gifts
  const [gifts, setGifts] = useState<any[]>([]);
  const [newGift, setNewGift] = useState({ name: '', coins: '500', category: 'Luxury', imageUrl: '' });
  const [giftCoinEdits, setGiftCoinEdits] = useState<Record<string, string>>({});

  // KYC & Withdrawals
  const [kycSubmissions, setKycSubmissions] = useState<any[]>([]);
  const [withdrawals, setWithdrawals] = useState<any[]>([]);

  // Config: App Settings, APIs, About
  const [appSettings, setAppSettings] = useState<any>({
    appName: 'Pardais Party',
    maintenanceMode: false,
    maintenanceMessage: '',
    liveEnabled: true,
    partyEnabled: true,
    reelsEnabled: true,
    dailyCheckinEnabled: true,
    shareEarnRewardDiamonds: 500,
    minWithdrawDiamonds: 10000,
    coinRateLabel: 'Rs. 10,000 = 100,000 Coins',
    announcementBanner: '',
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
      try {
        if (targetTab === 'dashboard') {
          const res = await adminPost('/api/super-admin/dashboard');
          setStats(res.data?.stats || null);
          setAuditLogs(Array.isArray(res.data?.auditLogs) ? res.data.auditLogs : []);
        } else if (targetTab === 'users') {
          const res = await adminPost('/api/super-admin/users/list', { query: userQuery, filter: userFilter });
          setUsers(Array.isArray(res.data?.users) ? res.data.users : []);
        } else if (targetTab === 'live_party') {
          const [lpRes, cfgRes] = await Promise.all([
            adminPost('/api/super-admin/live-party/list'),
            adminPost('/api/super-admin/config/get'),
          ]);
          setPartyRooms(Array.isArray(lpRes.data?.partyRooms) ? lpRes.data.partyRooms : []);
          setLiveStreams(Array.isArray(lpRes.data?.liveStreams) ? lpRes.data.liveStreams : []);
          if (cfgRes.data?.appSettings) setAppSettings(cfgRes.data.appSettings);
        } else if (targetTab === 'reels') {
          const res = await adminPost('/api/super-admin/reels/list');
          setReels(Array.isArray(res.data?.reels) ? res.data.reels : []);
        } else if (targetTab === 'store') {
          const res = await adminPost('/api/super-admin/store/list');
          setStoreItems(Array.isArray(res.data?.items) ? res.data.items : []);
        } else if (targetTab === 'agencies') {
          const res = await adminPost('/api/super-admin/agencies/list');
          setAgencies(Array.isArray(res.data?.agencies) ? res.data.agencies : []);
        } else if (targetTab === 'gifts') {
          const res = await adminPost('/api/super-admin/gifts/list');
          const list = Array.isArray(res.data?.gifts) ? res.data.gifts : [];
          setGifts(list);
          const editMap: Record<string, string> = {};
          list.forEach((g: any) => {
            editMap[g.id] = String(g.coins || 100);
          });
          setGiftCoinEdits(editMap);
        } else if (targetTab === 'kyc_payouts') {
          const [kycRes, wdRes] = await Promise.all([
            adminPost('/api/admin/kyc/list'),
            adminPost('/api/super-admin/withdrawals/list'),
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
        notify(e instanceof Error ? e.message : 'Failed to load Super Admin data.');
      } finally {
        setLoading(false);
      }
    },
    [authorized, adminPost, userQuery, userFilter, notify],
  );

  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  if (!authorized) {
    return null;
  }

  const selectedUser = users.find((u) => u.uid === selectedUserId) || null;

  const openUserInspector = (u: any) => {
    setSelectedUserId(u.uid);
    setBanReason(u.banReason || '');
    setEditLevel(String(u.level || 1));
    setEditVipLevel(String(u.vipLevel || 0));
    setEditVipLabel(u.vipLabel || '');
    setEditVerified(Boolean(u.verifiedTag));
  };

  const runUserAction = async (targetUid: string, payload: Record<string, any>) => {
    const key = `${targetUid}:${payload.action}`;
    setBusyKey(key);
    try {
      const res = await adminPost('/api/super-admin/users/moderate', { targetUid, ...payload });
      notify(String(res.data?.message || 'User updated.'));
      await loadTab('users');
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
            <span className="pp-sa-crown">
              <Crown size={18} />
            </span>
            <div>
              <span className="pp-sa-eyebrow">PARDAIS PARTY · MASTER CONTROL</span>
              <h2>Super Admin Console</h2>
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
            <button type="button" aria-label="Close Super Admin" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </header>

        <nav className="pp-sa-tabs" aria-label="Super Admin Sections">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              className={tab === id ? 'active' : ''}
              onClick={() => setTab(id)}
            >
              <Icon size={14} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="pp-sa-body">
          {/* ==================== 1. DASHBOARD ==================== */}
          {tab === 'dashboard' && (
            <div className="pp-sa-section">
              <div className="pp-sa-kpi-grid">
                <button type="button" className="pp-sa-kpi is-blue" onClick={() => setTab('users')}>
                  <Users size={16} />
                  <strong>{(stats?.totalUsers ?? 0).toLocaleString()}</strong>
                  <small>Total Users</small>
                </button>
                <button type="button" className="pp-sa-kpi is-red" onClick={() => { setUserFilter('banned'); setTab('users'); }}>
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
                  <small>Coins in Wallets</small>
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
                <button type="button" className="pp-sa-kpi is-gold" onClick={() => setTab('gifts')}>
                  <Gift size={16} />
                  <strong>{(stats?.totalGifts ?? 0)} / {(stats?.totalStoreItems ?? 0)}</strong>
                  <small>Gifts / Store Items</small>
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
              <div className="pp-sa-search-bar">
                <Search size={15} />
                <input
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Search name, email, ID, username, device..."
                />
                <button type="button" onClick={() => void loadTab('users')}>Search</button>
              </div>

              <div className="pp-sa-filter-row">
                {[
                  ['all', 'All'],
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
                    onClick={() => setUserFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {selectedUser && (
                <div className="pp-sa-inspector">
                  <div className="pp-sa-inspector-head">
                    <div>
                      <strong>{selectedUser.displayName}</strong>
                      <small>{selectedUser.email || selectedUser.uid} · ID {selectedUser.publicId}</small>
                      {selectedUser.lastDeviceId && (
                        <small className="pp-sa-mono">Device: {selectedUser.lastDeviceId}</small>
                      )}
                    </div>
                    <button type="button" onClick={() => setSelectedUserId(null)}><X size={16} /></button>
                  </div>

                  <div className="pp-sa-user-metrics">
                    <span>🪙 <b>{selectedUser.coinBalance.toLocaleString()}</b> Coins</span>
                    <span>💎 <b>{selectedUser.earningDiamonds.toLocaleString()}</b> Diamonds</span>
                    <span>⭐ <b>Lv.{selectedUser.level}</b> · {selectedUser.vipLabel}</span>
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
                        <span>Level (1-100)</span>
                        <input
                          type="number"
                          min={1}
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
                          verifiedTag: editVerified,
                        })
                      }
                    >
                      <Save size={14} /> Save Level, VIP &amp; Badge
                    </button>
                  </div>

                  {/* D. Coins Add / Deduct / Minus Coins */}
                  <div className="pp-sa-control-group">
                    <h5><Coins size={14} /> Coins (Add / Deduct / Minus Coins)</h5>
                    <input
                      type="number"
                      className="pp-sa-input"
                      value={coinAmount}
                      onChange={(e) => setCoinAmount(e.target.value)}
                      placeholder="Enter coin amount"
                    />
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
                        })
                      }
                    >
                      Zero / Reset Coin Wallet to 0
                    </button>
                  </div>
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
                    </span>
                    <div className="pp-sa-user-meta">
                      <strong>
                        {u.displayName}
                        {u.isSuperAdmin && <em className="pp-sa-tag is-gold">ADMIN</em>}
                        {u.verifiedTag && <em className="pp-sa-tag is-green">✓</em>}
                      </strong>
                      <small>{u.email || u.username || u.publicId}</small>
                      <div className="pp-sa-mini-tags">
                        <span>Lv.{u.level}</span>
                        <span>{u.vipLabel}</span>
                        <span>🪙 {u.coinBalance.toLocaleString()}</span>
                        <span>💎 {u.earningDiamonds.toLocaleString()}</span>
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
            <div className="pp-sa-section">
              <form
                className="pp-sa-card pp-sa-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newAgency.name.trim()) return;
                  await adminPost('/api/super-admin/agencies/save', { ...newAgency, status: 'ACTIVE', active: true });
                  setNewAgency({ name: '', code: '', initials: '', type: 'Coin Seller', whatsapp: '' });
                  notify('Official agency added & synced to Home!');
                  onConfigUpdated?.();
                  void loadTab('agencies');
                }}
              >
                <h4><Plus size={14} /> Add Official Agency</h4>
                <input
                  className="pp-sa-input"
                  value={newAgency.name}
                  onChange={(e) => setNewAgency({ ...newAgency, name: e.target.value })}
                  placeholder="Agency Name"
                  required
                />
                <div className="pp-sa-btn-grid">
                  <input
                    className="pp-sa-input"
                    value={newAgency.code}
                    onChange={(e) => setNewAgency({ ...newAgency, code: e.target.value.toUpperCase() })}
                    placeholder="Agency ID (e.g. PP-AG1099)"
                  />
                  <input
                    className="pp-sa-input"
                    value={newAgency.whatsapp}
                    onChange={(e) => setNewAgency({ ...newAgency, whatsapp: e.target.value })}
                    placeholder="WhatsApp (+92...)"
                  />
                </div>
                <button type="submit" className="pp-sa-btn is-primary">Save Official Agency</button>
              </form>

              <div className="pp-sa-list">
                {agencies.map((ag) => (
                  <div key={ag.id} className="pp-sa-item-row">
                    <div>
                      <b>{ag.name}</b>
                      <small>#{ag.code || ag.id} · {ag.type || 'Coin Seller'} · {ag.status}</small>
                    </div>
                    <div className="pp-sa-row-actions">
                      <button
                        type="button"
                        className="pp-sa-mini-btn"
                        onClick={async () => {
                          const nextStatus = ag.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
                          await adminPost('/api/super-admin/agencies/save', { ...ag, status: nextStatus, active: nextStatus === 'ACTIVE' });
                          notify(`Agency ${nextStatus}.`);
                          onConfigUpdated?.();
                          void loadTab('agencies');
                        }}
                      >
                        {ag.status === 'ACTIVE' ? 'Pause' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        className="pp-sa-mini-btn is-danger"
                        onClick={async () => {
                          await adminPost('/api/super-admin/agencies/delete', { id: ag.id });
                          notify('Agency deleted.');
                          onConfigUpdated?.();
                          void loadTab('agencies');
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

          {/* ==================== 7. GIFT MANAGEMENT ==================== */}
          {tab === 'gifts' && (
            <div className="pp-sa-section">
              <form
                className="pp-sa-card pp-sa-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newGift.name.trim()) return;
                  await adminPost('/api/super-admin/gifts/save', {
                    ...newGift,
                    coins: Number(newGift.coins || 100),
                    active: true,
                  });
                  setNewGift({ name: '', coins: '500', category: 'Luxury', imageUrl: '' });
                  notify('Gift added to live catalog!');
                  void loadTab('gifts');
                }}
              >
                <h4><Plus size={14} /> Add New Virtual Gift</h4>
                <div className="pp-sa-btn-grid">
                  <input
                    className="pp-sa-input"
                    value={newGift.name}
                    onChange={(e) => setNewGift({ ...newGift, name: e.target.value })}
                    placeholder="Gift Name (e.g. Royal Crown)"
                    required
                  />
                  <input
                    type="number"
                    className="pp-sa-input"
                    value={newGift.coins}
                    onChange={(e) => setNewGift({ ...newGift, coins: e.target.value })}
                    placeholder="Coins Cost"
                  />
                </div>
                <input
                  className="pp-sa-input"
                  value={newGift.imageUrl}
                  onChange={(e) => setNewGift({ ...newGift, imageUrl: e.target.value })}
                  placeholder="Optional Image URL (/resources/gifts/... or https://...)"
                />
                <button type="submit" className="pp-sa-btn is-primary">Add Gift</button>
              </form>

              <div className="pp-sa-list">
                {gifts.map((g) => (
                  <div key={g.id} className="pp-sa-item-row pp-sa-gift-row">
                    <div>
                      <b>{g.name}</b>
                      <small>{g.active ? 'ACTIVE' : 'DISABLED'} · Current: 🪙 {g.coins.toLocaleString()}</small>
                    </div>
                    <div className="pp-sa-row-actions">
                      <input
                        type="number"
                        className="pp-sa-coin-mini-input"
                        value={giftCoinEdits[g.id] ?? String(g.coins)}
                        onChange={(e) => setGiftCoinEdits({ ...giftCoinEdits, [g.id]: e.target.value })}
                      />
                      <button
                        type="button"
                        className="pp-sa-mini-btn is-success"
                        onClick={async () => {
                          await adminPost('/api/super-admin/gifts/save', {
                            ...g,
                            coins: Math.max(1, Math.floor(Number(giftCoinEdits[g.id] || g.coins))),
                          });
                          notify(`Updated ${g.name} price.`);
                          void loadTab('gifts');
                        }}
                      >
                        <Check size={13} />
                      </button>
                      <button
                        type="button"
                        className="pp-sa-mini-btn"
                        onClick={async () => {
                          await adminPost('/api/super-admin/gifts/save', { ...g, active: !g.active });
                          notify(`${g.name} ${g.active ? 'disabled' : 'enabled'}.`);
                          void loadTab('gifts');
                        }}
                      >
                        {g.active ? 'Off' : 'On'}
                      </button>
                      <button
                        type="button"
                        className="pp-sa-mini-btn is-danger"
                        onClick={async () => {
                          await adminPost('/api/super-admin/gifts/delete', { id: g.id });
                          notify(`Deleted gift ${g.name}.`);
                          void loadTab('gifts');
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
                  <h4>Diamond Withdrawal Requests ({withdrawals.length})</h4>
                </div>
                {withdrawals.length ? (
                  <div className="pp-sa-list">
                    {withdrawals.map((req) => (
                      <div key={req.id} className="pp-sa-item-row">
                        <div>
                          <b>{req.displayName} · Rs. {Number(req.pkrAmount || 0).toLocaleString()}</b>
                          <small>
                            {Number(req.diamonds || 0).toLocaleString()} 💎 · {req.method} · {req.accountTitle} ({req.accountNumber}) · {req.status.toUpperCase()}
                          </small>
                        </div>
                        {req.status === 'pending' && (
                          <div className="pp-sa-row-actions">
                            <button
                              type="button"
                              className="pp-sa-mini-btn is-success"
                              onClick={async () => {
                                await adminPost('/api/super-admin/withdrawals/review', { requestId: req.id, status: 'paid' });
                                notify('Withdrawal marked PAID.');
                                void loadTab('kyc_payouts');
                              }}
                            >
                              Mark Paid
                            </button>
                            <button
                              type="button"
                              className="pp-sa-mini-btn is-danger"
                              onClick={async () => {
                                await adminPost('/api/super-admin/withdrawals/review', { requestId: req.id, status: 'rejected' });
                                notify('Withdrawal rejected & Diamonds refunded.');
                                void loadTab('kyc_payouts');
                              }}
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="pp-sa-empty">No withdrawal requests yet.</p>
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
        </div>
      </section>
    </div>
  );
}

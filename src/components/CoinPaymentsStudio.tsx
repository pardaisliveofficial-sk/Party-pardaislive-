import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  CreditCard,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { auth } from '../firebase';
import { api } from '../lib/apiClient';

interface AdminCoinPackage {
  productId: string;
  googlePlayProductId: string;
  name: string;
  coins: number;
  pricePkr: number;
  popular: boolean;
  badgeText: string;
  active: boolean;
  playStoreEnabled: boolean;
  websiteEnabled: boolean;
  displayOrder: number;
}

interface PaymentOrderRow {
  id: string;
  orderId: string;
  googlePlayOrderId: string;
  uid: string;
  userDisplayName: string;
  userPermanentId: string;
  provider: string;
  environment: string;
  packageId: string;
  isCustom: boolean;
  coins: number;
  amountPkr: number;
  localizedPrice: string;
  currency: string;
  status: string;
  credited: boolean;
  isTestPurchase: boolean;
  voidedDetected: boolean;
  refundReason: string;
  refundDeductedCoins: number;
  providerReference: string;
  referenceNote: string;
  createdAt: string | null;
  paidAt: string | null;
  refundedAt: string | null;
}

type Props = {
  notify: (msg: string) => void;
};

const PROVIDER_LABELS: Record<string, string> = {
  all: 'All Providers',
  google_play: 'Google Play',
  safepay: 'Safepay',
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
  bank_transfer: 'Bank Transfer',
};

export default function CoinPaymentsStudio({ notify }: Props) {
  const [subTab, setSubTab] = useState<'packages' | 'payments'>('packages');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');

  // Coin Packages state
  const [packages, setPackages] = useState<AdminCoinPackage[]>([]);
  const [googlePlayStatus, setGooglePlayStatus] = useState<{ configured: boolean; packageName: string }>({
    configured: false,
    packageName: 'com.pardaisparty.app',
  });

  // Payments & Reconciliation state
  const [summary, setSummary] = useState<any>(null);
  const [providerSummary, setProviderSummary] = useState<Record<string, any>>({});
  const [orders, setOrders] = useState<PaymentOrderRow[]>([]);
  const [providerFilter, setProviderFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [confirmRefundOrderId, setConfirmRefundOrderId] = useState<string | null>(null);
  const [refundReason, setRefundReason] = useState('User refund / chargeback reconciliation');

  const getToken = async () => {
    const user = auth.currentUser;
    if (!user) throw new Error('Super Admin sign-in is required.');
    return user.getIdToken();
  };

  const loadPackages = useCallback(async () => {
    setLoading(true);
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/super-admin/coin-packages/list', { firebaseToken });
      setPackages(Array.isArray(res.data?.packages) ? res.data.packages : []);
      if (res.data?.googlePlay) setGooglePlayStatus(res.data.googlePlay);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load coin packages.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const loadPayments = useCallback(async () => {
    setLoading(true);
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/super-admin/payments/overview', {
        firebaseToken,
        provider: providerFilter,
        status: statusFilter,
        query,
        limit: 150,
      });
      setSummary(res.data?.summary || null);
      setProviderSummary(res.data?.providerSummary || {});
      setOrders(Array.isArray(res.data?.orders) ? res.data.orders : []);
      if (res.data?.googlePlay) setGooglePlayStatus(res.data.googlePlay);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load payment records.');
    } finally {
      setLoading(false);
    }
  }, [notify, providerFilter, statusFilter, query]);

  useEffect(() => {
    if (subTab === 'packages') {
      void loadPackages();
    } else {
      void loadPayments();
    }
  }, [subTab, loadPackages, loadPayments]);

  const updateLocalPackage = (productId: string, patch: Partial<AdminCoinPackage>) => {
    setPackages((prev) => prev.map((p) => (p.productId === productId ? { ...p, ...patch } : p)));
  };

  const handleSavePackage = async (pkg: AdminCoinPackage) => {
    setBusyId(pkg.productId);
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/super-admin/coin-packages/save', {
        firebaseToken,
        ...pkg,
      });
      if (res.data?.pkg) {
        updateLocalPackage(pkg.productId, res.data.pkg);
      }
      notify(`Saved ${pkg.productId} (${pkg.coins.toLocaleString()} Coins = Rs. ${pkg.pricePkr.toLocaleString()}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save package.');
    } finally {
      setBusyId('');
    }
  };

  const handleResetDefaults = async () => {
    setBusyId('reset');
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/super-admin/coin-packages/reset', { firebaseToken });
      if (Array.isArray(res.data?.packages)) {
        setPackages(res.data.packages);
      }
      notify('Reset all 11 official coin packages to default PKR rate (10 Coins = Rs. 1).');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not reset coin packages.');
    } finally {
      setBusyId('');
    }
  };

  const handleApproveManual = async (orderId: string) => {
    setBusyId(`approve_${orderId}`);
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/super-admin/payments/approve-manual', {
        firebaseToken,
        orderId,
      });
      notify(`Approved ${orderId}: +${Number(res.data?.coinsToAdd || 0).toLocaleString()} Coins credited.`);
      await loadPayments();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not approve manual order.');
    } finally {
      setBusyId('');
    }
  };

  const handleRefundOrder = async (orderId: string) => {
    setBusyId(`refund_${orderId}`);
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/super-admin/payments/refund', {
        firebaseToken,
        orderId,
        reason: refundReason,
        deductCoins: true,
      });
      setConfirmRefundOrderId(null);
      notify(
        `Refund reconciled for ${orderId} (deducted ${Number(res.data?.deductedCoins || 0).toLocaleString()} Coins safely without altering diamonds or levels).`,
      );
      await loadPayments();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not process refund reconciliation.');
    } finally {
      setBusyId('');
    }
  };

  const handleSyncVoided = async () => {
    setBusyId('sync_voided');
    try {
      const firebaseToken = await getToken();
      const res = await api.post('/api/super-admin/payments/reconcile-voided', { firebaseToken });
      notify(
        `Google Play voided sync complete: ${Number(res.data?.upstreamVoidedCount || 0)} voided upstream, ${Number(res.data?.matchedCount || 0)} local orders flagged.`,
      );
      await loadPayments();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not sync Google Play voided purchases.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="pp-sa-stack">
      {/* Top Sub-Tab Switcher & Play API Status */}
      <div className="pp-sa-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={`pp-sa-btn ${subTab === 'packages' ? 'is-primary' : ''}`}
              onClick={() => setSubTab('packages')}
            >
              <Coins size={14} /> Coin Packages ({packages.length || 11})
            </button>
            <button
              type="button"
              className={`pp-sa-btn ${subTab === 'payments' ? 'is-primary' : ''}`}
              onClick={() => setSubTab('payments')}
            >
              <CreditCard size={14} /> Payments &amp; Reconciliation
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-bold ${
                googlePlayStatus.configured
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              }`}
            >
              <Smartphone size={12} />
              Play API ({googlePlayStatus.packageName}):{' '}
              {googlePlayStatus.configured ? 'Connected' : 'Service Account Env Needed'}
            </span>
            <button
              type="button"
              className="pp-sa-btn"
              onClick={() => void (subTab === 'packages' ? loadPackages() : loadPayments())}
              disabled={loading}
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>
        </div>
      </div>

      {/* SUB-TAB 1: COIN PACKAGES MANAGER */}
      {subTab === 'packages' && (
        <div className="pp-sa-card">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h4>Official Coin Packages (10,000 PKR = 100,000 Coins · 1 PKR = 10 Coins)</h4>
              <small style={{ opacity: 0.78 }}>
                Edit PKR prices, coin quantities, Popular badges, Website &amp; Google Play availability. Changes apply immediately to Checkout &amp; Play verification.
              </small>
            </div>
            <button
              type="button"
              className="pp-sa-btn"
              disabled={busyId === 'reset'}
              onClick={() => void handleResetDefaults()}
            >
              <RotateCcw size={13} /> Reset Official Defaults
            </button>
          </div>

          <div className="pp-sa-list">
            {packages.map((pkg) => (
              <div key={pkg.productId} className="pp-sa-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 10 }}>
                <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                  <div className="flex items-center gap-2">
                    <b style={{ fontSize: 14 }}>{pkg.productId}</b>
                    {pkg.popular && (
                      <span className="rounded-full bg-amber-500/20 text-amber-300 px-2 py-0.5 text-[10px] font-bold">
                        {pkg.badgeText || 'POPULAR'}
                      </span>
                    )}
                    {!pkg.active && (
                      <span className="rounded-full bg-rose-500/20 text-rose-300 px-2 py-0.5 text-[10px] font-bold">
                        DISABLED
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="pp-sa-btn is-primary"
                    disabled={busyId === pkg.productId}
                    onClick={() => void handleSavePackage(pkg)}
                  >
                    <Save size={13} /> {busyId === pkg.productId ? 'Saving…' : 'Save Package'}
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full">
                  <label className="flex flex-col gap-1 text-xs">
                    <span style={{ opacity: 0.75 }}>Coins</span>
                    <input
                      type="number"
                      min={100}
                      max={10000000}
                      className="pp-sa-input"
                      value={pkg.coins}
                      onChange={(e) =>
                        updateLocalPackage(pkg.productId, { coins: Math.max(100, Number(e.target.value || 0)) })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    <span style={{ opacity: 0.75 }}>Price (PKR)</span>
                    <input
                      type="number"
                      min={10}
                      max={10000000}
                      className="pp-sa-input"
                      value={pkg.pricePkr}
                      onChange={(e) =>
                        updateLocalPackage(pkg.productId, { pricePkr: Math.max(10, Number(e.target.value || 0)) })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    <span style={{ opacity: 0.75 }}>Google Play SKU</span>
                    <input
                      type="text"
                      className="pp-sa-input"
                      value={pkg.googlePlayProductId}
                      onChange={(e) => updateLocalPackage(pkg.productId, { googlePlayProductId: e.target.value })}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    <span style={{ opacity: 0.75 }}>Highlight Badge</span>
                    <input
                      type="text"
                      className="pp-sa-input"
                      placeholder="e.g. POPULAR"
                      value={pkg.badgeText}
                      onChange={(e) => updateLocalPackage(pkg.productId, { badgeText: e.target.value })}
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pkg.active}
                      onChange={(e) => updateLocalPackage(pkg.productId, { active: e.target.checked })}
                    />
                    Active
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pkg.popular}
                      onChange={(e) => updateLocalPackage(pkg.productId, { popular: e.target.checked })}
                    />
                    Popular Highlight
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pkg.playStoreEnabled}
                      onChange={(e) => updateLocalPackage(pkg.productId, { playStoreEnabled: e.target.checked })}
                    />
                    Google Play Enabled
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pkg.websiteEnabled}
                      onChange={(e) => updateLocalPackage(pkg.productId, { websiteEnabled: e.target.checked })}
                    />
                    Website Enabled
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: PAYMENTS, SALES & RECONCILIATION */}
      {subTab === 'payments' && (
        <>
          {/* KPI Cards */}
          <div className="pp-sa-kpis">
            <div className="pp-sa-kpi">
              <span>Total Coin Sales</span>
              <strong>{Number(summary?.totalCoinSales || 0).toLocaleString()}</strong>
            </div>
            <div className="pp-sa-kpi">
              <span>Total PKR Revenue</span>
              <strong>Rs. {Number(summary?.totalPkrRevenue || 0).toLocaleString()}</strong>
            </div>
            <div className="pp-sa-kpi">
              <span>Successful</span>
              <strong style={{ color: '#4ade80' }}>{Number(summary?.successfulCount || 0)}</strong>
            </div>
            <div className="pp-sa-kpi">
              <span>Pending</span>
              <strong style={{ color: '#fbbf24' }}>{Number(summary?.pendingCount || 0)}</strong>
            </div>
            <div className="pp-sa-kpi">
              <span>Failed / Cancelled</span>
              <strong style={{ color: '#f87171' }}>{Number(summary?.failedCount || 0)}</strong>
            </div>
            <div className="pp-sa-kpi">
              <span>Refunded</span>
              <strong>{Number(summary?.refundedCount || 0)}</strong>
            </div>
          </div>

          {/* Provider Revenue Breakdown */}
          <div className="pp-sa-card">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h4>Provider Revenue Breakdown</h4>
              <button
                type="button"
                className="pp-sa-btn"
                disabled={busyId === 'sync_voided' || !googlePlayStatus.configured}
                onClick={() => void handleSyncVoided()}
              >
                <ShieldCheck size={13} />{' '}
                {busyId === 'sync_voided' ? 'Syncing Voided…' : 'Sync Google Play Voided Purchases'}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              {(['google_play', 'safepay', 'jazzcash', 'easypaisa', 'bank_transfer'] as const).map((prov) => {
                const ps = providerSummary[prov] || { count: 0, paidCount: 0, coins: 0, pkr: 0 };
                return (
                  <div
                    key={prov}
                    className="rounded-xl border border-white/10 bg-white/5 p-2.5 cursor-pointer hover:border-amber-400/50"
                    onClick={() => setProviderFilter(providerFilter === prov ? 'all' : prov)}
                  >
                    <div className="font-bold opacity-85">{PROVIDER_LABELS[prov]}</div>
                    <div className="text-sm font-black mt-1">Rs. {Number(ps.pkr || 0).toLocaleString()}</div>
                    <div className="opacity-70 mt-0.5">
                      {Number(ps.coins || 0).toLocaleString()} Coins · {Number(ps.paidCount || 0)}/{Number(ps.count || 0)} paid
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Filters + Ledger */}
          <div className="pp-sa-card">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60" />
                <input
                  className="pp-sa-input w-full"
                  style={{ paddingLeft: 32 }}
                  placeholder="Search Order ID, Play Order, UID, User, Package…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <select
                className="pp-sa-input"
                value={providerFilter}
                onChange={(e) => setProviderFilter(e.target.value)}
              >
                {Object.entries(PROVIDER_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                className="pp-sa-input"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="paid">Paid</option>
                <option value="pending">Pending</option>
                <option value="failed">Failed / Cancelled</option>
                <option value="refunded">Refunded</option>
              </select>
            </div>

            {orders.length === 0 ? (
              <p className="pp-sa-empty">No payment transactions match the current filter.</p>
            ) : (
              <div className="pp-sa-list">
                {orders.map((o) => {
                  const isManualPending =
                    o.status === 'pending' &&
                    ['jazzcash', 'easypaisa', 'bank_transfer'].includes(o.provider);
                  const canRefund = (o.status === 'paid' || o.credited) && o.status !== 'refunded';

                  return (
                    <div key={o.id} className="pp-sa-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="pp-sa-row-main">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <b>{o.coins.toLocaleString()} Coins</b>
                            <span>· Rs. {o.amountPkr.toLocaleString()}</span>
                            {o.localizedPrice && <span style={{ opacity: 0.75 }}>({o.localizedPrice})</span>}
                            <span className="rounded-full bg-indigo-500/20 text-indigo-200 px-2 py-0.5 text-[10px] font-bold">
                              {PROVIDER_LABELS[o.provider] || o.provider}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                o.status === 'paid'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : o.status === 'pending'
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : o.status === 'refunded'
                                      ? 'bg-purple-500/20 text-purple-300'
                                      : 'bg-rose-500/20 text-rose-300'
                              }`}
                            >
                              {o.status}
                            </span>
                            {o.isTestPurchase && (
                              <span className="rounded-full bg-cyan-500/20 text-cyan-200 px-2 py-0.5 text-[10px] font-bold">
                                TEST PURCHASE
                              </span>
                            )}
                            {o.voidedDetected && o.status !== 'refunded' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/25 text-rose-200 px-2 py-0.5 text-[10px] font-bold">
                                <AlertTriangle size={10} /> VOIDED ON PLAY
                              </span>
                            )}
                          </div>
                          <small>
                            User: <b>{o.userDisplayName || o.uid}</b>
                            {o.userPermanentId ? ` (${o.userPermanentId})` : ''} · Pkg: {o.packageId} · Order: {o.orderId}
                            {o.googlePlayOrderId ? ` · GP: ${o.googlePlayOrderId}` : ''}
                            {o.createdAt ? ` · ${new Date(o.createdAt).toLocaleString()}` : ''}
                          </small>
                          {o.refundReason && (
                            <small style={{ color: '#d8b4fe' }}>
                              Refunded: {o.refundReason} (-{o.refundDeductedCoins.toLocaleString()} Coins deducted)
                            </small>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {isManualPending && (
                            <button
                              type="button"
                              className="pp-sa-btn is-primary"
                              disabled={busyId === `approve_${o.orderId}`}
                              onClick={() => void handleApproveManual(o.orderId)}
                            >
                              <CheckCircle2 size={13} />{' '}
                              {busyId === `approve_${o.orderId}` ? 'Crediting…' : 'Approve & Credit'}
                            </button>
                          )}
                          {canRefund && (
                            <button
                              type="button"
                              className="pp-sa-btn"
                              onClick={() =>
                                setConfirmRefundOrderId(confirmRefundOrderId === o.orderId ? null : o.orderId)
                              }
                            >
                              Refund / Reconcile
                            </button>
                          )}
                        </div>
                      </div>

                      {confirmRefundOrderId === o.orderId && (
                        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 flex flex-wrap items-center gap-2">
                          <input
                            className="pp-sa-input flex-1 min-w-[200px]"
                            value={refundReason}
                            onChange={(e) => setRefundReason(e.target.value)}
                            placeholder="Refund / chargeback reason"
                          />
                          <button
                            type="button"
                            className="pp-sa-btn is-danger"
                            disabled={busyId === `refund_${o.orderId}`}
                            onClick={() => void handleRefundOrder(o.orderId)}
                          >
                            {busyId === `refund_${o.orderId}` ? 'Processing…' : 'Confirm Refund & Deduct Coins'}
                          </button>
                          <button
                            type="button"
                            className="pp-sa-btn"
                            onClick={() => setConfirmRefundOrderId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

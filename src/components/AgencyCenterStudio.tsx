import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Building2,
  Check,
  Clock,
  Coins,
  Crown,
  Diamond,
  Lock,
  Percent,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Snowflake,
  Target,
  Trash2,
  Unlock,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { COUNTRY_OPTIONS } from '../lib/localeCatalog';

type AdminPostFn = (url: string, payload?: Record<string, any>) => Promise<any>;

interface AgencyCenterStudioProps {
  adminPost: AdminPostFn;
  notify: (msg: string) => void;
  onConfigUpdated?: () => void;
}

type StudioSubTab = 'requests' | 'coin' | 'host';

function formatHoursFromMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(Number(minutes || 0)));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

function isHostCategory(cat: any, type?: any): boolean {
  const c = String(cat || '').toLowerCase();
  if (c === 'host_agency' || c === 'host') return true;
  if (c === 'coin_agency' || c === 'coin') return false;
  return String(type || '').toLowerCase().includes('host');
}

export const AgencyCenterStudio: React.FC<AgencyCenterStudioProps> = ({
  adminPost,
  notify,
  onConfigUpdated,
}) => {
  const [subTab, setSubTab] = useState<StudioSubTab>('coin');
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [search, setSearch] = useState('');

  // Lists
  const [agencies, setAgencies] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [legacyMockCount, setLegacyMockCount] = useState(0);

  // Add Agency form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createForm, setCreateForm] = useState({
    category: 'coin_agency' as 'coin_agency' | 'host_agency',
    name: '',
    code: '',
    level: '1',
    commissionPercent: '5',
    monthlyTargetDiamonds: '100000',
    monthlyTargetHours: '60',
    ownerLookup: '',
    whatsapp: '',
    country: 'PK',
  });

  // Delete confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Selected agency detail inspector
  const [selectedAgencyId, setSelectedAgencyId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<any>(null);

  // Coin controls inside inspector
  const [coinDelta, setCoinDelta] = useState('50000');
  const [coinReason, setCoinReason] = useState('');

  // Terms editor inside inspector
  const [editTerms, setEditTerms] = useState({
    name: '',
    code: '',
    level: '1',
    commissionPercent: '5',
    monthlyTargetDiamonds: '0',
    monthlyTargetHours: '0',
    whatsapp: '',
    country: 'PK',
  });

  // Add host input inside Host Agency inspector
  const [newHostIdentifier, setNewHostIdentifier] = useState('');

  // Request approval overrides map (keyed by request id)
  const [reqOverrides, setReqOverrides] = useState<
    Record<
      string,
      {
        agencyName: string;
        level: string;
        commissionPercent: string;
        monthlyTargetDiamonds: string;
        monthlyTargetHours: string;
        initialCoins: string;
        reviewNote: string;
      }
    >
  >({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [agRes, reqRes] = await Promise.all([
        adminPost('/api/super-admin/agencies/list'),
        adminPost('/api/super-admin/agencies/requests/list'),
      ]);
      const agList = Array.isArray(agRes.data?.agencies) ? agRes.data.agencies : [];
      const reqList = Array.isArray(reqRes.data?.requests) ? reqRes.data.requests : [];
      setAgencies(agList);
      setRequests(reqList);
      setPendingRequestsCount(
        Number(
          agRes.data?.pendingRequestsCount ??
            reqList.filter((r: any) => String(r.status || '').toLowerCase() === 'pending').length,
        ),
      );
      setLegacyMockCount(Number(agRes.data?.legacyMockCount || 0));

      setReqOverrides((prev) => {
        const next = { ...prev };
        reqList.forEach((r: any) => {
          if (!next[r.id]) {
            const hostCat = isHostCategory(r.category, r.type);
            next[r.id] = {
              agencyName: String(r.agencyName || `${r.applicantName || 'New'} Agency`),
              level: '1',
              commissionPercent: hostCat ? '15' : '5',
              monthlyTargetDiamonds: hostCat ? '100000' : '0',
              monthlyTargetHours: hostCat ? '60' : '0',
              initialCoins: '0',
              reviewNote: '',
            };
          }
        });
        return next;
      });
    } catch (e: any) {
      notify(e?.response?.data?.error || e?.message || 'Could not load agencies.');
    } finally {
      setLoading(false);
    }
  }, [adminPost, notify]);

  const loadDetail = useCallback(
    async (agencyId: string) => {
      setDetailLoading(true);
      try {
        const res = await adminPost('/api/super-admin/agencies/detail', { agencyId });
        setDetail(res.data || null);
        const ag = res.data?.agency;
        if (ag) {
          setEditTerms({
            name: String(ag.name || ''),
            code: String(ag.code || ''),
            level: String(ag.level ?? 1),
            commissionPercent: String(ag.commissionPercent ?? 5),
            monthlyTargetDiamonds: String(ag.monthlyTargetDiamonds ?? 0),
            monthlyTargetHours: String(ag.monthlyTargetHours ?? 0),
            whatsapp: String(ag.whatsapp || ''),
            country: String(ag.country || 'PK'),
          });
        }
      } catch (e: any) {
        notify(e?.response?.data?.error || e?.message || 'Could not load agency details.');
      } finally {
        setDetailLoading(false);
      }
    },
    [adminPost, notify],
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (selectedAgencyId) {
      void loadDetail(selectedAgencyId);
    } else {
      setDetail(null);
    }
  }, [selectedAgencyId, loadDetail]);

  useEffect(() => {
    const onPullRefresh = () => {
      void loadAll();
      if (selectedAgencyId) void loadDetail(selectedAgencyId);
    };
    window.addEventListener('pardais:pull-refresh', onPullRefresh);
    return () => window.removeEventListener('pardais:pull-refresh', onPullRefresh);
  }, [loadAll, loadDetail, selectedAgencyId]);

  const coinAgencies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agencies.filter((ag) => {
      if (isHostCategory(ag.category, ag.type)) return false;
      if (!q) return true;
      return `${ag.name} ${ag.code} ${ag.ownerName || ''} ${ag.ownerPermanentId || ''} ${ag.whatsapp || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [agencies, search]);

  const hostAgencies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return agencies.filter((ag) => {
      if (!isHostCategory(ag.category, ag.type)) return false;
      if (!q) return true;
      return `${ag.name} ${ag.code} ${ag.ownerName || ''} ${ag.ownerPermanentId || ''} ${ag.whatsapp || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [agencies, search]);

  const pendingRequests = useMemo(
    () => requests.filter((r) => String(r.status || '').toLowerCase() === 'pending'),
    [requests],
  );
  const pastRequests = useMemo(
    () => requests.filter((r) => String(r.status || '').toLowerCase() !== 'pending'),
    [requests],
  );

  const handlePurgeMocks = async () => {
    setBusyKey('purge-mocks');
    try {
      const res = await adminPost('/api/super-admin/agencies/purge-mocks');
      notify(`Removed ${Number(res.data?.removedCount || 0)} legacy mock agency card(s).`);
      onConfigUpdated?.();
      await loadAll();
    } catch (e: any) {
      notify(e?.response?.data?.error || e?.message || 'Could not remove legacy mock cards.');
    } finally {
      setBusyKey('');
    }
  };

  const handleCreateAgency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.name.trim()) {
      notify('Enter an agency name.');
      return;
    }
    const isHost = createForm.category === 'host_agency';
    setBusyKey('create-agency');
    try {
      await adminPost('/api/super-admin/agencies/save', {
        name: createForm.name.trim(),
        code: createForm.code.trim().toUpperCase(),
        category: createForm.category,
        type: isHost ? 'Host Agency' : 'Coin Agency',
        level: Math.max(1, Math.min(10, Number(createForm.level || 1))),
        commissionPercent: Math.max(0, Math.min(100, Number(createForm.commissionPercent || (isHost ? 15 : 5)))),
        monthlyTargetDiamonds: isHost ? Math.max(0, Number(createForm.monthlyTargetDiamonds || 0)) : 0,
        monthlyTargetHours: isHost ? Math.max(0, Number(createForm.monthlyTargetHours || 0)) : 0,
        ownerLookup: createForm.ownerLookup.trim(),
        whatsapp: createForm.whatsapp.trim(),
        country: createForm.country,
        status: 'ACTIVE',
        active: true,
      });
      notify(`${isHost ? 'Host' : 'Coin'} agency created!`);
      setCreateForm({
        category: subTab === 'host' ? 'host_agency' : 'coin_agency',
        name: '',
        code: '',
        level: '1',
        commissionPercent: subTab === 'host' ? '15' : '5',
        monthlyTargetDiamonds: '100000',
        monthlyTargetHours: '60',
        ownerLookup: '',
        whatsapp: '',
        country: 'PK',
      });
      setShowCreateForm(false);
      onConfigUpdated?.();
      await loadAll();
    } catch (err: any) {
      notify(err?.response?.data?.error || err?.message || 'Could not save agency.');
    } finally {
      setBusyKey('');
    }
  };

  const handleDeleteAgency = async (agencyId: string) => {
    setBusyKey(`del:${agencyId}`);
    try {
      await adminPost('/api/super-admin/agencies/delete', { id: agencyId });
      notify('Agency permanently deleted.');
      if (selectedAgencyId === agencyId) {
        setSelectedAgencyId(null);
        setDetail(null);
      }
      setConfirmDeleteId(null);
      onConfigUpdated?.();
      await loadAll();
    } catch (e: any) {
      notify(e?.response?.data?.error || e?.message || 'Could not delete agency.');
    } finally {
      setBusyKey('');
    }
  };

  const handleAdjustCoins = async (action: 'add' | 'deduct') => {
    if (!selectedAgencyId) return;
    const amount = Math.floor(Number(coinDelta || 0));
    if (!Number.isFinite(amount) || amount <= 0) {
      notify('Enter a valid positive coin amount.');
      return;
    }
    setBusyKey(`coins:${action}`);
    try {
      const res = await adminPost('/api/super-admin/agencies/coins', {
        agencyId: selectedAgencyId,
        action,
        amount,
        reason: coinReason.trim(),
      });
      notify(
        `${action === 'add' ? 'Added' : 'Deducted'} ${amount.toLocaleString()} coins. New balance: ${Number(
          res.data?.coinBalance || 0,
        ).toLocaleString()}`,
      );
      setCoinReason('');
      onConfigUpdated?.();
      await Promise.all([loadAll(), loadDetail(selectedAgencyId)]);
    } catch (e: any) {
      notify(e?.response?.data?.error || e?.message || 'Could not update agency coins.');
    } finally {
      setBusyKey('');
    }
  };

  const handleControlAction = async (
    action: 'freeze' | 'unfreeze' | 'suspend_coins' | 'unsuspend_coins' | 'update_terms',
  ) => {
    if (!selectedAgencyId) return;
    setBusyKey(`ctrl:${action}`);
    try {
      const payload: Record<string, any> = { agencyId: selectedAgencyId, action };
      if (action === 'update_terms') {
        payload.name = editTerms.name.trim();
        payload.code = editTerms.code.trim().toUpperCase();
        payload.level = Math.max(1, Math.min(10, Number(editTerms.level || 1)));
        payload.commissionPercent = Math.max(0, Math.min(100, Number(editTerms.commissionPercent || 0)));
        payload.monthlyTargetDiamonds = Math.max(0, Number(editTerms.monthlyTargetDiamonds || 0));
        payload.monthlyTargetHours = Math.max(0, Number(editTerms.monthlyTargetHours || 0));
        payload.whatsapp = editTerms.whatsapp.trim();
        payload.country = editTerms.country;
      }
      await adminPost('/api/super-admin/agencies/control', payload);
      const labelMap: Record<string, string> = {
        freeze: 'Agency frozen.',
        unfreeze: 'Agency unfrozen and active.',
        suspend_coins: 'Agency coins suspended.',
        unsuspend_coins: 'Agency coins unsuspended.',
        update_terms: 'Agency settings, level & targets saved!',
      };
      notify(labelMap[action] || 'Agency updated.');
      onConfigUpdated?.();
      await Promise.all([loadAll(), loadDetail(selectedAgencyId)]);
    } catch (e: any) {
      notify(e?.response?.data?.error || e?.message || 'Action failed.');
    } finally {
      setBusyKey('');
    }
  };

  const handleAddHost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAgencyId || !newHostIdentifier.trim()) return;
    setBusyKey('host-add');
    try {
      const res = await adminPost('/api/super-admin/agencies/hosts/add', {
        agencyId: selectedAgencyId,
        userIdentifier: newHostIdentifier.trim(),
      });
      notify(`Host ${res.data?.hostName || ''} added to agency.`);
      setNewHostIdentifier('');
      await Promise.all([loadAll(), loadDetail(selectedAgencyId)]);
    } catch (err: any) {
      notify(err?.response?.data?.error || err?.message || 'Could not add host.');
    } finally {
      setBusyKey('');
    }
  };

  const handleRemoveHost = async (hostUid: string, hostName: string) => {
    if (!selectedAgencyId) return;
    setBusyKey(`host-rm:${hostUid}`);
    try {
      await adminPost('/api/super-admin/agencies/hosts/remove', {
        agencyId: selectedAgencyId,
        hostUid,
        reason: 'Super Admin force-released host from agency',
      });
      notify(`${hostName || 'Host'} released from agency.`);
      await Promise.all([loadAll(), loadDetail(selectedAgencyId)]);
    } catch (e: any) {
      notify(e?.response?.data?.error || e?.message || 'Could not remove host.');
    } finally {
      setBusyKey('');
    }
  };

  const handleReviewRequest = async (reqItem: any, decision: 'approve' | 'reject') => {
    const hostCat = isHostCategory(reqItem.category, reqItem.type);
    const ov = reqOverrides[reqItem.id] || {
      agencyName: reqItem.agencyName || '',
      level: '1',
      commissionPercent: hostCat ? '15' : '5',
      monthlyTargetDiamonds: '100000',
      monthlyTargetHours: '60',
      initialCoins: '0',
      reviewNote: '',
    };
    setBusyKey(`req:${reqItem.id}:${decision}`);
    try {
      await adminPost('/api/super-admin/agencies/requests/review', {
        requestId: reqItem.id,
        decision,
        agencyName: ov.agencyName.trim(),
        level: Math.max(1, Math.min(10, Number(ov.level || 1))),
        commissionPercent: Math.max(0, Math.min(100, Number(ov.commissionPercent || 5))),
        monthlyTargetDiamonds: Math.max(0, Number(ov.monthlyTargetDiamonds || 0)),
        monthlyTargetHours: Math.max(0, Number(ov.monthlyTargetHours || 0)),
        initialCoins: Math.max(0, Math.floor(Number(ov.initialCoins || 0))),
        reviewNote: ov.reviewNote.trim(),
      });
      notify(
        decision === 'approve'
          ? reqItem.requestType === 'host_release'
            ? 'Host release approved & host unlinked!'
            : 'Agency request approved & agency created!'
          : 'Request rejected.',
      );
      onConfigUpdated?.();
      await loadAll();
      if (selectedAgencyId) await loadDetail(selectedAgencyId);
    } catch (e: any) {
      notify(e?.response?.data?.error || e?.message || 'Could not process request.');
    } finally {
      setBusyKey('');
    }
  };

  const totalCoinAgenciesCount = useMemo(
    () => agencies.filter((a) => !isHostCategory(a.category, a.type)).length,
    [agencies],
  );
  const totalHostAgenciesCount = useMemo(
    () => agencies.filter((a) => isHostCategory(a.category, a.type)).length,
    [agencies],
  );
  const totalCoinAgenciesBalance = useMemo(
    () =>
      agencies
        .filter((a) => !isHostCategory(a.category, a.type))
        .reduce((s, a) => s + Number(a.coinBalance || 0), 0),
    [agencies],
  );
  const totalManagedHosts = useMemo(
    () =>
      agencies
        .filter((a) => isHostCategory(a.category, a.type))
        .reduce((s, a) => s + Number(a.hostCount || 0), 0),
    [agencies],
  );

  const activeList = subTab === 'host' ? hostAgencies : coinAgencies;

  return (
    <div className="pp-sa-section">
      {/* Top KPI Overview */}
      <div className="pp-sa-kpi-grid">
        <button type="button" className="pp-sa-kpi is-amber" onClick={() => setSubTab('coin')}>
          <Coins size={16} />
          <strong>{totalCoinAgenciesCount}</strong>
          <small>Coin Agencies ({totalCoinAgenciesBalance.toLocaleString()} coins)</small>
        </button>
        <button type="button" className="pp-sa-kpi is-purple" onClick={() => setSubTab('host')}>
          <Users size={16} />
          <strong>{totalHostAgenciesCount}</strong>
          <small>Host Agencies ({totalManagedHosts} hosts)</small>
        </button>
        <button type="button" className="pp-sa-kpi is-red" onClick={() => setSubTab('requests')}>
          <ShieldAlert size={16} />
          <strong>{pendingRequestsCount}</strong>
          <small>Pending Requests</small>
        </button>
      </div>

      {/* Legacy mock cleanup banner (shown only if pp-ag1024..1028 still exist in Firestore) */}
      {legacyMockCount > 0 && (
        <div
          className="pp-sa-card"
          style={{
            borderColor: 'rgba(245, 158, 11, 0.5)',
            background: 'rgba(245, 158, 11, 0.1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <AlertTriangle size={18} color="#fbbf24" />
            <div>
              <b style={{ display: 'block', fontSize: 13 }}>
                {legacyMockCount} Legacy Mock Agency Card(s) Found in Database
              </b>
              <small style={{ opacity: 0.85 }}>
                Already hidden from app users. Click to permanently delete them from Firestore.
              </small>
            </div>
          </div>
          <button
            type="button"
            className="pp-sa-btn is-danger"
            disabled={busyKey === 'purge-mocks'}
            onClick={() => void handlePurgeMocks()}
          >
            <Trash2 size={14} /> {busyKey === 'purge-mocks' ? 'Removing…' : 'Remove Legacy Mock Cards'}
          </button>
        </div>
      )}

      {/* Sub-Tabs Navigation */}
      <div className="pp-sa-btn-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
        <button
          type="button"
          className={`pp-sa-btn ${subTab === 'requests' ? 'is-primary' : ''}`}
          onClick={() => setSubTab('requests')}
        >
          <ShieldAlert size={14} />
          <span>Requests ({pendingRequestsCount})</span>
        </button>
        <button
          type="button"
          className={`pp-sa-btn ${subTab === 'coin' ? 'is-primary' : ''}`}
          onClick={() => {
            setSubTab('coin');
            setCreateForm((f) => ({ ...f, category: 'coin_agency', commissionPercent: '5' }));
          }}
        >
          <Coins size={14} />
          <span>Coin Agencies ({totalCoinAgenciesCount})</span>
        </button>
        <button
          type="button"
          className={`pp-sa-btn ${subTab === 'host' ? 'is-primary' : ''}`}
          onClick={() => {
            setSubTab('host');
            setCreateForm((f) => ({ ...f, category: 'host_agency', commissionPercent: '15' }));
          }}
        >
          <Crown size={14} />
          <span>Host Agencies ({totalHostAgenciesCount})</span>
        </button>
      </div>

      {/* ==================== SUB-TAB 1: REQUESTS ==================== */}
      {subTab === 'requests' && (
        <div className="pp-sa-section">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h4 style={{ margin: 0 }}>Pending Agency &amp; Host Release Requests ({pendingRequests.length})</h4>
            <button type="button" className="pp-sa-mini-btn" disabled={loading} onClick={() => void loadAll()}>
              <RefreshCw size={13} className={loading ? 'pp-spin' : ''} /> Refresh
            </button>
          </div>

          {pendingRequests.length === 0 ? (
            <div className="pp-sa-card" style={{ textAlign: 'center', opacity: 0.78, padding: 20 }}>
              No pending agency or host release requests right now.
            </div>
          ) : (
            <div className="pp-sa-list">
              {pendingRequests.map((reqItem) => {
                const isHostRelease = reqItem.requestType === 'host_release';
                const hostCat = isHostCategory(reqItem.category, reqItem.type);
                const ov = reqOverrides[reqItem.id] || {
                  agencyName: reqItem.agencyName || '',
                  level: '1',
                  commissionPercent: hostCat ? '15' : '5',
                  monthlyTargetDiamonds: '100000',
                  monthlyTargetHours: '60',
                  initialCoins: '0',
                  reviewNote: '',
                };
                const setOv = (patch: Partial<typeof ov>) =>
                  setReqOverrides((prev) => ({
                    ...prev,
                    [reqItem.id]: { ...ov, ...patch },
                  }));

                return (
                  <div
                    key={reqItem.id}
                    className="pp-sa-card"
                    style={{
                      borderColor: isHostRelease
                        ? 'rgba(239, 68, 68, 0.45)'
                        : 'rgba(251, 191, 36, 0.45)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                      <div>
                        <span
                          style={{
                            display: 'inline-block',
                            fontSize: 10,
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: 6,
                            marginBottom: 4,
                            background: isHostRelease ? 'rgba(239,68,68,0.2)' : 'rgba(245,158,11,0.2)',
                            color: isHostRelease ? '#fca5a5' : '#fcd34d',
                          }}
                        >
                          {isHostRelease
                            ? 'HOST RELEASE REQUEST'
                            : hostCat
                              ? 'HOST AGENCY APPLICATION'
                              : 'COIN AGENCY APPLICATION'}
                        </span>
                        <h4 style={{ margin: '2px 0' }}>
                          {isHostRelease
                            ? `${reqItem.applicantName} wants release from ${reqItem.agencyName || 'Agency'}`
                            : reqItem.agencyName}
                        </h4>
                        <small style={{ opacity: 0.85, display: 'block' }}>
                          Applicant: <b>{reqItem.applicantName}</b> · ID:{' '}
                          <b>{reqItem.applicantPermanentId || reqItem.uid}</b>
                          {reqItem.whatsapp ? ` · WhatsApp: ${reqItem.whatsapp}` : ''}
                          {reqItem.country ? ` · ${reqItem.country}` : ''}
                        </small>
                        {reqItem.experienceNote && (
                          <p style={{ margin: '6px 0 0', fontSize: 12, opacity: 0.9 }}>
                            Note: “{reqItem.experienceNote}”
                          </p>
                        )}
                      </div>
                      <small style={{ opacity: 0.65 }}>
                        {reqItem.createdAt ? new Date(reqItem.createdAt).toLocaleString() : ''}
                      </small>
                    </div>

                    {!isHostRelease && (
                      <div className="pp-sa-form" style={{ marginTop: 10 }}>
                        <div className="pp-sa-btn-grid">
                          <label style={{ fontSize: 11 }}>
                            Agency Name
                            <input
                              className="pp-sa-input"
                              value={ov.agencyName}
                              onChange={(e) => setOv({ agencyName: e.target.value })}
                            />
                          </label>
                          <label style={{ fontSize: 11 }}>
                            Level (1–10)
                            <input
                              type="number"
                              min={1}
                              max={10}
                              className="pp-sa-input"
                              value={ov.level}
                              onChange={(e) => setOv({ level: e.target.value })}
                            />
                          </label>
                          <label style={{ fontSize: 11 }}>
                            Commission %
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step="0.5"
                              className="pp-sa-input"
                              value={ov.commissionPercent}
                              onChange={(e) => setOv({ commissionPercent: e.target.value })}
                            />
                          </label>
                          {!hostCat ? (
                            <label style={{ fontSize: 11 }}>
                              Starting Coins (Optional)
                              <input
                                type="number"
                                min={0}
                                className="pp-sa-input"
                                value={ov.initialCoins}
                                onChange={(e) => setOv({ initialCoins: e.target.value })}
                              />
                            </label>
                          ) : (
                            <>
                              <label style={{ fontSize: 11 }}>
                                Monthly Target Diamonds
                                <input
                                  type="number"
                                  min={0}
                                  className="pp-sa-input"
                                  value={ov.monthlyTargetDiamonds}
                                  onChange={(e) => setOv({ monthlyTargetDiamonds: e.target.value })}
                                />
                              </label>
                              <label style={{ fontSize: 11 }}>
                                Monthly Target Hours
                                <input
                                  type="number"
                                  min={0}
                                  className="pp-sa-input"
                                  value={ov.monthlyTargetHours}
                                  onChange={(e) => setOv({ monthlyTargetHours: e.target.value })}
                                />
                              </label>
                            </>
                          )}
                        </div>
                      </div>
                    )}

                    <div style={{ marginTop: 8 }}>
                      <input
                        className="pp-sa-input"
                        placeholder="Admin note / rejection reason (optional)"
                        value={ov.reviewNote}
                        onChange={(e) => setOv({ reviewNote: e.target.value })}
                      />
                    </div>

                    <div className="pp-sa-btn-grid" style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className="pp-sa-btn is-primary"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleReviewRequest(reqItem, 'approve')}
                      >
                        <Check size={14} />{' '}
                        {isHostRelease ? 'Approve & Force-Release Host' : 'Approve & Activate Agency'}
                      </button>
                      <button
                        type="button"
                        className="pp-sa-btn is-danger"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleReviewRequest(reqItem, 'reject')}
                      >
                        <X size={14} /> Reject
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {pastRequests.length > 0 && (
            <div className="pp-sa-card" style={{ marginTop: 8 }}>
              <h4 style={{ marginTop: 0 }}>Reviewed Requests History ({pastRequests.length})</h4>
              <div className="pp-sa-list">
                {pastRequests.slice(0, 20).map((r) => (
                  <div key={r.id} className="pp-sa-item-row">
                    <div>
                      <b>
                        {r.requestType === 'host_release'
                          ? `Host Release: ${r.applicantName}`
                          : `${r.agencyName} (${isHostCategory(r.category, r.type) ? 'Host' : 'Coin'})`}
                      </b>
                      <small>
                        {r.applicantName} · {String(r.status || '').toUpperCase()}
                        {r.reviewNote ? ` · ${r.reviewNote}` : ''}
                      </small>
                    </div>
                    <small style={{ opacity: 0.7 }}>
                      {r.updatedAt ? new Date(r.updatedAt).toLocaleDateString() : ''}
                    </small>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== SUB-TABS 2 & 3: COIN AGENCIES / HOST AGENCIES ==================== */}
      {(subTab === 'coin' || subTab === 'host') && (
        <div className="pp-sa-section">
          {/* Action & Search Toolbar */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: '1 1 200px' }}>
              <Search
                size={14}
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', opacity: 0.6 }}
              />
              <input
                className="pp-sa-input"
                style={{ paddingLeft: 32, width: '100%' }}
                placeholder={`Search ${subTab === 'host' ? 'Host' : 'Coin'} Agencies by name, code, owner…`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="pp-sa-btn is-primary"
              onClick={() => {
                setCreateForm((prev) => ({
                  ...prev,
                  category: subTab === 'host' ? 'host_agency' : 'coin_agency',
                  commissionPercent: subTab === 'host' ? '15' : '5',
                }));
                setShowCreateForm((v) => !v);
              }}
            >
              <Plus size={14} /> Add {subTab === 'host' ? 'Host' : 'Coin'} Agency
            </button>
            <button type="button" className="pp-sa-mini-btn" disabled={loading} onClick={() => void loadAll()}>
              <RefreshCw size={13} className={loading ? 'pp-spin' : ''} />
            </button>
          </div>

          {/* Create New Agency Collapsible Form */}
          {showCreateForm && (
            <form className="pp-sa-card pp-sa-form" onSubmit={(e) => void handleCreateAgency(e)}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h4 style={{ margin: 0 }}>
                  <Building2 size={15} /> Create Real{' '}
                  {createForm.category === 'host_agency' ? 'Host' : 'Coin'} Agency
                </h4>
                <button type="button" className="pp-sa-mini-btn" onClick={() => setShowCreateForm(false)}>
                  <X size={13} />
                </button>
              </div>
              <div className="pp-sa-btn-grid">
                <input
                  className="pp-sa-input"
                  value={createForm.name}
                  onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                  placeholder="Agency Name *"
                  required
                />
                <input
                  className="pp-sa-input"
                  value={createForm.code}
                  onChange={(e) => setCreateForm({ ...createForm, code: e.target.value.toUpperCase() })}
                  placeholder="Agency Code (auto if empty)"
                />
                <input
                  className="pp-sa-input"
                  value={createForm.ownerLookup}
                  onChange={(e) => setCreateForm({ ...createForm, ownerLookup: e.target.value })}
                  placeholder="Owner Permanent ID / UID / Username"
                />
                <input
                  className="pp-sa-input"
                  value={createForm.whatsapp}
                  onChange={(e) => setCreateForm({ ...createForm, whatsapp: e.target.value })}
                  placeholder="WhatsApp (+92...)"
                />
                <label style={{ fontSize: 11 }}>
                  Level (1–10)
                  <input
                    type="number"
                    min={1}
                    max={10}
                    className="pp-sa-input"
                    value={createForm.level}
                    onChange={(e) => setCreateForm({ ...createForm, level: e.target.value })}
                  />
                </label>
                <label style={{ fontSize: 11 }}>
                  Commission %
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    className="pp-sa-input"
                    value={createForm.commissionPercent}
                    onChange={(e) => setCreateForm({ ...createForm, commissionPercent: e.target.value })}
                  />
                </label>
                {createForm.category === 'host_agency' && (
                  <>
                    <label style={{ fontSize: 11 }}>
                      Monthly Target Diamonds
                      <input
                        type="number"
                        min={0}
                        className="pp-sa-input"
                        value={createForm.monthlyTargetDiamonds}
                        onChange={(e) => setCreateForm({ ...createForm, monthlyTargetDiamonds: e.target.value })}
                      />
                    </label>
                    <label style={{ fontSize: 11 }}>
                      Monthly Target Hours
                      <input
                        type="number"
                        min={0}
                        className="pp-sa-input"
                        value={createForm.monthlyTargetHours}
                        onChange={(e) => setCreateForm({ ...createForm, monthlyTargetHours: e.target.value })}
                      />
                    </label>
                  </>
                )}
                <label style={{ fontSize: 11 }}>
                  Country
                  <select
                    className="pp-sa-input"
                    value={createForm.country}
                    onChange={(e) => setCreateForm({ ...createForm, country: e.target.value })}
                  >
                    {COUNTRY_OPTIONS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button type="submit" className="pp-sa-btn is-primary" disabled={busyKey === 'create-agency'}>
                <Save size={14} /> {busyKey === 'create-agency' ? 'Saving…' : 'Create Agency'}
              </button>
            </form>
          )}

          {/* Real Agencies List */}
          {activeList.length === 0 ? (
            <div className="pp-sa-card" style={{ textAlign: 'center', opacity: 0.78, padding: 24 }}>
              No real {subTab === 'host' ? 'Host' : 'Coin'} Agencies yet. Add one above or approve an application in the Requests tab.
            </div>
          ) : (
            <div className="pp-sa-list">
              {activeList.map((ag) => {
                const isSelected = selectedAgencyId === ag.id;
                const targetDiamondsPct =
                  Number(ag.monthlyTargetDiamonds || 0) > 0
                    ? Math.min(
                        100,
                        Math.round(
                          (Number(ag.totalHostEarningsDiamonds || 0) / Number(ag.monthlyTargetDiamonds)) * 100,
                        ),
                      )
                    : 0;

                return (
                  <div
                    key={ag.id}
                    className="pp-sa-card"
                    style={{
                      borderColor: isSelected
                        ? 'rgba(251, 191, 36, 0.75)'
                        : ag.frozen
                          ? 'rgba(56, 189, 248, 0.5)'
                          : ag.coinsSuspended
                            ? 'rgba(239, 68, 68, 0.5)'
                            : undefined,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <b style={{ fontSize: 15 }}>{ag.name}</b>
                          <span style={{ fontSize: 11, opacity: 0.75 }}>#{ag.code || ag.id}</span>
                          {ag.isLegacyMock && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: 6,
                                background: 'rgba(245,158,11,0.28)',
                                color: '#fde68a',
                              }}
                            >
                              LEGACY MOCK
                            </span>
                          )}
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: 6,
                              background: 'rgba(245,158,11,0.2)',
                              color: '#fcd34d',
                            }}
                          >
                            LV.{ag.level || 1}
                          </span>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              padding: '2px 7px',
                              borderRadius: 6,
                              background: 'rgba(139,92,246,0.2)',
                              color: '#ddd6fe',
                            }}
                          >
                            {Number(ag.commissionPercent || 0)}% Comm
                          </span>
                          {ag.frozen && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: 6,
                                background: 'rgba(56,189,248,0.2)',
                                color: '#7dd3fc',
                              }}
                            >
                              FROZEN
                            </span>
                          )}
                          {ag.coinsSuspended && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: 6,
                                background: 'rgba(239,68,68,0.25)',
                                color: '#fca5a5',
                              }}
                            >
                              COINS SUSPENDED
                            </span>
                          )}
                          {Number(ag.hostReleaseRequestsCount || 0) > 0 && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 800,
                                padding: '2px 7px',
                                borderRadius: 6,
                                background: 'rgba(239,68,68,0.28)',
                                color: '#fecaca',
                              }}
                            >
                              {ag.hostReleaseRequestsCount} RELEASE REQ
                            </span>
                          )}
                        </div>

                        <div style={{ fontSize: 12, opacity: 0.85, marginTop: 4 }}>
                          {subTab === 'coin' ? (
                            <>
                              Balance: <b>{Number(ag.coinBalance || 0).toLocaleString()} Coins</b>
                              {ag.ownerName ? ` · Owner: ${ag.ownerName}` : ''}
                              {ag.whatsapp ? ` · ${ag.whatsapp}` : ''}
                            </>
                          ) : (
                            <>
                              Hosts: <b>{Number(ag.hostCount || 0)}</b> · Live Time:{' '}
                              <b>{Number(ag.totalHostLiveHours || 0)}h</b> · Diamonds:{' '}
                              <b>{Number(ag.totalHostEarningsDiamonds || 0).toLocaleString()}</b>
                              {Number(ag.monthlyTargetDiamonds || 0) > 0 ? ` (${targetDiamondsPct}% of target)` : ''}
                            </>
                          )}
                        </div>
                      </div>

                      <div className="pp-sa-row-actions">
                        <button
                          type="button"
                          className={`pp-sa-mini-btn ${isSelected ? 'is-primary' : ''}`}
                          onClick={() => setSelectedAgencyId(isSelected ? null : ag.id)}
                        >
                          {isSelected ? 'Close Panel' : subTab === 'host' ? 'Manage Hosts & Targets' : 'Manage & Accounting'}
                        </button>
                        {confirmDeleteId === ag.id ? (
                          <>
                            <button
                              type="button"
                              className="pp-sa-mini-btn is-danger"
                              disabled={busyKey === `del:${ag.id}`}
                              onClick={() => void handleDeleteAgency(ag.id)}
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              className="pp-sa-mini-btn"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="pp-sa-mini-btn is-danger"
                            title="Delete agency permanently"
                            onClick={() => setConfirmDeleteId(ag.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* ==================== EXPANDED AGENCY INSPECTOR ==================== */}
                    {isSelected && (
                      <div
                        style={{
                          marginTop: 14,
                          paddingTop: 14,
                          borderTop: '1px solid rgba(255,255,255,0.12)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 14,
                        }}
                      >
                        {detailLoading || !detail?.agency ? (
                          <div style={{ textAlign: 'center', padding: 16, opacity: 0.75 }}>
                            Loading full agency ledger &amp; host stats…
                          </div>
                        ) : (
                          <>
                            {/* Accounting / Performance Metrics */}
                            <div className="pp-sa-kpi-grid">
                              <div className="pp-sa-kpi is-amber">
                                <Coins size={15} />
                                <strong>{Number(detail.agency.coinBalance || 0).toLocaleString()}</strong>
                                <small>Current Coin Balance</small>
                              </div>
                              <div className="pp-sa-kpi is-emerald">
                                <ArrowDownLeft size={15} />
                                <strong>{Number(detail.agency.totalCoinsAdded || 0).toLocaleString()}</strong>
                                <small>Total Coins Added</small>
                              </div>
                              <div className="pp-sa-kpi is-red">
                                <ArrowUpRight size={15} />
                                <strong>{Number(detail.agency.totalCoinsDeducted || 0).toLocaleString()}</strong>
                                <small>Total Deducted / Sent</small>
                              </div>
                              {isHostCategory(detail.agency.category, detail.agency.type) && (
                                <>
                                  <div className="pp-sa-kpi is-purple">
                                    <Users size={15} />
                                    <strong>{Number(detail.metrics?.hostCount || 0)}</strong>
                                    <small>Active Hosts</small>
                                  </div>
                                  <div className="pp-sa-kpi is-cyan">
                                    <Clock size={15} />
                                    <strong>{Number(detail.metrics?.totalHostLiveHours || 0)}h</strong>
                                    <small>
                                      Live Time ({Number(detail.metrics?.targetHoursProgressPct || 0)}% of{' '}
                                      {Number(detail.agency.monthlyTargetHours || 0)}h)
                                    </small>
                                  </div>
                                  <div className="pp-sa-kpi is-gold">
                                    <Diamond size={15} />
                                    <strong>{Number(detail.metrics?.totalHostEarningsDiamonds || 0).toLocaleString()}</strong>
                                    <small>
                                      Host Diamonds · Est. Comm:{' '}
                                      {Number(detail.metrics?.estimatedAgencyCommissionDiamonds || 0).toLocaleString()}
                                    </small>
                                  </div>
                                </>
                              )}
                            </div>

                            {/* Target Progress Bars for Host Agency */}
                            {isHostCategory(detail.agency.category, detail.agency.type) && (
                              <div className="pp-sa-card" style={{ background: 'rgba(255,255,255,0.03)' }}>
                                <h5 style={{ margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <Target size={14} /> Monthly Target Progress
                                </h5>
                                <div style={{ marginBottom: 8 }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                                    <span>Diamonds Target</span>
                                    <b>
                                      {Number(detail.metrics?.totalHostEarningsDiamonds || 0).toLocaleString()} /{' '}
                                      {Number(detail.agency.monthlyTargetDiamonds || 0).toLocaleString()} (
                                      {Number(detail.metrics?.targetDiamondProgressPct || 0)}%)
                                    </b>
                                  </div>
                                  <div style={{ height: 8, borderRadius: 99, background: 'rgba(255,255,255,0.1)', marginTop: 4, overflow: 'hidden' }}>
                                    <div
                                      style={{
                                        height: '100%',
                                        width: `${Math.min(100, Number(detail.metrics?.targetDiamondProgressPct || 0))}%`,
                                        background: 'linear-gradient(90deg, #f59e0b, #fbbf24)',
                                      }}
                                    />
                                  </div>
                                </div>
                                <div>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                                    <span>Live Hours Target</span>
                                    <b>
                                      {Number(detail.metrics?.totalHostLiveHours || 0)}h /{' '}
                                      {Number(detail.agency.monthlyTargetHours || 0)}h (
                                      {Number(detail.metrics?.targetHoursProgressPct || 0)}%)
                                    </b>
                                  </div>
                                  <div style={{ height: 8, borderRadius: 99, background: 'rgba(255,255,255,0.1)', marginTop: 4, overflow: 'hidden' }}>
                                    <div
                                      style={{
                                        height: '100%',
                                        width: `${Math.min(100, Number(detail.metrics?.targetHoursProgressPct || 0))}%`,
                                        background: 'linear-gradient(90deg, #06b6d4, #8b5cf6)',
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* Coin Balance Controls (Add / Deduct / Suspend Coins / Freeze Agency) */}
                            <div className="pp-sa-card" style={{ background: 'rgba(255,255,255,0.03)' }}>
                              <h5 style={{ margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
                                <Coins size={14} /> Agency Coins &amp; Account Controls
                              </h5>
                              <div className="pp-sa-btn-grid">
                                <input
                                  type="number"
                                  min={1}
                                  className="pp-sa-input"
                                  value={coinDelta}
                                  onChange={(e) => setCoinDelta(e.target.value)}
                                  placeholder="Coin amount"
                                />
                                <input
                                  className="pp-sa-input"
                                  value={coinReason}
                                  onChange={(e) => setCoinReason(e.target.value)}
                                  placeholder="Reason / Note (optional)"
                                />
                              </div>
                              <div className="pp-sa-btn-grid" style={{ marginTop: 8 }}>
                                <button
                                  type="button"
                                  className="pp-sa-btn is-primary"
                                  disabled={Boolean(busyKey)}
                                  onClick={() => void handleAdjustCoins('add')}
                                >
                                  <Plus size={14} /> Add Coins
                                </button>
                                <button
                                  type="button"
                                  className="pp-sa-btn is-danger"
                                  disabled={Boolean(busyKey)}
                                  onClick={() => void handleAdjustCoins('deduct')}
                                >
                                  <Ban size={14} /> Deduct Coins
                                </button>
                                <button
                                  type="button"
                                  className={`pp-sa-btn ${detail.agency.coinsSuspended ? 'is-primary' : 'is-danger'}`}
                                  disabled={Boolean(busyKey)}
                                  onClick={() =>
                                    void handleControlAction(
                                      detail.agency.coinsSuspended ? 'unsuspend_coins' : 'suspend_coins',
                                    )
                                  }
                                >
                                  {detail.agency.coinsSuspended ? <Unlock size={14} /> : <Lock size={14} />}
                                  {detail.agency.coinsSuspended ? 'Unsuspend Coins' : 'Suspend Coins'}
                                </button>
                                <button
                                  type="button"
                                  className={`pp-sa-btn ${detail.agency.frozen ? 'is-primary' : 'is-danger'}`}
                                  disabled={Boolean(busyKey)}
                                  onClick={() =>
                                    void handleControlAction(detail.agency.frozen ? 'unfreeze' : 'freeze')
                                  }
                                >
                                  <Snowflake size={14} />
                                  {detail.agency.frozen ? 'Unfreeze Agency' : 'Freeze Agency'}
                                </button>
                              </div>
                            </div>

                            {/* Edit Name, Level, Commission %, Targets */}
                            <div className="pp-sa-card" style={{ background: 'rgba(255,255,255,0.03)' }}>
                              <h5 style={{ margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
                                <Percent size={14} /> Edit Agency Name, Level, Commission &amp; Targets
                              </h5>
                              <div className="pp-sa-btn-grid">
                                <label style={{ fontSize: 11 }}>
                                  Agency Name
                                  <input
                                    className="pp-sa-input"
                                    value={editTerms.name}
                                    onChange={(e) => setEditTerms({ ...editTerms, name: e.target.value })}
                                  />
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  Agency Code
                                  <input
                                    className="pp-sa-input"
                                    value={editTerms.code}
                                    onChange={(e) =>
                                      setEditTerms({ ...editTerms, code: e.target.value.toUpperCase() })
                                    }
                                  />
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  Agency Level (1–10)
                                  <input
                                    type="number"
                                    min={1}
                                    max={10}
                                    className="pp-sa-input"
                                    value={editTerms.level}
                                    onChange={(e) => setEditTerms({ ...editTerms, level: e.target.value })}
                                  />
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  Commission %
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step="0.5"
                                    className="pp-sa-input"
                                    value={editTerms.commissionPercent}
                                    onChange={(e) =>
                                      setEditTerms({ ...editTerms, commissionPercent: e.target.value })
                                    }
                                  />
                                </label>
                                {isHostCategory(detail.agency.category, detail.agency.type) && (
                                  <>
                                    <label style={{ fontSize: 11 }}>
                                      Monthly Target Diamonds
                                      <input
                                        type="number"
                                        min={0}
                                        className="pp-sa-input"
                                        value={editTerms.monthlyTargetDiamonds}
                                        onChange={(e) =>
                                          setEditTerms({ ...editTerms, monthlyTargetDiamonds: e.target.value })
                                        }
                                      />
                                    </label>
                                    <label style={{ fontSize: 11 }}>
                                      Monthly Target Hours
                                      <input
                                        type="number"
                                        min={0}
                                        className="pp-sa-input"
                                        value={editTerms.monthlyTargetHours}
                                        onChange={(e) =>
                                          setEditTerms({ ...editTerms, monthlyTargetHours: e.target.value })
                                        }
                                      />
                                    </label>
                                  </>
                                )}
                                <label style={{ fontSize: 11 }}>
                                  WhatsApp
                                  <input
                                    className="pp-sa-input"
                                    value={editTerms.whatsapp}
                                    onChange={(e) => setEditTerms({ ...editTerms, whatsapp: e.target.value })}
                                  />
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  Country
                                  <select
                                    className="pp-sa-input"
                                    value={editTerms.country}
                                    onChange={(e) => setEditTerms({ ...editTerms, country: e.target.value })}
                                  >
                                    {COUNTRY_OPTIONS.map((c) => (
                                      <option key={c.code} value={c.code}>
                                        {c.name} ({c.code})
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              </div>
                              <button
                                type="button"
                                className="pp-sa-btn is-primary"
                                style={{ marginTop: 10 }}
                                disabled={busyKey === 'ctrl:update_terms'}
                                onClick={() => void handleControlAction('update_terms')}
                              >
                                <Save size={14} /> Save Agency Settings
                              </button>
                            </div>

                            {/* Host Roster Management (Host Agency) */}
                            {isHostCategory(detail.agency.category, detail.agency.type) && (
                              <div className="pp-sa-card" style={{ background: 'rgba(255,255,255,0.03)' }}>
                                <h5 style={{ margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <Users size={14} /> Host Roster ({(detail.hosts || []).length} Hosts)
                                </h5>

                                <form
                                  onSubmit={(e) => void handleAddHost(e)}
                                  style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}
                                >
                                  <input
                                    className="pp-sa-input"
                                    style={{ flex: '1 1 200px' }}
                                    value={newHostIdentifier}
                                    onChange={(e) => setNewHostIdentifier(e.target.value)}
                                    placeholder="Add host by Permanent ID, UID, or @username"
                                  />
                                  <button
                                    type="submit"
                                    className="pp-sa-btn is-primary"
                                    disabled={busyKey === 'host-add'}
                                  >
                                    <UserPlus size={14} /> Add Host
                                  </button>
                                </form>

                                {(detail.hosts || []).length === 0 ? (
                                  <small style={{ opacity: 0.72 }}>No hosts assigned under this agency yet.</small>
                                ) : (
                                  <div className="pp-sa-list">
                                    {(detail.hosts || []).map((h: any) => (
                                      <div
                                        key={h.uid}
                                        className="pp-sa-item-row"
                                        style={
                                          h.releaseRequested
                                            ? {
                                                borderColor: 'rgba(239,68,68,0.55)',
                                                background: 'rgba(239,68,68,0.1)',
                                              }
                                            : undefined
                                        }
                                      >
                                        <div>
                                          <b>
                                            {h.displayName} (ID: {h.permanentId || h.uid.slice(0, 8)}) · LV.{h.level || 0}
                                          </b>
                                          <small>
                                            Live Time: <b>{formatHoursFromMinutes(h.liveMinutes)}</b> ({h.liveHours || 0}h) ·
                                            Diamonds: <b>{Number(h.earningDiamonds || 0).toLocaleString()}</b>
                                            {h.releaseRequested && (
                                              <span style={{ color: '#fca5a5', fontWeight: 800 }}>
                                                {' '}
                                                · RELEASE REQUESTED{h.releaseReason ? ` (${h.releaseReason})` : ''}
                                              </span>
                                            )}
                                          </small>
                                        </div>
                                        <button
                                          type="button"
                                          className="pp-sa-mini-btn is-danger"
                                          disabled={busyKey === `host-rm:${h.uid}`}
                                          onClick={() => void handleRemoveHost(h.uid, h.displayName)}
                                        >
                                          <UserMinus size={13} /> Release / Remove
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Full Agency Transaction History */}
                            <div className="pp-sa-card" style={{ background: 'rgba(255,255,255,0.03)' }}>
                              <h5 style={{ margin: '0 0 8px' }}>
                                Agency Transaction &amp; Activity Ledger ({(detail.transactions || []).length})
                              </h5>
                              {(detail.transactions || []).length === 0 ? (
                                <small style={{ opacity: 0.72 }}>No transactions recorded yet for this agency.</small>
                              ) : (
                                <div className="pp-sa-list" style={{ maxHeight: 260, overflowY: 'auto' }}>
                                  {(detail.transactions || []).map((tx: any) => {
                                    const delta = Number(tx.coinDelta || 0);
                                    return (
                                      <div key={tx.id} className="pp-sa-item-row">
                                        <div>
                                          <b>
                                            {String(tx.type || 'event')
                                              .replace(/_/g, ' ')
                                              .toUpperCase()}
                                          </b>
                                          <small>
                                            {tx.note || tx.targetName || 'System ledger entry'} ·{' '}
                                            {tx.createdAt ? new Date(tx.createdAt).toLocaleString() : ''}
                                          </small>
                                        </div>
                                        {delta !== 0 && (
                                          <b style={{ color: delta > 0 ? '#34d399' : '#fca5a5' }}>
                                            {delta > 0 ? '+' : ''}
                                            {delta.toLocaleString()} 🪙
                                          </b>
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
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default AgencyCenterStudio;

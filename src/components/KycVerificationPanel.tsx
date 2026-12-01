import { useEffect, useState, useCallback, useRef } from 'react';
import {
  ShieldCheck,
  Clock,
  Upload,
  CheckCircle2,
  XCircle,
  Smartphone,
  CreditCard,
  UserRound,
  Building2,
  FileCheck2,
  Users,
} from 'lucide-react';
import { api } from '../lib/apiClient';
import { auth } from '../firebase';
import { VerifiedBadge } from './VerifiedBadge';

type KycSubmission = {
  uid?: string;
  fullName: string;
  payoutMobile: string;
  cnicNumber: string;
  payoutMethod: string;
  bankName?: string;
  idFrontUrl?: string;
  idBackUrl?: string;
  status: 'none' | 'pending' | 'approved' | 'rejected';
  submittedAt?: string | null;
  reviewEtaAt?: string | null;
  reviewedAt?: string | null;
  rejectionReason?: string;
  email?: string;
  displayName?: string;
};

type Props = {
  notify: (msg: string) => void;
  onStatusChange?: (status: string, verifiedTag: boolean) => void;
};

async function compressIdImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file is not a valid image.'));
      img.onload = () => {
        const maxSide = 960;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas not available on this device.'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function KycVerificationPanel({ notify, onStatusChange }: Props) {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [kycStatus, setKycStatus] = useState<'none' | 'pending' | 'approved' | 'rejected'>('none');
  const [verifiedTag, setVerifiedTag] = useState(false);
  const [submission, setSubmission] = useState<KycSubmission | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminQueue, setAdminQueue] = useState<KycSubmission[]>([]);
  const [adminBusyUid, setAdminBusyUid] = useState('');
  const [activeTab, setActiveTab] = useState<'my' | 'admin'>('my');

  const [fullName, setFullName] = useState('');
  const [payoutMobile, setPayoutMobile] = useState('');
  const [cnicNumber, setCnicNumber] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<'Easypaisa' | 'JazzCash' | 'Bank Transfer'>('Easypaisa');
  const [bankName, setBankName] = useState('');
  const [idFrontData, setIdFrontData] = useState('');
  const [idBackData, setIdBackData] = useState('');

  const frontRef = useRef<HTMLInputElement>(null);
  const backRef = useRef<HTMLInputElement>(null);

  const loadKycStatus = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const firebaseToken = await user.getIdToken();
      const res = await api.post('/api/kyc/status', { firebaseToken });
      const data = res.data || {};
      const st = (data.status || 'none') as 'none' | 'pending' | 'approved' | 'rejected';
      const verified = Boolean(data.verifiedTag || st === 'approved');
      setKycStatus(st);
      setVerifiedTag(verified);
      setIsAdmin(Boolean(data.isAdmin));
      onStatusChange?.(st, verified);
      if (data.submission) {
        const sub = data.submission as KycSubmission;
        setSubmission(sub);
        setFullName(sub.fullName || '');
        setPayoutMobile(sub.payoutMobile || '');
        setCnicNumber(sub.cnicNumber || '');
        if (sub.payoutMethod === 'JazzCash' || sub.payoutMethod === 'Bank Transfer' || sub.payoutMethod === 'Easypaisa') {
          setPayoutMethod(sub.payoutMethod);
        }
        setBankName(sub.bankName || '');
      }
      if (data.isAdmin) {
        try {
          const adminRes = await api.post('/api/admin/kyc/list', { firebaseToken });
          setAdminQueue(Array.isArray(adminRes.data?.submissions) ? adminRes.data.submissions : []);
        } catch {
          // Non-fatal
        }
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not load KYC verification status.');
    } finally {
      setLoading(false);
    }
  }, [notify, onStatusChange]);

  useEffect(() => {
    void loadKycStatus();
  }, [loadKycStatus]);

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>, side: 'front' | 'back') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notify('Please select an image file for your CNIC/ID card.');
      return;
    }
    try {
      const compressed = await compressIdImage(file);
      if (side === 'front') setIdFrontData(compressed);
      else setIdBackData(compressed);
      notify(`ID card ${side} photo attached.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not process image.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) {
      notify('Please sign in first.');
      return;
    }
    if (!fullName.trim() || !payoutMobile.trim() || !cnicNumber.trim()) {
      notify('Please enter your Full Name, Withdrawal Mobile Number, and CNIC/ID Number.');
      return;
    }
    if (!idFrontData && !submission?.idFrontUrl) {
      notify('Please upload your CNIC / National ID front photo.');
      return;
    }
    setSubmitting(true);
    try {
      const firebaseToken = await user.getIdToken();
      await api.post('/api/kyc/submit', {
        firebaseToken,
        fullName: fullName.trim(),
        payoutMobile: payoutMobile.trim(),
        cnicNumber: cnicNumber.trim(),
        payoutMethod,
        bankName: payoutMethod === 'Bank Transfer' ? bankName.trim() : '',
        idFrontData: idFrontData || submission?.idFrontUrl || '',
        idBackData: idBackData || submission?.idBackUrl || '',
      });
      notify('KYC submitted! Your verification is under 24-hour Admin review.');
      await loadKycStatus();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not submit KYC verification.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminReview = async (targetUid: string, decision: 'approve' | 'reject') => {
    const user = auth.currentUser;
    if (!user) return;
    setAdminBusyUid(targetUid);
    try {
      const firebaseToken = await user.getIdToken();
      await api.post('/api/admin/kyc/review', {
        firebaseToken,
        targetUid,
        decision,
        rejectionReason: decision === 'reject' ? 'Details or CNIC image could not be verified. Please resubmit.' : '',
      });
      notify(decision === 'approve' ? 'User KYC Approved — Green Verified Tag granted!' : 'KYC request rejected.');
      await loadKycStatus();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not review KYC submission.');
    } finally {
      setAdminBusyUid('');
    }
  };

  if (loading) {
    return (
      <div className="pp-kyc-panel">
        <div className="pp-kyc-loading">Loading KYC verification status…</div>
      </div>
    );
  }

  return (
    <div className="pp-kyc-panel">
      {isAdmin && (
        <div className="pp-kyc-mode-tabs">
          <button
            type="button"
            className={activeTab === 'my' ? 'active' : ''}
            onClick={() => setActiveTab('my')}
          >
            <ShieldCheck size={14} /> My KYC
          </button>
          <button
            type="button"
            className={activeTab === 'admin' ? 'active' : ''}
            onClick={() => setActiveTab('admin')}
          >
            <Users size={14} /> Admin Review ({adminQueue.filter((q) => q.status === 'pending').length})
          </button>
        </div>
      )}

      {activeTab === 'admin' && isAdmin ? (
        <div className="pp-kyc-admin-queue">
          <h3>Admin KYC Verification Queue</h3>
          <p className="pp-kyc-subcopy">Approve verified users to immediately activate their Green Verified Tag across the entire app.</p>
          {adminQueue.length === 0 ? (
            <div className="pp-kyc-empty">No KYC verification requests yet.</div>
          ) : (
            adminQueue.map((item) => (
              <article key={item.uid} className={`pp-kyc-admin-card is-${item.status}`}>
                <div className="pp-kyc-admin-top">
                  <div>
                    <b>{item.fullName}</b>
                    <small>{item.displayName || item.email || item.uid}</small>
                  </div>
                  <span className={`pp-kyc-status-pill is-${item.status}`}>
                    {item.status.toUpperCase()}
                  </span>
                </div>
                <div className="pp-kyc-admin-details">
                  <span>CNIC / ID: <b>{item.cnicNumber}</b></span>
                  <span>Payout ({item.payoutMethod}): <b>{item.payoutMobile}</b></span>
                  {item.bankName && <span>Bank: <b>{item.bankName}</b></span>}
                </div>
                {(item.idFrontUrl || item.idBackUrl) && (
                  <div className="pp-kyc-proof-row">
                    {item.idFrontUrl && <img src={item.idFrontUrl} alt="ID Front" />}
                    {item.idBackUrl && <img src={item.idBackUrl} alt="ID Back" />}
                  </div>
                )}
                {item.status !== 'approved' && (
                  <div className="pp-kyc-admin-actions">
                    <button
                      type="button"
                      className="pp-kyc-approve-btn"
                      disabled={adminBusyUid === item.uid}
                      onClick={() => item.uid && void handleAdminReview(item.uid, 'approve')}
                    >
                      <CheckCircle2 size={15} /> Approve & Grant Green Tag
                    </button>
                    {item.status !== 'rejected' && (
                      <button
                        type="button"
                        className="pp-kyc-reject-btn"
                        disabled={adminBusyUid === item.uid}
                        onClick={() => item.uid && void handleAdminReview(item.uid, 'reject')}
                      >
                        <XCircle size={15} /> Reject
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      ) : (
        <>
          <div className={`pp-kyc-banner is-${kycStatus}`}>
            <div className="pp-kyc-banner-icon">
              {kycStatus === 'approved' ? (
                <CheckCircle2 size={24} />
              ) : kycStatus === 'pending' ? (
                <Clock size={24} />
              ) : kycStatus === 'rejected' ? (
                <XCircle size={24} />
              ) : (
                <ShieldCheck size={24} />
              )}
            </div>
            <div>
              <div className="pp-kyc-banner-title">
                <strong>
                  {kycStatus === 'approved'
                    ? 'KYC Verified'
                    : kycStatus === 'pending'
                      ? 'Pending Admin Review (24h)'
                      : kycStatus === 'rejected'
                        ? 'Verification Needs Resubmission'
                        : 'Identity & Payout KYC'}
                </strong>
                {verifiedTag && <VerifiedBadge verified size="md" showLabel />}
              </div>
              <p>
                {kycStatus === 'approved'
                  ? 'Your identity is approved. Your Green Verified Tag is live on your Profile, Party Rooms, Leaderboard, and Chat.'
                  : kycStatus === 'pending'
                    ? 'Your details and CNIC are queued for Admin verification. Approval takes up to 24 hours.'
                    : kycStatus === 'rejected'
                      ? submission?.rejectionReason || 'Please check your CNIC details and resubmit clearly.'
                      : 'Submit your real legal name, withdrawal number (Easypaisa/JazzCash/Bank), and CNIC/ID card to unlock verified withdrawals and earn your Green Verified Tag.'}
              </p>
            </div>
          </div>

          {kycStatus === 'approved' && submission ? (
            <div className="pp-kyc-verified-summary">
              <div><small>Verified Full Name</small><b>{submission.fullName}</b></div>
              <div><small>CNIC / National ID</small><b>{submission.cnicNumber}</b></div>
              <div><small>Payout Method</small><b>{submission.payoutMethod}{submission.bankName ? ` · ${submission.bankName}` : ''}</b></div>
              <div><small>Withdrawal Number / Account</small><b>{submission.payoutMobile}</b></div>
              <div><small>Badge Status</small><b><VerifiedBadge verified size="sm" showLabel /> Active</b></div>
            </div>
          ) : (
            <form className="pp-kyc-form" onSubmit={handleSubmit}>
              <label>
                <span><UserRound size={14} /> Original Full Name (as on CNIC/ID)</span>
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Muhammad Usman Khan"
                  disabled={kycStatus === 'pending' || submitting}
                  required
                />
              </label>

              <label>
                <span><CreditCard size={14} /> CNIC / National ID Number</span>
                <input
                  value={cnicNumber}
                  onChange={(e) => setCnicNumber(e.target.value)}
                  placeholder="e.g. 35202-1234567-1"
                  disabled={kycStatus === 'pending' || submitting}
                  required
                />
              </label>

              <div className="pp-kyc-method-block">
                <span>Payout Account Method</span>
                <div className="pp-kyc-method-row">
                  {(['Easypaisa', 'JazzCash', 'Bank Transfer'] as const).map((m) => (
                    <button
                      type="button"
                      key={m}
                      className={payoutMethod === m ? 'selected' : ''}
                      disabled={kycStatus === 'pending' || submitting}
                      onClick={() => setPayoutMethod(m)}
                    >
                      {m === 'Bank Transfer' ? <Building2 size={14} /> : <Smartphone size={14} />}
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {payoutMethod === 'Bank Transfer' && (
                <label>
                  <span><Building2 size={14} /> Bank Name</span>
                  <input
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g. Meezan Bank / HBL / UBL"
                    disabled={kycStatus === 'pending' || submitting}
                    required
                  />
                </label>
              )}

              <label>
                <span><Smartphone size={14} /> {payoutMethod === 'Bank Transfer' ? 'IBAN / Account Number' : `${payoutMethod} Mobile Number`}</span>
                <input
                  value={payoutMobile}
                  onChange={(e) => setPayoutMobile(e.target.value)}
                  placeholder={payoutMethod === 'Bank Transfer' ? 'PK00 XXXX 0000 0000 0000 0000' : '03XX-XXXXXXX'}
                  disabled={kycStatus === 'pending' || submitting}
                  required
                />
              </label>

              <div className="pp-kyc-uploads">
                <input
                  ref={frontRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => void handlePickPhoto(e, 'front')}
                />
                <input
                  ref={backRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => void handlePickPhoto(e, 'back')}
                />
                <button
                  type="button"
                  className={`pp-kyc-upload-box ${idFrontData || submission?.idFrontUrl ? 'has-img' : ''}`}
                  disabled={kycStatus === 'pending' || submitting}
                  onClick={() => frontRef.current?.click()}
                >
                  {idFrontData || submission?.idFrontUrl ? (
                    <img src={idFrontData || submission?.idFrontUrl} alt="CNIC Front" />
                  ) : (
                    <>
                      <Upload size={18} />
                      <b>CNIC / ID Front</b>
                      <small>Tap to upload</small>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className={`pp-kyc-upload-box ${idBackData || submission?.idBackUrl ? 'has-img' : ''}`}
                  disabled={kycStatus === 'pending' || submitting}
                  onClick={() => backRef.current?.click()}
                >
                  {idBackData || submission?.idBackUrl ? (
                    <img src={idBackData || submission?.idBackUrl} alt="CNIC Back" />
                  ) : (
                    <>
                      <FileCheck2 size={18} />
                      <b>CNIC / ID Back</b>
                      <small>Optional / Recommended</small>
                    </>
                  )}
                </button>
              </div>

              <button
                type="submit"
                className="pp-kyc-submit-btn"
                disabled={kycStatus === 'pending' || submitting}
              >
                {kycStatus === 'pending'
                  ? 'Pending Admin Verification (Within 24 Hours)'
                  : submitting
                    ? 'Submitting KYC…'
                    : 'Submit for 24-Hour KYC Verification'}
              </button>
            </form>
          )}
        </>
      )}
    </div>
  );
}

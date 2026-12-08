import { useMemo, useRef, useState } from 'react';
import {
  Crown,
  Eye,
  Film,
  Image as ImageIcon,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { resolveMediaUrl } from '../lib/apiClient';
import VipEntryOverlay from './VipEntryOverlay';

export interface AdminEntryEffectRecord {
  id: string;
  name: string;
  category: 'SVIP' | 'VIP' | 'Store';
  bannerStyle: 'svip_royal' | 'vip_gold' | 'standard';
  minVipLevel: number;
  isSvipOnly: boolean;
  minLevel: number;
  coins: number;
  imageUrl: string;
  animationUrl: string;
  animationType: 'webm' | 'svga' | 'png';
  opacity: number;
  volume: number;
  durationSec: number;
  displayOrder: number;
  active: boolean;
}

interface Props {
  effects: AdminEntryEffectRecord[];
  adminPost: (path: string, body?: Record<string, any>) => Promise<any>;
  onReload: () => Promise<void> | void;
  notify: (msg: string) => void;
}

interface FormState {
  id: string;
  name: string;
  category: 'SVIP' | 'VIP' | 'Store';
  bannerStyle: 'svip_royal' | 'vip_gold' | 'standard';
  minVipLevel: string;
  isSvipOnly: boolean;
  minLevel: string;
  coins: string;
  displayOrder: string;
  imageUrl: string;
  animationUrl: string;
  animationType: 'webm' | 'svga' | 'png';
  opacity: number;
  volume: number;
  durationSec: number;
  active: boolean;
}

const CATEGORIES: Array<'SVIP' | 'VIP' | 'Store'> = ['SVIP', 'VIP', 'Store'];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function uploadEntryEffectMediaFile(
  file: File,
  kind: 'thumbnail' | 'animation',
): Promise<{ url: string; animationType?: 'webm' | 'svga' | 'png' }> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Please sign in again as Super Admin.');
  }
  const uploadTarget = resolveMediaUrl('/api/super-admin/entry-effects/upload-media');
  const lower = file.name.toLowerCase();
  const contentType =
    kind === 'thumbnail'
      ? file.type || 'image/png'
      : lower.endsWith('.svga')
        ? 'application/octet-stream'
        : lower.endsWith('.webm')
          ? 'video/webm'
          : file.type || 'image/png';

  const res = await fetch(uploadTarget, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': contentType,
      'X-Entry-Kind': kind,
      'X-Entry-Filename': encodeURIComponent(file.name),
    },
    body: file,
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(String(data?.error || data?.message || `Upload failed (${res.status})`));
  }
  if (!data?.url) {
    throw new Error('Server did not return a media URL.');
  }
  return { url: String(data.url), animationType: data.animationType };
}

function emptyForm(nextOrder: number): FormState {
  return {
    id: '',
    name: '',
    category: 'VIP',
    bannerStyle: 'vip_gold',
    minVipLevel: '1',
    isSvipOnly: false,
    minLevel: '0',
    coins: '0',
    displayOrder: String(nextOrder),
    imageUrl: '',
    animationUrl: '',
    animationType: 'webm',
    opacity: 0.94,
    volume: 0.85,
    durationSec: 6,
    active: true,
  };
}

export default function EntryEffectStudio({ effects, adminPost, onReload, notify }: Props) {
  const nextOrder = useMemo(
    () => effects.reduce((max, e) => Math.max(max, Number(e.displayOrder || 0)), 0) + 1,
    [effects],
  );

  const [form, setForm] = useState<FormState>(() => emptyForm(nextOrder));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'ALL' | 'SVIP' | 'VIP' | 'Store'>('ALL');
  const [uploadingThumb, setUploadingThumb] = useState(false);
  const [uploadingAnim, setUploadingAnim] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewKey, setPreviewKey] = useState(1);
  const [previewMode, setPreviewMode] = useState<'svip' | 'vip' | 'regular'>('svip');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const thumbInputRef = useRef<HTMLInputElement | null>(null);
  const animInputRef = useRef<HTMLInputElement | null>(null);

  const filteredEffects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return effects.filter((item) => {
      if (catFilter !== 'ALL' && item.category !== catFilter) return false;
      if (q && !`${item.name} ${item.category} ${item.animationType}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [effects, search, catFilter]);

  const startEdit = (item: AdminEntryEffectRecord) => {
    setEditingId(item.id);
    setForm({
      id: item.id,
      name: item.name,
      category: item.category,
      bannerStyle: item.bannerStyle,
      minVipLevel: String(item.minVipLevel ?? 0),
      isSvipOnly: Boolean(item.isSvipOnly),
      minLevel: String(item.minLevel ?? 0),
      coins: String(item.coins ?? 0),
      displayOrder: String(item.displayOrder ?? 1),
      imageUrl: item.imageUrl || '',
      animationUrl: item.animationUrl || '',
      animationType: item.animationType || 'webm',
      opacity: Number(item.opacity ?? 0.94),
      volume: Number(item.volume ?? 0.85),
      durationSec: Number(item.durationSec ?? 6),
      active: item.active !== false,
    });
    setPreviewMode(item.category === 'SVIP' || item.isSvipOnly ? 'svip' : item.category === 'VIP' ? 'vip' : 'regular');
    setPreviewKey((k) => k + 1);
  };

  const resetForm = () => {
    setEditingId(null);
    setForm(emptyForm(nextOrder));
  };

  const handleThumbUpload = async (file: File | null) => {
    if (!file) return;
    setUploadingThumb(true);
    try {
      const uploaded = await uploadEntryEffectMediaFile(file, 'thumbnail');
      setForm((prev) => ({ ...prev, imageUrl: uploaded.url }));
      notify(`Thumbnail uploaded (${formatBytes(file.size)})`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Thumbnail upload failed.');
    } finally {
      setUploadingThumb(false);
      if (thumbInputRef.current) thumbInputRef.current.value = '';
    }
  };

  const handleAnimUpload = async (file: File | null) => {
    if (!file) return;
    setUploadingAnim(true);
    try {
      const uploaded = await uploadEntryEffectMediaFile(file, 'animation');
      setForm((prev) => ({
        ...prev,
        animationUrl: uploaded.url,
        animationType: uploaded.animationType || prev.animationType,
      }));
      setPreviewKey((k) => k + 1);
      notify(`Entry animation uploaded (${uploaded.animationType?.toUpperCase() || 'MEDIA'} · ${formatBytes(file.size)})`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Animation upload failed.');
    } finally {
      setUploadingAnim(false);
      if (animInputRef.current) animInputRef.current.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      notify('Enter an entry effect name first.');
      return;
    }
    setSaving(true);
    try {
      await adminPost('/api/super-admin/entry-effects/save', {
        id: editingId || undefined,
        name: form.name.trim(),
        category: form.category,
        bannerStyle: form.bannerStyle,
        minVipLevel: Math.max(0, Math.min(16, Number(form.minVipLevel) || 0)),
        isSvipOnly: form.isSvipOnly,
        minLevel: Math.max(0, Math.min(100, Number(form.minLevel) || 0)),
        coins: Math.max(0, Number(form.coins) || 0),
        displayOrder: Math.max(1, Number(form.displayOrder) || nextOrder),
        imageUrl: form.imageUrl.trim(),
        animationUrl: form.animationUrl.trim(),
        animationType: form.animationType,
        opacity: form.opacity,
        volume: form.volume,
        durationSec: form.durationSec,
        active: form.active,
      });
      notify(editingId ? `Updated "${form.name.trim()}"!` : `Added entry effect "${form.name.trim()}"!`);
      resetForm();
      await onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save entry effect.');
    } finally {
      setSaving(false);
    }
  };

  const previewEntry = useMemo(
    () => ({
      id: `preview_${previewKey}`,
      uid: 'preview-user',
      name: previewMode === 'svip' ? 'Queen Girl' : previewMode === 'vip' ? 'Royal Prince' : 'Pardais Star',
      level: previewMode === 'svip' ? 25 : previewMode === 'vip' ? 12 : 5,
      vipNumber: previewMode === 'regular' ? 0 : Math.max(1, Number(form.minVipLevel) || 1),
      isSvip: previewMode === 'svip',
      vipLabel: previewMode === 'svip' ? 'SVIP · VIP 1' : previewMode === 'vip' ? `VIP ${Math.max(1, Number(form.minVipLevel) || 1)}` : '',
      countryCode: 'PK',
      photoURL: auth.currentUser?.photoURL || '',
      vipEntryBannerEnabled: true,
      entryEffect: {
        id: form.id || 'preview',
        name: form.name || 'Entry Effect Preview',
        category: form.category,
        bannerStyle: form.bannerStyle,
        imageUrl: form.imageUrl,
        animationUrl: form.animationUrl,
        animationType: form.animationType,
        opacity: form.opacity,
        volume: form.volume,
        durationSec: form.durationSec,
      },
    }),
    [previewKey, previewMode, form],
  );

  return (
    <div className="pp-sa-section">
      {/* Live Lower-50% Preview Stage */}
      <div className="pp-sa-card">
        <div className="pp-sa-card-head">
          <h4><Crown size={15} /> Live Entry Effect Preview (Lower 50% Screen Zone)</h4>
          <div className="pp-sa-row-actions">
            <button
              type="button"
              className={`pp-sa-mini-btn ${previewMode === 'svip' ? 'is-success' : ''}`}
              onClick={() => {
                setPreviewMode('svip');
                setPreviewKey((k) => k + 1);
              }}
            >
              SVIP + VIP 1
            </button>
            <button
              type="button"
              className={`pp-sa-mini-btn ${previewMode === 'vip' ? 'is-success' : ''}`}
              onClick={() => {
                setPreviewMode('vip');
                setPreviewKey((k) => k + 1);
              }}
            >
              VIP Only
            </button>
            <button
              type="button"
              className={`pp-sa-mini-btn ${previewMode === 'regular' ? 'is-success' : ''}`}
              onClick={() => {
                setPreviewMode('regular');
                setPreviewKey((k) => k + 1);
              }}
            >
              Small Ride Only
            </button>
            <button
              type="button"
              className="pp-sa-mini-btn"
              onClick={() => setPreviewKey((k) => k + 1)}
            >
              <Play size={12} /> Replay
            </button>
          </div>
        </div>

        <div
          style={{
            position: 'relative',
            width: '100%',
            height: 360,
            borderRadius: 16,
            overflow: 'hidden',
            background: 'radial-gradient(circle at 50% 18%, rgba(126,34,206,0.38), rgba(15,10,28,0.96) 72%)',
            border: '1px solid rgba(250,204,21,0.28)',
          }}
        >
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: '46%',
              borderBottom: '1px dashed rgba(250,204,21,0.34)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'rgba(255,255,255,0.52)',
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
            }}
          >
            Top 50% Clear Zone · Hosts, PK Video &amp; Party Seats Stay Visible
          </div>
          <VipEntryOverlay
            key={previewKey}
            entry={previewEntry}
            animationOnly={previewMode === 'regular'}
            previewMode
          />
        </div>
      </div>

      {/* Create / Edit Entry Effect Form */}
      <form className="pp-sa-card pp-sa-form" onSubmit={handleSave}>
        <div className="pp-sa-card-head">
          <h4>
            <Sparkles size={15} /> {editingId ? 'Edit Entry Effect / Animation' : 'Add Entry Effect / Animation (Car, Horse, VIP, SVIP)'}
          </h4>
          {editingId && (
            <button type="button" className="pp-sa-mini-btn" onClick={resetForm}>
              <RotateCcw size={12} /> Cancel Edit
            </button>
          )}
        </div>

        <div className="pp-sa-btn-grid">
          <label>
            <span>Entry Effect Name</span>
            <input
              className="pp-sa-input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Royal Sports Car / White Horse / SVIP Wings"
              required
            />
          </label>
          <label>
            <span>Category</span>
            <select
              className="pp-sa-input"
              value={form.category}
              onChange={(e) => {
                const nextCat = e.target.value as 'SVIP' | 'VIP' | 'Store';
                setForm({
                  ...form,
                  category: nextCat,
                  isSvipOnly: nextCat === 'SVIP',
                  bannerStyle: nextCat === 'SVIP' ? 'svip_royal' : nextCat === 'VIP' ? 'vip_gold' : 'standard',
                  minVipLevel: nextCat === 'Store' ? '0' : form.minVipLevel === '0' ? '1' : form.minVipLevel,
                });
              }}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c === 'Store' ? 'Store / Small Ride (Car, Horse)' : `${c} Tier Entry`}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="pp-sa-three-col">
          <label>
            <span>Min VIP Tier (0–16)</span>
            <input
              type="number"
              min={0}
              max={16}
              className="pp-sa-input"
              value={form.minVipLevel}
              onChange={(e) => setForm({ ...form, minVipLevel: e.target.value })}
            />
          </label>
          <label>
            <span>Min User Level</span>
            <input
              type="number"
              min={0}
              max={100}
              className="pp-sa-input"
              value={form.minLevel}
              onChange={(e) => setForm({ ...form, minLevel: e.target.value })}
            />
          </label>
          <label>
            <span>Store Price (Coins)</span>
            <input
              type="number"
              min={0}
              className="pp-sa-input"
              value={form.coins}
              onChange={(e) => setForm({ ...form, coins: e.target.value })}
            />
          </label>
        </div>

        {/* Media Uploaders (WebM / SVGA / PNG) */}
        <div className="pp-sa-btn-grid">
          <div className="pp-sa-control-group" style={{ margin: 0 }}>
            <h5><ImageIcon size={13} /> Preview Icon / Thumbnail (PNG / WebP)</h5>
            <input
              ref={thumbInputRef}
              type="file"
              accept="image/png,image/webp,image/jpeg"
              style={{ display: 'none' }}
              onChange={(e) => void handleThumbUpload(e.target.files?.[0] || null)}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className="pp-sa-btn"
                disabled={uploadingThumb}
                onClick={() => thumbInputRef.current?.click()}
              >
                <Upload size={14} /> {uploadingThumb ? 'Uploading…' : 'Upload PNG'}
              </button>
              {form.imageUrl && (
                <img
                  src={resolveMediaUrl(form.imageUrl)}
                  alt="Thumbnail"
                  style={{ width: 38, height: 38, borderRadius: 8, objectFit: 'contain', background: 'rgba(255,255,255,0.08)' }}
                />
              )}
            </div>
            <input
              className="pp-sa-input"
              value={form.imageUrl}
              onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
              placeholder="/api/entry-effects/media/... or https://..."
            />
          </div>

          <div className="pp-sa-control-group" style={{ margin: 0 }}>
            <h5><Film size={13} /> Entry Animation (WebM / SVGA / PNG)</h5>
            <input
              ref={animInputRef}
              type="file"
              accept="video/webm,.webm,.svga,image/png,image/webp,image/jpeg"
              style={{ display: 'none' }}
              onChange={(e) => void handleAnimUpload(e.target.files?.[0] || null)}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="pp-sa-btn is-primary"
                disabled={uploadingAnim}
                onClick={() => animInputRef.current?.click()}
              >
                <Upload size={14} /> {uploadingAnim ? 'Uploading…' : 'Upload WebM / SVGA / PNG'}
              </button>
              <select
                className="pp-sa-input"
                style={{ width: 100 }}
                value={form.animationType}
                onChange={(e) => setForm({ ...form, animationType: e.target.value as 'webm' | 'svga' | 'png' })}
              >
                <option value="webm">WebM</option>
                <option value="svga">SVGA</option>
                <option value="png">PNG Ride</option>
              </select>
            </div>
            <input
              className="pp-sa-input"
              value={form.animationUrl}
              onChange={(e) => setForm({ ...form, animationUrl: e.target.value })}
              placeholder="/api/entry-effects/media/... (.webm / .svga / .png)"
            />
          </div>
        </div>

        {/* Playback Controls */}
        <div className="pp-sa-three-col">
          <label>
            <span>Duration ({form.durationSec}s)</span>
            <input
              type="range"
              min={3}
              max={15}
              step={0.5}
              value={form.durationSec}
              onChange={(e) => setForm({ ...form, durationSec: Number(e.target.value) })}
            />
          </label>
          <label>
            <span>Opacity ({Math.round(form.opacity * 100)}%)</span>
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.05}
              value={form.opacity}
              onChange={(e) => setForm({ ...form, opacity: Number(e.target.value) })}
            />
          </label>
          <label>
            <span>
              {form.volume > 0 ? <Volume2 size={12} /> : <VolumeX size={12} />} Sound ({Math.round(form.volume * 100)}%)
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={form.volume}
              onChange={(e) => setForm({ ...form, volume: Number(e.target.value) })}
            />
          </label>
        </div>

        <div className="pp-sa-btn-grid">
          <label className="pp-sa-check-row">
            <input
              type="checkbox"
              checked={form.isSvipOnly}
              onChange={(e) => setForm({ ...form, isSvipOnly: e.target.checked })}
            />
            <span>SVIP Exclusive (Super VIP Winged Crest)</span>
          </label>
          <label className="pp-sa-check-row">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
            />
            <span>Active in Live, PK &amp; Party Rooms</span>
          </label>
        </div>

        <button type="submit" className="pp-sa-btn is-primary" disabled={saving || uploadingAnim || uploadingThumb}>
          {editingId ? <Save size={14} /> : <Plus size={14} />}
          {saving ? 'Saving Entry Effect…' : editingId ? 'Save Changes' : 'Add Entry Effect'}
        </button>
      </form>

      {/* Catalog List */}
      <div className="pp-sa-card">
        <div className="pp-sa-card-head">
          <h4>Entry Effects Catalog ({filteredEffects.length})</h4>
          <div className="pp-sa-filter-row" style={{ margin: 0 }}>
            {(['ALL', 'SVIP', 'VIP', 'Store'] as const).map((c) => (
              <button
                key={c}
                type="button"
                className={catFilter === c ? 'active' : ''}
                onClick={() => setCatFilter(c)}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <div style={{ position: 'relative', marginBottom: 10 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: 11, opacity: 0.6 }} />
          <input
            className="pp-sa-input"
            style={{ paddingLeft: 32 }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search entry effects (Car, Horse, SVIP, VIP…)"
          />
        </div>

        {filteredEffects.length ? (
          <div className="pp-sa-list">
            {filteredEffects.map((item) => (
              <div key={item.id} className="pp-sa-item-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  {item.imageUrl ? (
                    <img
                      src={resolveMediaUrl(item.imageUrl)}
                      alt={item.name}
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 10,
                        objectFit: 'contain',
                        background: 'rgba(126,34,206,0.2)',
                        border: '1px solid rgba(250,204,21,0.35)',
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 10,
                        display: 'grid',
                        placeItems: 'center',
                        background: 'rgba(126,34,206,0.24)',
                        color: '#fde047',
                        flexShrink: 0,
                      }}
                    >
                      <Crown size={18} />
                    </div>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <b>
                      {item.name} {!item.active && '(OFF)'}
                    </b>
                    <small>
                      {item.category} · {item.animationType.toUpperCase()} · {item.durationSec}s
                      {item.isSvipOnly ? ' · SVIP' : item.minVipLevel > 0 ? ` · Min VIP ${item.minVipLevel}` : ' · All Users'}
                      {item.coins > 0 ? ` · ${item.coins.toLocaleString()} Coins` : ''}
                    </small>
                  </div>
                </div>
                <div className="pp-sa-row-actions">
                  <button
                    type="button"
                    className="pp-sa-mini-btn"
                    title="Preview"
                    onClick={() => startEdit(item)}
                  >
                    <Eye size={12} /> <Pencil size={12} />
                  </button>
                  <button
                    type="button"
                    className={`pp-sa-mini-btn ${item.active ? 'is-success' : ''}`}
                    onClick={async () => {
                      await adminPost('/api/super-admin/entry-effects/save', { ...item, active: !item.active });
                      notify(`${item.name} turned ${!item.active ? 'ON' : 'OFF'}`);
                      await onReload();
                    }}
                  >
                    {item.active ? 'ON' : 'OFF'}
                  </button>
                  {confirmDeleteId === item.id ? (
                    <>
                      <button
                        type="button"
                        className="pp-sa-mini-btn is-danger"
                        onClick={async () => {
                          await adminPost('/api/super-admin/entry-effects/delete', { id: item.id });
                          setConfirmDeleteId(null);
                          if (editingId === item.id) resetForm();
                          notify(`Deleted ${item.name}`);
                          await onReload();
                        }}
                      >
                        Confirm
                      </button>
                      <button type="button" className="pp-sa-mini-btn" onClick={() => setConfirmDeleteId(null)}>
                        <X size={12} />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="pp-sa-mini-btn is-danger"
                      onClick={() => setConfirmDeleteId(item.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="pp-sa-empty">No entry effects found. Upload a WebM, SVGA, or PNG animation above.</p>
        )}
      </div>
    </div>
  );
}

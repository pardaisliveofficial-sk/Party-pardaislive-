import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Eye,
  Film,
  Gift,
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
import GiftAnimationPlayer, { resolveGiftAnimationType } from './GiftAnimationPlayer';

export interface AdminGiftRecord {
  id: string;
  name: string;
  coins: number;
  category: string;
  imageUrl: string;
  animationUrl: string;
  animationType: 'webm' | 'svga';
  opacity: number;
  volume: number;
  durationSec?: number;
  displayOrder: number;
  active: boolean;
}

interface Props {
  gifts: AdminGiftRecord[];
  adminPost: (path: string, body?: Record<string, any>) => Promise<any>;
  onReload: () => Promise<void> | void;
  notify: (msg: string) => void;
}

interface GiftFormState {
  id: string;
  name: string;
  coins: string;
  category: string;
  displayOrder: string;
  imageUrl: string;
  animationUrl: string;
  animationType: 'webm' | 'svga';
  opacity: number;
  volume: number;
  durationSec: number;
  active: boolean;
}

const CATEGORIES = ['Luxury', 'Romance', 'Royal', 'Fun', 'VIP'];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function optimizeThumbnailPng(file: File): Promise<File> {
  // Keep small PNG/WebP files untouched for maximum sharpness
  if (file.size <= 480 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (blob && blob.size < file.size) {
      return new File([blob], file.name.replace(/\.[^.]+$/, '.png'), { type: 'image/png' });
    }
  } catch {
    // fallback to original file
  }
  return file;
}

async function uploadGiftMediaFile(
  file: File,
  kind: 'thumbnail' | 'animation',
): Promise<{ url: string; animationType?: 'webm' | 'svga' }> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Please sign in again as Super Admin.');
  }
  const uploadTarget = resolveMediaUrl('/api/super-admin/gifts/upload-media');
  const contentType =
    kind === 'thumbnail'
      ? file.type || 'image/png'
      : file.name.toLowerCase().endsWith('.svga')
        ? 'application/octet-stream'
        : file.type || 'video/webm';

  const res = await fetch(uploadTarget, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': contentType,
      'X-Gift-Kind': kind,
      'X-Gift-Filename': encodeURIComponent(file.name),
    },
    body: file,
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(String(data?.error || data?.message || `Upload failed (${res.status})`));
  }
  if (!data?.url) {
    throw new Error('Upload succeeded but server did not return a media URL.');
  }
  return {
    url: String(data.url),
    animationType: data.animationType === 'svga' ? 'svga' : data.animationType === 'webm' ? 'webm' : undefined,
  };
}

export default function GiftManagementStudio({ gifts, adminPost, onReload, notify }: Props) {
  const [searchQuery, setSearchQuery] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'create' | 'edit'>('create');
  const [saving, setSaving] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Quick preview modal from list row
  const [quickPreviewGift, setQuickPreviewGift] = useState<AdminGiftRecord | null>(null);
  const [quickPreviewKey, setQuickPreviewKey] = useState(1);

  // Editor form state
  const [form, setForm] = useState<GiftFormState>({
    id: '',
    name: '',
    coins: '500',
    category: 'Luxury',
    displayOrder: '50',
    imageUrl: '',
    animationUrl: '',
    animationType: 'webm',
    opacity: 0.9,
    volume: 1,
    durationSec: 0,
    active: true,
  });

  // Pending local files + object URLs for instant pre-save preview
  const [thumbFile, setThumbFile] = useState<File | null>(null);
  const [thumbLocalUrl, setThumbLocalUrl] = useState('');
  const [animFile, setAnimFile] = useState<File | null>(null);
  const [animLocalUrl, setAnimLocalUrl] = useState('');
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewReplayKey, setPreviewReplayKey] = useState(1);
  const [previewError, setPreviewError] = useState('');

  const thumbInputRef = useRef<HTMLInputElement | null>(null);
  const animInputRef = useRef<HTMLInputElement | null>(null);

  const revokeLocalUrls = () => {
    if (thumbLocalUrl) URL.revokeObjectURL(thumbLocalUrl);
    if (animLocalUrl) URL.revokeObjectURL(animLocalUrl);
    setThumbLocalUrl('');
    setAnimLocalUrl('');
    setThumbFile(null);
    setAnimFile(null);
  };

  useEffect(() => {
    return () => {
      if (thumbLocalUrl) URL.revokeObjectURL(thumbLocalUrl);
      if (animLocalUrl) URL.revokeObjectURL(animLocalUrl);
    };
  }, [thumbLocalUrl, animLocalUrl]);

  const filteredGifts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return gifts;
    return gifts.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        String(g.coins).includes(q) ||
        g.animationType.toLowerCase().includes(q),
    );
  }, [gifts, searchQuery]);

  const activeCount = useMemo(() => gifts.filter((g) => g.active).length, [gifts]);

  const openCreateModal = () => {
    revokeLocalUrls();
    const maxOrder = gifts.reduce((acc, g) => Math.max(acc, Number(g.displayOrder || 0)), 0);
    setEditorMode('create');
    setForm({
      id: '',
      name: '',
      coins: '1000',
      category: 'Luxury',
      displayOrder: String(maxOrder + 1),
      imageUrl: '',
      animationUrl: '',
      animationType: 'webm',
      opacity: 0.9,
      volume: 1,
      durationSec: 0,
      active: true,
    });
    setPreviewPlaying(false);
    setPreviewError('');
    setUploadStatus('');
    setEditorOpen(true);
  };

  const openEditModal = (g: AdminGiftRecord) => {
    revokeLocalUrls();
    setEditorMode('edit');
    setForm({
      id: g.id,
      name: g.name,
      coins: String(g.coins),
      category: g.category || 'Luxury',
      displayOrder: String(g.displayOrder || 50),
      imageUrl: g.imageUrl || '',
      animationUrl: g.animationUrl || '',
      animationType: resolveGiftAnimationType(g.animationUrl || '', g.animationType),
      opacity: Number.isFinite(Number(g.opacity)) ? Number(g.opacity) : 0.9,
      volume: Number.isFinite(Number(g.volume)) ? Number(g.volume) : 1,
      durationSec: Number(g.durationSec || 0),
      active: g.active !== false,
    });
    setPreviewPlaying(Boolean(g.animationUrl));
    setPreviewReplayKey((k) => k + 1);
    setPreviewError('');
    setUploadStatus('');
    setEditorOpen(true);
  };

  const closeEditor = () => {
    if (saving) return;
    setEditorOpen(false);
    setPreviewPlaying(false);
    revokeLocalUrls();
  };

  const handleThumbPick = async (file: File | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type) && !lower.endsWith('.png') && !lower.endsWith('.webp')) {
      notify('Please choose a PNG or WebP thumbnail image.');
      return;
    }
    const optimized = await optimizeThumbnailPng(file);
    if (thumbLocalUrl) URL.revokeObjectURL(thumbLocalUrl);
    setThumbFile(optimized);
    setThumbLocalUrl(URL.createObjectURL(optimized));
  };

  const handleAnimPick = (file: File | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    const isSvga = lower.endsWith('.svga');
    const isWebm = lower.endsWith('.webm') || file.type === 'video/webm';
    if (!isSvga && !isWebm) {
      notify('Please choose an .svga or .webm animation file.');
      return;
    }
    if (file.size > 18 * 1024 * 1024) {
      notify('Animation file must be 18 MB or smaller.');
      return;
    }
    if (animLocalUrl) URL.revokeObjectURL(animLocalUrl);
    const nextUrl = URL.createObjectURL(file);
    setAnimFile(file);
    setAnimLocalUrl(nextUrl);
    setPreviewError('');
    setForm((prev) => ({
      ...prev,
      animationType: isSvga ? 'svga' : 'webm',
      durationSec: 0,
    }));
    // Automatically start live preview so admin can immediately inspect animation, opacity & volume
    setPreviewPlaying(true);
    setPreviewReplayKey((k) => k + 1);
  };

  const handleSaveGift = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = form.name.trim();
    const parsedCoins = Math.floor(Number(form.coins || 0));
    if (!trimmedName) {
      notify('Please enter a gift name.');
      return;
    }
    if (!Number.isFinite(parsedCoins) || parsedCoins < 1) {
      notify('Please enter a valid coin price (minimum 1 Coin).');
      return;
    }
    setSaving(true);
    setUploadStatus('');
    try {
      let finalImageUrl = form.imageUrl.trim();
      let finalAnimationUrl = form.animationUrl.trim();
      let finalAnimationType = form.animationType;

      if (thumbFile) {
        setUploadStatus('Uploading PNG thumbnail…');
        const uploadedThumb = await uploadGiftMediaFile(thumbFile, 'thumbnail');
        finalImageUrl = uploadedThumb.url;
      }

      if (animFile) {
        setUploadStatus(`Uploading ${finalAnimationType.toUpperCase()} animation (${formatBytes(animFile.size)})…`);
        const uploadedAnim = await uploadGiftMediaFile(animFile, 'animation');
        finalAnimationUrl = uploadedAnim.url;
        if (uploadedAnim.animationType) {
          finalAnimationType = uploadedAnim.animationType;
        }
      }

      setUploadStatus('Saving gift to live catalog…');
      await adminPost('/api/super-admin/gifts/save', {
        ...(editorMode === 'edit' && form.id ? { id: form.id } : {}),
        name: trimmedName,
        coins: parsedCoins,
        category: form.category || 'Luxury',
        displayOrder: Math.max(1, Math.floor(Number(form.displayOrder || 50))),
        imageUrl: finalImageUrl,
        animationUrl: finalAnimationUrl,
        animationType: finalAnimationType,
        opacity: form.opacity,
        volume: form.volume,
        durationSec: form.durationSec || 0,
        active: form.active,
      });

      // Clear local catalog cache so live rooms fetch the new/updated gift immediately
      try {
        localStorage.removeItem('ppGiftCatalogCache');
      } catch {
        // ignore storage errors
      }

      notify(
        editorMode === 'create'
          ? `Gift "${trimmedName}" created and live in the app!`
          : `Gift "${trimmedName}" updated live!`,
      );
      setEditorOpen(false);
      setPreviewPlaying(false);
      revokeLocalUrls();
      await onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save gift.');
    } finally {
      setSaving(false);
      setUploadStatus('');
    }
  };

  const effectiveThumbUrl = thumbLocalUrl || resolveMediaUrl(form.imageUrl);
  const effectiveAnimUrl = animLocalUrl || resolveMediaUrl(form.animationUrl);
  const coinsNum = Math.max(0, Math.floor(Number(form.coins || 0)));
  const pkrValue = Math.round((coinsNum / 10) * 100) / 100;

  return (
    <div className="pp-sa-section pp-gm-wrap">
      {/* Top Action Header */}
      <div className="pp-sa-card pp-gm-topbar">
        <div className="pp-gm-topbar-copy">
          <h4>
            <Gift size={15} /> Gift Management ({gifts.length})
          </h4>
          <small>
            {activeCount} Active · {gifts.length - activeCount} Hidden · Instant sync to Party &amp; Live rooms
          </small>
        </div>
        <button
          type="button"
          className="pp-sa-btn is-primary pp-gm-create-btn"
          onClick={openCreateModal}
        >
          <Plus size={15} /> Create New Gift
        </button>
      </div>

      {/* Search Bar */}
      <div className="pp-gm-search-wrap">
        <Search size={14} />
        <input
          className="pp-sa-input pp-gm-search-input"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search gifts by name, coins, category or SVGA/WebM…"
        />
        {searchQuery && (
          <button
            type="button"
            className="pp-gm-search-clear"
            onClick={() => setSearchQuery('')}
            aria-label="Clear search"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Full Gift Catalog List */}
      <div className="pp-sa-list pp-gm-list">
        {filteredGifts.length === 0 ? (
          <div className="pp-sa-card pp-gm-empty">
            <Gift size={22} />
            <b>{searchQuery ? 'No matching gifts found' : 'No gifts in catalog yet'}</b>
            <small>Tap "Create New Gift" to upload a PNG thumbnail and SVGA or WebM animation.</small>
          </div>
        ) : (
          filteredGifts.map((g) => {
            const thumbSrc = resolveMediaUrl(g.imageUrl);
            const opacityPct = Math.round((Number.isFinite(Number(g.opacity)) ? Number(g.opacity) : 0.9) * 100);
            const volumePct = Math.round((Number.isFinite(Number(g.volume)) ? Number(g.volume) : 1) * 100);
            const fmt = resolveGiftAnimationType(g.animationUrl || '', g.animationType).toUpperCase();
            const isConfirmingDel = confirmDeleteId === g.id;
            return (
              <div key={g.id} className={`pp-sa-item-row pp-gm-row ${!g.active ? 'is-inactive' : ''}`}>
                <div className="pp-gm-row-left">
                  <div className="pp-gm-row-thumb">
                    {thumbSrc ? (
                      <img src={thumbSrc} alt={g.name} referrerPolicy="no-referrer" />
                    ) : (
                      <Gift size={20} />
                    )}
                  </div>
                  <div className="pp-gm-row-info">
                    <div className="pp-gm-row-title-line">
                      <b>{g.name}</b>
                      <span className={`pp-gm-fmt-tag is-${fmt.toLowerCase()}`}>{fmt}</span>
                      {!g.active && <span className="pp-gm-off-tag">OFF</span>}
                    </div>
                    <div className="pp-gm-row-price-line">
                      <strong className="pp-gm-coin-val">🪙 {g.coins.toLocaleString()} Coins</strong>
                      <span className="pp-gm-sep">·</span>
                      <span>PKR {(g.coins / 10).toLocaleString()}</span>
                    </div>
                    <small className="pp-gm-row-meta">
                      {g.category} · Opacity {opacityPct}% · Vol {volumePct}%
                      {g.durationSec ? ` · ${g.durationSec}s` : ''}
                    </small>
                  </div>
                </div>

                <div className="pp-gm-row-actions">
                  {g.animationUrl && (
                    <button
                      type="button"
                      className="pp-sa-mini-btn pp-gm-act-preview"
                      title="Preview Animation"
                      onClick={() => {
                        setQuickPreviewGift(g);
                        setQuickPreviewKey((k) => k + 1);
                      }}
                    >
                      <Play size={12} /> Preview
                    </button>
                  )}
                  <button
                    type="button"
                    className="pp-sa-mini-btn pp-gm-act-edit"
                    title="Edit Gift"
                    onClick={() => openEditModal(g)}
                  >
                    <Pencil size={12} /> Edit
                  </button>
                  <button
                    type="button"
                    className={`pp-sa-mini-btn ${g.active ? 'is-success' : ''}`}
                    title={g.active ? 'Disable gift' : 'Enable gift'}
                    onClick={async () => {
                      await adminPost('/api/super-admin/gifts/save', { ...g, active: !g.active });
                      try { localStorage.removeItem('ppGiftCatalogCache'); } catch {}
                      notify(`${g.name} ${g.active ? 'hidden from app' : 'enabled live'}.`);
                      await onReload();
                    }}
                  >
                    {g.active ? 'On' : 'Off'}
                  </button>
                  {isConfirmingDel ? (
                    <div className="pp-gm-del-confirm">
                      <button
                        type="button"
                        className="pp-sa-mini-btn is-danger"
                        onClick={async () => {
                          await adminPost('/api/super-admin/gifts/delete', { id: g.id });
                          try { localStorage.removeItem('ppGiftCatalogCache'); } catch {}
                          setConfirmDeleteId(null);
                          notify(`Deleted gift "${g.name}".`);
                          await onReload();
                        }}
                      >
                        <Check size={12} />
                      </button>
                      <button
                        type="button"
                        className="pp-sa-mini-btn"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="pp-sa-mini-btn is-danger"
                      title="Delete Gift"
                      onClick={() => setConfirmDeleteId(g.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* ==================== QUICK PREVIEW MODAL ==================== */}
      {quickPreviewGift && (
        <div
          className="pp-gm-modal-backdrop"
          onClick={() => setQuickPreviewGift(null)}
        >
          <section
            className="pp-gm-preview-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="pp-gm-modal-head">
              <div>
                <small>LIVE ROOM GIFT PREVIEW</small>
                <h3>
                  {quickPreviewGift.name} · 🪙 {quickPreviewGift.coins.toLocaleString()} Coins
                </h3>
              </div>
              <button
                type="button"
                className="pp-gm-close-btn"
                onClick={() => setQuickPreviewGift(null)}
                aria-label="Close preview"
              >
                <X size={16} />
              </button>
            </header>

            <div className="pp-gm-stage is-tall">
              <div className="pp-gm-stage-room-bg">
                <span>SIMULATED LIVE / PARTY ROOM STAGE</span>
              </div>
              <div className="pp-gm-stage-overlay" key={quickPreviewKey}>
                <GiftAnimationPlayer
                  animationUrl={quickPreviewGift.animationUrl}
                  animationType={quickPreviewGift.animationType}
                  opacity={quickPreviewGift.opacity}
                  volume={quickPreviewGift.volume}
                  muted={false}
                  loop={true}
                />
              </div>
              <div className="pp-gm-stage-hud">
                <span>{quickPreviewGift.animationType.toUpperCase()}</span>
                <span>Opacity {Math.round(quickPreviewGift.opacity * 100)}%</span>
                <span>Volume {Math.round(quickPreviewGift.volume * 100)}%</span>
              </div>
            </div>

            <div className="pp-gm-modal-foot">
              <button
                type="button"
                className="pp-sa-btn"
                onClick={() => setQuickPreviewKey((k) => k + 1)}
              >
                <RotateCcw size={14} /> Replay
              </button>
              <button
                type="button"
                className="pp-sa-btn is-primary"
                onClick={() => {
                  const target = quickPreviewGift;
                  setQuickPreviewGift(null);
                  openEditModal(target);
                }}
              >
                <Pencil size={14} /> Edit Gift Settings
              </button>
            </div>
          </section>
        </div>
      )}

      {/* ==================== CREATE / EDIT GIFT STUDIO MODAL ==================== */}
      {editorOpen && (
        <div className="pp-gm-modal-backdrop" onClick={closeEditor}>
          <form
            className="pp-gm-editor-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveGift}
          >
            <header className="pp-gm-modal-head">
              <div>
                <small>{editorMode === 'create' ? 'CREATE NEW VIRTUAL GIFT' : 'EDIT VIRTUAL GIFT'}</small>
                <h3>
                  <Sparkles size={16} />{' '}
                  {editorMode === 'create' ? 'New Gift Studio' : `Edit: ${form.name || 'Gift'}`}
                </h3>
              </div>
              <button
                type="button"
                className="pp-gm-close-btn"
                onClick={closeEditor}
                disabled={saving}
                aria-label="Close studio"
              >
                <X size={16} />
              </button>
            </header>

            <div className="pp-gm-editor-scroll">
              {/* 1. Name & Price */}
              <div className="pp-gm-field-grid">
                <label className="pp-gm-field">
                  <span>Gift Name *</span>
                  <input
                    className="pp-sa-input"
                    value={form.name}
                    onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="e.g. Royal Falcon, Golden Crown"
                    maxLength={60}
                    required
                  />
                </label>

                <label className="pp-gm-field">
                  <span>Coin Price * (≈ PKR {pkrValue.toLocaleString()})</span>
                  <input
                    type="number"
                    min={1}
                    max={100000000}
                    className="pp-sa-input"
                    value={form.coins}
                    onChange={(e) => setForm((p) => ({ ...p, coins: e.target.value }))}
                    placeholder="e.g. 1000"
                    required
                  />
                </label>
              </div>

              <div className="pp-gm-field-grid">
                <label className="pp-gm-field">
                  <span>Category</span>
                  <select
                    className="pp-sa-input"
                    value={form.category}
                    onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </label>

                <label className="pp-gm-field">
                  <span>Sort Order</span>
                  <input
                    type="number"
                    min={1}
                    max={9999}
                    className="pp-sa-input"
                    value={form.displayOrder}
                    onChange={(e) => setForm((p) => ({ ...p, displayOrder: e.target.value }))}
                  />
                </label>
              </div>

              {/* 2. PNG Thumbnail Upload */}
              <div className="pp-gm-upload-card">
                <div className="pp-gm-upload-head">
                  <div>
                    <b><ImageIcon size={14} /> Gift Thumbnail (PNG)</b>
                    <small>Shown inside the Gift Drawer catalog grid</small>
                  </div>
                  <button
                    type="button"
                    className="pp-sa-mini-btn pp-gm-pick-btn"
                    onClick={() => thumbInputRef.current?.click()}
                  >
                    <Upload size={12} /> {thumbFile ? 'Change PNG' : 'Upload PNG'}
                  </button>
                  <input
                    ref={thumbInputRef}
                    type="file"
                    accept="image/png,image/webp"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      void handleThumbPick(f);
                      e.target.value = '';
                    }}
                  />
                </div>
                <div className="pp-gm-thumb-preview-row">
                  <div className="pp-gm-drawer-card-mock">
                    <span className="pp-gm-drawer-thumb">
                      {effectiveThumbUrl ? (
                        <img src={effectiveThumbUrl} alt="Thumbnail preview" referrerPolicy="no-referrer" />
                      ) : (
                        <Gift size={22} />
                      )}
                    </span>
                    <b>{form.name.trim() || 'Gift Name'}</b>
                    <small>{coinsNum.toLocaleString()} Coins</small>
                  </div>
                  <div className="pp-gm-upload-meta-col">
                    {thumbFile ? (
                      <span className="pp-gm-file-chip">
                        ✓ {thumbFile.name} ({formatBytes(thumbFile.size)})
                      </span>
                    ) : form.imageUrl ? (
                      <span className="pp-gm-file-chip is-existing">Current PNG attached</span>
                    ) : (
                      <span className="pp-gm-file-hint">No PNG selected yet</span>
                    )}
                    <input
                      className="pp-sa-input pp-gm-url-input"
                      value={form.imageUrl}
                      onChange={(e) => {
                        if (thumbLocalUrl) URL.revokeObjectURL(thumbLocalUrl);
                        setThumbFile(null);
                        setThumbLocalUrl('');
                        setForm((p) => ({ ...p, imageUrl: e.target.value }));
                      }}
                      placeholder="Or paste PNG URL (/resources/gifts/... or https://...)"
                    />
                  </div>
                </div>
              </div>

              {/* 3. SVGA / WebM Animation Upload */}
              <div className="pp-gm-upload-card">
                <div className="pp-gm-upload-head">
                  <div>
                    <b><Film size={14} /> Gift Animation (SVGA or WebM)</b>
                    <small>Supports any duration · plays live in Party &amp; Live rooms</small>
                  </div>
                  <button
                    type="button"
                    className="pp-sa-mini-btn pp-gm-pick-btn"
                    onClick={() => animInputRef.current?.click()}
                  >
                    <Upload size={12} /> {animFile ? 'Change File' : 'Upload SVGA / WebM'}
                  </button>
                  <input
                    ref={animInputRef}
                    type="file"
                    accept=".svga,.webm,video/webm,application/octet-stream"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      handleAnimPick(f);
                      e.target.value = '';
                    }}
                  />
                </div>
                <div className="pp-gm-anim-meta-row">
                  {animFile ? (
                    <span className="pp-gm-file-chip">
                      ✓ {animFile.name} ({formatBytes(animFile.size)}) · {form.animationType.toUpperCase()}
                      {form.durationSec > 0 ? ` · ${form.durationSec}s` : ''}
                    </span>
                  ) : form.animationUrl ? (
                    <span className="pp-gm-file-chip is-existing">
                      Current {form.animationType.toUpperCase()} attached
                      {form.durationSec > 0 ? ` · ${form.durationSec}s` : ''}
                    </span>
                  ) : (
                    <span className="pp-gm-file-hint">No SVGA or WebM animation selected yet</span>
                  )}
                  <input
                    className="pp-sa-input pp-gm-url-input"
                    value={form.animationUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (animLocalUrl) URL.revokeObjectURL(animLocalUrl);
                      setAnimFile(null);
                      setAnimLocalUrl('');
                      setForm((p) => ({
                        ...p,
                        animationUrl: val,
                        animationType: resolveGiftAnimationType(val),
                      }));
                    }}
                    placeholder="Or paste .svga / .webm URL (/resources/gifts/... or https://...)"
                  />
                </div>
              </div>

              {/* 4. Opacity & Volume Sliders */}
              <div className="pp-gm-sliders-card">
                <div className="pp-gm-slider-row">
                  <div className="pp-gm-slider-head">
                    <span>
                      <Eye size={13} /> Opacity (Light ↔ Dark / Vivid)
                    </span>
                    <strong>{Math.round(form.opacity * 100)}%</strong>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={Math.round(form.opacity * 100)}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, opacity: Number(e.target.value) / 100 }))
                    }
                    className="pp-gm-range"
                  />
                  <div className="pp-gm-presets">
                    {[
                      { label: '40% Light', val: 0.4 },
                      { label: '70% Soft', val: 0.7 },
                      { label: '90% Vivid', val: 0.9 },
                      { label: '100% Solid', val: 1 },
                    ].map((preset) => (
                      <button
                        type="button"
                        key={preset.label}
                        className={Math.round(form.opacity * 100) === Math.round(preset.val * 100) ? 'is-active' : ''}
                        onClick={() => setForm((p) => ({ ...p, opacity: preset.val }))}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pp-gm-slider-row">
                  <div className="pp-gm-slider-head">
                    <span>
                      {form.volume <= 0 ? <VolumeX size={13} /> : <Volume2 size={13} />} Audio Volume
                    </span>
                    <div className="pp-gm-vol-right">
                      <strong>{form.volume <= 0 ? 'Muted' : `${Math.round(form.volume * 100)}%`}</strong>
                      <button
                        type="button"
                        className="pp-gm-mute-toggle"
                        onClick={() => setForm((p) => ({ ...p, volume: p.volume > 0 ? 0 : 1 }))}
                      >
                        {form.volume <= 0 ? 'Unmute' : 'Mute'}
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(form.volume * 100)}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, volume: Number(e.target.value) / 100 }))
                    }
                    className="pp-gm-range"
                  />
                </div>
              </div>

              {/* 5. Live Animation Preview Stage */}
              <div className="pp-gm-preview-section">
                <div className="pp-gm-preview-bar">
                  <div>
                    <b>Live Animation Preview</b>
                    <small>Test how the gift looks &amp; sounds before saving</small>
                  </div>
                  <div className="pp-gm-preview-btns">
                    {effectiveAnimUrl && (
                      <button
                        type="button"
                        className="pp-sa-mini-btn pp-gm-act-preview"
                        onClick={() => {
                          setPreviewError('');
                          setPreviewPlaying(true);
                          setPreviewReplayKey((k) => k + 1);
                        }}
                      >
                        {previewPlaying ? <RotateCcw size={12} /> : <Play size={12} />}
                        {previewPlaying ? 'Replay' : 'Preview Animation'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="pp-gm-stage">
                  <div className="pp-gm-stage-room-bg">
                    <span>LIVE / PARTY ROOM PREVIEW STAGE</span>
                  </div>
                  {effectiveAnimUrl && previewPlaying ? (
                    <div className="pp-gm-stage-overlay" key={previewReplayKey}>
                      <GiftAnimationPlayer
                        animationUrl={effectiveAnimUrl}
                        animationType={form.animationType}
                        opacity={form.opacity}
                        volume={form.volume}
                        muted={false}
                        loop={true}
                        onDurationDetected={(sec) =>
                          setForm((p) => (p.durationSec === sec ? p : { ...p, durationSec: sec }))
                        }
                        onError={(msg) => setPreviewError(msg || 'Animation failed to load.')}
                      />
                    </div>
                  ) : (
                    <div className="pp-gm-stage-placeholder">
                      {effectiveThumbUrl ? (
                        <img src={effectiveThumbUrl} alt="" referrerPolicy="no-referrer" />
                      ) : (
                        <Film size={28} />
                      )}
                      <span>
                        {effectiveAnimUrl
                          ? 'Tap "Preview Animation" to play live'
                          : 'Upload an .svga or .webm animation to preview here'}
                      </span>
                    </div>
                  )}
                  <div className="pp-gm-stage-hud">
                    <span>{form.animationType.toUpperCase()}</span>
                    <span>Opacity {Math.round(form.opacity * 100)}%</span>
                    <span>Vol {Math.round(form.volume * 100)}%</span>
                    {form.durationSec > 0 && <span>{form.durationSec}s</span>}
                  </div>
                </div>
                {previewError && <p className="pp-gm-error-msg">{previewError}</p>}
              </div>

              {/* Active status toggle */}
              <label className="pp-gm-active-check">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm((p) => ({ ...p, active: e.target.checked }))}
                />
                <span>Show this gift immediately in the live app catalog</span>
              </label>
            </div>

            {/* Footer Save Bar */}
            <footer className="pp-gm-modal-foot">
              <button
                type="button"
                className="pp-sa-btn"
                onClick={closeEditor}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="pp-sa-btn is-primary pp-gm-save-cta"
                disabled={saving}
              >
                <Save size={14} />
                {saving
                  ? uploadStatus || 'Saving…'
                  : editorMode === 'create'
                    ? 'Save & Create Gift'
                    : 'Save Changes'}
              </button>
            </footer>
          </form>
        </div>
      )}
    </div>
  );
}

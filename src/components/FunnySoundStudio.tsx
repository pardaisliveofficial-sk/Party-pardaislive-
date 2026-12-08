import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { resolveMediaUrl } from '../lib/apiClient';
import { playFunnySoundReaction, type FunnySoundRecord } from '../lib/funnySoundPlayer';

interface FunnySoundStudioProps {
  sounds: FunnySoundRecord[];
  adminPost: (path: string, payload?: Record<string, any>) => Promise<any>;
  onReload: () => Promise<void>;
  notify: (msg: string) => void;
}

const CATEGORIES: FunnySoundRecord['category'][] = ['Comedy', 'Applause', 'Drama', 'Vibe'];
const SYNTH_PRESETS = [
  { id: 'laugh', label: 'Hahaha Laugh' },
  { id: 'clap', label: 'Crowd Applause' },
  { id: 'badumtss', label: 'Ba-Dum-Tss Drum' },
  { id: 'airhorn', label: 'Party Airhorn' },
  { id: 'sad_trombone', label: 'Sad Wah-Wah' },
  { id: 'shock', label: 'OMG Shock' },
  { id: 'kiss', label: 'Mwah Kiss' },
  { id: 'cheer', label: 'Woohoo Cheer' },
];
const QUICK_EMOJIS = ['😂', '🤣', '👏', '🥁', '🎺', '🎻', '😱', '💋', '🎉', '🔥', '😜', '🤡', '💥', '👑', '😭', '🥳'];

const EMPTY_DRAFT = (): FunnySoundRecord => ({
  id: '',
  name: '',
  emoji: '😂',
  category: 'Comedy',
  audioUrl: '',
  synthPreset: 'laugh',
  volume: 0.9,
  displayOrder: 99,
  active: true,
});

export default function FunnySoundStudio({
  sounds,
  adminPost,
  onReload,
  notify,
}: FunnySoundStudioProps) {
  const [draft, setDraft] = useState<FunnySoundRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openCreate = () => {
    setDraft({
      ...EMPTY_DRAFT(),
      displayOrder: sounds.length + 1,
    });
  };

  const openEdit = (item: FunnySoundRecord) => {
    setDraft({ ...item });
  };

  const handleUploadAudio = async (file: File) => {
    if (!draft) return;
    if (file.size > 6 * 1024 * 1024) {
      notify('Audio file is too large (max 6 MB).');
      return;
    }
    setUploading(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) throw new Error('Super Admin login required.');
      const res = await fetch(resolveMediaUrl('/api/super-admin/funny-sounds/upload-audio'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${firebaseToken}`,
          'Content-Type': file.type || 'audio/mpeg',
          'X-Sound-Filename': encodeURIComponent(file.name || 'funny-sound.mp3'),
        },
        body: file,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.audioUrl) {
        throw new Error(data?.error || 'Could not upload audio file.');
      }
      setDraft((prev) => (prev ? { ...prev, audioUrl: String(data.audioUrl) } : prev));
      notify('Custom funny sound audio uploaded! Click Save Sound to publish.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Audio upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSave = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      notify('Please enter a funny sound name.');
      return;
    }
    setSaving(true);
    try {
      await adminPost('/api/super-admin/funny-sounds/save', {
        sound: {
          id: draft.id || undefined,
          name: draft.name.trim(),
          emoji: draft.emoji || '😂',
          category: draft.category,
          audioUrl: draft.audioUrl.trim(),
          synthPreset: draft.synthPreset || 'laugh',
          volume: Number(draft.volume ?? 0.9),
          displayOrder: Number(draft.displayOrder ?? sounds.length + 1),
          active: draft.active !== false,
        },
      });
      notify(`Saved funny sound "${draft.name.trim()}".`);
      setDraft(null);
      await onReload();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save funny sound.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: FunnySoundRecord) => {
    setDeletingId(item.id);
    try {
      await adminPost('/api/super-admin/funny-sounds/delete', { id: item.id });
      notify(`Removed "${item.name}".`);
      if (draft?.id === item.id) setDraft(null);
      await onReload();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not delete funny sound.');
    } finally {
      setDeletingId('');
    }
  };

  return (
    <div className="pp-sa-section">
      <div className="pp-sa-card">
        <div className="pp-sa-card-head">
          <div>
            <h4>
              <Volume2 size={16} /> Funny Reaction Soundboard ({sounds.length})
            </h4>
            <p className="pp-sa-subnote">
              Manage live funny audio reactions for Party Rooms, Solo Live &amp; 1v1 PK. Upload custom MP3/WAV/OGG/M4A clips or use built-in comedy presets.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="pp-sa-btn-ghost" onClick={() => void onReload()}>
              <RefreshCw size={14} /> Refresh
            </button>
            <button type="button" className="pp-sa-btn-primary" onClick={openCreate}>
              <Plus size={14} /> Add Funny Sound
            </button>
          </div>
        </div>

        {draft && (
          <div className="pp-sa-subpanel" style={{ marginBottom: 16 }}>
            <div className="pp-sa-card-head" style={{ marginBottom: 12 }}>
              <h5>{draft.id ? `Edit Sound: ${draft.name}` : 'Create New Funny Sound'}</h5>
              <button type="button" className="pp-sa-icon-btn" onClick={() => setDraft(null)} aria-label="Cancel">
                <X size={15} />
              </button>
            </div>

            <div className="pp-sa-form-grid">
              <label>
                <span>Sound Name</span>
                <input
                  type="text"
                  value={draft.name}
                  placeholder="e.g. Desi Laugh, Drum Roll"
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>

              <label>
                <span>Category</span>
                <select
                  value={draft.category}
                  onChange={(e) =>
                    setDraft({ ...draft, category: e.target.value as FunnySoundRecord['category'] })
                  }
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>Fallback Comedy Synth</span>
                <select
                  value={draft.synthPreset}
                  onChange={(e) => setDraft({ ...draft, synthPreset: e.target.value })}
                >
                  {SYNTH_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>Display Order</span>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={draft.displayOrder}
                  onChange={(e) => setDraft({ ...draft, displayOrder: Number(e.target.value || 1) })}
                />
              </label>
            </div>

            <div style={{ marginTop: 10 }}>
              <span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Icon Emoji
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  value={draft.emoji}
                  maxLength={8}
                  style={{ width: 58, textAlign: 'center', fontSize: 18 }}
                  onChange={(e) => setDraft({ ...draft, emoji: e.target.value })}
                />
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    className={`pp-sa-chip-btn ${draft.emoji === em ? 'is-active' : ''}`}
                    onClick={() => setDraft({ ...draft, emoji: em })}
                    style={{ fontSize: 16, padding: '4px 8px' }}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ marginTop: 12 }}>
              <span style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                Custom Audio File (MP3 / WAV / OGG / WebM / M4A, max 6 MB)
              </span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="text"
                  value={draft.audioUrl}
                  placeholder="Optional audio URL or upload file…"
                  style={{ flex: '1 1 220px' }}
                  onChange={(e) => setDraft({ ...draft, audioUrl: e.target.value })}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.ogg,.webm,.m4a"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadAudio(f);
                  }}
                />
                <button
                  type="button"
                  className="pp-sa-btn-ghost"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={14} /> {uploading ? 'Uploading…' : 'Upload Audio'}
                </button>
                <button
                  type="button"
                  className="pp-sa-btn-ghost"
                  onClick={() =>
                    playFunnySoundReaction({
                      audioUrl: draft.audioUrl,
                      synthPreset: draft.synthPreset,
                      volume: draft.volume,
                    })
                  }
                >
                  <Play size={14} /> Test Sound
                </button>
              </div>
              {draft.audioUrl && (
                <small style={{ display: 'block', marginTop: 4, opacity: 0.75 }}>
                  Active custom audio: {resolveMediaUrl(draft.audioUrl)}
                </small>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                marginTop: 14,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <span>Volume: {Math.round((draft.volume ?? 0.9) * 100)}%</span>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={draft.volume ?? 0.9}
                  onChange={(e) => setDraft({ ...draft, volume: Number(e.target.value) })}
                />
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={draft.active !== false}
                  onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
                />
                <span>Visible in Party &amp; Live</span>
              </label>

              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="pp-sa-btn-ghost" onClick={() => setDraft(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="pp-sa-btn-primary"
                  disabled={saving || uploading}
                  onClick={() => void handleSave()}
                >
                  <CheckCircle2 size={14} /> {saving ? 'Saving…' : 'Save Sound'}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="pp-sa-list">
          {sounds.length === 0 ? (
            <p className="pp-sa-empty">No funny sounds yet. Click "Add Funny Sound" to create one.</p>
          ) : (
            sounds.map((item) => (
              <div key={item.id} className="pp-sa-row-item">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span style={{ fontSize: 24, lineHeight: 1 }}>{item.emoji || '😂'}</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong>{item.name}</strong>
                      <span className="pp-sa-tag">{item.category}</span>
                      {item.audioUrl ? (
                        <span className="pp-sa-tag is-green">
                          <Music2 size={11} /> Custom Audio
                        </span>
                      ) : (
                        <span className="pp-sa-tag">Synth: {item.synthPreset}</span>
                      )}
                      {!item.active && <span className="pp-sa-tag is-red">Hidden</span>}
                    </div>
                    <small style={{ opacity: 0.72 }}>
                      Order #{item.displayOrder} · Volume {Math.round((item.volume ?? 0.9) * 100)}%
                    </small>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="pp-sa-btn-ghost"
                    onClick={() =>
                      playFunnySoundReaction({
                        audioUrl: item.audioUrl,
                        synthPreset: item.synthPreset,
                        volume: item.volume,
                      })
                    }
                    title="Preview sound"
                  >
                    <Play size={13} />
                  </button>
                  <button
                    type="button"
                    className="pp-sa-btn-ghost"
                    onClick={() => openEdit(item)}
                    title="Edit sound"
                  >
                    <Edit3 size={13} />
                  </button>
                  <button
                    type="button"
                    className="pp-sa-btn-danger"
                    disabled={deletingId === item.id}
                    onClick={() => void handleDelete(item)}
                    title="Delete sound"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

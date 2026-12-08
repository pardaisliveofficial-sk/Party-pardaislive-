import { useEffect, useState } from 'react';
import { Smile, Volume2, X } from 'lucide-react';
import { api } from '../lib/apiClient';
import {
  FALLBACK_FUNNY_SOUNDS,
  LIVE_DP_EMOJIS,
  type FunnySoundRecord,
  type LiveDpEmojiItem,
} from '../lib/funnySoundPlayer';

export type ReactionDockTab = 'emoji' | 'sound';

interface RoomReactionDockProps {
  open: boolean;
  initialTab?: ReactionDockTab;
  onClose: () => void;
  onPickEmoji: (item: LiveDpEmojiItem) => void;
  onPickSound: (sound: FunnySoundRecord) => void;
  dpHint?: string;
}

let cachedCatalog: FunnySoundRecord[] | null = null;
let cachedCatalogAt = 0;

export default function RoomReactionDock({
  open,
  initialTab = 'emoji',
  onClose,
  onPickEmoji,
  onPickSound,
  dpHint = 'Animates live on your DP for everyone',
}: RoomReactionDockProps) {
  const [tab, setTab] = useState<ReactionDockTab>(initialTab);
  const [sounds, setSounds] = useState<FunnySoundRecord[]>(cachedCatalog || FALLBACK_FUNNY_SOUNDS);
  const [loadingSounds, setLoadingSounds] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    if (cachedCatalog && Date.now() - cachedCatalogAt < 45_000) {
      setSounds(cachedCatalog);
      return;
    }
    let alive = true;
    setLoadingSounds(true);
    api
      .get('/api/funny-sounds/catalog')
      .then((res) => {
        if (!alive) return;
        const list = Array.isArray(res.data?.sounds)
          ? res.data.sounds.filter((s: any) => s && s.active !== false)
          : [];
        if (list.length > 0) {
          cachedCatalog = list;
          cachedCatalogAt = Date.now();
          setSounds(list);
        }
      })
      .catch(() => {
        // Keep instant fallback sounds if network fails
      })
      .finally(() => {
        if (alive) setLoadingSounds(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="pp-reaction-dock-backdrop" onClick={onClose}>
      <section
        className="pp-reaction-dock"
        role="dialog"
        aria-label="Live DP Emojis and Funny Sound Reactions"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="pp-reaction-dock-head">
          <div className="pp-reaction-tabs">
            <button
              type="button"
              className={tab === 'emoji' ? 'is-active' : ''}
              onClick={() => setTab('emoji')}
            >
              <Smile size={15} />
              <span>DP Emojis</span>
            </button>
            <button
              type="button"
              className={tab === 'sound' ? 'is-active' : ''}
              onClick={() => setTab('sound')}
            >
              <Volume2 size={15} />
              <span>Funny Sounds</span>
            </button>
          </div>
          <button
            type="button"
            className="pp-reaction-close"
            onClick={onClose}
            aria-label="Close reactions"
          >
            <X size={16} />
          </button>
        </header>

        {tab === 'emoji' ? (
          <div className="pp-reaction-body">
            <p className="pp-reaction-hint">{dpHint}</p>
            <div className="pp-emoji-grid">
              {LIVE_DP_EMOJIS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="pp-emoji-tile"
                  onClick={() => {
                    onPickEmoji(item);
                    onClose();
                  }}
                >
                  <span className="pp-emoji-glyph">{item.emoji}</span>
                  <small>{item.label}</small>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="pp-reaction-body">
            <p className="pp-reaction-hint">
              {loadingSounds ? 'Syncing funny sounds…' : 'Tap any funny sound — plays live for everyone in room'}
            </p>
            <div className="pp-sound-grid">
              {sounds.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="pp-sound-tile"
                  onClick={() => {
                    onPickSound(s);
                    onClose();
                  }}
                >
                  <span className="pp-sound-emoji">{s.emoji || '😂'}</span>
                  <span className="pp-sound-copy">
                    <b>{s.name}</b>
                    <small>{s.category || 'Comedy'}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

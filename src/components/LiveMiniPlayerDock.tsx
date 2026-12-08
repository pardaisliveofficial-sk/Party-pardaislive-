import { Maximize2, PictureInPicture2, Radio, X } from 'lucide-react';
import { resolveMediaUrl } from '../lib/apiClient';

export interface LiveMiniPlayerDockProps {
  mode: 'solo' | 'viewer' | 'party';
  title: string;
  subtitle: string;
  avatarUrl?: string;
  onExpand: () => void;
  onPopOutPip: () => void;
  onClose: () => void;
}

export default function LiveMiniPlayerDock({
  mode,
  title,
  subtitle,
  avatarUrl,
  onExpand,
  onPopOutPip,
  onClose,
}: LiveMiniPlayerDockProps) {
  const safeAvatar = resolveMediaUrl(avatarUrl || '');
  const modeLabel = mode === 'party' ? 'PARTY LIVE' : mode === 'solo' ? 'HOST LIVE' : 'LIVE';

  return (
    <div
      className="pp-mini-player-dock"
      role="region"
      aria-label="Minimized live broadcast player"
    >
      <button
        type="button"
        className="pp-mini-player-main"
        onClick={onExpand}
        title="Tap to expand live broadcast"
      >
        <span className="pp-mini-player-avatar">
          {safeAvatar ? (
            <img src={safeAvatar} alt={title} referrerPolicy="no-referrer" />
          ) : (
            <Radio size={18} />
          )}
          <span className="pp-mini-live-dot" aria-hidden="true" />
        </span>

        <span className="pp-mini-player-meta">
          <span className="pp-mini-badge-row">
            <em className="pp-mini-live-tag">● {modeLabel}</em>
            <span className="pp-mini-eq" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </span>
          <strong className="pp-mini-title">{title || 'Pardais Party Live'}</strong>
          <small className="pp-mini-sub">{subtitle || 'Audio active · Tap to expand'}</small>
        </span>
      </button>

      <div className="pp-mini-player-actions">
        <button
          type="button"
          className="pp-mini-action-btn is-pip"
          onClick={onPopOutPip}
          aria-label="Open floating mini window"
          title="Floating PiP Window (use over other apps)"
        >
          <PictureInPicture2 size={16} />
        </button>
        <button
          type="button"
          className="pp-mini-action-btn is-expand"
          onClick={onExpand}
          aria-label="Expand broadcast"
          title="Expand"
        >
          <Maximize2 size={16} />
        </button>
        <button
          type="button"
          className="pp-mini-action-btn is-close"
          onClick={onClose}
          aria-label="Leave broadcast"
          title="Close broadcast"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}

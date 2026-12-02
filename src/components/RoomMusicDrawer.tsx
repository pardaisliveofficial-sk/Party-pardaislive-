import { useRef } from 'react';
import {
  ListMusic,
  Music2,
  Pause,
  Play,
  Repeat1,
  Search,
  Square,
  Upload,
  Volume2,
  X,
} from 'lucide-react';

export type SharedMusicTrack = {
  id: string;
  title: string;
  artist: string;
  album?: string;
  artwork?: string;
  previewUrl: string;
  fullUrl?: string;
  durationMs?: number;
  isFullSong?: boolean;
  source?: string;
  sourceType?: 'catalog' | 'local' | 'rtc';
  rtcPublished?: boolean;
  playing?: boolean;
  version?: number;
  controllerUid?: string;
  controllerName?: string;
  controllerSeat?: number | null;
};

export type MusicPlaybackMode = 'full' | 'loop' | 'autonext';

export function formatTrackDuration(msOrSec?: number, isSeconds = false): string {
  const totalSec = Math.max(0, Math.floor(isSeconds ? Number(msOrSec || 0) : Number(msOrSec || 0) / 1000));
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '--:--';
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const MUSIC_GENRE_CHIPS = [
  'Atif Aslam',
  'Arijit Singh',
  'Punjabi Hits',
  'Urdu Ghazals',
  'Coke Studio',
  'Lo-Fi Chill',
  'English Pop',
  'Qawwali',
];

type Props = {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  activeTrack: SharedMusicTrack | null;
  musicQuery: string;
  onMusicQueryChange: (val: string) => void;
  musicResults: SharedMusicTrack[];
  musicLoading: boolean;
  musicError: string;
  musicVolume: number;
  onMusicVolumeChange: (val: number) => void;
  playbackMode: MusicPlaybackMode;
  onPlaybackModeChange: (mode: MusicPlaybackMode) => void;
  currentTimeSec?: number;
  durationSec?: number;
  onSeek?: (sec: number) => void;
  canStop: boolean;
  busyTrackId?: string | null;
  onSearch: (query?: string) => void;
  onPlayTrack: (track: SharedMusicTrack) => void;
  onTogglePlayPause: () => void;
  onStop: () => void;
  onPickLocalFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
};

export default function RoomMusicDrawer({
  open,
  onClose,
  title = 'Full-Song Music Player',
  subtitle = 'Play complete full-length songs or upload your own MP3 for everyone live.',
  activeTrack,
  musicQuery,
  onMusicQueryChange,
  musicResults,
  musicLoading,
  musicError,
  musicVolume,
  onMusicVolumeChange,
  playbackMode,
  onPlaybackModeChange,
  currentTimeSec = 0,
  durationSec = 0,
  onSeek,
  canStop,
  busyTrackId,
  onSearch,
  onPlayTrack,
  onTogglePlayPause,
  onStop,
  onPickLocalFile,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const effectiveDuration =
    durationSec > 0
      ? durationSec
      : activeTrack?.durationMs
        ? Math.floor(activeTrack.durationMs / 1000)
        : 0;
  const clampedCurrent = effectiveDuration > 0 ? Math.min(currentTimeSec, effectiveDuration) : currentTimeSec;

  return (
    <div className="pf-studio-backdrop pr-upload-backdrop pp-music-drawer-backdrop" onClick={onClose}>
      <section className="pf-studio-panel pp-music-drawer-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="pf-studio-handle" />
        <header className="pf-studio-header">
          <div>
            <h3><Music2 size={18} /> {title}</h3>
            <p>{subtitle}</p>
          </div>
          <button type="button" className="pf-studio-close" onClick={onClose} aria-label="Close music player">
            <X size={18} />
          </button>
        </header>

        <div className="pf-studio-body">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac"
            style={{ display: 'none' }}
            onChange={onPickLocalFile}
          />

          <div className="pp-music-top-actions">
            <button
              type="button"
              className="pr-music-local-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={15} />
              <span>Play Full Song from Phone (MP3 / M4A)</span>
            </button>

            <div className="pp-music-mode-pills" role="group" aria-label="Playback mode">
              <button
                type="button"
                className={playbackMode === 'full' ? 'active' : ''}
                onClick={() => onPlaybackModeChange('full')}
                title="Play selected full song completely without skipping"
              >
                <Music2 size={12} /> Full Song
              </button>
              <button
                type="button"
                className={playbackMode === 'loop' ? 'active' : ''}
                onClick={() => onPlaybackModeChange('loop')}
                title="Repeat current full song continuously"
              >
                <Repeat1 size={12} /> Repeat
              </button>
              <button
                type="button"
                className={playbackMode === 'autonext' ? 'active' : ''}
                onClick={() => onPlaybackModeChange('autonext')}
                title="Play next full song after this song finishes"
              >
                <ListMusic size={12} /> Auto Next
              </button>
            </div>
          </div>

          <form
            className="pr-music-search-form"
            onSubmit={(e) => {
              e.preventDefault();
              onSearch(musicQuery);
            }}
          >
            <input
              value={musicQuery}
              onChange={(e) => onMusicQueryChange(e.target.value)}
              placeholder="Search full song, artist, Urdu, Punjabi, Bollywood…"
            />
            <button type="submit" disabled={musicLoading}>
              <Search size={14} />
              <span>{musicLoading ? '…' : 'Search'}</span>
            </button>
          </form>

          <div className="pr-music-chips">
            {MUSIC_GENRE_CHIPS.map((genre) => (
              <button
                key={genre}
                type="button"
                onClick={() => {
                  onMusicQueryChange(genre);
                  onSearch(genre);
                }}
              >
                {genre}
              </button>
            ))}
          </div>

          {activeTrack && (
            <div className="pr-music-now-card is-full-card">
              <div className="pr-music-now-top">
                {activeTrack.artwork ? (
                  <img className="pr-music-now-art" src={activeTrack.artwork} alt={activeTrack.title} referrerPolicy="no-referrer" />
                ) : (
                  <span className="pr-music-now-art" style={{ display: 'grid', placeItems: 'center', background: '#1e1b4b' }}>
                    <Music2 size={20} />
                  </span>
                )}
                <div className="pr-music-now-meta">
                  <b>{activeTrack.title}</b>
                  <small>
                    {activeTrack.artist}
                    {activeTrack.controllerName ? ` · DJ ${activeTrack.controllerName}` : ''}
                    {activeTrack.isFullSong !== false ? ' · FULL SONG' : ''}
                  </small>
                </div>
                <div className="pr-music-now-btns">
                  <button type="button" onClick={onTogglePlayPause} aria-label={activeTrack.playing === false ? 'Play' : 'Pause'}>
                    {activeTrack.playing === false ? <Play size={15} /> : <Pause size={15} />}
                  </button>
                  {canStop && (
                    <button type="button" onClick={onStop} aria-label="Stop music">
                      <Square size={14} />
                    </button>
                  )}
                </div>
              </div>
              {effectiveDuration > 0 && (
                <div className="pp-music-progress-row">
                  <span>{formatTrackDuration(clampedCurrent, true)}</span>
                  <input
                    type="range"
                    min={0}
                    max={effectiveDuration}
                    step={1}
                    value={Math.floor(clampedCurrent)}
                    onChange={(e) => onSeek?.(Number(e.target.value))}
                    disabled={!onSeek}
                    aria-label="Song progress"
                  />
                  <span>{formatTrackDuration(effectiveDuration, true)}</span>
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '2px 2px 4px', fontSize: 11.5, color: 'rgba(226,232,240,0.85)' }}>
            <Volume2 size={15} />
            <span style={{ whiteSpace: 'nowrap' }}>Music Volume</span>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={musicVolume}
              onChange={(e) => onMusicVolumeChange(Number(e.target.value))}
              style={{ flex: 1 }}
            />
            <span>{Math.round(musicVolume * 100)}%</span>
          </div>

          <div className="pr-music-list">
            {musicLoading && <p style={{ textAlign: 'center', padding: 18, fontSize: 12, color: '#cbd5e1' }}>Searching full songs…</p>}
            {!musicLoading && musicError && <p style={{ textAlign: 'center', padding: 14, fontSize: 12, color: '#fda4af' }}>{musicError}</p>}
            {!musicLoading && musicResults.map((track) => {
              const isCurrent = activeTrack?.id === track.id;
              const isBusy = busyTrackId === track.id;
              const durLabel = formatTrackDuration(track.durationMs, false);
              return (
                <button
                  key={track.id}
                  type="button"
                  className={'pr-music-row' + (isCurrent ? ' is-current' : '')}
                  disabled={Boolean(isBusy)}
                  onClick={() => onPlayTrack(track)}
                >
                  {track.artwork ? (
                    <img src={track.artwork} alt={track.title} referrerPolicy="no-referrer" />
                  ) : (
                    <span style={{ width: 42, height: 42, borderRadius: 10, display: 'grid', placeItems: 'center', background: '#1e1b4b', flexShrink: 0 }}>
                      <Music2 size={18} />
                    </span>
                  )}
                  <div className="pr-music-row-meta">
                    <b>{track.title}</b>
                    <small>
                      {track.artist}
                      {durLabel !== '--:--' ? ` · ${durLabel}` : ''}
                      {track.isFullSong !== false ? ' · Full Song' : ''}
                    </small>
                  </div>
                  <span className="pr-music-play-pill">
                    {isBusy
                      ? 'Loading…'
                      : isCurrent && activeTrack?.playing !== false
                        ? 'Live'
                        : 'Play Full'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}

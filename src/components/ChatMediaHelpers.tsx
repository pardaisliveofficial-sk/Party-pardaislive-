import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ExternalLink,
  Link2,
  Pause,
  Play,
  RefreshCw,
  Send,
  Smartphone,
  X,
} from 'lucide-react';
import { resolveMediaUrl } from '../lib/apiClient';

export function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.round(totalSec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export async function compressImageBlobForChat(
  blob: Blob,
  maxDim = 1440,
  quality = 0.85,
): Promise<{ dataBase64: string; dataUrl: string; contentType: string; size: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read the selected photo.'));
    };
    img.onload = () => {
      URL.revokeObjectURL(url);
      const w = img.naturalWidth || img.width || 1;
      const h = img.naturalHeight || img.height || 1;
      const scale = Math.min(1, maxDim / Math.max(w, h));
      const targetW = Math.max(1, Math.round(w * scale));
      const targetH = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Photo compression is unavailable on this device.'));
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      let q = quality;
      let dataUrl = canvas.toDataURL('image/jpeg', q);
      while (dataUrl.length > 1_800_000 && q > 0.45) {
        q -= 0.12;
        dataUrl = canvas.toDataURL('image/jpeg', q);
      }
      const dataBase64 = dataUrl.split(',')[1] || '';
      const approxBytes = Math.floor((dataBase64.length * 3) / 4);
      resolve({
        dataBase64,
        dataUrl,
        contentType: 'image/jpeg',
        size: approxBytes,
      });
    };
    img.src = url;
  });
}

export async function extractVideoInfo(
  file: File,
): Promise<{ durationSec: number; thumbBlob: Blob | null }> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    let settled = false;

    const finish = (durationSec: number, thumbBlob: Blob | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objectUrl);
      resolve({ durationSec, thumbBlob });
    };

    const timer = window.setTimeout(() => finish(0, null), 4000);

    video.onerror = () => {
      window.clearTimeout(timer);
      finish(0, null);
    };

    video.onloadedmetadata = () => {
      const dur = Number.isFinite(video.duration) ? Math.max(0, Math.round(video.duration)) : 0;
      try {
        video.currentTime = Math.min(0.25, Math.max(0, (video.duration || 0) * 0.1));
      } catch {
        window.clearTimeout(timer);
        finish(dur, null);
      }
    };

    video.onseeked = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(video.duration) ? Math.max(0, Math.round(video.duration)) : 0;
      try {
        const w = video.videoWidth || 480;
        const h = video.videoHeight || 640;
        const scale = Math.min(1, 480 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(dur, null);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => finish(dur, blob),
          'image/jpeg',
          0.72,
        );
      } catch {
        finish(dur, null);
      }
    };

    video.src = objectUrl;
  });
}

export function normalizeSafeHttpUrl(raw: string): string | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const candidate = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return null;
}

export function extractDomainLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

export function renderTextWithLinks(text: string) {
  const regex = /(https?:\/\/[^\s<>"']+)/gi;
  const parts = String(text || '').split(regex);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      const safe = normalizeSafeHttpUrl(part);
      if (safe) {
        return (
          <a
            key={idx}
            href={safe}
            target="_blank"
            rel="noopener noreferrer"
            className="pp-chat-inline-link"
            onClick={(e) => e.stopPropagation()}
          >
            {part}
          </a>
        );
      }
    }
    return <span key={idx}>{part}</span>;
  });
}

interface VoiceNotePlayerProps {
  id: string;
  src: string;
  durationSec?: number;
  waveform?: number[];
  isMine?: boolean;
}

export function VoiceNoteBubblePlayer({
  id,
  src,
  durationSec = 0,
  waveform,
  isMine,
}: VoiceNotePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(Math.max(0, durationSec));
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1);
  const [loadError, setLoadError] = useState(false);

  const resolvedSrc = useMemo(() => resolveMediaUrl(src), [src]);
  const bars = useMemo(() => {
    if (Array.isArray(waveform) && waveform.length >= 12) {
      return waveform.slice(0, 28);
    }
    return [24, 48, 36, 72, 54, 88, 62, 40, 76, 92, 58, 44, 68, 84, 52, 34, 66, 80, 48, 38, 70, 56, 42, 60, 44, 32, 46, 28];
  }, [waveform]);

  useEffect(() => {
    const onOtherPlay = (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail;
      if (detail && detail !== id && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    };
    window.addEventListener('pp-chat-voice-play', onOtherPlay as EventListener);
    return () => {
      window.removeEventListener('pp-chat-voice-play', onOtherPlay as EventListener);
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, [id]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !resolvedSrc) return;
    if (playing) {
      el.pause();
      return;
    }
    setLoadError(false);
    window.dispatchEvent(new CustomEvent('pp-chat-voice-play', { detail: id }));
    try {
      el.playbackRate = speed;
      await el.play();
    } catch {
      setLoadError(true);
    }
  };

  const cycleSpeed = () => {
    const next: 1 | 1.5 | 2 = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
    setSpeed(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  const progressRatio = totalDuration > 0 ? Math.min(1, Math.max(0, currentTime / totalDuration)) : 0;

  return (
    <div className={`pp-voice-player ${isMine ? 'mine' : ''}`}>
      <audio
        ref={audioRef}
        src={resolvedSrc}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setTotalDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
        onError={() => {
          setPlaying(false);
          setLoadError(true);
        }}
      />
      <button
        type="button"
        className="pp-voice-play-btn"
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        onClick={() => void togglePlay()}
      >
        {playing ? <Pause size={15} /> : <Play size={15} />}
      </button>

      <div className="pp-voice-track">
        <div
          className="pp-voice-bars"
          role="slider"
          aria-label="Voice note progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDuration || 1)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          onClick={(e) => {
            const el = audioRef.current;
            const dur = totalDuration || el?.duration || 0;
            if (!el || !dur) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
            el.currentTime = pct * dur;
            setCurrentTime(el.currentTime);
          }}
        >
          {bars.map((heightPct, i) => {
            const filled = i / bars.length <= progressRatio;
            return (
              <span
                key={i}
                className={filled ? 'filled' : ''}
                style={{ height: `${Math.max(18, Math.min(100, heightPct))}%` }}
              />
            );
          })}
        </div>
        <div className="pp-voice-foot">
          <small>
            {loadError
              ? 'Tap to retry'
              : playing || currentTime > 0
                ? `${formatMmSs(currentTime)} / ${formatMmSs(totalDuration)}`
                : formatMmSs(totalDuration)}
          </small>
          <button type="button" className="pp-voice-speed" onClick={cycleSpeed}>
            {speed}x
          </button>
        </div>
      </div>
    </div>
  );
}

interface CameraModalProps {
  open: boolean;
  onClose: () => void;
  onSendPhoto: (blob: Blob, caption: string) => Promise<void>;
}

export function ChatCameraModal({ open, onClose, onSendPhoto }: CameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [capturedUrl, setCapturedUrl] = useState('');
  const [caption, setCaption] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [sending, setSending] = useState(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startStream = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setCameraError('');
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('Live camera preview is unavailable in this browser. Use Device Camera below.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode } },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch {
        setCameraError('Camera permission denied or unavailable. You can still use Device Camera below.');
      }
    },
    [stopStream],
  );

  useEffect(() => {
    if (!open) {
      stopStream();
      if (capturedUrl) URL.revokeObjectURL(capturedUrl);
      setCapturedBlob(null);
      setCapturedUrl('');
      setCaption('');
      setCameraError('');
      setSending(false);
      return;
    }
    if (!capturedBlob) {
      void startStream(facingMode);
    }
    return () => {
      stopStream();
    };
  }, [open, facingMode, capturedBlob, startStream, stopStream, capturedUrl]);

  if (!open) return null;

  const takeSnapshot = () => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = vid.videoWidth;
    canvas.height = vid.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        stopStream();
        const url = URL.createObjectURL(blob);
        setCapturedBlob(blob);
        setCapturedUrl(url);
      },
      'image/jpeg',
      0.9,
    );
  };

  const handleFallbackCapture = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    stopStream();
    if (capturedUrl) URL.revokeObjectURL(capturedUrl);
    setCapturedBlob(file);
    setCapturedUrl(URL.createObjectURL(file));
  };

  return (
    <div className="pp-chat-modal-backdrop" onClick={onClose}>
      <section className="pp-chat-camera-modal" onClick={(e) => e.stopPropagation()}>
        <header className="pp-chat-camera-head">
          <b><Camera size={16} /> {capturedBlob ? 'Preview Photo' : 'Take Photo'}</b>
          <button type="button" onClick={onClose} aria-label="Close camera">
            <X size={18} />
          </button>
        </header>

        <input
          ref={fallbackInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={handleFallbackCapture}
        />

        {capturedBlob && capturedUrl ? (
          <div className="pp-camera-preview-stage">
            <img src={capturedUrl} alt="Captured photo preview" />
            <div className="pp-camera-caption-bar">
              <input
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Add a caption (optional)…"
                maxLength={240}
              />
            </div>
            <div className="pp-camera-preview-actions">
              <button
                type="button"
                className="pp-cam-sec-btn"
                disabled={sending}
                onClick={() => {
                  URL.revokeObjectURL(capturedUrl);
                  setCapturedUrl('');
                  setCapturedBlob(null);
                }}
              >
                <RefreshCw size={15} /> Retake
              </button>
              <button
                type="button"
                className="pp-cam-send-btn"
                disabled={sending}
                onClick={async () => {
                  setSending(true);
                  try {
                    await onSendPhoto(capturedBlob, caption.trim());
                    onClose();
                  } finally {
                    setSending(false);
                  }
                }}
              >
                <Send size={15} /> {sending ? 'Sending…' : 'Send Photo'}
              </button>
            </div>
          </div>
        ) : (
          <div className="pp-camera-live-stage">
            {cameraError ? (
              <div className="pp-camera-fallback-box">
                <Camera size={32} />
                <p>{cameraError}</p>
                <button
                  type="button"
                  className="pp-cam-send-btn"
                  onClick={() => fallbackInputRef.current?.click()}
                >
                  <Smartphone size={15} /> Open Device Camera
                </button>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={facingMode === 'user' ? 'mirrored' : ''}
                />
                <div className="pp-camera-live-controls">
                  <button
                    type="button"
                    className="pp-cam-circle-btn"
                    title="Device Camera"
                    onClick={() => fallbackInputRef.current?.click()}
                  >
                    <Smartphone size={18} />
                  </button>
                  <button
                    type="button"
                    className="pp-cam-shutter"
                    aria-label="Capture photo"
                    onClick={takeSnapshot}
                  />
                  <button
                    type="button"
                    className="pp-cam-circle-btn"
                    aria-label="Switch front or back camera"
                    onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                  >
                    <RefreshCw size={18} />
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

interface LinkModalProps {
  open: boolean;
  onClose: () => void;
  onSendLink: (url: string, title: string) => Promise<void>;
}

export function ChatLinkShareModal({ open, onClose, onSendLink }: LinkModalProps) {
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) {
      setUrlInput('');
      setTitleInput('');
      setSending(false);
    }
  }, [open]);

  if (!open) return null;

  const validUrl = normalizeSafeHttpUrl(urlInput);

  return (
    <div className="pp-chat-modal-backdrop" onClick={onClose}>
      <section className="pp-chat-link-modal" onClick={(e) => e.stopPropagation()}>
        <header className="pp-chat-camera-head">
          <b><Link2 size={16} /> Share Link</b>
          <button type="button" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="pp-link-modal-body">
          <label>
            <span>Website / Video / Room Link</span>
            <input
              autoFocus
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://pardaisparty.soulverseapps.com/..."
            />
          </label>
          <label>
            <span>Title or Note (optional)</span>
            <input
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="e.g. Join my room or watch this video"
              maxLength={140}
            />
          </label>
          {validUrl && (
            <div className="pp-link-preview-box">
              <ExternalLink size={15} />
              <div>
                <b>{titleInput.trim() || extractDomainLabel(validUrl)}</b>
                <small>{validUrl}</small>
              </div>
            </div>
          )}
          <div className="pp-camera-preview-actions">
            <button type="button" className="pp-cam-sec-btn" onClick={onClose} disabled={sending}>
              Cancel
            </button>
            <button
              type="button"
              className="pp-cam-send-btn"
              disabled={!validUrl || sending}
              onClick={async () => {
                if (!validUrl) return;
                setSending(true);
                try {
                  await onSendLink(validUrl, titleInput.trim());
                  onClose();
                } finally {
                  setSending(false);
                }
              }}
            >
              <Check size={15} /> {sending ? 'Sending…' : 'Send Link'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

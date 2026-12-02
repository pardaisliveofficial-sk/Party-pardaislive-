import { useEffect, useRef, useState } from 'react';
import { resolveMediaUrl } from '../lib/apiClient';

export interface GiftAnimationPlayerProps {
  animationUrl: string;
  animationType?: 'webm' | 'svga' | 'auto';
  opacity?: number;
  volume?: number;
  muted?: boolean;
  loop?: boolean;
  edgeBlur?: boolean;
  className?: string;
  onEnded?: () => void;
  onError?: (message?: string) => void;
  onDurationDetected?: (seconds: number) => void;
}

export function resolveGiftAnimationType(
  url: string,
  explicit?: string,
): 'svga' | 'webm' {
  const exp = String(explicit || '').trim().toLowerCase();
  if (exp === 'svga') return 'svga';
  if (exp === 'webm') return 'webm';
  const lower = String(url || '').toLowerCase();
  if (lower.includes('.svga') || lower.includes('svga')) return 'svga';
  return 'webm';
}

export default function GiftAnimationPlayer({
  animationUrl,
  animationType = 'auto',
  opacity = 0.9,
  volume = 1,
  muted = false,
  loop = false,
  edgeBlur = false,
  className = '',
  onEnded,
  onError,
  onDurationDetected,
}: GiftAnimationPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const svgaHostRef = useRef<HTMLDivElement | null>(null);
  const [svgaError, setSvgaError] = useState('');
  const [svgaLoading, setSvgaLoading] = useState(false);

  const clampedOpacity = Math.min(1, Math.max(0.1, Number.isFinite(Number(opacity)) ? Number(opacity) : 0.9));
  const clampedVolume = Math.min(1, Math.max(0, Number.isFinite(Number(volume)) ? Number(volume) : 1));
  const resolvedUrl = resolveMediaUrl(animationUrl);
  const format = resolveGiftAnimationType(resolvedUrl, animationType);

  const onEndedRef = useRef(onEnded);
  const onErrorRef = useRef(onError);
  const onDurationRef = useRef(onDurationDetected);
  onEndedRef.current = onEnded;
  onErrorRef.current = onError;
  onDurationRef.current = onDurationDetected;

  // Keep HTML5 video volume/mute synced reactively without restarting playback
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.volume = clampedVolume;
    vid.muted = Boolean(muted || clampedVolume <= 0);
  }, [clampedVolume, muted]);

  // SVGA player lifecycle
  useEffect(() => {
    if (format !== 'svga' || !resolvedUrl) return;
    const host = svgaHostRef.current;
    if (!host) return;

    let cancelled = false;
    let player: any = null;
    setSvgaError('');
    setSvgaLoading(true);

    (async () => {
      try {
        const mod: any = await import('svgaplayerweb');
        if (cancelled || !svgaHostRef.current) return;
        const SVGA = mod.default || mod;
        const PlayerCtor = SVGA.Player || mod.Player;
        const ParserCtor = SVGA.Parser || mod.Parser;
        if (!PlayerCtor || !ParserCtor) {
          throw new Error('SVGA player module failed to initialize.');
        }

        // Clear container before mounting canvas
        host.innerHTML = '';
        player = new PlayerCtor(host);
        player.loops = loop ? 0 : 1;
        player.clearsAfterStop = !loop;
        if (typeof player.setContentMode === 'function') {
          player.setContentMode('AspectFit');
        }
        if (!loop && typeof player.onFinished === 'function') {
          player.onFinished(() => {
            if (!cancelled) onEndedRef.current?.();
          });
        }

        const parser = new ParserCtor();
        parser.load(
          resolvedUrl,
          (videoItem: any) => {
            if (cancelled || !player) return;
            setSvgaLoading(false);
            try {
              const fps = Number(videoItem?.FPS || 20);
              const frames = Number(videoItem?.frames || 0);
              if (fps > 0 && frames > 0) {
                onDurationRef.current?.(Math.round((frames / fps) * 10) / 10);
              }
              player.setVideoItem(videoItem);
              player.startAnimation();
            } catch (playErr) {
              const msg = playErr instanceof Error ? playErr.message : 'Could not start SVGA playback.';
              setSvgaError(msg);
              onErrorRef.current?.(msg);
            }
          },
          (err: any) => {
            if (cancelled) return;
            setSvgaLoading(false);
            const msg = err instanceof Error ? err.message : 'Invalid or unreadable SVGA animation file.';
            setSvgaError(msg);
            onErrorRef.current?.(msg);
          },
        );
      } catch (err) {
        if (cancelled) return;
        setSvgaLoading(false);
        const msg = err instanceof Error ? err.message : 'Could not load SVGA engine.';
        setSvgaError(msg);
        onErrorRef.current?.(msg);
      }
    })();

    return () => {
      cancelled = true;
      try {
        player?.stopAnimation?.(true);
        player?.clear?.();
      } catch {
        // ignore cleanup error
      }
      if (host) {
        host.innerHTML = '';
      }
    };
  }, [format, resolvedUrl, loop]);

  if (!resolvedUrl) return null;

  if (format === 'svga') {
    return (
      <div
        className={`pp-gift-svga-stage ${className}`.trim()}
        style={{ opacity: clampedOpacity }}
      >
        <div ref={svgaHostRef} className="pp-gift-svga-canvas-host" />
        {svgaLoading && <span className="pp-gift-svga-status">Loading SVGA…</span>}
        {svgaError && <span className="pp-gift-svga-status is-error">{svgaError}</span>}
      </div>
    );
  }

  return (
    <>
      <video
        ref={videoRef}
        className={`party-gift-animation-main ${className}`.trim()}
        src={resolvedUrl}
        style={{ opacity: clampedOpacity }}
        autoPlay
        playsInline
        loop={loop}
        preload="auto"
        muted={Boolean(muted || clampedVolume <= 0)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            onDurationRef.current?.(Math.round(d * 10) / 10);
          }
        }}
        onCanPlay={(e) => {
          const video = e.currentTarget;
          video.volume = clampedVolume;
          video.muted = Boolean(muted || clampedVolume <= 0);
          void video.play().catch(() => {
            // Fallback: if browser blocks unmuted autoplay, play muted
            if (!video.muted) {
              video.muted = true;
              void video.play().catch(() => undefined);
            }
          });
        }}
        onEnded={() => {
          if (!loop) onEndedRef.current?.();
        }}
        onError={() => onErrorRef.current?.('Could not play WebM animation.')}
      />
      {edgeBlur && (
        <video
          className="party-gift-animation-blur"
          src={resolvedUrl}
          style={{ opacity: Math.max(0.15, clampedOpacity * 0.6) }}
          autoPlay
          playsInline
          preload="auto"
          muted
          loop
          aria-hidden="true"
        />
      )}
    </>
  );
}

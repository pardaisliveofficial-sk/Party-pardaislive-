export interface AndroidBridgeApi {
  setLiveSessionActive?: (active: boolean, title?: string) => void;
  enterPictureInPicture?: () => boolean;
  showSystemNotification?: (
    title: string,
    body: string,
    tag?: string,
    actionType?: string,
    actionTarget?: string,
  ) => boolean;
}

declare global {
  interface Window {
    PardaisAndroidBridge?: AndroidBridgeApi;
  }
}

let pipCanvasTimer: number | null = null;
let pipVideoEl: HTMLVideoElement | null = null;
let pipStream: MediaStream | null = null;

export function getAndroidBridge(): AndroidBridgeApi | null {
  if (typeof window === 'undefined') return null;
  return window.PardaisAndroidBridge || null;
}

/** Tell Android APK MainActivity whether a Live / PK / Party broadcast is running so tapping another app's notification auto-shrinks into OS PiP. */
export function syncAndroidLivePipState(active: boolean, title = 'Pardais Party Live'): void {
  try {
    getAndroidBridge()?.setLiveSessionActive?.(Boolean(active), String(title || 'Pardais Party Live'));
  } catch {
    // Web browser or older APK bridge
  }
}

export function stopSyntheticPip(): void {
  if (pipCanvasTimer !== null) {
    window.clearInterval(pipCanvasTimer);
    pipCanvasTimer = null;
  }
  if (pipStream) {
    pipStream.getTracks().forEach((t) => {
      try { t.stop(); } catch { /* ignore */ }
    });
    pipStream = null;
  }
  if (pipVideoEl) {
    try {
      if (document.pictureInPictureElement === pipVideoEl) {
        void document.exitPictureInPicture().catch(() => undefined);
      }
      pipVideoEl.pause();
      pipVideoEl.srcObject = null;
      pipVideoEl.remove();
    } catch {
      // ignore
    }
    pipVideoEl = null;
  }
}

export async function requestSystemPictureInPicture(opts: {
  title: string;
  subtitle?: string;
  mode: 'party' | 'solo' | 'viewer' | 'pk';
  onReturnToApp?: () => void;
}): Promise<{ ok: boolean; method: 'android-pip' | 'video-pip' | 'canvas-pip' | 'in-app' }> {
  // 1. Native Android APK Picture-in-Picture (works over WhatsApp, notifications & Home screen!)
  const bridge = getAndroidBridge();
  if (bridge && typeof bridge.enterPictureInPicture === 'function') {
    try {
      bridge.setLiveSessionActive?.(true, opts.title);
      const entered = bridge.enterPictureInPicture();
      if (entered) {
        return { ok: true, method: 'android-pip' };
      }
    } catch {
      // fall through to browser PiP
    }
  }

  // 2. Real Live <video> Picture-in-Picture on Solo / PK Live (Chrome / Edge / Android Chrome / Safari)
  if (opts.mode !== 'party' && typeof document !== 'undefined' && document.pictureInPictureEnabled) {
    try {
      const liveVideos = Array.from(
        document.querySelectorAll<HTMLVideoElement>('.live-experience-backdrop video'),
      );
      const playable = liveVideos.find((v) => v.readyState >= 2 && v.videoWidth > 0 && !v.disablePictureInPicture);
      if (playable && typeof playable.requestPictureInPicture === 'function') {
        if (document.pictureInPictureElement && document.pictureInPictureElement !== playable) {
          await document.exitPictureInPicture().catch(() => undefined);
        }
        const onLeave = () => {
          playable.removeEventListener('leavepictureinpicture', onLeave);
          opts.onReturnToApp?.();
        };
        playable.addEventListener('leavepictureinpicture', onLeave);
        await playable.requestPictureInPicture();
        return { ok: true, method: 'video-pip' };
      }
    } catch {
      // fall through to canvas PiP
    }
  }

  // 3. Party Room / Voice Live: Canvas-backed live Picture-in-Picture mini-window!
  if (typeof document !== 'undefined' && document.pictureInPictureEnabled) {
    try {
      stopSyntheticPip();
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 270;
      const ctx = canvas.getContext('2d');
      if (ctx && typeof canvas.captureStream === 'function') {
        let tick = 0;
        const drawFrame = () => {
          tick += 1;
          const grad = ctx.createLinearGradient(0, 0, 480, 270);
          grad.addColorStop(0, '#2e0a52');
          grad.addColorStop(0.5, '#150826');
          grad.addColorStop(1, '#3b0764');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, 480, 270);

          // Glowing audio bars
          const barCount = 15;
          for (let i = 0; i < barCount; i++) {
            const phase = tick * 0.25 + i * 0.55;
            const h = 18 + Math.abs(Math.sin(phase)) * 52;
            ctx.fillStyle = i % 2 === 0 ? '#facc15' : '#e879f9';
            ctx.beginPath();
            ctx.roundRect(72 + i * 23, 210 - h, 12, h, 6);
            ctx.fill();
          }

          // Live pill
          ctx.fillStyle = '#e11d48';
          ctx.beginPath();
          ctx.roundRect(24, 22, 86, 28, 14);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 14px system-ui, sans-serif';
          ctx.fillText('● LIVE', 38, 41);

          // Brand badge
          ctx.fillStyle = '#fde047';
          ctx.font = 'bold 15px system-ui, sans-serif';
          ctx.fillText('Pardais Party', 124, 41);

          // Room / Host Title
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 24px system-ui, sans-serif';
          ctx.fillText(String(opts.title || 'Live Room').slice(0, 28), 24, 96);

          ctx.fillStyle = 'rgba(241, 245, 249, 0.8)';
          ctx.font = '15px system-ui, sans-serif';
          ctx.fillText(String(opts.subtitle || 'Audio Active · Tap to expand').slice(0, 42), 24, 124);
        };
        drawFrame();
        pipCanvasTimer = window.setInterval(drawFrame, 120);

        pipStream = canvas.captureStream(12);
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = pipStream;
        video.style.position = 'fixed';
        video.style.width = '2px';
        video.style.height = '2px';
        video.style.opacity = '0.001';
        video.style.pointerEvents = 'none';
        video.style.bottom = '0';
        video.style.right = '0';
        document.body.appendChild(video);
        pipVideoEl = video;

        await video.play();
        const onLeave = () => {
          video.removeEventListener('leavepictureinpicture', onLeave);
          stopSyntheticPip();
          opts.onReturnToApp?.();
        };
        video.addEventListener('leavepictureinpicture', onLeave);
        await video.requestPictureInPicture();
        return { ok: true, method: 'canvas-pip' };
      }
    } catch {
      stopSyntheticPip();
    }
  }

  return { ok: false, method: 'in-app' };
}

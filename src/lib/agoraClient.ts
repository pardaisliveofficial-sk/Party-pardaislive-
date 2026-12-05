import AgoraRTC, {
  type IAgoraRTCClient,
  type ILocalAudioTrack,
  type IMicrophoneAudioTrack,
  type IRemoteAudioTrack,
  type IBufferSourceAudioTrack,
  type DeviceInfo,
} from 'agora-rtc-sdk-ng';

let configured = false;
let autoplayUnlockAttached = false;
let autoplayBlocked = false;
const activeRemoteAudioTracks = new Set<IRemoteAudioTrack>();
const autoplayListeners = new Set<(blocked: boolean) => void>();

function setAutoplayBlocked(next: boolean) {
  if (autoplayBlocked === next) return;
  autoplayBlocked = next;
  autoplayListeners.forEach((fn) => {
    try {
      fn(next);
    } catch {
      // Ignore listener errors
    }
  });
}

export function isAgoraAutoplayBlocked(): boolean {
  return autoplayBlocked;
}

export function onAgoraAutoplayStateChange(listener: (blocked: boolean) => void): () => void {
  autoplayListeners.add(listener);
  listener(autoplayBlocked);
  return () => {
    autoplayListeners.delete(listener);
  };
}

export function registerRemoteAudioTrack(track: IRemoteAudioTrack | null | undefined): void {
  if (!track) return;
  activeRemoteAudioTracks.add(track);
  attachMobileAudioUnlockListeners();
}

export function unregisterRemoteAudioTrack(track: IRemoteAudioTrack | null | undefined): void {
  if (!track) return;
  activeRemoteAudioTracks.delete(track);
  if (activeRemoteAudioTracks.size === 0) {
    setAutoplayBlocked(false);
  }
}

/**
 * Unlocks Web Audio / Agora audio playback on iOS Safari, Android Chrome, Desktop Chrome, and Capacitor WebView.
 * Safe to invoke inside any user tap/pointer gesture or Agora onAutoplayFailed callback.
 */
export function unlockAgoraAudioPlayback(): void {
  if (typeof window === 'undefined') return;
  try {
    const rtcAny = AgoraRTC as any;
    if (typeof rtcAny.resumeAudioContext === 'function') {
      void rtcAny.resumeAudioContext();
    }
  } catch {
    // Ignore resume errors
  }

  // Re-trigger play() on every registered remote audio track (Agora v4 isPlaying can report true while AudioContext is suspended!)
  activeRemoteAudioTracks.forEach((track) => {
    try {
      track.play();
    } catch {
      // Ignore individual playback errors
    }
  });

  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().then(() => ctx.close().catch(() => undefined)).catch(() => undefined);
      } else {
        void ctx.close().catch(() => undefined);
      }
    }
  } catch {
    // Ignore AudioContext unlock errors
  }

  setAutoplayBlocked(false);
}

function attachMobileAudioUnlockListeners() {
  if (autoplayUnlockAttached || typeof window === 'undefined') return;
  autoplayUnlockAttached = true;

  const resumeAudio = () => {
    autoplayUnlockAttached = false;
    window.removeEventListener('pointerdown', resumeAudio, true);
    window.removeEventListener('touchstart', resumeAudio, true);
    window.removeEventListener('click', resumeAudio, true);
    unlockAgoraAudioPlayback();
  };

  window.addEventListener('pointerdown', resumeAudio, { capture: true, passive: true });
  window.addEventListener('touchstart', resumeAudio, { capture: true, passive: true });
  window.addEventListener('click', resumeAudio, { capture: true, passive: true });
}

export function getConfiguredAgoraRTC() {
  if (!configured) {
    configured = true;
    try {
      AgoraRTC.disableLogUpload();
      AgoraRTC.setLogLevel(4);
      AgoraRTC.onAutoplayFailed = () => {
        setAutoplayBlocked(true);
        attachMobileAudioUnlockListeners();
      };
    } catch {
      // Ignore if SDK runtime does not expose log or autoplay controls
    }
  }
  return AgoraRTC;
}

export function createLiveAgoraClient(): IAgoraRTCClient {
  const sdk = getConfiguredAgoraRTC();
  return sdk.createClient({ mode: 'live', codec: 'vp8' });
}

export interface AgoraJoinCreds {
  appId: string;
  channel: string;
  token?: string | null;
  uid?: number | string | null;
  fallbackRtc?: {
    appId: string;
    channel: string;
    token?: string | null;
    uid?: number | string | null;
  } | null;
}

const AGORA_APP_ID_HEX_RE = /^[0-9a-fA-F]{32}$/;

function formatAgoraJoinError(err: unknown): string {
  const e = err as any;
  const code = String(e?.code || '').trim();
  const msg = String(e?.message || '').trim();
  const combined = `${code} ${msg}`.toLowerCase();
  if (combined.includes('dynamic use static key') || combined.includes('invalid token') || combined.includes('token_expired')) {
    return 'Agora voice token rejected — check AGORA_APP_ID / AGORA_APP_CERTIFICATE on server.';
  }
  if (combined.includes('invalid_params') || combined.includes('invalid appid') || combined.includes('invalid vendor key')) {
    return 'Invalid Agora App ID or channel configuration on server.';
  }
  if (combined.includes('timed out') || combined.includes('gateway') || combined.includes('network')) {
    return 'Could not reach Agora voice server over this network. Please tap Mic to retry.';
  }
  return msg || code || 'Could not connect to live voice server.';
}

/**
 * Joins an Agora RTC channel with automatic recovery for:
 * 1) Whitespace-padded env vars or string-vs-number UID mismatches
 * 2) Preview-bridge Railway Agora gateway/project rejections (automatic local fallbackRtc failover)
 * 3) Stale/expired token (via optional refreshCreds callback)
 * 4) Static-key / App-ID-only testing-mode Agora projects (tokenless fallback)
 * 5) Mobile carrier / corporate / iframe UDP & gateway blocks (Cloud Proxy TLS 443 fallback)
 */
export async function joinAgoraChannelSafely(
  client: IAgoraRTCClient,
  creds: AgoraJoinCreds,
  options?: {
    role?: 'host' | 'audience';
    timeoutMs?: number;
    refreshCreds?: () => Promise<AgoraJoinCreds | null>;
  },
): Promise<
  | { ok: true; uid: number | string; usedCreds: { appId: string; channel: string; token: string | null; uid: number | null } }
  | { ok: false; message: string; rawError: unknown }
> {
  const timeoutMs = options?.timeoutMs ?? 9500;
  let activeCreds: AgoraJoinCreds = { ...creds };

  const normalizeCreds = (c: { appId?: string; channel?: string; token?: string | null; uid?: number | string | null }) => {
    const appId = String(c.appId || '').trim();
    const channel = String(c.channel || '').trim();
    const rawToken = typeof c.token === 'string' ? c.token.trim() : '';
    const token: string | null = rawToken ? rawToken : null;
    const parsedNum = Number(c.uid);
    const uid: number | null = Number.isFinite(parsedNum) && parsedNum > 0 ? parsedNum : null;
    return { appId, channel, token, uid };
  };

  const attemptJoin = async (
    c: { appId: string; channel: string; token: string | null; uid: number | null },
    useCloudProxy = false,
  ) => {
    if (!c.appId || !c.channel) {
      throw new Error('Missing Agora App ID or room channel from server.');
    }
    if (!AGORA_APP_ID_HEX_RE.test(c.appId)) {
      throw new Error('Invalid Agora App ID format from server.');
    }
    if (client.connectionState && client.connectionState !== 'DISCONNECTED') {
      try {
        await client.leave();
      } catch {
        // Ignore leave errors before retry
      }
    }
    if (options?.role) {
      await client.setClientRole(options.role).catch(() => undefined);
    }
    try {
      if (useCloudProxy) {
        (client as any).startProxyServer?.(3);
      } else {
        (client as any).stopProxyServer?.();
      }
    } catch {
      // Ignore if proxy API is unavailable
    }
    const assignedUid = await Promise.race([
      client.join(c.appId, c.channel, c.token, c.uid),
      new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error('Voice server handshake timed out')), timeoutMs),
      ),
    ]);
    return assignedUid;
  };

  let lastErr: unknown = null;
  const primary = normalizeCreds(activeCreds);
  const initialFallback = activeCreds.fallbackRtc ? normalizeCreds(activeCreds.fallbackRtc) : null;

  // Attempt 1: Standard direct join with primary credentials (if App ID format is valid)
  if (AGORA_APP_ID_HEX_RE.test(primary.appId)) {
    try {
      const uid = await attemptJoin(primary, false);
      return { ok: true, uid, usedCreds: primary };
    } catch (err1) {
      lastErr = err1;
    }
  } else {
    lastErr = new Error('Invalid primary Agora App ID format.');
  }

  // Attempt 2: Fast failover to local fallbackRtc if primary gateway rejected the request (e.g., flag: 4096 unknown error)
  if (
    initialFallback &&
    AGORA_APP_ID_HEX_RE.test(initialFallback.appId) &&
    (initialFallback.appId !== primary.appId || initialFallback.token !== primary.token)
  ) {
    try {
      const uid = await attemptJoin(initialFallback, false);
      return { ok: true, uid, usedCreds: initialFallback };
    } catch (errFb) {
      lastErr = errFb;
    }
  }

  const errAfterFast = `${String((lastErr as any)?.code || '')} ${String((lastErr as any)?.message || '')}`.toLowerCase();

  // Attempt 3: If token/gateway error and caller can refresh credentials, fetch fresh token & retry
  if (
    options?.refreshCreds &&
    (errAfterFast.includes('token') ||
      errAfterFast.includes('gateway') ||
      errAfterFast.includes('authorized') ||
      errAfterFast.includes('dynamic') ||
      errAfterFast.includes('unknown'))
  ) {
    try {
      const refreshed = await options.refreshCreds();
      if (refreshed?.appId && refreshed?.channel) {
        activeCreds = refreshed;
        const fresh = normalizeCreds(activeCreds);
        if (AGORA_APP_ID_HEX_RE.test(fresh.appId) && (fresh.token !== primary.token || fresh.appId !== primary.appId)) {
          try {
            const uid = await attemptJoin(fresh, false);
            return { ok: true, uid, usedCreds: fresh };
          } catch (errFresh) {
            lastErr = errFresh;
          }
        }
        const freshFallback = activeCreds.fallbackRtc ? normalizeCreds(activeCreds.fallbackRtc) : null;
        if (
          freshFallback &&
          AGORA_APP_ID_HEX_RE.test(freshFallback.appId) &&
          (!initialFallback || freshFallback.token !== initialFallback.token || freshFallback.appId !== initialFallback.appId)
        ) {
          try {
            const uid = await attemptJoin(freshFallback, false);
            return { ok: true, uid, usedCreds: freshFallback };
          } catch (errFreshFb) {
            lastErr = errFreshFb;
          }
        }
      }
    } catch (errRefresh) {
      lastErr = errRefresh;
    }
  }

  const errBeforeTokenless = `${String((lastErr as any)?.code || '')} ${String((lastErr as any)?.message || '')}`.toLowerCase();

  // Attempt 4: Tokenless fallback for Static-Key / App-ID-only projects (also covers opaque 4096 unknown gateway rejections)
  if (
    errBeforeTokenless.includes('dynamic use static key') ||
    errBeforeTokenless.includes('static key') ||
    errBeforeTokenless.includes('invalid token') ||
    errBeforeTokenless.includes('can_not_get_gateway_server')
  ) {
    const tokenlessCandidates = [
      normalizeCreds(activeCreds),
      ...(activeCreds.fallbackRtc ? [normalizeCreds(activeCreds.fallbackRtc)] : []),
    ].filter((c, idx, arr) => AGORA_APP_ID_HEX_RE.test(c.appId) && c.token !== null && arr.findIndex((x) => x.appId === c.appId) === idx);

    for (const candidate of tokenlessCandidates) {
      try {
        const tokenless = { ...candidate, token: null };
        const uid = await attemptJoin(tokenless, false);
        return { ok: true, uid, usedCreds: tokenless };
      } catch (errTok) {
        lastErr = errTok;
      }
    }
  }

  // Attempt 5: Network / mobile carrier / firewall fallback via Agora Cloud Proxy (TLS 443)
  const proxyCandidates = [
    ...(activeCreds.fallbackRtc ? [normalizeCreds(activeCreds.fallbackRtc)] : []),
    normalizeCreds(activeCreds),
  ].filter((c, idx, arr) => AGORA_APP_ID_HEX_RE.test(c.appId) && arr.findIndex((x) => x.appId === c.appId && x.token === c.token) === idx);

  for (const candidate of proxyCandidates) {
    try {
      const uid = await attemptJoin(candidate, true);
      return { ok: true, uid, usedCreds: candidate };
    } catch (errProxy) {
      lastErr = errProxy;
    }
  }

  try {
    (client as any).stopProxyServer?.();
  } catch {
    // Ignore
  }

  console.warn('[Agora] All channel join recovery attempts failed:', formatAgoraJoinError(lastErr));

  return {
    ok: false,
    message: formatAgoraJoinError(lastErr),
    rawError: lastErr,
  };
}

export function isMicPermissionDeniedError(err: unknown): boolean {
  const e = err as any;
  const code = String(e?.code || '').toUpperCase();
  const name = String(e?.name || '');
  const msg = String(e?.message || '').toLowerCase();
  return (
    code === 'PERMISSION_DENIED' ||
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    msg.includes('permission denied') ||
    msg.includes('not allowed') ||
    msg.includes('permissions policy') ||
    msg.includes('feature policy')
  );
}

/**
 * Creates a real-device production microphone track with AEC/ANS/AGC and multi-step fallback
 * for Android Chrome, Capacitor WebView, Samsung/Xiaomi HAL delays, and iOS Safari.
 * Never opens & destroys a separate probe stream first (which locks Android AudioFlinger).
 */
export async function createProductionMicTrack(deviceId?: string): Promise<ILocalAudioTrack> {
  const sdk = getConfiguredAgoraRTC();

  // Attempt 1: Full production voice config with AEC/ANS/AGC
  try {
    return await sdk.createMicrophoneAudioTrack({
      AEC: true,
      ANS: true,
      AGC: true,
      encoderConfig: 'speech_standard',
      ...(deviceId ? { microphoneId: deviceId } : {}),
    });
  } catch (firstErr) {
    if (isMicPermissionDeniedError(firstErr)) {
      throw firstErr;
    }
  }

  // Brief hardware-release delay before bare retry (prevents Android NotReadableError / HAL busy)
  await new Promise((resolve) => setTimeout(resolve, 220));

  // Attempt 2: Bare Agora microphone track (no custom encoder/AEC constraints)
  try {
    return await sdk.createMicrophoneAudioTrack(deviceId ? { microphoneId: deviceId } : undefined);
  } catch (secondErr) {
    if (isMicPermissionDeniedError(secondErr)) {
      throw secondErr;
    }
  }

  // Attempt 3: Direct browser getUserMedia wrapped in Agora custom audio track (works on quirky mobile WebViews)
  if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: deviceId
        ? { deviceId: { ideal: deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        : true,
      video: false,
    });
    const mediaStreamTrack = stream.getAudioTracks()[0];
    if (mediaStreamTrack) {
      return sdk.createCustomAudioTrack({ mediaStreamTrack });
    }
  }

  throw new Error('Could not access device microphone.');
}

/**
 * Publishes a shared party-room music track over Agora RTC alongside the speaker's microphone,
 * so the host, seated guests, and all viewers hear clear balanced music while voice continues.
 * Supports both local audio Files and CORS-accessible HTTPS audio URLs.
 */
export async function startSharedRtcMusicTrack(
  client: IAgoraRTCClient | null,
  source: string | File,
  volume = 45,
  loop = false,
): Promise<IBufferSourceAudioTrack | null> {
  if (!client || client.connectionState !== 'CONNECTED') return null;
  const sdk = getConfiguredAgoraRTC();
  try {
    const track = await sdk.createBufferSourceAudioTrack({ source });
    track.setVolume(Math.max(10, Math.min(100, volume)));
    track.startProcessAudioBuffer({ loop });
    await client.publish([track]);
    try {
      track.play();
    } catch {
      // Local preview play may be blocked until gesture; remote stream still publishes
    }
    return track;
  } catch {
    return null;
  }
}

export async function stopSharedRtcMusicTrack(
  client: IAgoraRTCClient | null,
  track: IBufferSourceAudioTrack | null,
): Promise<void> {
  if (!track) return;
  try {
    track.stopProcessAudioBuffer();
  } catch {
    // Ignore
  }
  try {
    track.stop();
  } catch {
    // Ignore
  }
  try {
    if (client && client.connectionState === 'CONNECTED') {
      await client.unpublish([track]);
    }
  } catch {
    // Ignore unpublish races during teardown or handover
  }
  try {
    track.close();
  } catch {
    // Ignore
  }
}

/**
 * Subscribes to audio route / microphone hardware changes (Bluetooth, headset, USB mic)
 * and automatically switches the active microphone track cleanly when devices change.
 */
export function watchAudioDeviceRouteChanges(
  getActiveMic: () => ILocalAudioTrack | IMicrophoneAudioTrack | null,
  onRouteChanged?: (label: string) => void,
): () => void {
  const sdk = getConfiguredAgoraRTC();
  let active = true;

  const trySwitchDevice = async (mic: ILocalAudioTrack | IMicrophoneAudioTrack, deviceId: string) => {
    if (typeof (mic as IMicrophoneAudioTrack).setDevice === 'function') {
      await (mic as IMicrophoneAudioTrack).setDevice(deviceId);
    }
  };

  const prevHandler = sdk.onMicrophoneChanged;
  sdk.onMicrophoneChanged = async (changedDevice: DeviceInfo) => {
    if (!active) return;
    const mic = getActiveMic();
    if (!mic) return;
    try {
      if (changedDevice.state === 'ACTIVE' && changedDevice.device?.deviceId) {
        await trySwitchDevice(mic, changedDevice.device.deviceId);
        onRouteChanged?.(changedDevice.device.label || 'Audio device switched');
      } else if (changedDevice.state === 'INACTIVE') {
        const mics = await sdk.getMicrophones();
        if (mics.length > 0 && mics[0].deviceId) {
          await trySwitchDevice(mic, mics[0].deviceId);
          onRouteChanged?.(mics[0].label || 'Default microphone');
        }
      }
    } catch {
      // Ignore transient route-switch errors on unsupported browsers
    }
  };

  const handleBrowserDeviceChange = () => {
    if (!active) return;
    const mic = getActiveMic();
    if (!mic) return;
    void sdk
      .getMicrophones()
      .then((mics) => {
        if (!active || !mics.length) return;
        const currentId = mic.getTrackLabel?.() || '';
        const stillExists = mics.some((m) => m.label === currentId);
        if (!stillExists && mics[0]?.deviceId) {
          return trySwitchDevice(mic, mics[0].deviceId);
        }
        return undefined;
      })
      .catch(() => undefined);
  };

  if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', handleBrowserDeviceChange);
  }

  return () => {
    active = false;
    if (sdk.onMicrophoneChanged !== prevHandler) {
      sdk.onMicrophoneChanged = prevHandler;
    }
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.removeEventListener) {
      navigator.mediaDevices.removeEventListener('devicechange', handleBrowserDeviceChange);
    }
  };
}

export async function safeLeaveAgoraClient(client: IAgoraRTCClient | null): Promise<void> {
  if (!client) return;
  try {
    client.removeAllListeners();
  } catch {
    // Ignore listener cleanup errors
  }
  try {
    if (client.connectionState && client.connectionState !== 'DISCONNECTED') {
      await client.leave();
    }
  } catch {
    // Suppress benign WS_ABORT / teardown races when leaving an active or connecting channel
  }
}

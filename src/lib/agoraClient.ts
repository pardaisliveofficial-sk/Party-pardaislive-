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

function describeAgoraApCode(apCode: number): string {
  const known: Record<number, string> = {
    2010005: 'Invalid Agora App ID (code 2010005) — App ID not found in Agora Console. Update AGORA_APP_ID on server.',
    2010006: 'Agora project or account is disabled/suspended (code 2010006). Check Agora Console status & billing.',
    2010007: 'Invalid Agora channel name (code 2010007).',
    2010008: 'Agora server internal error (code 2010008). Please retry.',
    2010009: 'Agora token rejected (code 2010009) — AGORA_APP_CERTIFICATE does not match AGORA_APP_ID.',
    2010010: 'Agora token timed out (code 2010010). Check server clock & retry.',
    2010011: 'Agora project is inactive or suspended (code 2010011). Check Agora Console project status & billing.',
    2010012: 'Agora account/project restricted or free quota reached (code 2010012). Check Agora Console billing.',
    2010013: 'Agora token expired (code 2010013). Please retry.',
    2010014: 'Agora project is in App-ID-only mode (code 2010014) — disable Primary Certificate mismatch.',
    2010015: 'Agora project requires a valid token (code 2010015) — check AGORA_APP_CERTIFICATE on server.',
    2010016: 'Agora channel user limit exceeded (code 2010016).',
    2010017: 'Agora project is disabled or deleted in Agora Console (code 2010017).',
    2010018: 'Agora region restricted (code 2010018).',
    2010019: 'Agora cannot allocate service in this region (code 2010019).',
    2010020: 'Agora token privilege rejected (code 2010020) — check project security settings in Agora Console.',
    2010021: 'Agora project suspended or unpaid balance (code 2010021) — check Agora Console billing.',
    2010025: 'Agora project restricted by security/domain rules (code 2010025) — check Agora Console settings.',
  };
  if (known[apCode]) return known[apCode];
  return `Agora server rejected voice join (code ${apCode}). Check AGORA_APP_ID, AGORA_APP_CERTIFICATE & project status in Agora Console.`;
}

async function probeAgoraGatewayCode(c: {
  appId: string;
  channel: string;
  token: string | null;
  uid: number | null;
}): Promise<{ apCode?: number; httpStatus?: number; networkError?: boolean }> {
  if (!AGORA_APP_ID_HEX_RE.test(c.appId) || !c.channel) return {};
  const endpoints = [
    'https://webrtc2-ap-web-1.agora.io/api/v2/transpond/webrtc?v=2',
    'https://webrtc2-2.ap.sd-rtn.com/api/v2/transpond/webrtc?v=2',
  ];
  for (const url of endpoints) {
    try {
      const fd = new FormData();
      fd.append(
        'request',
        JSON.stringify({
          appid: c.appId,
          client_ts: Date.now(),
          opid: Math.floor(Math.random() * 1e12),
          sid: `diag${Math.random().toString(16).slice(2, 10)}`,
          request_bodies: [
            {
              uri: 22,
              buffer: {
                cname: c.channel,
                detail: { 11: 'GLOBAL', 17: '1', 22: 'GLOBAL' },
                key: c.token || undefined,
                service_ids: [11],
                uid: c.uid || 0,
              },
            },
          ],
        }),
      );
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? window.setTimeout(() => ctrl.abort(), 5000) : null;
      const resp = await fetch(url, {
        method: 'POST',
        body: fd,
        signal: ctrl?.signal,
      });
      if (timer !== null) window.clearTimeout(timer);
      if (!resp.ok) {
        return { httpStatus: resp.status };
      }
      const data = await resp.json().catch(() => null);
      const bodies = Array.isArray(data?.response_body) ? data.response_body : [];
      for (const item of bodies) {
        const codeNum = Number(item?.buffer?.code);
        if (Number.isFinite(codeNum) && codeNum !== 0) {
          return { apCode: codeNum, httpStatus: resp.status };
        }
      }
      return { httpStatus: resp.status };
    } catch {
      // Try next AP endpoint
    }
  }
  return { networkError: true };
}

function formatAgoraJoinError(err: unknown, probedCode?: number): string {
  if (typeof probedCode === 'number' && probedCode !== 0) {
    return describeAgoraApCode(probedCode);
  }
  const e = err as any;
  const code = String(e?.code || '').trim();
  const msg = String(e?.message || '').trim();
  const combined = `${code} ${msg}`.toLowerCase();
  if (combined.includes('no active status')) {
    return 'Agora project is inactive or suspended — check your Agora Console project status & billing.';
  }
  if (combined.includes('invalid vendor key') || combined.includes('can not find appid') || combined.includes('invalid appid')) {
    return 'Invalid Agora App ID on server — verify AGORA_APP_ID in Railway & Agora Console.';
  }
  if (
    combined.includes('dynamic use static key') ||
    combined.includes('static use dynamic key') ||
    combined.includes('invalid token') ||
    combined.includes('authorized failed') ||
    combined.includes('token_expired') ||
    combined.includes('dynamic key expired')
  ) {
    return 'Agora voice token rejected — verify AGORA_APP_ID & AGORA_APP_CERTIFICATE match in Agora Console.';
  }
  if (combined.includes('forbidden') && combined.includes('area')) {
    return 'Agora voice service is restricted in this region in Agora Console.';
  }
  if (combined.includes('flag: 4096') && combined.includes('unknown error')) {
    return 'Agora server rejected voice join (flag 4096) — check Agora Console project status, billing & credentials.';
  }
  if (combined.includes('invalid_params')) {
    return 'Invalid Agora App ID or channel configuration on server.';
  }
  if (combined.includes('timed out') || combined.includes('network') || combined.includes('ws_abort')) {
    return 'Could not reach Agora voice server over this network. Please tap Mic to retry.';
  }
  if (combined.includes('can_not_get_gateway_server')) {
    return `Agora gateway rejected connection (${msg || code}). Check Agora Console credentials & project status.`;
  }
  return msg || code || 'Could not connect to live voice server.';
}

/**
 * Joins an Agora RTC channel with automatic recovery for:
 * 1) Whitespace-padded env vars or string-vs-number UID mismatches
 * 2) Preview-bridge Railway Agora gateway/project rejections (automatic local fallbackRtc failover)
 * 3) Stale/expired token (via optional refreshCreds callback)
 * 4) Static-key / App-ID-only testing-mode Agora projects (tokenless fallback)
 * 5) Mobile carrier / corporate / firewall blocks (Cloud Proxy mode 5 TCP/TLS 443 + mode 3 UDP)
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
  const timeoutMs = options?.timeoutMs ?? 9000;
  let activeCreds: AgoraJoinCreds = { ...creds };

  const normalizeCreds = (c: { appId?: string; channel?: string; token?: string | null; uid?: number | string | null }) => {
    const appId = String(c.appId || '').trim().replace(/^['"]+|['"]+$/g, '').trim();
    const channel = String(c.channel || '').trim();
    const rawToken = typeof c.token === 'string' ? c.token.trim() : '';
    const token: string | null = rawToken ? rawToken : null;
    const parsedNum = Number(c.uid);
    const uid: number | null = Number.isFinite(parsedNum) && parsedNum > 0 ? parsedNum : null;
    return { appId, channel, token, uid };
  };

  const attemptJoin = async (
    c: { appId: string; channel: string; token: string | null; uid: number | null },
    proxyMode: 0 | 3 | 5 = 0,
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
      (client as any).stopProxyServer?.();
      if (proxyMode === 3 || proxyMode === 5) {
        (client as any).startProxyServer?.(proxyMode);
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

  let primaryErr: unknown = null;
  let lastErr: unknown = null;
  const primary = normalizeCreds(activeCreds);
  const initialFallback = activeCreds.fallbackRtc ? normalizeCreds(activeCreds.fallbackRtc) : null;

  // Attempt 1: Standard direct join with primary credentials (if App ID format is valid)
  if (AGORA_APP_ID_HEX_RE.test(primary.appId)) {
    try {
      const uid = await attemptJoin(primary, 0);
      return { ok: true, uid, usedCreds: primary };
    } catch (err1) {
      primaryErr = err1;
      lastErr = err1;
    }
  } else {
    primaryErr = new Error('Invalid primary Agora App ID format.');
    lastErr = primaryErr;
  }

  // Attempt 2: Fast failover to local fallbackRtc if primary gateway rejected the request
  if (
    initialFallback &&
    AGORA_APP_ID_HEX_RE.test(initialFallback.appId) &&
    (initialFallback.appId !== primary.appId || initialFallback.token !== primary.token)
  ) {
    try {
      const uid = await attemptJoin(initialFallback, 0);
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
            const uid = await attemptJoin(fresh, 0);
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
            const uid = await attemptJoin(freshFallback, 0);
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

  const errBeforeTokenless = `${String((primaryErr as any)?.code || '')} ${String((primaryErr as any)?.message || '')} ${String((lastErr as any)?.message || '')}`.toLowerCase();

  // Attempt 4: Tokenless fallback for Static-Key / App-ID-only projects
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
        const uid = await attemptJoin(tokenless, 0);
        return { ok: true, uid, usedCreds: tokenless };
      } catch {
        // Keep primaryErr intact if tokenless mode is rejected
      }
    }
  }

  // Attempt 5: Network / mobile carrier / firewall fallback via Agora Cloud Proxy (mode 5 = TLS 443 TCP, mode 3 = UDP)
  const proxyCandidates = [
    ...(activeCreds.fallbackRtc ? [normalizeCreds(activeCreds.fallbackRtc)] : []),
    normalizeCreds(activeCreds),
  ].filter((c, idx, arr) => AGORA_APP_ID_HEX_RE.test(c.appId) && arr.findIndex((x) => x.appId === c.appId && x.token === c.token) === idx);

  for (const proxyMode of [5, 3] as const) {
    for (const candidate of proxyCandidates) {
      try {
        const uid = await attemptJoin(candidate, proxyMode);
        return { ok: true, uid, usedCreds: candidate };
      } catch {
        // Do not overwrite primaryErr with proxy-disabled / timeout errors
      }
    }
  }

  try {
    (client as any).stopProxyServer?.();
  } catch {
    // Ignore
  }

  // Probe the exact raw numeric Agora AP status code when SDK returned opaque "unknown error"
  const decisiveErr = primaryErr || lastErr;
  const decisiveText = `${String((decisiveErr as any)?.code || '')} ${String((decisiveErr as any)?.message || '')}`.toLowerCase();
  let probedCode: number | undefined;
  if (decisiveText.includes('can_not_get_gateway_server') || decisiveText.includes('unknown error')) {
    const probeTarget = AGORA_APP_ID_HEX_RE.test(primary.appId)
      ? primary
      : initialFallback && AGORA_APP_ID_HEX_RE.test(initialFallback.appId)
        ? initialFallback
        : null;
    if (probeTarget) {
      const probeRes = await probeAgoraGatewayCode(probeTarget);
      if (probeRes.apCode) {
        probedCode = probeRes.apCode;
      }
    }
  }

  const finalMessage = formatAgoraJoinError(decisiveErr, probedCode);
  console.warn('[Agora] Channel join failed:', finalMessage, { probedCode, primaryErr: decisiveErr });

  return {
    ok: false,
    message: finalMessage,
    rawError: decisiveErr,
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

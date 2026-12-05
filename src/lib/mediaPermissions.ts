export type MediaPermissionKind = 'microphone' | 'camera';

export type MediaPermissionStatus = 'granted' | 'denied' | 'prompt' | 'unsupported';

export type DevicePlatform = 'android' | 'ios' | 'desktop';

const STORAGE_PREFIX = 'pp_media_perm_v2_';

export function detectDevicePlatform(): DevicePlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'ios';
  }
  return 'desktop';
}

export function isEmbeddedIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function isPolicyBlockingFeature(kind: MediaPermissionKind): boolean {
  try {
    const docAny = typeof document !== 'undefined' ? (document as any) : null;
    const policy = docAny?.permissionsPolicy || docAny?.featurePolicy;
    if (policy && typeof policy.allowsFeature === 'function') {
      return policy.allowsFeature(kind) === false;
    }
  } catch {
    // Ignore unsupported Permissions-Policy JS API
  }
  return false;
}

export function getCachedPermission(kind: MediaPermissionKind): MediaPermissionStatus | null {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + kind);
    // Only trust a cached 'granted' state — never permanently lock a user into 'denied'
    if (raw === 'granted') return 'granted';
  } catch {
    // Ignore storage access restrictions
  }
  return null;
}

export function saveCachedPermission(kind: MediaPermissionKind, status: MediaPermissionStatus): void {
  try {
    if (status === 'granted') {
      localStorage.setItem(STORAGE_PREFIX + kind, 'granted');
    } else {
      localStorage.removeItem(STORAGE_PREFIX + kind);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getSettingsInstructions(kind: MediaPermissionKind): {
  title: string;
  steps: string[];
  platformLabel: string;
} {
  const platform = detectDevicePlatform();
  const label = kind === 'microphone' ? 'Microphone' : 'Camera';

  if (platform === 'android') {
    return {
      title: `Enable ${label} in Browser Site Settings`,
      platformLabel: 'Android',
      steps: [
        'Tap the lock or tune icon next to the website URL in Chrome.',
        `Open Permissions → ${label} and set it to Allow (even if Android App permission is already on).`,
        'Return here and tap Retry Access.',
      ],
    };
  }

  if (platform === 'ios') {
    return {
      title: `Enable ${label} in iOS Settings`,
      platformLabel: 'iOS',
      steps: [
        'Open iPhone/iPad Settings → Safari (or your browser) → Website Settings.',
        `Tap ${label} and set permission to Allow.`,
        'Return to Pardais Party and tap Retry to connect immediately.',
      ],
    };
  }

  return {
    title: `Enable ${label} in Browser Settings`,
    platformLabel: 'Browser',
    steps: [
      'Click the lock / tune icon next to the website address bar.',
      `Find ${label} and switch it to Allow.`,
      'Click Retry below to activate live audio immediately.',
    ],
  };
}

export async function queryMediaPermission(kind: MediaPermissionKind): Promise<MediaPermissionStatus> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unsupported';
  }

  // Try standard Permissions API first (never prompts the user)
  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    try {
      const perm = await navigator.permissions.query({ name: kind as PermissionName });
      const mapped: MediaPermissionStatus =
        perm.state === 'granted' ? 'granted' : perm.state === 'denied' ? 'denied' : 'prompt';
      saveCachedPermission(kind, mapped);
      return mapped;
    } catch {
      // Safari/iOS WebKit may throw for 'microphone'/'camera' in permissions.query
    }
  }

  // Fallback: enumerateDevices reveals labels ONLY if permission is already granted
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const matchKind = kind === 'microphone' ? 'audioinput' : 'videoinput';
    const hasLabeledDevice = devices.some((d) => d.kind === matchKind && Boolean(d.label?.trim()));
    if (hasLabeledDevice) {
      saveCachedPermission(kind, 'granted');
      return 'granted';
    }
  } catch {
    // Ignore enumerate failures
  }

  return getCachedPermission(kind) || 'prompt';
}

export async function requestMediaPermission(kind: MediaPermissionKind): Promise<{
  status: MediaPermissionStatus;
  errorMessage?: string;
  iframeBlocked?: boolean;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      status: 'unsupported',
      errorMessage: `This browser does not support ${kind} access. Open in Chrome or Safari over HTTPS.`,
    };
  }

  try {
    // Use the simplest universally supported constraint so Android/iOS/WebView never reject with OverconstrainedError
    const constraints: MediaStreamConstraints =
      kind === 'microphone' ? { audio: true, video: false } : { video: true, audio: false };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore
      }
    });
    saveCachedPermission(kind, 'granted');
    return { status: 'granted' };
  } catch (err: any) {
    const name = String(err?.name || '');
    const rawMsg = String(err?.message || '');
    const lowerMsg = rawMsg.toLowerCase();
    const policyBlocks = isPolicyBlockingFeature(kind);
    const isPermissionErr =
      name === 'NotAllowedError' ||
      name === 'PermissionDeniedError' ||
      name === 'SecurityError' ||
      lowerMsg.includes('permission denied') ||
      lowerMsg.includes('not allowed');

    if (
      policyBlocks ||
      (isEmbeddedIframe() &&
        (isPermissionErr ||
          lowerMsg.includes('permissions policy') ||
          lowerMsg.includes('feature policy') ||
          lowerMsg.includes('not allowed in this document')))
    ) {
      return {
        status: 'denied',
        iframeBlocked: true,
        errorMessage:
          'This embedded preview blocks microphone/camera access even when device permission is granted. Open the full app directly in Chrome or Safari.',
      };
    }

    if (isPermissionErr) {
      saveCachedPermission(kind, 'denied');
      return {
        status: 'denied',
        errorMessage:
          kind === 'microphone'
            ? 'Microphone site permission is blocked in this browser. Tap the lock/tune icon in the address bar → Permissions → Allow Microphone, then retry.'
            : 'Camera site permission is blocked in this browser. Enable it in browser site settings to use video.',
      };
    }

    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return {
        status: 'unsupported',
        errorMessage: kind === 'microphone' ? 'No microphone device was detected on this device.' : 'No camera device was detected.',
      };
    }

    // Transient busy/hardware errors (NotReadableError, AbortError) — do NOT falsely mark permanently denied
    return {
      status: 'prompt',
      errorMessage: rawMsg || `Could not open ${kind} right now. Tap Mic again to retry.`,
    };
  }
}

export function subscribeMediaPermissionChanges(
  kind: MediaPermissionKind,
  onChange: (status: MediaPermissionStatus) => void,
): () => void {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return () => undefined;
  }

  let active = true;
  let permStatus: PermissionStatus | null = null;

  const handler = () => {
    if (!active || !permStatus) return;
    const mapped: MediaPermissionStatus =
      permStatus.state === 'granted' ? 'granted' : permStatus.state === 'denied' ? 'denied' : 'prompt';
    saveCachedPermission(kind, mapped);
    onChange(mapped);
  };

  void navigator.permissions
    .query({ name: kind as PermissionName })
    .then((status) => {
      if (!active) return;
      permStatus = status;
      status.addEventListener?.('change', handler);
    })
    .catch(() => undefined);

  return () => {
    active = false;
    permStatus?.removeEventListener?.('change', handler);
  };
}

const ONBOARDING_STORAGE_KEY = 'pp_media_onboarding_v1';

export function hasCompletedMediaOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === 'done';
  } catch {
    return false;
  }
}

export function markMediaOnboardingDone(): void {
  try {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, 'done');
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Requests Microphone FIRST (independently) and then opportunistically Camera ONCE on first app login/entry.
 * Separating Microphone from Camera ensures a denied/missing/iframe-restricted camera NEVER blocks microphone access
 * when device microphone permission is already granted.
 */
export async function requestInitialAppMediaPermissions(): Promise<{
  micGranted: boolean;
  camGranted: boolean;
  denied: boolean;
  iframeBlocked?: boolean;
  errorMessage?: string;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    markMediaOnboardingDone();
    return {
      micGranted: false,
      camGranted: false,
      denied: false,
      errorMessage: 'Open Pardais Party in Chrome or Safari over HTTPS to enable microphone & camera.',
    };
  }

  const stopTracks = (stream: MediaStream) => {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore
      }
    });
  };

  // Step 1: Request Microphone independently FIRST — never let a camera refusal block live voice!
  let micGranted = false;
  let micError: any = null;
  try {
    const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    micGranted = audioStream.getAudioTracks().length > 0;
    stopTracks(audioStream);
    if (micGranted) {
      saveCachedPermission('microphone', 'granted');
    }
  } catch (err: any) {
    micError = err;
  }

  // Step 2: If Microphone succeeded, opportunistically request Camera (never fail onboarding if Camera is unavailable/denied)
  if (micGranted) {
    let camGranted = false;
    if (!isPolicyBlockingFeature('camera')) {
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        camGranted = videoStream.getVideoTracks().length > 0;
        stopTracks(videoStream);
        if (camGranted) {
          saveCachedPermission('camera', 'granted');
        }
      } catch {
        // Camera is optional for Party Rooms & Voice Calls — Mic is already granted!
      }
    }
    markMediaOnboardingDone();
    return { micGranted: true, camGranted, denied: false };
  }

  // Microphone itself failed — diagnose whether it's an embedded preview iframe restriction vs browser site permission
  const name = String(micError?.name || '');
  const rawMsg = String(micError?.message || '');
  const lowerMsg = rawMsg.toLowerCase();
  const isDenied =
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    lowerMsg.includes('permission denied') ||
    lowerMsg.includes('not allowed');
  const policyBlocks = isPolicyBlockingFeature('microphone');
  const embedded = isEmbeddedIframe();

  if (
    policyBlocks ||
    (embedded &&
      (isDenied ||
        lowerMsg.includes('permissions policy') ||
        lowerMsg.includes('feature policy') ||
        lowerMsg.includes('not allowed in this document')))
  ) {
    return {
      micGranted: false,
      camGranted: false,
      denied: false,
      iframeBlocked: true,
      errorMessage:
        'Even with device permission granted, this embedded preview frame blocks cross-origin microphone access. Tap "Open Full App in Browser" below to use live mic & camera directly.',
    };
  }

  if (isDenied) {
    saveCachedPermission('microphone', 'denied');
    return {
      micGranted: false,
      camGranted: false,
      denied: true,
      iframeBlocked: false,
      errorMessage:
        'Browser site permission for Microphone is still blocked. Tap the lock/tune icon in the address bar → Permissions → Allow Microphone, then tap Retry.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    markMediaOnboardingDone();
    return {
      micGranted: false,
      camGranted: false,
      denied: false,
      errorMessage: 'No microphone was detected on this device.',
    };
  }

  return {
    micGranted: false,
    camGranted: false,
    denied: false,
    errorMessage: rawMsg || 'Could not open microphone right now. Please tap Retry.',
  };
}


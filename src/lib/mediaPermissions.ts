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
      title: `Enable ${label} in Android Settings`,
      platformLabel: 'Android',
      steps: [
        'Tap the lock or tune icon in your browser address bar, or open Android Settings.',
        `Go to Site Settings → ${label} (or Apps → Browser → Permissions → ${label}).`,
        `Switch ${label} to Allow, then return and tap Retry.`,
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

    const docAny = typeof document !== 'undefined' ? (document as any) : null;
    const policy = docAny?.permissionsPolicy || docAny?.featurePolicy;
    const policyBlocks =
      policy && typeof policy.allowsFeature === 'function'
        ? policy.allowsFeature(kind) === false
        : false;

    if (
      policyBlocks ||
      (isEmbeddedIframe() &&
        (lowerMsg.includes('permissions policy') ||
          lowerMsg.includes('feature policy') ||
          lowerMsg.includes('not allowed in this document') ||
          name === 'SecurityError'))
    ) {
      return {
        status: 'denied',
        iframeBlocked: true,
        errorMessage:
          'Microphone permission is restricted in this embedded frame. Reload the preview after granting permission, or open the app URL directly in Chrome/Safari.',
      };
    }

    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      saveCachedPermission(kind, 'denied');
      return {
        status: 'denied',
        errorMessage:
          kind === 'microphone'
            ? 'Microphone permission was blocked. Tap Allow in your browser/device settings and retry.'
            : 'Camera permission was blocked. Enable it in browser/device settings to use video.',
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

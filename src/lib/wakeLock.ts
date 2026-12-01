import { useEffect } from 'react';

type WakeLockSentinelLike = {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
};

let activeSentinel: WakeLockSentinelLike | null = null;
let desiredCount = 0;
let listenersAttached = false;
let requesting = false;

async function acquireWakeLock(): Promise<void> {
  if (desiredCount <= 0) return;
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return;
  if (document.visibilityState !== 'visible') return;
  if (activeSentinel && !activeSentinel.released) return;
  if (requesting) return;

  const wakeLockApi = (navigator as Navigator & {
    wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
  }).wakeLock;

  if (!wakeLockApi || typeof wakeLockApi.request !== 'function') return;

  requesting = true;
  try {
    const sentinel = await wakeLockApi.request('screen');
    activeSentinel = sentinel;
    sentinel.addEventListener?.('release', () => {
      if (activeSentinel === sentinel) {
        activeSentinel = null;
      }
      if (desiredCount > 0 && document.visibilityState === 'visible') {
        window.setTimeout(() => {
          void acquireWakeLock();
        }, 400);
      }
    });
  } catch {
    // Browser may require a user gesture or deny in background; gesture/visibility listeners will retry.
  } finally {
    requesting = false;
  }
}

async function releaseWakeLock(): Promise<void> {
  if (!activeSentinel) return;
  const sentinel = activeSentinel;
  activeSentinel = null;
  try {
    if (!sentinel.released) {
      await sentinel.release();
    }
  } catch {
    // Ignore already-released sentinel errors.
  }
}

function handleVisibilityOrGesture(): void {
  if (desiredCount > 0 && document.visibilityState === 'visible') {
    void acquireWakeLock();
  }
}

function attachGlobalListeners(): void {
  if (listenersAttached || typeof document === 'undefined' || typeof window === 'undefined') return;
  listenersAttached = true;
  document.addEventListener('visibilitychange', handleVisibilityOrGesture);
  window.addEventListener('focus', handleVisibilityOrGesture);
  window.addEventListener('pointerdown', handleVisibilityOrGesture, { passive: true });
  window.addEventListener('touchstart', handleVisibilityOrGesture, { passive: true });
  window.addEventListener('keydown', handleVisibilityOrGesture, { passive: true });
}

export function retainScreenWakeLock(): () => void {
  attachGlobalListeners();
  desiredCount += 1;
  void acquireWakeLock();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    desiredCount = Math.max(0, desiredCount - 1);
    if (desiredCount === 0) {
      void releaseWakeLock();
    }
  };
}

/**
 * Keeps the mobile/desktop screen awake while mounted and `enabled` is true.
 * Automatically re-acquires after tab switch, lock-screen return, or first tap.
 */
export function useScreenWakeLock(enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const release = retainScreenWakeLock();
    return () => {
      release();
    };
  }, [enabled]);
}

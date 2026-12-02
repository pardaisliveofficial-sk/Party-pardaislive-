import { useEffect, useRef, useState } from 'react';

export type KeyboardViewportState = {
  /** Extra upward offset (px) needed for a `position: fixed; bottom: 0` bar to sit flush above the soft keyboard */
  keyboardOffset: number;
  /** Stable full viewport height (px) captured before the soft keyboard opens, so room/stage never shrinks or lifts */
  stableHeight: number;
  /** True when the soft keyboard is visibly open */
  isKeyboardOpen: boolean;
};

/**
 * Keeps full-screen live/party stages locked in place when a mobile soft keyboard opens,
 * while giving focused comment input bars the exact `bottom` offset needed to float
 * flush above the keyboard on both `overlays-content` (Android/Chrome) and iOS/WebView.
 */
export function useKeyboardOffset(active = true): KeyboardViewportState {
  const initialH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const stableHeightRef = useRef<number>(initialH);
  const lastWidthRef = useRef<number>(typeof window !== 'undefined' ? window.innerWidth : 390);

  const [state, setState] = useState<KeyboardViewportState>({
    keyboardOffset: 0,
    stableHeight: initialH,
    isKeyboardOpen: false,
  });

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;

    const measure = () => {
      const winW = window.innerWidth;
      const winH = window.innerHeight;
      const vv = window.visualViewport;
      const vvH = vv ? vv.height : winH;
      const vvTop = vv ? vv.offsetTop : 0;

      // Update baseline stable height on orientation change or when viewport grows (keyboard closed)
      if (Math.abs(winW - lastWidthRef.current) > 40) {
        lastWidthRef.current = winW;
        stableHeightRef.current = Math.max(winH, Math.round(vvH));
      } else if (winH > stableHeightRef.current) {
        stableHeightRef.current = winH;
      }

      // Case 1: visualViewport shrinks relative to window.innerHeight (overlays-content / iOS Safari)
      const vvDiff = Math.max(0, Math.round(winH - vvH - vvTop));
      // Case 2: layout viewport itself shrank (Android WebView adjustResize)
      const layoutShrink = Math.max(0, Math.round(stableHeightRef.current - winH));

      const isKeyboardOpen = vvDiff > 90 || layoutShrink > 120;
      // When layout viewport shrank (adjustResize), `position: fixed; bottom: 0` already sits above the keyboard,
      // so we only add `vvDiff` (which is 0 in adjustResize, or exact keyboard height in overlays-content/iOS).
      const keyboardOffset = vvDiff > 24 ? vvDiff : 0;

      // Prevent browser from scrolling the fixed full-screen stage when focusing bottom inputs
      if (isKeyboardOpen && window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }

      setState((prev) => {
        if (
          prev.keyboardOffset === keyboardOffset &&
          prev.stableHeight === stableHeightRef.current &&
          prev.isKeyboardOpen === isKeyboardOpen
        ) {
          return prev;
        }
        return {
          keyboardOffset,
          stableHeight: stableHeightRef.current,
          isKeyboardOpen,
        };
      });
    };

    measure();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', measure);
    vv?.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);

    return () => {
      vv?.removeEventListener('resize', measure);
      vv?.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, [active]);

  return state;
}

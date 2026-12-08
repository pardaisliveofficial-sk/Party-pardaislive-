import { useEffect, useRef, useState } from 'react';

export type KeyboardViewportState = {
  /** Exact upward offset (px) needed for a `position: fixed; bottom: 0` bar to sit flush above the soft keyboard */
  keyboardOffset: number;
  /** Stable full viewport height (px) captured before the soft keyboard opens, so room/stage never shrinks or lifts */
  stableHeight: number;
  /** True when the soft keyboard is visibly open */
  isKeyboardOpen: boolean;
  /** Visible viewport bottom (px from top of layout viewport) above the soft keyboard */
  visibleBottom: number;
};

declare global {
  interface Window {
    __PP_NATIVE_KB_HEIGHT__?: number;
  }
}

function getVirtualKeyboardHeight(): number {
  try {
    const vk = (navigator as unknown as { virtualKeyboard?: { boundingRect?: { height?: number } } }).virtualKeyboard;
    return Math.max(0, Math.round(Number(vk?.boundingRect?.height || 0)));
  } catch {
    return 0;
  }
}

/**
 * Keeps the screen & full-screen live/party/chat stages 100% locked in place when a mobile soft keyboard opens,
 * while accurately measuring the exact soft keyboard height across:
 *   1) Android Capacitor APK native WindowInsetsCompat.Type.ime() bridge
 *   2) Android Chrome / iOS Safari `visualViewport` (`interactive-widget=resizes-visual`)
 *   3) Chromium VirtualKeyboard API (`navigator.virtualKeyboard`)
 *   4) Fallback `adjustResize` detection
 */
export function useKeyboardOffset(active = true): KeyboardViewportState {
  const initialH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const stableHeightRef = useRef<number>(initialH);
  const lastWidthRef = useRef<number>(typeof window !== 'undefined' ? window.innerWidth : 390);
  const nativeKbRef = useRef<number>(
    typeof window !== 'undefined' ? Math.max(0, Math.round(Number(window.__PP_NATIVE_KB_HEIGHT__ || 0))) : 0,
  );

  const [state, setState] = useState<KeyboardViewportState>({
    keyboardOffset: nativeKbRef.current,
    stableHeight: initialH,
    isKeyboardOpen: nativeKbRef.current > 80,
    visibleBottom: Math.max(180, initialH - nativeKbRef.current),
  });

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;

    const measure = () => {
      const winW = window.innerWidth;
      const winH = window.innerHeight;
      const vv = window.visualViewport;
      const vvH = vv ? vv.height : winH;
      const vvTop = vv ? vv.offsetTop : 0;

      // Capture full unobstructed viewport height (updates on orientation change or keyboard close)
      if (Math.abs(winW - lastWidthRef.current) > 40) {
        lastWidthRef.current = winW;
        stableHeightRef.current = Math.max(winH, Math.round(vvH));
      } else if (winH > stableHeightRef.current) {
        stableHeightRef.current = winH;
      }

      const nativeKb = Math.max(0, Math.round(Number(window.__PP_NATIVE_KB_HEIGHT__ ?? nativeKbRef.current ?? 0)));
      const vkHeight = getVirtualKeyboardHeight();
      // Case 1: visualViewport shrank relative to layout viewport (resizes-visual / iOS Safari / Chrome Android)
      const vvDiff = Math.max(0, Math.round(winH - vvH - vvTop));
      // Case 2: layout viewport itself shrank (legacy WebView adjustResize)
      const layoutShrink = Math.max(0, Math.round(stableHeightRef.current - winH));

      // Effective upward offset for `position: fixed; bottom: 0` elements:
      // - If Android native IME or visualViewport or virtualKeyboard reports keyboard overlay height, use the max.
      // - If layoutShrink > 110 AND vvDiff < 24 AND nativeKb === 0, the OS already resized the layout viewport
      //   so `bottom: 0` is already flush above the keyboard (offset = 0, no double-lifting!).
      const overlayOffset = Math.max(nativeKb, vkHeight, vvDiff > 24 ? vvDiff : 0);
      const isLayoutResizedOnly = layoutShrink > 110 && overlayOffset === 0;
      const isKeyboardOpen = overlayOffset > 80 || isLayoutResizedOnly;
      const keyboardOffset = overlayOffset;
      const visibleBottom = Math.max(
        160,
        Math.round((vv ? vvTop + vvH : winH) - (nativeKb > vvDiff ? nativeKb - vvDiff : 0)),
      );

      // Sync global CSS variables so any floating composer or typing dock stays flush above the keypad
      const root = document.documentElement;
      root.style.setProperty('--pp-kb-offset', `${keyboardOffset}px`);
      root.style.setProperty('--pp-stable-h', `${stableHeightRef.current}px`);
      root.classList.toggle('pp-kb-open', isKeyboardOpen);

      // Prevent the browser from scrolling/lifting the root document when focusing bottom inputs
      if (isKeyboardOpen && window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }

      setState((prev) => {
        if (
          prev.keyboardOffset === keyboardOffset &&
          prev.stableHeight === stableHeightRef.current &&
          prev.isKeyboardOpen === isKeyboardOpen &&
          prev.visibleBottom === visibleBottom
        ) {
          return prev;
        }
        return {
          keyboardOffset,
          stableHeight: stableHeightRef.current,
          isKeyboardOpen,
          visibleBottom,
        };
      });
    };

    const onNativeKb = (ev: Event) => {
      const h = Math.max(0, Math.round(Number((ev as CustomEvent<{ height?: number }>).detail?.height || 0)));
      nativeKbRef.current = h;
      window.__PP_NATIVE_KB_HEIGHT__ = h;
      measure();
    };

    const onFocusChange = () => {
      // Re-measure right after focus/blur transitions finish animating the mobile keypad
      window.setTimeout(measure, 60);
      window.setTimeout(measure, 260);
      window.setTimeout(measure, 480);
    };

    measure();
    const vv = window.visualViewport;
    const vk = (navigator as unknown as { virtualKeyboard?: EventTarget }).virtualKeyboard;
    vv?.addEventListener('resize', measure);
    vv?.addEventListener('scroll', measure);
    vk?.addEventListener?.('geometrychange', measure);
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    window.addEventListener('pardais:keyboard-height', onNativeKb);
    document.addEventListener('focusin', onFocusChange);
    document.addEventListener('focusout', onFocusChange);

    return () => {
      vv?.removeEventListener('resize', measure);
      vv?.removeEventListener('scroll', measure);
      vk?.removeEventListener?.('geometrychange', measure);
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
      window.removeEventListener('pardais:keyboard-height', onNativeKb);
      document.removeEventListener('focusin', onFocusChange);
      document.removeEventListener('focusout', onFocusChange);
    };
  }, [active]);

  return state;
}

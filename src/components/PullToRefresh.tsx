import React, { useEffect, useRef, useState } from 'react';

export const PULL_REFRESH_EVENT = 'pardais:pull-refresh';

export function dispatchPullRefreshEvent(source: string = 'app') {
  try {
    window.dispatchEvent(new CustomEvent(PULL_REFRESH_EVENT, { detail: { source, at: Date.now() } }));
  } catch {
    // ignore
  }
}

interface PullToRefreshProps {
  /** Async handler to run when user pulls down and releases */
  onRefresh: () => Promise<void> | void;
  /** Optional scroll container ref; when omitted, monitors window/document scroll */
  targetRef?: React.RefObject<HTMLElement | null>;
  /** Disable gesture (e.g., during full-screen Live/Party broadcasts) */
  disabled?: boolean;
  /** Event source label included in pardais:pull-refresh event */
  source?: string;
  /** Threshold in px before release triggers refresh (default 68) */
  threshold?: number;
  /** Optional top offset in px for the floating indicator */
  topOffset?: number;
}

function findScrollableAncestorWithScroll(node: EventTarget | null, stopAt: HTMLElement | null): boolean {
  let el = node instanceof HTMLElement ? node : null;
  while (el && el !== stopAt && el !== document.body && el !== document.documentElement) {
    const style = window.getComputedStyle(el);
    const overflowY = style.overflowY;
    const isScrollable = (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay')
      && el.scrollHeight > el.clientHeight + 2;
    if (isScrollable && el.scrollTop > 2) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

export const PullToRefresh: React.FC<PullToRefreshProps> = ({
  onRefresh,
  targetRef,
  disabled = false,
  source = 'app',
  threshold = 68,
  topOffset = 14,
}) => {
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const refreshingRef = useRef(refreshing);
  refreshingRef.current = refreshing;

  const stateRef = useRef({
    active: false,
    lockedHorizontal: false,
    startX: 0,
    startY: 0,
    distance: 0,
  });

  useEffect(() => {
    const target: HTMLElement | Window = targetRef?.current ?? window;
    const stopEl = targetRef?.current ?? null;

    const getScrollTop = () => {
      if (stopEl) return stopEl.scrollTop;
      return window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    };

    const isInteractiveInput = (evTarget: EventTarget | null) => {
      if (!(evTarget instanceof HTMLElement)) return false;
      const tag = evTarget.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || evTarget.isContentEditable) {
        return true;
      }
      return Boolean(evTarget.closest('[data-no-pull-refresh="true"]'));
    };

    const onTouchStart = (e: Event) => {
      if (disabledRef.current || refreshingRef.current) return;
      const te = e as TouchEvent;
      if (!te.touches || te.touches.length !== 1) return;
      if (isInteractiveInput(te.target)) return;
      if (getScrollTop() > 2) return;
      if (findScrollableAncestorWithScroll(te.target, stopEl)) return;

      const touch = te.touches[0];
      stateRef.current = {
        active: true,
        lockedHorizontal: false,
        startX: touch.clientX,
        startY: touch.clientY,
        distance: 0,
      };
    };

    const onTouchMove = (e: Event) => {
      const s = stateRef.current;
      if (!s.active || disabledRef.current || refreshingRef.current) return;
      const te = e as TouchEvent;
      if (!te.touches || te.touches.length !== 1) return;

      const touch = te.touches[0];
      const dx = touch.clientX - s.startX;
      const dy = touch.clientY - s.startY;

      if (s.distance === 0) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
          s.lockedHorizontal = true;
          s.active = false;
          return;
        }
        if (dy <= 6) return;
        if (getScrollTop() > 2) {
          s.active = false;
          return;
        }
      }

      if (s.lockedHorizontal) return;
      if (dy <= 0) {
        s.distance = 0;
        setPullDistance(0);
        return;
      }

      // Smooth rubber-band damping capped at 96px
      const damped = Math.min(96, Math.round(Math.pow(dy, 0.82) * 1.45));
      s.distance = damped;
      setPullDistance(damped);
      if (damped > 8 && te.cancelable) {
        te.preventDefault();
      }
    };

    const finishTouch = async () => {
      const s = stateRef.current;
      if (!s.active) return;
      const pulled = s.distance;
      s.active = false;
      s.distance = 0;

      if (pulled >= threshold && !refreshingRef.current && !disabledRef.current) {
        setRefreshing(true);
        refreshingRef.current = true;
        setPullDistance(54);
        try {
          dispatchPullRefreshEvent(source);
          await Promise.resolve(onRefreshRef.current());
        } catch {
          // ignore refresh errors so indicator always resets cleanly
        } finally {
          window.setTimeout(() => {
            setRefreshing(false);
            refreshingRef.current = false;
            setPullDistance(0);
          }, 320);
        }
      } else {
        setPullDistance(0);
      }
    };

    target.addEventListener('touchstart', onTouchStart, { passive: true });
    target.addEventListener('touchmove', onTouchMove, { passive: false });
    target.addEventListener('touchend', finishTouch, { passive: true });
    target.addEventListener('touchcancel', finishTouch, { passive: true });

    return () => {
      target.removeEventListener('touchstart', onTouchStart);
      target.removeEventListener('touchmove', onTouchMove);
      target.removeEventListener('touchend', finishTouch);
      target.removeEventListener('touchcancel', finishTouch);
    };
  }, [targetRef, source, threshold]);

  if (disabled && !refreshing && pullDistance === 0) return null;

  const visible = refreshing || pullDistance > 4;
  const ready = pullDistance >= threshold;
  const progress = Math.min(1, pullDistance / threshold);
  const translateY = visible ? Math.min(pullDistance, 84) : -48;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed left-0 right-0 z-[9998] flex justify-center transition-opacity duration-150"
      style={{
        top: `${topOffset}px`,
        opacity: visible ? 1 : 0,
        transform: `translate3d(0, ${Math.max(0, translateY - 12)}px, 0)`,
        transition: pullDistance > 0 && !refreshing ? 'opacity 120ms ease' : 'transform 220ms cubic-bezier(0.22,1,0.36,1), opacity 180ms ease',
      }}
    >
      <div className="flex items-center gap-2 rounded-full border border-white/20 bg-slate-950/92 px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xl backdrop-blur-md">
        <span
          className={`inline-block h-4 w-4 rounded-full border-2 border-amber-400/35 border-t-amber-400 ${refreshing ? 'animate-spin' : ''}`}
          style={
            refreshing
              ? undefined
              : {
                  transform: `rotate(${Math.round(progress * 270)}deg)`,
                }
          }
        />
        <span>
          {refreshing
            ? 'Refreshing...'
            : ready
              ? 'Release to refresh'
              : 'Pull down to refresh'}
        </span>
      </div>
    </div>
  );
};

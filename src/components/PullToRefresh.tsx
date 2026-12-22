'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowPathIcon } from '@heroicons/react/24/outline';
import { useStandalone } from '@/hooks/useStandalone';
import { useAppRefresh } from '@/contexts/AppRefreshContext';
import { appScrollTop } from '@/utils/appScroll';
import './PullToRefresh.css';

/** How far (px, after resistance) the page must be pulled to trigger a refresh. */
const THRESHOLD = 70;
const MAX_PULL = 110;
/** Pull distance is scaled down so the indicator lags the finger, like native pull-to-refresh. */
const RESISTANCE = 0.5;

/** True if the touch started inside something that scrolls on its own and isn't at its top. */
function insideScrolledElement(target: EventTarget | null): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== document.body) {
    const style = getComputedStyle(el);
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight && el.scrollTop > 0) return true;
    el = el.parentElement;
  }
  return false;
}

/**
 * Pull-to-refresh for the installed app (PWA). Browsers' own pull-to-refresh
 * isn't available in standalone mode, so without this the only way to reload
 * was to close the app. Pulling down from the top of the page past the
 * threshold refreshes the page's data; sideways swipes and touches in
 * scrolled panels or open modals are left alone.
 */
export default function PullToRefresh() {
  const standalone = useStandalone();
  const { refresh } = useAppRefresh();
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const gesture = useRef<{ startX: number; startY: number; active: boolean; decided: boolean } | null>(null);
  const pullRef = useRef(0);

  useEffect(() => {
    if (!standalone) return;

    const setPullBoth = (value: number) => {
      pullRef.current = value;
      setPull(value);
    };

    const onStart = (e: TouchEvent) => {
      if (refreshing || e.touches.length !== 1) return;
      // A modal has locked page scrolling: don't refresh from inside it.
      if (document.body.style.overflow === 'hidden' || document.documentElement.style.overflow === 'hidden') return;
      if (appScrollTop() > 0 || insideScrolledElement(e.target)) return;
      const t = e.touches[0];
      gesture.current = { startX: t.clientX, startY: t.clientY, active: false, decided: false };
    };

    const onMove = (e: TouchEvent) => {
      const g = gesture.current;
      if (!g) return;
      const t = e.touches[0];
      const dx = t.clientX - g.startX;
      const dy = t.clientY - g.startY;
      if (!g.decided) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        g.decided = true;
        // Only a mostly-vertical downward pull from the top counts.
        g.active = dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.5 && appScrollTop() <= 0;
        if (!g.active) {
          gesture.current = null;
          return;
        }
      }
      if (appScrollTop() > 0) {
        gesture.current = null;
        setPullBoth(0);
        return;
      }
      setPullBoth(Math.min(MAX_PULL, Math.max(0, dy * RESISTANCE)));
    };

    const onEnd = () => {
      const g = gesture.current;
      gesture.current = null;
      if (!g?.active) return;
      if (pullRef.current >= THRESHOLD) {
        setRefreshing(true);
        setPullBoth(THRESHOLD);
        // Soft refresh: the page refetches without reloading the app (so no
        // login check); a full reload only happens when a new version is out.
        void refresh().finally(() => {
          setRefreshing(false);
          setPullBoth(0);
        });
      } else {
        setPullBoth(0);
      }
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, [standalone, refreshing, refresh]);

  if (!standalone || (pull === 0 && !refreshing)) return null;

  const progress = Math.min(1, pull / THRESHOLD);
  const ready = progress >= 1;

  return (
    <div
      className="ptr-indicator"
      style={{ transform: `translate(-50%, ${pull - 48}px)`, opacity: Math.max(0.2, progress) }}
      role="status"
      aria-live="polite"
    >
      <ArrowPathIcon
        className={`ptr-icon ${refreshing ? 'ptr-spinning' : ''}`}
        style={refreshing ? undefined : { transform: `rotate(${progress * 270}deg)` }}
      />
      <span className="ptr-sr">{refreshing ? 'Refreshing' : ready ? 'Release to refresh' : 'Pull to refresh'}</span>
    </div>
  );
}

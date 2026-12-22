'use client';

import { ReactNode, useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { APP_SCROLL_ID, appScrollRoot } from '@/utils/appScroll';

const POSITIONS_KEY = 'longform_scrollPositions';
const MAX_POSITIONS = 50;
/** Content often renders after navigation; keep trying to restore for this long. */
const RESTORE_FOR_MS = 1500;

function readPositions(): Record<string, number> {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(POSITIONS_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePosition(key: string, top: number) {
  try {
    const all = readPositions();
    delete all[key];
    all[key] = Math.round(top);
    const keys = Object.keys(all);
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_POSITIONS))) delete all[old];
    sessionStorage.setItem(POSITIONS_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable: Back starts at the top */
  }
}

/**
 * Wraps the header and page. In the installed app on phones it becomes the
 * scrolling frame (see utils/appScroll), so it also does what the browser
 * does for document scrolling: start new pages at the top and restore the
 * position when going back.
 */
export default function AppScroll({ children }: { children: ReactNode }) {
  // Keyed by path: reading the query here would need a Suspense boundary around every page.
  const key = usePathname() ?? '/';
  const keyRef = useRef(key);
  const poppedRef = useRef(false);

  // Back/forward navigations restore; everything else starts at the top.
  useEffect(() => {
    const onPop = () => (poppedRef.current = true);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Remember where each page was scrolled to.
  useEffect(() => {
    const root = document.getElementById(APP_SCROLL_ID);
    if (!root) return;
    let frame = 0;
    const onScroll = () => {
      if (!appScrollRoot()) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => savePosition(keyRef.current, root.scrollTop));
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener('scroll', onScroll);
    };
  }, []);

  useEffect(() => {
    keyRef.current = key;
    const root = appScrollRoot();
    const popped = poppedRef.current;
    poppedRef.current = false;
    if (!root) return;

    const target = popped ? (readPositions()[key] ?? 0) : 0;
    root.scrollTop = target;
    if (target === 0) return;

    // The page may still be loading: retry until it's tall enough, the user scrolls, or time runs out.
    const started = Date.now();
    let frame = 0;
    let userScrolled = false;
    const stop = () => (userScrolled = true);
    root.addEventListener('touchstart', stop, { passive: true, once: true });
    root.addEventListener('wheel', stop, { passive: true, once: true });
    const retry = () => {
      if (userScrolled || Date.now() - started > RESTORE_FOR_MS) return;
      if (Math.abs(root.scrollTop - target) > 2) root.scrollTop = target;
      if (Math.abs(root.scrollTop - target) > 2) frame = requestAnimationFrame(retry);
    };
    frame = requestAnimationFrame(retry);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener('touchstart', stop);
      root.removeEventListener('wheel', stop);
    };
  }, [key]);

  return (
    <div id={APP_SCROLL_ID} className="app-scroll">
      {children}
    </div>
  );
}

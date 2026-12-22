'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookOpenIcon, ChartBarIcon, HomeIcon, UserCircleIcon } from '@heroicons/react/24/outline';
import {
  BookOpenIcon as BookOpenSolidIcon,
  ChartBarIcon as ChartBarSolidIcon,
  HomeIcon as HomeSolidIcon,
  UserCircleIcon as UserCircleSolidIcon,
} from '@heroicons/react/24/solid';
import { useNostr } from '@/contexts/NostrContext';
import { useStandalone } from '@/hooks/useStandalone';
import './TabBar.css';

const NARROW_QUERY = '(max-width: 767px)';

/** Phone-width installed app, logged in, not in the editor (which has its own bottom controls). */
function useTabBarVisible(): boolean {
  const standalone = useStandalone();
  const { isAuthenticated } = useNostr();
  const pathname = usePathname() ?? '/';
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return standalone && narrow && isAuthenticated && !pathname.startsWith('/editor');
}

/**
 * iOS (notably 26+) can paint a `bottom: 0` fixed bar above the visible
 * screen bottom in an installed app during momentum or reverse scrolling.
 * Pin it to the visual viewport's bottom instead, and only when the two
 * disagree, so every other device keeps the plain CSS position.
 */
function useVisualViewportAnchor(ref: React.RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    const el = ref.current;
    if (!active || !vv || !el || !/iPhone|iPad|iPod/i.test(navigator.userAgent)) return;

    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const visibleBottom = vv.offsetTop + vv.height;
        const layoutBottom = document.documentElement.clientHeight;
        // In step, or deliberately different (keyboard open, pinch zoom): plain CSS.
        const keyboardOrZoom = vv.height < layoutBottom * 0.75 || Math.abs(vv.scale - 1) > 0.01;
        if (!Number.isFinite(visibleBottom) || Math.abs(visibleBottom - layoutBottom) < 1 || keyboardOrZoom) {
          el.style.top = '';
          el.style.bottom = '';
          return;
        }
        el.style.bottom = 'auto';
        el.style.top = `${Math.round(visibleBottom - el.offsetHeight)}px`;
      });
    };

    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    window.addEventListener('pageshow', sync);
    window.addEventListener('orientationchange', sync);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      window.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      window.removeEventListener('pageshow', sync);
      window.removeEventListener('orientationchange', sync);
      el.style.top = '';
      el.style.bottom = '';
    };
  }, [ref, active]);
}

function TabBarInner() {
  const visible = useTabBarVisible();
  const navRef = useRef<HTMLElement>(null);
  useVisualViewportAnchor(navRef, visible);
  const pathname = usePathname() ?? '/';
  const { currentUser } = useNostr();

  // Lets fixed elements elsewhere (floating buttons, toasts) sit above the bar.
  useEffect(() => {
    document.documentElement.classList.toggle('has-tabbar', visible);
    return () => document.documentElement.classList.remove('has-tabbar');
  }, [visible]);

  if (!visible) return null;

  const profilePath = currentUser
    ? `/profile/${encodeURIComponent(currentUser.nip05 || currentUser.npub)}`
    : null;
  const profileActive =
    !!currentUser &&
    pathname.startsWith('/profile/') &&
    [currentUser.nip05, currentUser.npub, currentUser.pubkey]
      .filter(Boolean)
      .some((id) => decodeURIComponent(pathname.slice('/profile/'.length)) === id);

  const tabs = [
    { href: '/', label: 'Home', active: pathname === '/', Icon: HomeIcon, ActiveIcon: HomeSolidIcon },
    {
      href: '/reader',
      label: 'Reads',
      // Articles opened from Reads count as Reads.
      active: pathname === '/reader' || pathname.startsWith('/reader/'),
      Icon: BookOpenIcon,
      ActiveIcon: BookOpenSolidIcon,
    },
    { href: '/dashboard', label: 'Dashboard', active: pathname === '/dashboard', Icon: ChartBarIcon, ActiveIcon: ChartBarSolidIcon },
    ...(profilePath
      ? [{ href: profilePath, label: 'Profile', active: profileActive, Icon: UserCircleIcon, ActiveIcon: UserCircleSolidIcon }]
      : []),
  ];

  const activeIndex = tabs.findIndex((t) => t.active);

  return (
    <nav ref={navRef} className="tabbar" aria-label="Main">
      {/* The fixed outer layer stays plain (iOS anchoring); the glass is this inner pill. */}
      <div className="tabbar-glass">
        <div className="tabbar-items" style={{ ['--tab-count' as string]: tabs.length }}>
          {activeIndex >= 0 && (
            <span
              className="tabbar-indicator"
              aria-hidden="true"
              style={{ transform: `translateX(${activeIndex * 100}%)` }}
            />
          )}
          {tabs.map(({ href, label, active, Icon, ActiveIcon }) => {
            const Glyph = active ? ActiveIcon : Icon;
            return (
              <Link
                key={label}
                href={href}
                className={`tabbar-item ${active ? 'tabbar-item-active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                <Glyph className="tabbar-icon" />
                <span className="tabbar-label">{label}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}

/**
 * Bottom tab bar for the installed app on phones: one tap between Home, Reads,
 * Dashboard and Profile instead of opening the menu.
 */
export default function TabBar() {
  return (
    <Suspense fallback={null}>
      <TabBarInner />
    </Suspense>
  );
}

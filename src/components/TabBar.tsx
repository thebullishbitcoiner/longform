'use client';

import { Suspense, useEffect, useState } from 'react';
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

function TabBarInner() {
  const visible = useTabBarVisible();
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
    <nav className="tabbar" aria-label="Main">
      {/* The fixed outer layer stays plain; the glass is this inner pill. */}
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

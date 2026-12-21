'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { BookmarkIcon, BookOpenIcon, HomeIcon, UserCircleIcon } from '@heroicons/react/24/outline';
import {
  BookmarkIcon as BookmarkSolidIcon,
  BookOpenIcon as BookOpenSolidIcon,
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
  const searchParams = useSearchParams();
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
  const onReader = pathname === '/reader';
  const savedActive = onReader && searchParams.get('filter') === 'saved';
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
      active: (onReader && !savedActive) || pathname.startsWith('/reader/'),
      Icon: BookOpenIcon,
      ActiveIcon: BookOpenSolidIcon,
    },
    { href: '/reader?filter=saved', label: 'Saved', active: savedActive, Icon: BookmarkIcon, ActiveIcon: BookmarkSolidIcon },
    ...(profilePath
      ? [{ href: profilePath, label: 'Profile', active: profileActive, Icon: UserCircleIcon, ActiveIcon: UserCircleSolidIcon }]
      : []),
  ];

  return (
    <nav className="tabbar" aria-label="Main">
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
    </nav>
  );
}

/**
 * Bottom tab bar for the installed app on phones: one tap between Home, Reads,
 * Saved and Profile instead of opening the menu.
 */
export default function TabBar() {
  return (
    <Suspense fallback={null}>
      <TabBarInner />
    </Suspense>
  );
}

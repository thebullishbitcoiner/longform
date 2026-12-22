'use client';

import { useState, useEffect } from 'react';
import { XMarkIcon, UserIcon, Bars3Icon, ChevronLeftIcon, PencilSquareIcon } from '@heroicons/react/24/outline';
import { newDraftPath } from '@/utils/drafts';
import { APP_VERSION } from '../config/version';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useNostr } from '@/contexts/NostrContext';
import Image from 'next/image';
import './Header.css';

/** Pages reached from the menu: no back button there. */
const TOP_LEVEL = new Set(['/', '/reader']);

/** Name shown in the header on pages below the top level (with a back button). */
function pageTitle(pathname: string): string {
  if (pathname.startsWith('/dashboard/article/')) return 'Article stats';
  if (pathname.startsWith('/dashboard')) return 'Dashboard';
  if (pathname.startsWith('/reader/')) return 'Reads';
  if (pathname.startsWith('/profile/')) return 'Profile';
  if (pathname.startsWith('/settings')) return 'Settings';
  if (pathname.startsWith('/support')) return 'Support';
  if (pathname.startsWith('/editor')) return 'Editor';
  return '';
}

/** Where "back" goes when there's no in-app page to return to (deep link, fresh launch). */
function parentPath(pathname: string): string {
  if (pathname.startsWith('/reader/') || pathname.startsWith('/profile/')) return '/reader';
  if (pathname.startsWith('/dashboard/')) return '/dashboard';
  return '/';
}

/**
 * In-app page history for this tab, kept in sessionStorage so it survives a
 * refresh. Lets the back button tell "came here from another Longform page"
 * (history.back) from "opened directly" (go to the parent page, since an
 * installed app has no browser back button). Arriving at the previous entry
 * counts as going back, which also covers the system back gesture.
 */
const NAV_STACK_KEY = 'longform_navStack';
const NAV_STACK_MAX = 50;

function readStack(): string[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(NAV_STACK_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

function recordNavigation(pathname: string): void {
  try {
    const stack = readStack();
    if (stack[stack.length - 1] === pathname) return;
    if (stack[stack.length - 2] === pathname) stack.pop();
    else stack.push(pathname);
    sessionStorage.setItem(NAV_STACK_KEY, JSON.stringify(stack.slice(-NAV_STACK_MAX)));
  } catch {
    /* storage unavailable: back falls back to the parent page */
  }
}

function canGoBackInApp(): boolean {
  return readStack().length > 1;
}

const Header: React.FC = () => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const { isAuthenticated, currentUser, logout } = useNostr();
  const router = useRouter();
  const pathname = usePathname() ?? '/';

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    recordNavigation(pathname);
  }, [pathname]);

  const showBack = mounted && !TOP_LEVEL.has(pathname);
  const title = pageTitle(pathname);

  const handleBack = () => {
    if (canGoBackInApp()) {
      router.back();
    } else {
      router.push(parentPath(pathname));
    }
  };

  const handleLinkClick = () => {
    setIsMenuOpen(false);
  };

  const handleLogout = () => {
    setIsMenuOpen(false);
    logout();
    router.replace('/');
  };

  // Get the user's profile identifier (NIP-05 or npub)
  const getUserProfileUrl = () => {
    if (!currentUser) return null;
    const identifier = currentUser.nip05 || currentUser.npub;
    return `/profile/${encodeURIComponent(identifier)}`;
  };

  return (
    <header className="header">
      <div className="header-container">
        <div className="header-start">
          {showBack && (
            <button type="button" className="header-back" onClick={handleBack} aria-label="Back">
              <ChevronLeftIcon className="header-back-icon" />
            </button>
          )}
          {/* Top-level pages carry the wordmark; pages below them name themselves. */}
          {showBack && title ? (
            <span className="header-page-title">{title}</span>
          ) : (
            <Link href="/" className="header-title">
              Longform._
            </Link>
          )}
        </div>
        {isAuthenticated && (
          <div className="header-actions">
          {!pathname.startsWith('/editor') && (
            <button
              type="button"
              className="header-write"
              aria-label="Write a new article"
              onClick={() => router.push(newDraftPath())}
            >
              <PencilSquareIcon className="header-write-icon" aria-hidden="true" />
              <span className="header-write-label">Write</span>
            </button>
          )}
          <button
            onClick={() => setIsMenuOpen(true)}
            className="menu-container"
          >
            {currentUser?.picture ? (
              <Image
                src={currentUser.picture}
                alt={currentUser.displayName || currentUser.name || 'Profile'}
                width={32}
                height={32}
                sizes="32px"
                className="profile-picture"
                unoptimized
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                  e.currentTarget.nextElementSibling?.classList.remove('hidden');
                }}
              />
            ) : (
              <div className="profile-picture-placeholder">
                <UserIcon className="placeholder-icon" />
              </div>
            )}
            <Bars3Icon className="menu-icon" />
          </button>
          </div>
        )}
      </div>

      {isMenuOpen && (
        <div className="menu-overlay">
          <button
            onClick={() => setIsMenuOpen(false)}
            className="close-button"
          >
            <XMarkIcon className="menu-icon" />
          </button>
          <div className="menu-items">
            <Link href="/" className="menu-link menu-link-tab" onClick={handleLinkClick}>
              Home
            </Link>
            {isAuthenticated && getUserProfileUrl() && (
              <Link href={getUserProfileUrl()!} className="menu-link menu-link-tab" onClick={handleLinkClick}>
                Profile
              </Link>
            )}
            <Link href="/reader" className="menu-link menu-link-tab" onClick={handleLinkClick}>
              Reader
            </Link>
            {isAuthenticated && (
              <Link href="/settings" className="menu-link" onClick={handleLinkClick}>
                Settings
              </Link>
            )}
            {isAuthenticated && (
              <Link href="/dashboard" className="menu-link menu-link-tab" onClick={handleLinkClick}>
                Dashboard
              </Link>
            )}
            <Link href="/support" className="menu-link" onClick={handleLinkClick}>
              Support
            </Link>
            {isAuthenticated && (
              <button onClick={handleLogout} className="menu-link">
                Logout
              </button>
            )}
            {mounted && <div className="menu-version">v{APP_VERSION}</div>}
          </div>
        </div>
      )}
    </header>
  );
};

export default Header; 
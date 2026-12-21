'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useNostr } from '@/contexts/NostrContext';
import { nostrDebug } from '@/nostr/debug';

interface AuthGuardProps {
  children: React.ReactNode;
  requireAuth?: boolean;
  requireConnection?: boolean;
}

export function AuthGuard({ children, requireAuth = true, requireConnection = false }: AuthGuardProps) {
  const { isAuthenticated, isConnected, isLoading, isAuthLoading } = useNostr();
  const router = useRouter();
  const pathname = usePathname();

  const needsLogin = requireAuth && !isAuthLoading && !isAuthenticated;

  useEffect(() => {
    if (!needsLogin) return;
    // Send the user to login, then back here afterwards.
    const returnTo = `${pathname}${window.location.search}`;
    nostrDebug('🔒 AuthGuard: not logged in, redirecting to login; return to', returnTo);
    router.replace(`/?next=${encodeURIComponent(returnTo)}`);
  }, [needsLogin, pathname, router]);

  // Wait for the saved session to be restored before deciding anything.
  if (isLoading || isAuthLoading) {
    return (
      <div className="loading-fullscreen">
        <div className="loading-content">
          <div className="loading-spinner"></div>
          <p className="loading-text">Checking authentication...</p>
        </div>
      </div>
    );
  }

  if (needsLogin) {
    return (
      <div className="loading-fullscreen">
        <div className="loading-content">
          <div className="loading-spinner"></div>
          <p className="loading-text">Redirecting to login...</p>
        </div>
      </div>
    );
  }

  // If connection is required and user is not connected, show a connection message
  if (requireConnection && isAuthenticated && !isConnected) {
    return (
      <div className="loading-fullscreen">
        <div className="loading-content">
          <div className="loading-spinner"></div>
          <p className="loading-text">Connecting to Nostr network...</p>
          <p className="loading-subtext">Please wait while we establish a connection.</p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import Longform from '@/components/Longform';
import WriteFab from '@/components/WriteFab';
import RemoteSignerLogin from '@/components/RemoteSignerLogin';
import { useNostr } from '@/contexts/NostrContext';
import { safeReturnPath, waitForNostrExtension } from '@/nostr/session';

/** Where to go after login, from `/?next=...` (set by AuthGuard). */
function returnPathFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  return safeReturnPath(new URLSearchParams(window.location.search).get('next'));
}

export default function Home() {
  const { isAuthenticated, isAuthLoading, login } = useNostr();
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [showRemoteSigner, setShowRemoteSigner] = useState(false);
  const router = useRouter();

  // Once logged in (by clicking Login or a restored session), go back to the
  // page that sent us here.
  useEffect(() => {
    if (!isAuthenticated) return;
    const next = returnPathFromUrl();
    if (next) router.replace(next);
  }, [isAuthenticated, router]);

  const handleLogin = async () => {
    if (isLoggingIn) return;
    setIsLoggingIn(true);
    try {
      if (!(await waitForNostrExtension(1500))) {
        // No extension (common on phones): offer a remote signer instead.
        toast('No Nostr extension found. You can log in with a signer app instead.');
        setShowRemoteSigner(true);
        return;
      }
      const success = await login();
      if (!success) {
        toast.error('Login was cancelled or failed. Please try again.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  if (isAuthLoading) {
    return (
      <div className="loading-fullscreen">
        <div className="loading-content">
          <div className="loading-spinner"></div>
          <p className="loading-text">Checking authentication...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <main className="container">
        <div className="welcome-section">
          <div className="welcome-content">
            <h1 className="welcome-title">A focused space for Nostr longform.</h1>
            <p className="welcome-description">
              Create, edit, and read longform content in a clean, distraction-free environment.
            </p>
            <button
              onClick={handleLogin}
              className="login-button"
              disabled={isLoggingIn}
              aria-busy={isLoggingIn}
            >
              {isLoggingIn ? 'Logging in...' : 'Login with extension'}
            </button>
            <button
              onClick={() => setShowRemoteSigner(true)}
              className="login-button login-button-secondary"
              disabled={isLoggingIn}
            >
              Login with remote signer
            </button>
            <p className="login-hint">
              Remote signers (Amber, nsec.app, bunker links) work on phones without an extension.
            </p>
            {showRemoteSigner && <RemoteSignerLogin onClose={() => setShowRemoteSigner(false)} />}
            <div className="beta-notice">
              <p>This app is currently in beta testing.</p>
              <p>If you have any issues, submit it on <a href="https://github.com/thebullishbitcoiner/longform/issues" target="_blank" rel="noopener noreferrer">GitHub</a> or @ me on <a href="https://njump.me/npub15ypxpg429uyjmp0zczuza902chuvvr4pn35wfzv8rx6cej4z8clq6jmpcx" target="_blank" rel="noopener noreferrer">Nostr</a>.</p>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="container">
      <Longform />
      <WriteFab />
    </main>
  );
}

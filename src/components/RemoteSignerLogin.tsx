'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import toast from 'react-hot-toast';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useNostr } from '@/contexts/NostrContext';
import {
  connectWithBunkerUri,
  startNostrConnect,
  type Nip46AppSigner,
  type NostrConnectPairing,
} from '@/nostr/nip46';
import styles from './RemoteSignerLogin.module.css';

type Tab = 'qr' | 'bunker';

function qrDataUrl(text: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createDataURL(6, 2);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : 'Something went wrong.';
}

export default function RemoteSignerLogin({ onClose }: { onClose: () => void }) {
  const { loginWithRemoteSigner } = useNostr();
  const [tab, setTab] = useState<Tab>('qr');
  const [pairing, setPairing] = useState<NostrConnectPairing | null>(null);
  const [bunkerUri, setBunkerUri] = useState('');
  const [status, setStatus] = useState<'idle' | 'waiting' | 'finishing' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const closedRef = useRef(false);
  /** Bunker secrets are usually single-use, so never send the same link twice at once. */
  const connectingRef = useRef(false);

  const finish = useCallback(
    async (signer: Nip46AppSigner) => {
      if (closedRef.current) {
        signer.stop();
        return;
      }
      setStatus('finishing');
      const ok = await loginWithRemoteSigner(signer);
      if (ok) {
        toast.success('Logged in with your remote signer');
        onClose();
      } else {
        setStatus('error');
        setError('Login failed after connecting. Please try again.');
      }
    },
    [loginWithRemoteSigner, onClose]
  );

  // QR / nostrconnect: start a pairing whenever that tab is shown (or retried).
  useEffect(() => {
    if (tab !== 'qr') return;
    setError(null);
    setAuthUrl(null);
    setStatus('waiting');
    const next = startNostrConnect({ onAuthUrl: setAuthUrl });
    setPairing(next);
    next.ready.then(finish).catch((e) => {
      if (closedRef.current || errorMessage(e) === 'cancelled') return;
      setStatus('error');
      setError(errorMessage(e));
    });
    return () => next.cancel();
  }, [tab, attempt, finish]);

  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
    };
  }, []);

  const qr = useMemo(() => (pairing ? qrDataUrl(pairing.uri) : null), [pairing]);

  const connectBunker = async () => {
    if (connectingRef.current) return;
    connectingRef.current = true;
    setError(null);
    setAuthUrl(null);
    setStatus('waiting');
    try {
      const signer = await connectWithBunkerUri(bunkerUri, { onAuthUrl: setAuthUrl });
      await finish(signer);
    } catch (e) {
      if (closedRef.current) return;
      setStatus('error');
      setError(errorMessage(e));
    } finally {
      connectingRef.current = false;
    }
  };

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setStatus('idle');
    setError(null);
    setAuthUrl(null);
    setTab(next);
  };

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div
        className={styles.modal}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="remote-signer-title"
      >
        <div className={styles.header}>
          <h2 id="remote-signer-title" className={styles.title}>Login with a remote signer</h2>
          <button className={styles.close} onClick={onClose} aria-label="Close">
            <XMarkIcon />
          </button>
        </div>

        <p className={styles.intro}>
          Keep your key in a signer app such as Amber or nsec.app. Longform sends it signing requests.
        </p>

        <div className={styles.tabs} role="tablist">
          <button
            role="tab"
            aria-selected={tab === 'qr'}
            className={`${styles.tab} ${tab === 'qr' ? styles.tabActive : ''}`}
            onClick={() => switchTab('qr')}
          >
            Scan or open in app
          </button>
          <button
            role="tab"
            aria-selected={tab === 'bunker'}
            className={`${styles.tab} ${tab === 'bunker' ? styles.tabActive : ''}`}
            onClick={() => switchTab('bunker')}
          >
            Paste bunker link
          </button>
        </div>

        {tab === 'qr' && (
          <div className={styles.panel}>
            {qr && pairing && status !== 'error' && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className={styles.qr} src={qr} alt="Nostr Connect QR code" />
                <div className={styles.actions}>
                  <a className={styles.primaryButton} href={pairing.uri}>
                    Open in signer app
                  </a>
                  <button
                    className={styles.secondaryButton}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(pairing.uri);
                        toast.success('Connection link copied');
                      } catch {
                        toast.error("Couldn't copy. Use \"Open in signer app\" instead.");
                      }
                    }}
                  >
                    Copy link
                  </button>
                </div>
              </>
            )}
            {status === 'error' && (
              <button className={styles.primaryButton} onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            )}
          </div>
        )}

        {tab === 'bunker' && (
          <div className={styles.panel}>
            <input
              className={styles.input}
              type="text"
              placeholder="bunker://…"
              value={bunkerUri}
              onChange={(e) => setBunkerUri(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void connectBunker();
              }}
              autoFocus
              spellCheck={false}
              autoComplete="off"
            />
            <button
              className={styles.primaryButton}
              onClick={() => void connectBunker()}
              disabled={!bunkerUri.trim() || status === 'waiting' || status === 'finishing'}
            >
              {status === 'waiting' ? 'Waiting for approval…' : 'Connect'}
            </button>
          </div>
        )}

        <div className={styles.status} role="status" aria-live="polite">
          {status === 'waiting' && tab === 'qr' && 'Waiting for your signer to approve…'}
          {status === 'waiting' && tab === 'bunker' && 'Approve the connection in your signer…'}
          {status === 'finishing' && 'Connected. Logging you in…'}
          {status === 'error' && error && <span className={styles.error}>{error}</span>}
        </div>

        {authUrl && (
          <p className={styles.authUrl}>
            Your signer needs you to approve this in a browser:{' '}
            <a href={authUrl} target="_blank" rel="noopener noreferrer">
              open approval page
            </a>
          </p>
        )}
      </div>
    </div>
  );
}

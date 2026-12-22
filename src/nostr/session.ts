import type { Nip46SessionData } from '@/nostr/nip46';

/**
 * Persisted login session. Like other Nostr web clients, Longform remembers
 * who is logged in (pubkey and login method, never the user's private key) so a page
 * refresh restores the session without asking the extension again, and a
 * logout stays logged out until the user logs in again.
 */

export const SESSION_STORAGE_KEY = 'longform_session';

export type SessionProfile = {
  name?: string;
  displayName?: string;
  picture?: string;
  nip05?: string;
};

export type StoredSession = {
  pubkey: string;
  method: 'nip07' | 'nip46';
  /**
   * Remote signer pairing (method 'nip46'). Includes the local client key
   * the signer app authorised: it can only send requests the signer
   * approves, and logging out discards it.
   */
  nip46?: Nip46SessionData;
  /** The user's NIP-65 relays, so a refresh can connect without looking them up first. */
  relays?: string[];
  profile?: SessionProfile;
  savedAt: number;
};

const HEX64 = /^[0-9a-f]{64}$/i;

export function loadSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!HEX64.test(parsed?.pubkey ?? '')) return null;
    if (parsed.method === 'nip07') return parsed;
    if (
      parsed.method === 'nip46' &&
      HEX64.test(parsed.nip46?.bunkerPubkey ?? '') &&
      HEX64.test(parsed.nip46?.localKey ?? '') &&
      Array.isArray(parsed.nip46?.relays) &&
      parsed.nip46.relays.length > 0
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSession(session: Omit<StoredSession, 'savedAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...session, savedAt: Date.now() }));
  } catch {
    /* storage full or blocked: the session just won't survive a refresh */
  }
}

export function clearSession(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Extensions inject `window.nostr` asynchronously, sometimes after the app has
 * started. Poll briefly instead of concluding there is no extension.
 */
export async function waitForNostrExtension(timeoutMs = 3000): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.nostr) return true;
  const started = Date.now();
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      if (window.nostr) {
        clearInterval(timer);
        resolve(true);
      } else if (Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, 100);
  });
}

/** Only allow same-site relative paths as post-login return targets. */
export function safeReturnPath(path: string | null | undefined): string | null {
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return null;
  return path;
}

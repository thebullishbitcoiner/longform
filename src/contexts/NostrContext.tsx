'use client';

import NDK, { getRelayListForUser } from '@nostr-dev-kit/ndk';
import { createContext, useContext, useEffect, useState, ReactNode, useRef, useCallback } from 'react';

import { Nip07Signer } from '@/utils/nip07Signer';
import type { AppSigner } from '@/nostr/signer';
import { installRelayAuth, setAuthRelays, warmUpRelayAuth } from '@/nostr/relayAuth';
import { restoreNip46Signer, type Nip46AppSigner } from '@/nostr/nip46';
import { DEFAULT_RELAYS } from '@/config/relays';
import { nostrDebug } from '@/nostr/debug';
import { hexToNpub } from '@/utils/nostr';
import {
  SESSION_STORAGE_KEY,
  clearSession,
  loadSession,
  saveSession,
  waitForNostrExtension,
  type SessionProfile,
  type StoredSession,
} from '@/nostr/session';

const CONNECT_TIMEOUT_MS = 10000;
const CONNECTION_POLL_MS = 30000;

const uniqueRelays = (relays: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const relay of relays) {
    const value = relay.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }

  return out;
};

const relaySignature = (relays: string[]): string => uniqueRelays(relays).sort().join('|');

const createNDKClient = (relays: string[]): NDK => {
  const client = new NDK({
    explicitRelayUrls: uniqueRelays(relays),
  });
  installRelayAuth(client);
  return client;
};

let ndkInstance = createNDKClient(DEFAULT_RELAYS);
let activeRelaySignature = relaySignature(DEFAULT_RELAYS);

let connectionPromise: Promise<void> | null = null;
let connectingSignature: string | null = null;

const initializeNDK = async (targetNDK: NDK, targetSignature: string): Promise<void> => {
  if (connectionPromise && connectingSignature === targetSignature) {
    nostrDebug('NDK: Reusing in-flight connection for relays:', targetSignature);
    return connectionPromise;
  }

  connectingSignature = targetSignature;
  connectionPromise = (async () => {
    nostrDebug('NDK: Starting initialization...');
    try {
      nostrDebug('NDK: Attempting to connect to relays...');
      
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error('Connection timeout')), CONNECT_TIMEOUT_MS);
      });

      // NDK's connect() only resolves once *every* relay is connected, so one
      // slow or dead relay held the whole app (and every refresh) for the full
      // timeout. One connected relay is enough to start; the rest keep
      // connecting in the background and join subscriptions as they come up.
      const firstRelayConnected = new Promise<void>((resolve) => {
        if (targetNDK.pool.connectedRelays().length > 0) {
          resolve();
          return;
        }
        const onConnect = () => {
          targetNDK.pool.off('relay:connect', onConnect);
          resolve();
        };
        targetNDK.pool.on('relay:connect', onConnect);
      });
      targetNDK.connect().catch((error) => console.warn('NDK: connect error', error));

      await Promise.race([firstRelayConnected, timeoutPromise]);
      
      nostrDebug('NDK: Connected to relays');

      const connectedRelays = targetNDK.pool.connectedRelays();
      nostrDebug('NDK: Connected relays:', connectedRelays.map(r => r.url).join(', '));
      
      if (connectedRelays.length === 0) {
        console.warn('NDK: No relays connected after initialization, but continuing...');
      } else {
        nostrDebug(`NDK: Successfully connected to ${connectedRelays.length} relays`);
      }
    } catch (error) {
      console.error('NDK: Failed to initialize:', error);
      if (error instanceof Error) {
        console.error('NDK: Error name:', error.name);
        console.error('NDK: Error message:', error.message);
        console.error('NDK: Error stack:', error.stack);
      }
    } finally {
      connectingSignature = null;
    }
  })();

  return connectionPromise;
};

const swapNDK = (relays: string[], signer?: AppSigner): { ndk: NDK; signature: string; changed: boolean } => {
  const mergedRelays = uniqueRelays(relays);
  const signature = relaySignature(mergedRelays);

  if (signature === activeRelaySignature) {
    if (signer) ndkInstance.signer = signer;
    return { ndk: ndkInstance, signature, changed: false };
  }

  const nextNDK = createNDKClient(mergedRelays);
  if (signer) nextNDK.signer = signer;

  ndkInstance = nextNDK;
  activeRelaySignature = signature;
  connectionPromise = null;
  connectingSignature = null;

  nostrDebug('NDK: Swapped instance with relays:', mergedRelays);
  return { ndk: nextNDK, signature, changed: true };
};

interface UserProfile {
  pubkey: string;
  npub: string;
  nip05?: string;
  name?: string;
  displayName?: string;
  picture?: string;
}

interface NostrContextType {
  ndk: NDK;
  /** True until the first relay connection attempt finishes. */
  isLoading: boolean;
  /** True while a saved session is being restored on page load. */
  isAuthLoading: boolean;
  isConnected: boolean;
  isAuthenticated: boolean;
  currentUser: UserProfile | null;
  /** Explicit login with a browser extension (NIP-07): asks the extension, then saves the session. */
  login: () => Promise<boolean>;
  /** Finish logging in with a remote signer (NIP-46) that has just been paired. */
  loginWithRemoteSigner: (signer: Nip46AppSigner) => Promise<boolean>;
  refreshRelaySet: () => Promise<void>;
  logout: () => void;
}

const NostrContext = createContext<NostrContextType>({
  ndk: ndkInstance,
  isLoading: true,
  isAuthLoading: true,
  isConnected: false,
  isAuthenticated: false,
  currentUser: null,
  login: async () => false,
  loginWithRemoteSigner: async () => false,
  refreshRelaySet: async () => {},
  logout: () => {}
});

export const useNostr = () => useContext(NostrContext);

interface NostrProviderProps {
  children: ReactNode;
}

const PROFILE_FETCH_TIMEOUT_MS = 8000;

function userFromSession(pubkey: string, profile?: SessionProfile): UserProfile {
  return {
    pubkey,
    npub: hexToNpub(pubkey) ?? pubkey,
    nip05: profile?.nip05,
    name: profile?.name,
    displayName: profile?.displayName,
    picture: profile?.picture,
  };
}

export function NostrProvider({ children }: NostrProviderProps) {
  const [ndk, setNdk] = useState(ndkInstance);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [isConnected, setIsConnected] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  
  const ndkRef = useRef(ndk);
  const currentUserRef = useRef(currentUser);
  const relaySignatureRef = useRef(activeRelaySignature);
  /** Bumped on every login/logout so stale async work can't resurrect an old session. */
  const sessionGenerationRef = useRef(0);
  const loginPromiseRef = useRef<Promise<boolean> | null>(null);

  useEffect(() => {
    ndkRef.current = ndk;
  }, [ndk]);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  /** Connect to the defaults plus the user's relays (and authenticate only to theirs). */
  const connectUserRelays = useCallback(async (userRelays: string[], signer?: AppSigner): Promise<NDK> => {
    // NIP-42: only the user's own relays get authenticated to.
    setAuthRelays(userRelays);
    const mergedRelays = uniqueRelays([...DEFAULT_RELAYS, ...userRelays]);
    const { ndk: mergedNDK, signature, changed } = swapNDK(mergedRelays, signer);
    ndkRef.current = mergedNDK;
    relaySignatureRef.current = signature;
    if (changed) {
      setNdk(mergedNDK);
      await initializeNDK(mergedNDK, signature);
    }
    return mergedNDK;
  }, []);

  /** The user's NIP-65 relays from the network, or null if the lookup failed. */
  const lookupUserRelays = useCallback(async (pubkey: string): Promise<string[] | null> => {
    try {
      // Bounded: an unresponsive relay must never be able to block login entirely.
      const timeout = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('NIP-65 relay list lookup timed out')), 5000);
      });
      const relayList = await Promise.race([getRelayListForUser(pubkey, ndkRef.current), timeout]);
      return relayList.bothRelayUrls;
    } catch (error) {
      console.warn('NDK: Failed to load NIP-65 relay list from network:', error);
      return null;
    }
  }, []);

  const applyRelayPreferences = useCallback(async (pubkey: string, signer?: AppSigner): Promise<NDK> => {
    const saved = loadSession();
    const savedRelays = saved?.pubkey === pubkey ? saved.relays : undefined;

    if (savedRelays && savedRelays.length > 0) {
      // Use the relay list saved with the session right away (no network
      // round trip on refresh), then check for changes in the background.
      const effective = await connectUserRelays(savedRelays, signer);
      void lookupUserRelays(pubkey).then((fresh) => {
        if (!fresh || fresh.length === 0) return;
        const stored = loadSession();
        if (stored?.pubkey === pubkey) saveSession({ ...stored, relays: fresh });
        if (relaySignature(fresh) !== relaySignature(savedRelays)) {
          void connectUserRelays(fresh, ndkRef.current.signer as AppSigner | undefined);
        }
      });
      return effective;
    }

    const fromNetwork = (await lookupUserRelays(pubkey)) ?? [];
    if (fromNetwork.length > 0) {
      const stored = loadSession();
      if (stored?.pubkey === pubkey) saveSession({ ...stored, relays: fromNetwork });
    }
    return connectUserRelays(fromNetwork, signer);
  }, [connectUserRelays, lookupUserRelays]);

  /** Refresh the profile in the background and keep the cached copy current. */
  const refreshProfile = useCallback(async (pubkey: string, generation: number) => {
    try {
      const profile = await Promise.race([
        ndkRef.current.getUser({ pubkey }).fetchProfile(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), PROFILE_FETCH_TIMEOUT_MS)),
      ]);
      if (!profile || generation !== sessionGenerationRef.current) return;
      const cached: SessionProfile = {
        name: profile.name,
        displayName: profile.displayName,
        picture: profile.image ?? profile.picture,
        nip05: profile.nip05,
      };
      setCurrentUser(userFromSession(pubkey, cached));
      const stored = loadSession();
      if (stored?.pubkey === pubkey) saveSession({ ...stored, profile: cached });
    } catch (error) {
      console.warn('Failed to refresh user profile:', error);
    }
  }, []);

  /**
   * Make `pubkey` the logged-in user: attach the extension signer, switch to
   * their relays, mark authenticated, then refresh the profile in the background.
   */
  const establishSession = useCallback(
    async (
      pubkey: string,
      profile: SessionProfile | undefined,
      generation: number,
      signer: AppSigner | undefined
    ): Promise<boolean> => {
      setCurrentUser(userFromSession(pubkey, profile));

      if (signer) ndkRef.current.signer = signer;

      const effectiveNDK = await applyRelayPreferences(pubkey, signer);
      if (generation !== sessionGenerationRef.current) return false;
      if (signer) effectiveNDK.signer = signer;

      setIsAuthenticated(true);
      // Log in to the user's paid/private relays now, so reads and the first
      // publishes there aren't refused as auth-required.
      if (signer) warmUpRelayAuth(effectiveNDK, pubkey);
      void refreshProfile(pubkey, generation);
      return true;
    },
    [applyRelayPreferences, refreshProfile]
  );

  const resetAuthState = useCallback(() => {
    setAuthRelays([]);
    const signer = ndkRef.current.signer as AppSigner | undefined;
    signer?.stop?.();
    setIsAuthenticated(false);
    setCurrentUser(null);
    ndkRef.current.signer = undefined;
  }, []);

  /** Rebuild the signer for a saved session (no prompts, no new pairing). */
  const signerFromSession = useCallback(async (session: StoredSession): Promise<AppSigner | undefined> => {
    if (session.method === 'nip46' && session.nip46) {
      return restoreNip46Signer(session.pubkey, session.nip46);
    }
    return window.nostr ? new Nip07Signer(ndkRef.current) : undefined;
  }, []);

  const logout = useCallback(() => {
    nostrDebug('🚪 Logging out user');
    sessionGenerationRef.current++;
    clearSession();
    resetAuthState();
    setIsAuthLoading(false);
  }, [resetAuthState]);

  const login = useCallback(async (): Promise<boolean> => {
    if (loginPromiseRef.current) return loginPromiseRef.current;

    const promise = (async () => {
      const generation = ++sessionGenerationRef.current;
      try {
        if (!(await waitForNostrExtension(1500))) return false;
        // Prompts the extension for permission on first use.
        const pubkey = await window.nostr!.getPublicKey();
        if (!pubkey || generation !== sessionGenerationRef.current) return false;

        saveSession({ pubkey, method: 'nip07' });
        return await establishSession(pubkey, undefined, generation, new Nip07Signer(ndkRef.current));
      } catch (error) {
        console.error('Login failed:', error);
        if (generation === sessionGenerationRef.current) {
          clearSession();
          resetAuthState();
        }
        return false;
      } finally {
        loginPromiseRef.current = null;
        // A login supersedes any restore that was still running.
        setIsAuthLoading(false);
      }
    })();

    loginPromiseRef.current = promise;
    return promise;
  }, [establishSession, resetAuthState]);

  const loginWithRemoteSigner = useCallback(
    async (signer: Nip46AppSigner): Promise<boolean> => {
      const generation = ++sessionGenerationRef.current;
      try {
        // Replace any previous session's signer (e.g. an extension login).
        (ndkRef.current.signer as AppSigner | undefined)?.stop?.();
        saveSession({ pubkey: signer.pubkey, method: 'nip46', nip46: signer.sessionData() });
        return await establishSession(signer.pubkey, undefined, generation, signer);
      } catch (error) {
        console.error('Remote signer login failed:', error);
        if (generation === sessionGenerationRef.current) {
          clearSession();
          resetAuthState();
        }
        return false;
      } finally {
        setIsAuthLoading(false);
      }
    },
    [establishSession, resetAuthState]
  );

  /**
   * Restore a saved session on page load without prompting. Visitors who never
   * logged in (or logged out) are left alone: no surprise extension prompt.
   */
  const restoreSession = useCallback(async () => {
    const session = loadSession();
    if (!session) {
      setIsAuthLoading(false);
      return;
    }

    const generation = ++sessionGenerationRef.current;
    // Show who's logged in right away from the cached profile.
    setCurrentUser(userFromSession(session.pubkey, session.profile));

    try {
      if (session.method === 'nip46') {
        // Remote signer: reconnect with the saved pairing; no extension involved.
        const signer = await signerFromSession(session);
        if (generation !== sessionGenerationRef.current) {
          signer?.stop?.();
          return;
        }
        await establishSession(session.pubkey, session.profile, generation, signer);
        return;
      }

      const hasExtension = await waitForNostrExtension(3000);
      if (generation !== sessionGenerationRef.current) return;

      let pubkey = session.pubkey;
      let profile = session.profile;
      if (hasExtension) {
        // Extensions return the key without a prompt once the site is approved.
        const extensionPubkey = await window.nostr!.getPublicKey().catch(() => null);
        if (generation !== sessionGenerationRef.current) return;
        if (extensionPubkey && extensionPubkey !== session.pubkey) {
          // The extension switched accounts since last visit: follow it.
          pubkey = extensionPubkey;
          profile = undefined;
          saveSession({ pubkey, method: 'nip07' });
        }
      } else {
        console.warn('Nostr extension not detected; restored session without a signer.');
      }

      await establishSession(pubkey, profile, generation, hasExtension ? new Nip07Signer(ndkRef.current) : undefined);
    } catch (error) {
      console.error('Failed to restore session:', error);
    } finally {
      if (generation === sessionGenerationRef.current) setIsAuthLoading(false);
    }
  }, [establishSession, signerFromSession]);

  /** Re-reads the current user's NIP-65 relay list and reconnects — used after publishing a new list. */
  const refreshRelaySet = useCallback(async (): Promise<void> => {
    const pubkey = currentUserRef.current?.pubkey;
    if (!pubkey || !ndkRef.current.signer) return;
    const effectiveNDK = await applyRelayPreferences(pubkey, ndkRef.current.signer as AppSigner);
    effectiveNDK.signer = ndkRef.current.signer;
  }, [applyRelayPreferences]);

  useEffect(() => {
    const checkConnection = async () => {
      try {
        nostrDebug('NDK Provider: Checking connection...');
        await initializeNDK(ndkRef.current, relaySignatureRef.current);
        const connectedRelays = ndkRef.current.pool.connectedRelays();
        nostrDebug('NDK Provider: Connected relays:', connectedRelays.map(r => r.url).join(', '));
        const hasConnectedRelays = connectedRelays.length > 0;
        nostrDebug('NDK Provider: Setting isConnected to:', hasConnectedRelays);
        setIsConnected(hasConnectedRelays);
      } catch (error) {
        console.error('NDK Provider: Error checking connection:', error);
        setIsConnected(false);
      } finally {
        setIsLoading(false);
      }
    };

    checkConnection();
    void restoreSession();

    const interval = setInterval(checkConnection, CONNECTION_POLL_MS);

    return () => {
      clearInterval(interval);
    };
  }, [restoreSession]);

  // Keep tabs in sync: logging in or out in one tab applies to the others.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SESSION_STORAGE_KEY) return;
      const session = loadSession();
      const current = currentUserRef.current?.pubkey;
      if (!session && current) {
        sessionGenerationRef.current++;
        resetAuthState();
      } else if (session && session.pubkey !== current) {
        const generation = ++sessionGenerationRef.current;
        (ndkRef.current.signer as AppSigner | undefined)?.stop?.();
        void signerFromSession(session).then((signer) => {
          if (generation !== sessionGenerationRef.current) {
            signer?.stop?.();
            return;
          }
          void establishSession(session.pubkey, session.profile, generation, signer);
        });
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [establishSession, resetAuthState, signerFromSession]);

  return (
    <NostrContext.Provider value={{ ndk, isLoading, isAuthLoading, isConnected, isAuthenticated, currentUser, login, loginWithRemoteSigner, refreshRelaySet, logout }}>
      {children}
    </NostrContext.Provider>
  );
}

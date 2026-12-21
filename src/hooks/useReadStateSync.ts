'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type NDK from '@nostr-dev-kit/ndk';
import type { NDKEvent } from '@nostr-dev-kit/ndk';
import toast from 'react-hot-toast';
import { isAppSigner, type AppSigner } from '@/nostr/signer';
import { safeSetItem } from '@/utils/storage';
import {
  decryptReadStateFromEvent,
  loadRemoteReadState,
  publishReadState,
  READ_STATE_D_TAG,
  type RemoteReadState,
} from '@/nostr/readState';
import { KIND_APP_SPECIFIC_DATA } from '@/nostr/kinds';

const READ_SYNC_DEBOUNCE_MS = 2000;
const READ_SYNC_RETRY_MS = 30000;
/** Legacy key: removed at runtime so old unkeyed local read lists are not reused */
const LEGACY_READ_POSTS_KEY = 'longform_readPosts';
const LOCAL_KEY_PREFIX = 'longform_readSync_';

/**
 * Read state is a three-way merge:
 * - `remote`: the newest read-state event we know of (from relays)
 * - `adds` / `removes`: this device's changes not yet published
 * What the user sees is (remote ∪ adds) \ removes. Publishing re-reads the
 * remote first and applies only our pending changes on top, so one device
 * never overwrites what another device marked, and "unread" propagates too.
 * Pending changes are persisted locally, so a tab closed before the publish
 * (common on mobile) still syncs on the next visit.
 */
type PersistedReadSync = {
  remote: string[] | null;
  remoteCreatedAt: number;
  adds: string[];
  removes: string[];
};

function loadPersisted(pubkey: string): PersistedReadSync | null {
  try {
    const raw = localStorage.getItem(LOCAL_KEY_PREFIX + pubkey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedReadSync;
    if (!Array.isArray(parsed.adds) || !Array.isArray(parsed.removes)) return null;
    return parsed;
  } catch {
    return null;
  }
}


export function useReadStateSync({
  ndk,
  isAuthenticated,
  isConnected,
  pubkey,
}: {
  ndk: NDK;
  isAuthenticated: boolean;
  isConnected: boolean;
  pubkey: string | undefined;
}) {
  const [readPosts, setReadPosts] = useState<Set<string>>(() => new Set());

  const remoteRef = useRef<RemoteReadState | null>(null);
  const addsRef = useRef<Set<string>>(new Set());
  const removesRef = useRef<Set<string>>(new Set());
  const pubkeyRef = useRef<string | undefined>(undefined);
  const ndkRef = useRef(ndk);
  const publishTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const publishingRef = useRef(false);
  const rerunRef = useRef(false);
  const nip44WarnedRef = useRef(false);

  ndkRef.current = ndk;

  const recompute = useCallback(() => {
    const next = new Set(remoteRef.current?.ids ?? []);
    for (const id of addsRef.current) next.add(id);
    for (const id of removesRef.current) next.delete(id);
    setReadPosts(next);

    const pk = pubkeyRef.current;
    if (pk && typeof window !== 'undefined') {
      const data: PersistedReadSync = {
        remote: remoteRef.current ? [...remoteRef.current.ids] : null,
        remoteCreatedAt: remoteRef.current?.createdAt ?? 0,
        adds: [...addsRef.current],
        removes: [...removesRef.current],
      };
      safeSetItem(LOCAL_KEY_PREFIX + pk, JSON.stringify(data));
    }
  }, []);

  /** Adopt a remote state if it is newer than the one we hold. */
  const applyRemote = useCallback((state: RemoteReadState) => {
    if (remoteRef.current && state.createdAt <= remoteRef.current.createdAt) return false;
    remoteRef.current = state;
    // Drop pending changes the remote already reflects.
    for (const id of [...addsRef.current]) if (state.ids.has(id)) addsRef.current.delete(id);
    for (const id of [...removesRef.current]) if (!state.ids.has(id)) removesRef.current.delete(id);
    return true;
  }, []);

  /** The logged-in signer, if it can do NIP-44 (extension or remote signer). */
  const getSigner = useCallback((): AppSigner | null => {
    const signer = ndkRef.current.signer;
    return isAppSigner(signer) && signer.supportsNip44() ? signer : null;
  }, []);

  const clearPublishTimer = useCallback(() => {
    if (publishTimerRef.current) {
      clearTimeout(publishTimerRef.current);
      publishTimerRef.current = null;
    }
  }, []);

  // Declared via ref so publish/schedule can reference each other.
  const flushRef = useRef<() => Promise<void>>(async () => {});

  const schedulePublish = useCallback((delay: number = READ_SYNC_DEBOUNCE_MS) => {
    clearPublishTimer();
    publishTimerRef.current = setTimeout(() => {
      publishTimerRef.current = null;
      void flushRef.current();
    }, delay);
  }, [clearPublishTimer]);

  flushRef.current = async () => {
    const pk = pubkeyRef.current;
    const signer = getSigner();
    if (!pk || !signer) return;
    if (addsRef.current.size === 0 && removesRef.current.size === 0) return;
    if (publishingRef.current) {
      rerunRef.current = true;
      return;
    }
    publishingRef.current = true;
    const ndkAtStart = ndkRef.current;

    try {
      // Re-read the newest remote state so we merge onto it, not overwrite it.
      const loaded = await loadRemoteReadState(ndkAtStart, signer, pk);
      if (pubkeyRef.current !== pk) return;
      if (loaded.status === 'ok') {
        if (loaded.state) applyRemote(loaded.state);
        else if (!remoteRef.current) remoteRef.current = { ids: new Set(), createdAt: 0 };
      } else if (!remoteRef.current) {
        // Never seen the remote state and can't reach it now: publishing could
        // wipe reads from other devices. Keep changes pending and retry.
        schedulePublish(READ_SYNC_RETRY_MS);
        return;
      }

      const remote = remoteRef.current!;
      const adds = new Set(addsRef.current);
      const removes = new Set(removesRef.current);
      if (adds.size === 0 && removes.size === 0) {
        recompute();
        return;
      }

      const next = new Set(remote.ids);
      for (const id of adds) next.add(id);
      for (const id of removes) next.delete(id);
      const createdAt = Math.max(Math.floor(Date.now() / 1000), remote.createdAt + 1);

      await publishReadState(ndkAtStart, signer, next, createdAt);
      if (pubkeyRef.current !== pk) return;

      remoteRef.current = { ids: next, createdAt };
      // Only clear what we published; anything toggled meanwhile stays pending.
      for (const id of adds) if (!removesRef.current.has(id)) addsRef.current.delete(id);
      for (const id of removes) if (!addsRef.current.has(id)) removesRef.current.delete(id);
      recompute();
    } catch (e) {
      console.error('[readState] publish failed', e);
      toast.error('Could not sync read state to relays. Will retry.');
      schedulePublish(READ_SYNC_RETRY_MS);
    } finally {
      publishingRef.current = false;
      if (rerunRef.current) {
        rerunRef.current = false;
        schedulePublish();
      }
    }
  };

  // Switch accounts / log out: load this user's local snapshot and pending changes.
  useEffect(() => {
    clearPublishTimer();
    const pk = isAuthenticated ? pubkey : undefined;
    pubkeyRef.current = pk;
    remoteRef.current = null;
    addsRef.current = new Set();
    removesRef.current = new Set();

    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(LEGACY_READ_POSTS_KEY);
      } catch {
        /* ignore */
      }
    }

    if (!pk) {
      setReadPosts(new Set());
      return;
    }

    const persisted = loadPersisted(pk);
    if (persisted) {
      if (persisted.remote) {
        remoteRef.current = { ids: new Set(persisted.remote), createdAt: persisted.remoteCreatedAt };
      }
      addsRef.current = new Set(persisted.adds);
      removesRef.current = new Set(persisted.removes);
    }
    recompute();
  }, [isAuthenticated, pubkey, clearPublishTimer, recompute]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const signer = ndk.signer;
    if (!isAppSigner(signer) || signer.supportsNip44()) return;
    if (nip44WarnedRef.current) return;
    nip44WarnedRef.current = true;
    toast.error(
      'Your Nostr extension does not support NIP-44. Read/unread state will not sync across devices.'
    );
  }, [isAuthenticated, ndk]);

  // Load the remote state, then follow live updates from other devices.
  useEffect(() => {
    if (!isAuthenticated || !isConnected || !pubkey) return;
    const signer = getSigner();
    if (!signer) return;

    let cancelled = false;

    void (async () => {
      const loaded = await loadRemoteReadState(ndk, signer, pubkey);
      if (cancelled || pubkeyRef.current !== pubkey) return;
      if (loaded.status === 'ok') {
        if (loaded.state) applyRemote(loaded.state);
        else if (!remoteRef.current) remoteRef.current = { ids: new Set(), createdAt: 0 };
        recompute();
      } else if (!remoteRef.current) {
        console.warn('[readState] initial fetch unavailable; will retry before publishing');
      }
      // Publish anything left pending from a previous visit.
      if (addsRef.current.size > 0 || removesRef.current.size > 0) schedulePublish(0);
    })();

    const sub = ndk.subscribe(
      {
        kinds: [KIND_APP_SPECIFIC_DATA],
        authors: [pubkey],
        '#d': [READ_STATE_D_TAG],
      },
      { closeOnEose: false }
    );

    sub.on('event', (event: NDKEvent) => {
      void (async () => {
        if (cancelled) return;
        if (remoteRef.current && event.created_at <= remoteRef.current.createdAt) return;
        const ids = await decryptReadStateFromEvent(signer, event, pubkey);
        if (cancelled || !ids || pubkeyRef.current !== pubkey) return;
        if (applyRemote({ ids, createdAt: event.created_at })) recompute();
      })();
    });

    return () => {
      cancelled = true;
      sub.stop();
    };
  }, [ndk, isAuthenticated, isConnected, pubkey, getSigner, applyRemote, recompute, schedulePublish]);

  // Flush right away when the page is hidden or closed instead of waiting out the debounce.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const flushNow = () => {
      if (!publishTimerRef.current) return;
      clearPublishTimer();
      void flushRef.current();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushNow);
    };
  }, [clearPublishTimer]);

  useEffect(() => clearPublishTimer, [clearPublishTimer]);

  const markPostAsRead = useCallback((id: string) => {
    if (!pubkeyRef.current) return;
    removesRef.current.delete(id);
    if (!remoteRef.current?.ids.has(id)) addsRef.current.add(id);
    recompute();
    schedulePublish();
  }, [recompute, schedulePublish]);

  const markPostAsUnread = useCallback((id: string) => {
    if (!pubkeyRef.current) return;
    addsRef.current.delete(id);
    if (!remoteRef.current || remoteRef.current.ids.has(id)) removesRef.current.add(id);
    recompute();
    schedulePublish();
  }, [recompute, schedulePublish]);

  return { readPosts, markPostAsRead, markPostAsUnread };
}

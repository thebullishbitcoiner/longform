'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type NDK from '@nostr-dev-kit/ndk';
import type { NDKEvent } from '@nostr-dev-kit/ndk';
import toast from 'react-hot-toast';
import {
  applyBookmarkChange,
  articleBookmarkCoordinate,
  bookmarkStateFromEvent,
  bookmarkedItems,
  loadBookmarkList,
  publishBookmarkList,
  type BookmarkListState,
} from '@/nostr/bookmarks';
import { KIND_BOOKMARK_LIST } from '@/nostr/kinds';
import { Nip07Signer } from '@/utils/nip07Signer';

type BookmarkablePost = { id: string; pubkey: string; dTag?: string };

/**
 * The user's NIP-51 bookmark list, used for "read later". New bookmarks are
 * private (NIP-44 encrypted); public bookmarks from other apps are shown and
 * kept. Toggles show up immediately and are written one at a time, each onto
 * the newest list from relays. A toggle that can't be saved is rolled back.
 */
export function useBookmarks({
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
  const [list, setList] = useState<BookmarkListState | null>(null);
  /** Optimistic overrides by post id while a write is in flight: true = bookmarked. */
  const [overrides, setOverrides] = useState<Map<string, { post: BookmarkablePost; on: boolean }>>(new Map());

  const listRef = useRef<BookmarkListState | null>(null);
  const loadedRef = useRef(false);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const pubkeyRef = useRef<string | undefined>(undefined);
  const ndkRef = useRef(ndk);
  ndkRef.current = ndk;

  const getSigner = useCallback((): Nip07Signer | null => {
    const signer = ndkRef.current.signer;
    return signer instanceof Nip07Signer ? signer : null;
  }, []);

  const adopt = useCallback((state: BookmarkListState | null) => {
    const current = listRef.current;
    if (state && current) {
      const older = state.createdAt < current.createdAt;
      const sameButNoBetter =
        state.createdAt === current.createdAt && !(current.privateTags === null && state.privateTags !== null);
      if (older || sameButNoBetter) return;
    }
    listRef.current = state;
    setList(state);
  }, []);

  // Reset on account change / logout.
  useEffect(() => {
    pubkeyRef.current = isAuthenticated ? pubkey : undefined;
    listRef.current = null;
    loadedRef.current = false;
    setList(null);
    setOverrides(new Map());
  }, [isAuthenticated, pubkey]);

  // Load the list, then follow updates from other devices and clients.
  useEffect(() => {
    if (!isAuthenticated || !isConnected || !pubkey) return;
    let cancelled = false;

    const signer = getSigner();

    void (async () => {
      const loaded = await loadBookmarkList(ndk, signer, pubkey);
      if (cancelled || pubkeyRef.current !== pubkey) return;
      if (loaded.status === 'ok') {
        loadedRef.current = true;
        if (loaded.state) adopt(loaded.state);
      }
    })();

    const sub = ndk.subscribe(
      { kinds: [KIND_BOOKMARK_LIST], authors: [pubkey] },
      { closeOnEose: false },
      {
        onEvent: (event: NDKEvent) => {
          if (cancelled || event.pubkey !== pubkey) return;
          if (listRef.current && event.created_at <= listRef.current.createdAt) return;
          void bookmarkStateFromEvent(signer, event).then((state) => {
            if (cancelled || pubkeyRef.current !== pubkey) return;
            loadedRef.current = true;
            adopt(state);
          });
        },
      }
    );

    return () => {
      cancelled = true;
      sub.stop();
    };
  }, [ndk, isAuthenticated, isConnected, pubkey, adopt, getSigner]);

  const saved = useMemo(() => bookmarkedItems(list), [list]);

  const isBookmarked = useCallback(
    (post: BookmarkablePost) => {
      const override = overrides.get(post.id);
      if (override) return override.on;
      const coordinate = articleBookmarkCoordinate(post);
      return (coordinate !== null && saved.coordinates.has(coordinate)) || saved.eventIds.has(post.id);
    },
    [overrides, saved]
  );

  const setBookmarked = useCallback(
    (post: BookmarkablePost, on: boolean) => {
      const pk = pubkeyRef.current;
      if (!pk) {
        toast.error('Please log in to save articles for later.');
        return;
      }
      if (typeof window === 'undefined' || !window.nostr?.nip44) {
        toast.error('Saving articles privately needs a Nostr extension with NIP-44 support.');
        return;
      }

      setOverrides((prev) => new Map(prev).set(post.id, { post, on }));

      const clearOverride = () =>
        setOverrides((prev) => {
          const next = new Map(prev);
          next.delete(post.id);
          return next;
        });

      // Serialize writes so two quick toggles can't overwrite each other.
      queueRef.current = queueRef.current.then(async () => {
        const writeNdk = ndkRef.current;
        const signer = getSigner();
        try {
          if (!signer) throw new Error('no NIP-07 signer');
          const loaded = await loadBookmarkList(writeNdk, signer, pk);
          if (pubkeyRef.current !== pk) return;
          if (loaded.status === 'ok') {
            loadedRef.current = true;
            if (loaded.state) adopt(loaded.state);
          } else if (!loadedRef.current) {
            // Never seen the list and can't reach it: writing now could wipe
            // bookmarks saved in other apps.
            throw new Error('bookmark list unavailable');
          }

          const base = listRef.current;
          if (base && base.privateTags === null) {
            toast.error(
              "Couldn't decrypt your existing private bookmarks, so nothing was changed to avoid losing them."
            );
            return;
          }
          const next = applyBookmarkChange(base, post, on);
          const published = await publishBookmarkList(writeNdk, signer, next);
          if (pubkeyRef.current !== pk) return;
          adopt(published);
          toast.success(on ? 'Saved for later' : 'Removed from saved');
        } catch (error) {
          console.error('[bookmarks] update failed', error);
          toast.error(on ? "Couldn't save this article. Please try again." : "Couldn't remove this article. Please try again.");
        } finally {
          clearOverride();
        }
      });
    },
    [adopt, getSigner]
  );

  const toggleBookmark = useCallback(
    (post: BookmarkablePost) => setBookmarked(post, !isBookmarked(post)),
    [isBookmarked, setBookmarked]
  );

  /** Every bookmarked article, including ones toggled on but not yet saved. */
  const bookmarkedArticles = useMemo(() => {
    const coordinates = new Set(saved.coordinates);
    const eventIds = new Set(saved.eventIds);
    for (const { post, on } of overrides.values()) {
      const coordinate = articleBookmarkCoordinate(post);
      if (on) {
        if (coordinate) coordinates.add(coordinate);
        else eventIds.add(post.id);
      } else {
        if (coordinate) coordinates.delete(coordinate);
        eventIds.delete(post.id);
      }
    }
    return { coordinates, eventIds };
  }, [saved, overrides]);

  return { isBookmarked, toggleBookmark, bookmarkedArticles };
}

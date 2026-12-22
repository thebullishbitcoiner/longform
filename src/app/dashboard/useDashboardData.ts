'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useNostr } from '@/contexts/NostrContext';
import { CONTACT_LIST_RELAYS } from '@/config/relays';
import { nostrDebug } from '@/nostr/debug';
import {
  type DashboardData,
  loadArticles,
  loadCachedDashboard,
  loadEngagement,
  loadProfiles,
  saveCachedDashboard,
  type SupporterProfile,
} from '@/nostr/dashboardStats';
import { supporterPubkeys } from './analytics';

/** Moving between the dashboard and an article's page within this time reuses the data. */
const FRESH_FOR_MS = 2 * 60 * 1000;

/** Last load in this tab, shared by the dashboard pages. */
let lastLoad: { pubkey: string; at: number; relays: string[] } | null = null;

export type DashboardState = {
  data: DashboardData | null;
  profiles: Record<string, SupporterProfile>;
  /** True while anything is still being fetched (cached data may be on screen). */
  refreshing: boolean;
  /** Fetch names and pictures for these people if they're not known yet. */
  ensureProfiles: (pubkeys: string[]) => void;
};

/**
 * The user's articles and engagement: cached data at once, then a refresh
 * from relays (skipped if this tab loaded it moments ago).
 */
export function useDashboardData(): DashboardState {
  const { ndk, isAuthenticated, currentUser } = useNostr();
  const pubkey = currentUser?.pubkey;
  const [data, setData] = useState<DashboardData | null>(null);
  const [profiles, setProfiles] = useState<Record<string, SupporterProfile>>({});
  const [refreshing, setRefreshing] = useState(true);
  const dataRef = useRef<DashboardData | null>(null);
  const profilesRef = useRef<Record<string, SupporterProfile>>({});
  const requestedRef = useRef(new Set<string>());

  const keepProfiles = useCallback(
    (next: Record<string, SupporterProfile>) => {
      profilesRef.current = next;
      setProfiles(next);
      if (pubkey && dataRef.current?.events) saveCachedDashboard(pubkey, dataRef.current, next);
    },
    [pubkey]
  );

  useEffect(() => {
    if (!ndk || !isAuthenticated || !pubkey) {
      setRefreshing(false);
      return;
    }
    let cancelled = false;
    const cached = loadCachedDashboard(pubkey);
    dataRef.current = cached;
    profilesRef.current = cached?.profiles ?? {};
    setData(cached);
    setProfiles(profilesRef.current);

    if (cached?.events && lastLoad?.pubkey === pubkey && Date.now() - lastLoad.at < FRESH_FOR_MS) {
      setRefreshing(false);
      return;
    }
    setRefreshing(true);

    let shown = !!cached;
    (async () => {
      try {
        const { articles, relays, writeRelays } = await loadArticles(ndk, pubkey);
        if (cancelled) return;
        // Show articles right away; keep cached engagement until fresh numbers arrive.
        const partial = { articles, events: dataRef.current?.events ?? null };
        dataRef.current = partial;
        setData(partial);
        shown = true;

        const events = await loadEngagement(ndk, pubkey, articles, relays, writeRelays);
        if (cancelled) return;
        const fresh = { articles, events };
        dataRef.current = fresh;
        setData(fresh);
        lastLoad = { pubkey, at: Date.now(), relays };
        nostrDebug('Dashboard: loaded', articles.length, 'articles,', events.length, 'engagement events');

        // Names and pictures for the people in the supporters lists.
        const wanted = supporterPubkeys(articles, events, new Date());
        const fetched = await loadProfiles(ndk, wanted, [...new Set([...relays, ...CONTACT_LIST_RELAYS])]).catch(
          () => ({}) as Record<string, SupporterProfile>
        );
        if (cancelled) return;
        keepProfiles({ ...profilesRef.current, ...fetched });
      } catch (error: unknown) {
        console.error('Dashboard: Error loading dashboard:', error);
        if (cancelled) return;
        // With something on screen, keep it; otherwise the page shows the error state.
        if (shown) toast.error('Could not refresh the dashboard');
      } finally {
        if (!cancelled) setRefreshing(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ndk, isAuthenticated, pubkey, keepProfiles]);

  const ensureProfiles = useCallback(
    (pubkeys: string[]) => {
      if (!ndk) return;
      const missing = pubkeys.filter((pk) => !profilesRef.current[pk] && !requestedRef.current.has(pk));
      if (missing.length === 0) return;
      missing.forEach((pk) => requestedRef.current.add(pk));
      const relays = [...new Set([...(lastLoad?.relays ?? []), ...ndk.pool.connectedRelays().map((r) => r.url), ...CONTACT_LIST_RELAYS])];
      void loadProfiles(ndk, missing, relays)
        .then((fetched) => {
          if (Object.keys(fetched).length > 0) keepProfiles({ ...profilesRef.current, ...fetched });
        })
        .catch(() => undefined);
    },
    [ndk, keepProfiles]
  );

  return { data, profiles, refreshing, ensureProfiles };
}

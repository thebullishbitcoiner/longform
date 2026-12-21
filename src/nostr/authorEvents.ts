import type NDK from '@nostr-dev-kit/ndk';
import { NDKRelaySet, type NDKEvent, type NDKFilter } from '@nostr-dev-kit/ndk';
import { ARTICLE_DISCOVERY_RELAYS, DEFAULT_RELAYS } from '@/config/relays';
import { fetchWriteRelaysForAuthors } from '@/nostr/outboxFeed';
import { canAuthTo, isAuthRequired } from '@/nostr/relayAuth';

/**
 * Fetching one author's events (their articles, their deletions) completely.
 *
 * NDK's fetchEvents resolves once ~half the *connected* relays have sent
 * EOSE, ignoring relays that are still connecting, so results from the
 * author's own (usually slower, newly opened) relays were dropped. Here each
 * relay gets its own query and is waited for up to a timeout; results merge.
 */

const PER_RELAY_TIMEOUT_MS = 5000;
const AUTH_WAIT_MS = 15000;

/** Relays to ask for one author: their NIP-65 write relays, ours, and article archives. */
export async function relaysForAuthor(ndk: NDK, pubkey: string): Promise<string[]> {
  let writeRelays: string[] = [];
  try {
    writeRelays = (await fetchWriteRelaysForAuthors(ndk, [pubkey])).get(pubkey) ?? [];
  } catch {
    /* fall back to the other sets */
  }
  const connected = ndk.pool.connectedRelays().map((r) => r.url);
  const normalize = (u: string) => u.trim().replace(/\/+$/, '');
  return [...new Set([...writeRelays, ...connected, ...DEFAULT_RELAYS, ...ARTICLE_DISCOVERY_RELAYS].map(normalize))].filter(
    (u) => u.startsWith('wss://')
  );
}

export type RelayQueryResult = {
  url: string;
  /** 'eose': the relay finished; anything else means its answer may be incomplete. */
  status: 'eose' | 'closed' | 'timeout';
  reason?: string;
  events: NDKEvent[];
};

/** Query a single relay, resolving by EOSE, CLOSED (e.g. auth required) or the timeout. */
function queryRelay(ndk: NDK, url: string, filters: NDKFilter[], timeoutMs: number): Promise<RelayQueryResult> {
  return new Promise((resolve) => {
    const events: NDKEvent[] = [];
    let finished = false;
    let closedReason: string | undefined;
    const finish = (status: RelayQueryResult['status']) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      sub.stop();
      resolve({ url, status, reason: closedReason, events });
    };
    let timer = setTimeout(() => finish(closedReason ? 'closed' : 'timeout'), timeoutMs);
    const sub = ndk.subscribe(
      filters,
      { closeOnEose: true, groupable: false, relaySet: NDKRelaySet.fromRelayUrls([url], ndk) },
      { onEvent: (event: NDKEvent) => void events.push(event), onEose: () => finish('eose') }
    );
    // Relays that refuse the query send CLOSED, not EOSE. If it's our own relay
    // asking for NIP-42 auth, NDK authenticates and re-sends the query: keep
    // waiting (a little longer, signing may need a prompt) instead of giving up.
    sub.on('closed', (_relay: unknown, reason: string) => {
      closedReason = reason;
      if (isAuthRequired(reason) && ndk.signer && canAuthTo(url)) {
        clearTimeout(timer);
        timer = setTimeout(() => finish('closed'), AUTH_WAIT_MS);
        return;
      }
      finish('closed');
    });
  });
}

/** Ask every relay separately; one result per relay. */
export function queryEachRelay(
  ndk: NDK,
  filters: NDKFilter | NDKFilter[],
  relayUrls: string[],
  timeoutMs: number = PER_RELAY_TIMEOUT_MS
): Promise<RelayQueryResult[]> {
  const list = Array.isArray(filters) ? filters : [filters];
  return Promise.all(relayUrls.map((url) => queryRelay(ndk, url, list, timeoutMs)));
}

/** Ask every relay separately and merge, keeping the newest version of replaceable events. */
export async function fetchFromEachRelay(
  ndk: NDK,
  filters: NDKFilter | NDKFilter[],
  relayUrls: string[],
  timeoutMs: number = PER_RELAY_TIMEOUT_MS
): Promise<NDKEvent[]> {
  const perRelay = await queryEachRelay(ndk, filters, relayUrls, timeoutMs);
  const merged = new Map<string, NDKEvent>();
  for (const { events } of perRelay) {
    for (const event of events) {
      const key = event.deduplicationKey();
      const existing = merged.get(key);
      if (!existing || event.created_at! > existing.created_at!) merged.set(key, event);
    }
  }
  return [...merged.values()];
}

/** Fetch one author's events of the given kinds from everywhere they're likely to be. */
export async function fetchAuthorEvents(
  ndk: NDK,
  pubkey: string,
  filter: Omit<NDKFilter, 'authors'>,
  relayUrls?: string[]
): Promise<NDKEvent[]> {
  const relays = relayUrls ?? (await relaysForAuthor(ndk, pubkey));
  return fetchFromEachRelay(ndk, { ...filter, authors: [pubkey] }, relays);
}

/**
 * Minimal `.on('event' | 'eose' | 'close')` source over a fetch, for code
 * written against NDK subscriptions. Events are emitted after the fetch
 * completes, then 'eose', then 'close'.
 */
export function eventSource(load: Promise<NDKEvent[]>) {
  let onEvent: ((event: NDKEvent) => void)[] = [];
  let onEose: (() => void)[] = [];
  let onClose: (() => void)[] = [];
  void load
    .catch(() => [] as NDKEvent[])
    .then((events) => {
      for (const event of events) onEvent.forEach((fn) => fn(event));
      onEose.forEach((fn) => fn());
      onClose.forEach((fn) => fn());
    });
  const source = {
    on(name: 'event' | 'eose' | 'close', fn: ((event: NDKEvent) => void) | (() => void)) {
      if (name === 'event') onEvent.push(fn as (event: NDKEvent) => void);
      else if (name === 'eose') onEose.push(fn as () => void);
      else onClose.push(fn as () => void);
      return source;
    },
    stop() {
      onEvent = [];
      onEose = [];
      onClose = [];
    },
  };
  return source;
}

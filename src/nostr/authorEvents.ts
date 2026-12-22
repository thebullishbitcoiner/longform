import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent, NDKRelaySet, type NDKFilter, type NDKRelay } from '@nostr-dev-kit/ndk';
import type { NostrEvent } from '@nostr-dev-kit/ndk';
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

const normalizeUrl = (u: string) => u.trim().replace(/\/+$/, '');

/**
 * Relays to ask for one author: their NIP-65 write relays, ours, and article
 * archives. `writeRelays` is the author's own subset, where their events are
 * authoritative.
 */
export async function relaysForAuthorDetailed(
  ndk: NDK,
  pubkey: string
): Promise<{ relays: string[]; writeRelays: string[] }> {
  let writeRelays: string[] = [];
  try {
    writeRelays = (await fetchWriteRelaysForAuthors(ndk, [pubkey])).get(pubkey) ?? [];
  } catch {
    /* fall back to the other sets */
  }
  const connected = ndk.pool.connectedRelays().map((r) => r.url);
  const relays = [
    ...new Set([...writeRelays, ...connected, ...DEFAULT_RELAYS, ...ARTICLE_DISCOVERY_RELAYS].map(normalizeUrl)),
  ].filter((u) => u.startsWith('wss://'));
  const own = new Set(writeRelays.map(normalizeUrl));
  return { relays, writeRelays: relays.filter((u) => own.has(u)) };
}

/** Relays to ask for one author: their NIP-65 write relays, ours, and article archives. */
export async function relaysForAuthor(ndk: NDK, pubkey: string): Promise<string[]> {
  return (await relaysForAuthorDetailed(ndk, pubkey)).relays;
}

export type RelayQueryResult = {
  url: string;
  /** 'eose': the relay finished; anything else means its answer may be incomplete. */
  status: 'eose' | 'closed' | 'timeout';
  reason?: string;
  events: NDKEvent[];
};

/**
 * Stop waiting for stragglers: once every `required` relay has finished and
 * `ratio` of all relays have, the rest get `graceMs` more and are then cut
 * off (reported as 'timeout'). One unreachable relay then no longer holds a
 * page for the whole timeout.
 */
export type SettleOptions = { required: string[]; ratio: number; graceMs: number };

export type QueryOptions = { timeoutMs?: number; settle?: SettleOptions };

const toOptions = (o: number | QueryOptions | undefined): QueryOptions =>
  typeof o === 'number' ? { timeoutMs: o } : (o ?? {});

/** Query a single relay, resolving by EOSE, CLOSED (e.g. auth required), the timeout, or `stopNow`. */
function queryRelay(
  ndk: NDK,
  url: string,
  filters: NDKFilter[],
  timeoutMs: number,
  onStart?: (stopNow: () => void) => void
): Promise<RelayQueryResult> {
  return new Promise((resolve) => {
    // NDK hands every incoming event to every open subscription whose filter
    // matches, whichever relay it came from. Keep only this relay's own
    // events, so per-relay results (coverage checks) are what the relay holds.
    // An event another relay delivered first arrives here as 'event:dup'.
    const byId = new Map<string, NDKEvent>();
    const target = normalizeUrl(url).toLowerCase();
    const collect = (event: NDKEvent | NostrEvent, relay?: NDKRelay) => {
      if (!relay || normalizeUrl(relay.url).toLowerCase() !== target || !event.id || byId.has(event.id)) return;
      byId.set(event.id, event instanceof NDKEvent ? event : new NDKEvent(ndk, event));
    };
    let finished = false;
    let closedReason: string | undefined;
    const finish = (status: RelayQueryResult['status']) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      sub.stop();
      resolve({ url, status, reason: closedReason, events: [...byId.values()] });
    };
    let timer = setTimeout(() => finish(closedReason ? 'closed' : 'timeout'), timeoutMs);
    const sub = ndk.subscribe(
      filters,
      { closeOnEose: true, groupable: false, relaySet: NDKRelaySet.fromRelayUrls([url], ndk) },
      { onEvent: collect, onEose: () => finish('eose') }
    );
    sub.on('event:dup', (event: NDKEvent | NostrEvent, relay?: NDKRelay) => collect(event, relay));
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
    onStart?.(() => finish(closedReason ? 'closed' : 'timeout'));
  });
}

/** Ask every relay separately; one result per relay. */
export async function queryEachRelay(
  ndk: NDK,
  filters: NDKFilter | NDKFilter[],
  relayUrls: string[],
  options?: number | QueryOptions
): Promise<RelayQueryResult[]> {
  const { timeoutMs = PER_RELAY_TIMEOUT_MS, settle } = toOptions(options);
  const list = Array.isArray(filters) ? filters : [filters];
  if (!settle) return Promise.all(relayUrls.map((url) => queryRelay(ndk, url, list, timeoutMs)));

  const required = new Set(settle.required.map(normalizeUrl).filter((u) => relayUrls.includes(u)));
  const quorum = Math.ceil(relayUrls.length * settle.ratio);
  const stops = new Map<string, () => void>();
  const finished = new Set<string>();
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    if (graceTimer || finished.size < quorum || [...required].some((u) => !finished.has(u))) return;
    graceTimer = setTimeout(() => {
      for (const [url, stop] of stops) if (!finished.has(url)) stop();
    }, settle.graceMs);
  };
  try {
    return await Promise.all(
      relayUrls.map((url) =>
        queryRelay(ndk, url, list, timeoutMs, (stop) => stops.set(url, stop)).then((result) => {
          finished.add(url);
          check();
          return result;
        })
      )
    );
  } finally {
    clearTimeout(graceTimer);
  }
}

/** Ask every relay separately and merge, keeping the newest version of replaceable events. */
export async function fetchFromEachRelay(
  ndk: NDK,
  filters: NDKFilter | NDKFilter[],
  relayUrls: string[],
  options?: number | QueryOptions
): Promise<NDKEvent[]> {
  const perRelay = await queryEachRelay(ndk, filters, relayUrls, options);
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

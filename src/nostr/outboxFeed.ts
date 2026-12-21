import type NDK from '@nostr-dev-kit/ndk';
import { NDKRelaySet, normalizeRelayUrl } from '@nostr-dev-kit/ndk';
import { KIND_RELAY_LIST } from '@/nostr/kinds';
import { CONTACT_LIST_RELAYS } from '@/config/relays';
import { fetchEventsBounded } from '@/utils/ndkFetch';

/** Max authors per relay-list query, to keep REQ payloads a sane size. */
const RELAY_LIST_CHUNK = 300;
const RELAY_LIST_TIMEOUT_MS = 6000;

/** How many distinct relays we want each author's articles read from (connected relays count). */
const TARGET_COVERAGE_PER_AUTHOR = 2;
/** Upper bound on extra (non-pool) relays the feed will open. */
export const MAX_OUTBOX_RELAYS = 12;

function safeNormalize(url: string): string | null {
  try {
    const normalized = normalizeRelayUrl(url);
    if (!normalized.startsWith('wss://')) return null;
    const host = new URL(normalized).hostname;
    if (host === 'localhost' || host.endsWith('.onion') || host.endsWith('.local') || /^[\d.]+$/.test(host)) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}

/** Write relays from a NIP-65 tag list: `r` tags with no marker or a `write` marker. */
function writeRelaysFromTags(tags: string[][]): string[] {
  const out = new Set<string>();
  for (const tag of tags) {
    if (tag[0] !== 'r' || !tag[1]) continue;
    if (tag[2] && tag[2] !== 'write') continue;
    const url = safeNormalize(tag[1]);
    if (url) out.add(url);
  }
  return [...out];
}

/**
 * Fetch NIP-65 write relays for many authors at once. Authors with no
 * discoverable list are simply absent from the map.
 */
export async function fetchWriteRelaysForAuthors(
  ndk: NDK,
  authors: string[]
): Promise<Map<string, string[]>> {
  const lookupUrls = [
    ...CONTACT_LIST_RELAYS,
    ...ndk.pool.connectedRelays().map((r) => r.url),
  ];
  const relaySet = NDKRelaySet.fromRelayUrls([...new Set(lookupUrls)], ndk);

  const chunks: string[][] = [];
  for (let i = 0; i < authors.length; i += RELAY_LIST_CHUNK) {
    chunks.push(authors.slice(i, i + RELAY_LIST_CHUNK));
  }

  const latest = new Map<string, { created_at: number; relays: string[] }>();
  const results = await Promise.all(
    chunks.map((chunk) =>
      fetchEventsBounded(
        ndk,
        { kinds: [KIND_RELAY_LIST], authors: chunk },
        { closeOnEose: true, groupable: false },
        relaySet,
        RELAY_LIST_TIMEOUT_MS
      )
    )
  );

  for (const events of results) {
    for (const event of events) {
      const prev = latest.get(event.pubkey);
      if (prev && prev.created_at >= event.created_at) continue;
      latest.set(event.pubkey, {
        created_at: event.created_at,
        relays: writeRelaysFromTags(event.tags),
      });
    }
  }

  const out = new Map<string, string[]>();
  for (const [pubkey, { relays }] of latest) {
    if (relays.length > 0) out.set(pubkey, relays);
  }
  return out;
}

/**
 * Choose a small set of extra relays so every author is read from up to
 * TARGET_COVERAGE_PER_AUTHOR of their own write relays, counting relays the
 * pool already has. Greedy set cover: repeatedly take the relay that helps the
 * most still-under-covered authors. Returns relay URL -> authors to ask it for.
 */
export function planOutboxRelays(
  writeRelays: Map<string, string[]>,
  poolRelayUrls: string[],
  maxRelays: number = MAX_OUTBOX_RELAYS
): Map<string, string[]> {
  const pool = new Set(poolRelayUrls.map((u) => safeNormalize(u) ?? u));

  // Remaining coverage each author still needs from non-pool relays.
  const need = new Map<string, number>();
  // Candidate relay -> authors that write there.
  const candidates = new Map<string, Set<string>>();

  for (const [author, relays] of writeRelays) {
    const target = Math.min(TARGET_COVERAGE_PER_AUTHOR, relays.length);
    const alreadyCovered = relays.filter((r) => pool.has(r)).length;
    const remaining = target - alreadyCovered;
    if (remaining <= 0) continue;
    need.set(author, remaining);
    for (const relay of relays) {
      if (pool.has(relay)) continue;
      let set = candidates.get(relay);
      if (!set) {
        set = new Set();
        candidates.set(relay, set);
      }
      set.add(author);
    }
  }

  const plan = new Map<string, string[]>();
  while (plan.size < maxRelays && candidates.size > 0) {
    let bestRelay: string | null = null;
    let bestScore = 0;
    for (const [relay, authors] of candidates) {
      let score = 0;
      for (const a of authors) if ((need.get(a) ?? 0) > 0) score++;
      if (score > bestScore) {
        bestScore = score;
        bestRelay = relay;
      }
    }
    if (!bestRelay || bestScore === 0) break;

    const authors = candidates.get(bestRelay)!;
    const served: string[] = [];
    for (const a of authors) {
      const n = need.get(a) ?? 0;
      if (n > 0) {
        served.push(a);
        need.set(a, n - 1);
      }
    }
    plan.set(bestRelay, served);
    candidates.delete(bestRelay);
  }

  return plan;
}

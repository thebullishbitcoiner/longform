import type NDK from '@nostr-dev-kit/ndk';
import type { NDKEvent, NDKFilter } from '@nostr-dev-kit/ndk';
import { fetchFromEachRelay, type QueryOptions, relaysForAuthorDetailed } from '@/nostr/authorEvents';
import {
  KIND_DELETION,
  KIND_LONGFORM_ARTICLE,
  KIND_NIP22_COMMENT,
  KIND_REACTION,
  KIND_TEXT_NOTE,
  KIND_ZAP,
  KINDS_REPOST,
} from '@/nostr/kinds';
import { isDeleted } from '@/nostr/rebroadcast';
import { parseZapReceiptEvent } from '@/nostr/zaps';
import { getTagValue, getTagValues } from '@/utils/nostrTags';

/**
 * Dashboard data: the user's articles and the engagement on them.
 *
 * Every relay is asked once per group of filters, all in parallel, so the
 * whole load is bounded by the per-relay timeout instead of a chain of
 * subscriptions. The last result is cached per user so the page can show it
 * instantly and refresh in the background.
 */

export type ArticleSummary = {
  id: string;
  dTag?: string;
  title: string;
  created_at: number;
  hashtags: string[];
};

export type Engagement = {
  zaps: number;
  zapAmount: number;
  reactions: number;
  comments: number;
  reposts: number;
};

export type DashboardData = {
  articles: ArticleSummary[];
  /** Engagement per article id; missing until interactions have loaded. */
  engagement: Record<string, Engagement> | null;
};

const ID_CHUNK = 100;
/** The user's own relays must answer; once 80% of all have, stragglers get 1.5s more. */
const settleOn = (writeRelays: string[]): QueryOptions => ({
  settle: { required: writeRelays, ratio: 0.8, graceMs: 1500 },
});
const FILTER_LIMIT = 5000;

const emptyEngagement = (): Engagement => ({ zaps: 0, zapAmount: 0, reactions: 0, comments: 0, reposts: 0 });

const coordinateOf = (pubkey: string, dTag: string) => `${KIND_LONGFORM_ARTICLE}:${pubkey}:${dTag}`;

/** Latest version of each of the user's articles, excluding deleted ones. */
export async function loadArticles(
  ndk: NDK,
  pubkey: string
): Promise<{ articles: ArticleSummary[]; relays: string[]; writeRelays: string[] }> {
  const { relays, writeRelays } = await relaysForAuthorDetailed(ndk, pubkey);
  // Articles and deletions in one request per relay. Replaceable articles are
  // merged by address, keeping the newest version.
  const events = await fetchFromEachRelay(
    ndk,
    [
      { kinds: [KIND_LONGFORM_ARTICLE], authors: [pubkey] },
      { kinds: [KIND_DELETION], authors: [pubkey] },
    ],
    relays,
    settleOn(writeRelays)
  );
  const deletions = events.filter((e) => e.kind === KIND_DELETION);
  const articles = events
    .filter((e) => e.kind === KIND_LONGFORM_ARTICLE && e.pubkey === pubkey && !isDeleted(e, deletions))
    .map(toSummary)
    .sort((a, b) => b.created_at - a.created_at);
  return { articles, relays, writeRelays };
}

function toSummary(event: NDKEvent): ArticleSummary {
  const tags = event.tags as string[][];
  return {
    id: event.id,
    dTag: getTagValue(tags, 'd') || undefined,
    title: getTagValue(tags, 'title') || 'Untitled',
    created_at: event.created_at ?? 0,
    hashtags: getTagValues(tags, 't'),
  };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Reactions, zaps, comments and reposts on the given articles, matched by
 * event id or by address (which also catches engagement on earlier versions).
 * The author's own events are not counted.
 */
export async function loadEngagement(
  ndk: NDK,
  pubkey: string,
  articles: ArticleSummary[],
  relays: string[],
  writeRelays: string[] = []
): Promise<Record<string, Engagement>> {
  const result: Record<string, Engagement> = {};
  if (articles.length === 0) return result;

  const byId = new Map<string, string>();
  const byCoordinate = new Map<string, string>();
  for (const article of articles) {
    result[article.id] = emptyEngagement();
    byId.set(article.id, article.id);
    if (article.dTag) byCoordinate.set(coordinateOf(pubkey, article.dTag), article.id);
  }

  // Grouped so no single request carries too many filters, and kinds don't
  // compete for one relay-side result limit.
  const requests: NDKFilter[][] = [];
  const ids = [...byId.keys()];
  const coordinates = [...byCoordinate.keys()];
  const limit = FILTER_LIMIT;
  for (const idChunk of chunk(ids, ID_CHUNK)) {
    requests.push([
      { kinds: [KIND_REACTION], '#e': idChunk, limit },
      { kinds: [KIND_ZAP], '#e': idChunk, limit },
    ]);
    requests.push([
      { kinds: [KIND_TEXT_NOTE, KIND_NIP22_COMMENT], '#e': idChunk, limit },
      { kinds: [KIND_NIP22_COMMENT], '#E': idChunk, limit },
    ]);
    requests.push([
      { kinds: [...KINDS_REPOST], '#e': idChunk, limit },
      { kinds: [KIND_TEXT_NOTE], '#q': idChunk, limit },
    ]);
  }
  for (const coordinateChunk of chunk(coordinates, ID_CHUNK)) {
    requests.push([
      { kinds: [KIND_REACTION], '#a': coordinateChunk, limit },
      { kinds: [KIND_ZAP], '#a': coordinateChunk, limit },
    ]);
    requests.push([
      { kinds: [KIND_TEXT_NOTE, KIND_NIP22_COMMENT], '#a': coordinateChunk, limit },
      { kinds: [KIND_NIP22_COMMENT], '#A': coordinateChunk, limit },
    ]);
    requests.push([
      { kinds: [...KINDS_REPOST], '#a': coordinateChunk, limit },
      { kinds: [KIND_TEXT_NOTE], '#q': coordinateChunk, limit },
    ]);
  }

  const batches = await Promise.all(requests.map((filters) => fetchFromEachRelay(ndk, filters, relays, settleOn(writeRelays))));

  const seen = new Set<string>();
  const target = (event: NDKEvent, tagNames: string[]): string | undefined => {
    for (const name of tagNames) {
      for (const tag of event.tags) {
        if (tag[0] !== name || !tag[1]) continue;
        const match = byCoordinate.get(tag[1]) ?? byId.get(tag[1]);
        if (match) return match;
      }
    }
    return undefined;
  };

  for (const events of batches) {
    for (const event of events) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);

      if (event.kind === KIND_ZAP) {
        const parsed = parseZapReceiptEvent(event);
        if (!parsed || parsed.zapperPubkey === pubkey) continue;
        const id = target(event, ['a', 'e']);
        if (!id) continue;
        result[id].zaps++;
        result[id].zapAmount += parsed.amount;
        continue;
      }

      if (event.pubkey === pubkey) continue;

      if (event.kind === KIND_REACTION) {
        const content = event.content.trim();
        if (content === '' || content === '-') continue;
        const id = target(event, ['a', 'e']);
        if (id) result[id].reactions++;
      } else if (event.kind === KIND_NIP22_COMMENT) {
        const id = target(event, ['A', 'E', 'a', 'e']);
        if (id) result[id].comments++;
      } else if ((KINDS_REPOST as readonly number[]).includes(event.kind ?? -1)) {
        const id = target(event, ['a', 'e']);
        if (id) result[id].reposts++;
      } else if (event.kind === KIND_TEXT_NOTE) {
        // A note quoting the article is a quote repost; one that references it is a comment.
        const quoted = target(event, ['q']);
        if (quoted) {
          result[quoted].reposts++;
          continue;
        }
        const id = target(event, ['a', 'e']);
        if (id) result[id].comments++;
      }
    }
  }
  return result;
}

export function totalEngagement(e: Engagement): number {
  return e.zaps + e.reactions + e.comments + e.reposts;
}

// ---- Cache ----------------------------------------------------------------

const CACHE_PREFIX = 'longform_dashboard:';
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function loadCachedDashboard(pubkey: string): DashboardData | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + pubkey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DashboardData & { savedAt?: number };
    if (!Array.isArray(parsed.articles) || Date.now() - (parsed.savedAt ?? 0) > CACHE_MAX_AGE_MS) return null;
    return { articles: parsed.articles, engagement: parsed.engagement ?? null };
  } catch {
    return null;
  }
}

export function saveCachedDashboard(pubkey: string, data: DashboardData): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(CACHE_PREFIX + pubkey, JSON.stringify({ ...data, savedAt: Date.now() }));
  } catch {
    /* storage full or blocked: the next visit loads from the network */
  }
}

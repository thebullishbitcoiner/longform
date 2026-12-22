import type NDK from '@nostr-dev-kit/ndk';
import type { NDKEvent, NDKFilter } from '@nostr-dev-kit/ndk';
import { fetchFromEachRelay, type QueryOptions, relaysForAuthorDetailed } from '@/nostr/authorEvents';
import {
  KIND_DELETION,
  KIND_LONGFORM_ARTICLE,
  KIND_METADATA,
  KIND_NIP22_COMMENT,
  KIND_REACTION,
  KIND_TEXT_NOTE,
  KIND_ZAP,
  KINDS_REPOST,
} from '@/nostr/kinds';
import { isDeleted } from '@/nostr/rebroadcast';
import { parseZapReceiptEvent } from '@/nostr/zaps';
import { getTagValue, getTagValues } from '@/utils/nostrTags';
import { readingMinutes } from '@/utils/readingTime';

/**
 * Dashboard data: the user's articles and every engagement event on them.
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
  minutes?: number;
};

export type EngagementType = 'reaction' | 'comment' | 'repost' | 'zap';

/** One reaction, comment, repost or zap on one of the user's articles. */
export type EngagementEvent = {
  /** Article id. */
  article: string;
  type: EngagementType;
  /** Unix seconds. */
  at: number;
  /** Who reacted, commented, reposted or zapped. */
  by: string;
  /** Zaps only. */
  sats?: number;
  /** Reactions only: the emoji ("+" is a plain like), and the image of a custom emoji. */
  emoji?: string;
  emojiUrl?: string;
};

export type Engagement = {
  zaps: number;
  sats: number;
  reactions: number;
  comments: number;
  reposts: number;
};

export type DashboardData = {
  articles: ArticleSummary[];
  /** Missing until interactions have loaded. */
  events: EngagementEvent[] | null;
};

export type SupporterProfile = { name?: string; picture?: string; nip05?: string };

const ID_CHUNK = 100;
/** The user's own relays must answer; once 80% of all have, stragglers get 1.5s more. */
const settleOn = (writeRelays: string[]): QueryOptions => ({
  settle: { required: writeRelays, ratio: 0.8, graceMs: 1500 },
});
const FILTER_LIMIT = 5000;

export const emptyEngagement = (): Engagement => ({ zaps: 0, sats: 0, reactions: 0, comments: 0, reposts: 0 });

/** Add one event to a running tally. */
export function addTo(tally: Engagement, event: EngagementEvent): void {
  if (event.type === 'zap') {
    tally.zaps++;
    tally.sats += event.sats ?? 0;
  } else if (event.type === 'reaction') tally.reactions++;
  else if (event.type === 'comment') tally.comments++;
  else tally.reposts++;
}

export function totalEngagement(e: Engagement): number {
  return e.zaps + e.reactions + e.comments + e.reposts;
}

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
  // First publication date, when the article says so; edits keep their original date.
  let publishedAt = parseInt(getTagValue(tags, 'published_at') || '', 10);
  // Some clients write milliseconds.
  if (publishedAt > 1e11) publishedAt = Math.floor(publishedAt / 1000);
  return {
    id: event.id,
    dTag: getTagValue(tags, 'd') || undefined,
    title: getTagValue(tags, 'title') || 'Untitled',
    created_at:
      Number.isFinite(publishedAt) && publishedAt > 0 && publishedAt <= (event.created_at ?? Infinity)
        ? publishedAt
        : (event.created_at ?? 0),
    hashtags: getTagValues(tags, 't'),
    minutes: readingMinutes(event.content),
  };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The zapper: the zap request's author, from the receipt's description. */
function zapSender(event: NDKEvent, fallback: string): string {
  const description = event.tags.find((t) => t[0] === 'description')?.[1];
  if (description) {
    try {
      const request = JSON.parse(description) as { pubkey?: unknown };
      if (typeof request.pubkey === 'string' && /^[0-9a-f]{64}$/.test(request.pubkey)) return request.pubkey;
    } catch {
      /* not JSON: use the fallback */
    }
  }
  return fallback;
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
): Promise<EngagementEvent[]> {
  if (articles.length === 0) return [];

  const byId = new Map<string, string>();
  const byCoordinate = new Map<string, string>();
  for (const article of articles) {
    byId.set(article.id, article.id);
    if (article.dTag) byCoordinate.set(coordinateOf(pubkey, article.dTag), article.id);
  }

  // Grouped so no single request carries too many filters, and kinds don't
  // compete for one relay-side result limit.
  const requests: NDKFilter[][] = [];
  const limit = FILTER_LIMIT;
  for (const idChunk of chunk([...byId.keys()], ID_CHUNK)) {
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
  for (const coordinateChunk of chunk([...byCoordinate.keys()], ID_CHUNK)) {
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

  const batches = await Promise.all(
    requests.map((filters) => fetchFromEachRelay(ndk, filters, relays, settleOn(writeRelays)))
  );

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

  const out: EngagementEvent[] = [];
  const push = (
    article: string | undefined,
    type: EngagementType,
    event: NDKEvent,
    by = event.pubkey,
    extra: Partial<EngagementEvent> = {}
  ) => {
    if (!article) return;
    out.push({ article, type, at: event.created_at ?? 0, by, ...extra });
  };

  for (const events of batches) {
    for (const event of events) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);

      if (event.kind === KIND_ZAP) {
        const parsed = parseZapReceiptEvent(event);
        if (!parsed) continue;
        const sender = zapSender(event, parsed.zapperPubkey);
        if (sender === pubkey) continue;
        push(target(event, ['a', 'e']), 'zap', event, sender, { sats: Math.round(parsed.amount) });
        continue;
      }

      if (event.pubkey === pubkey) continue;

      if (event.kind === KIND_REACTION) {
        const content = event.content.trim();
        if (content === '' || content === '-') continue;
        const shortcode = /^:([\w-]+):$/.exec(content)?.[1];
        const emojiUrl = shortcode
          ? event.tags.find((t) => t[0] === 'emoji' && t[1] === shortcode)?.[2]
          : undefined;
        push(target(event, ['a', 'e']), 'reaction', event, event.pubkey, {
          emoji: content.slice(0, 64),
          ...(emojiUrl ? { emojiUrl } : {}),
        });
      } else if (event.kind === KIND_NIP22_COMMENT) {
        push(target(event, ['A', 'E', 'a', 'e']), 'comment', event);
      } else if ((KINDS_REPOST as readonly number[]).includes(event.kind ?? -1)) {
        push(target(event, ['a', 'e']), 'repost', event);
      } else if (event.kind === KIND_TEXT_NOTE) {
        // A note quoting the article is a quote repost; one that references it is a comment.
        const quoted = target(event, ['q']);
        if (quoted) push(quoted, 'repost', event);
        else push(target(event, ['a', 'e']), 'comment', event);
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Names and pictures for a few pubkeys (the top supporters), from their kind 0. */
export async function loadProfiles(
  ndk: NDK,
  pubkeys: string[],
  relays: string[]
): Promise<Record<string, SupporterProfile>> {
  if (pubkeys.length === 0) return {};
  const events = await fetchFromEachRelay(ndk, { kinds: [KIND_METADATA], authors: pubkeys }, relays, {
    timeoutMs: 4000,
    settle: { required: [], ratio: 0.6, graceMs: 800 },
  });
  const out: Record<string, SupporterProfile> = {};
  for (const event of events) {
    try {
      const meta = JSON.parse(event.content) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
      out[event.pubkey] = {
        name: str(meta.display_name) ?? str(meta.displayName) ?? str(meta.name),
        picture: str(meta.picture),
        nip05: str(meta.nip05),
      };
    } catch {
      /* unreadable metadata: shown without a name */
    }
  }
  return out;
}

// ---- Cache ----------------------------------------------------------------

const CACHE_PREFIX = 'longform_dashboard:v2:';
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type CachedDashboard = DashboardData & { profiles?: Record<string, SupporterProfile>; savedAt: number };

export function loadCachedDashboard(
  pubkey: string
): (DashboardData & { profiles: Record<string, SupporterProfile> }) | null {
  if (typeof window === 'undefined') return null;
  try {
    // Entries from the previous format (totals only) are no longer read.
    localStorage.removeItem('longform_dashboard:' + pubkey);
    const raw = localStorage.getItem(CACHE_PREFIX + pubkey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedDashboard;
    if (!Array.isArray(parsed.articles) || Date.now() - (parsed.savedAt ?? 0) > CACHE_MAX_AGE_MS) return null;
    return {
      articles: parsed.articles,
      events: Array.isArray(parsed.events) ? parsed.events : null,
      profiles: parsed.profiles ?? {},
    };
  } catch {
    return null;
  }
}

export function saveCachedDashboard(
  pubkey: string,
  data: DashboardData,
  profiles: Record<string, SupporterProfile>
): void {
  if (typeof window === 'undefined') return;
  try {
    const entry: CachedDashboard = { ...data, profiles, savedAt: Date.now() };
    localStorage.setItem(CACHE_PREFIX + pubkey, JSON.stringify(entry));
  } catch {
    /* storage full or blocked: the next visit loads from the network */
  }
}

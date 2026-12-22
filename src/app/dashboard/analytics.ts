import {
  addTo,
  type ArticleSummary,
  emptyEngagement,
  type Engagement,
  type EngagementEvent,
  totalEngagement,
} from '@/nostr/dashboardStats';

/** Time ranges the dashboard can show. */
export type RangeKey = '30d' | '90d' | '1y' | 'all';

export const RANGES: { key: RangeKey; label: string; description: string }[] = [
  { key: '30d', label: '30D', description: 'last 30 days' },
  { key: '90d', label: '90D', description: 'last 90 days' },
  { key: '1y', label: '1Y', description: 'last 12 months' },
  { key: 'all', label: 'All', description: 'all time' },
];

type Granularity = 'day' | 'week' | 'month';

export type Bucket = {
  /** Unix seconds, inclusive. */
  start: number;
  /** Unix seconds, exclusive. */
  end: number;
  /** Short axis label. */
  label: string;
  /** Full label for tooltips and the table view. */
  longLabel: string;
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** Weeks start on Monday. */
const startOfWeek = (d: Date) => {
  const day = startOfDay(d);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day;
};
const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const secs = (d: Date) => Math.floor(d.getTime() / 1000);

/** First second included in the range (0 for all time). */
export function rangeStart(range: RangeKey, now: Date): number {
  if (range === 'all') return 0;
  if (range === '1y') return secs(new Date(now.getFullYear() - 1, now.getMonth() + 1, 1));
  const days = range === '30d' ? 30 : 90;
  const start = startOfDay(now);
  start.setDate(start.getDate() - (days - 1));
  return secs(start);
}

/**
 * Time buckets covering the range: days for 30 days, weeks for 90 days,
 * months otherwise. "All time" starts at the first article or event.
 */
export function bucketsFor(range: RangeKey, now: Date, earliest: number): Bucket[] {
  const granularity: Granularity = range === '30d' ? 'day' : range === '90d' ? 'week' : 'month';
  const startSecs = range === 'all' ? earliest || secs(now) : rangeStart(range, now);
  let cursor =
    granularity === 'day'
      ? startOfDay(new Date(startSecs * 1000))
      : granularity === 'week'
        ? startOfWeek(new Date(startSecs * 1000))
        : startOfMonth(new Date(startSecs * 1000));

  const multiYear = granularity === 'month' && cursor.getFullYear() !== now.getFullYear();
  const buckets: Bucket[] = [];
  while (secs(cursor) <= secs(now)) {
    const next = new Date(cursor);
    if (granularity === 'day') next.setDate(next.getDate() + 1);
    else if (granularity === 'week') next.setDate(next.getDate() + 7);
    else next.setMonth(next.getMonth() + 1);

    const md = cursor.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    let label = md;
    let longLabel = cursor.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
    if (granularity === 'week') {
      longLabel = `Week of ${longLabel}`;
    } else if (granularity === 'month') {
      label = cursor.toLocaleDateString(undefined, multiYear ? { month: 'short', year: '2-digit' } : { month: 'short' });
      longLabel = cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    }
    buckets.push({ start: Math.max(secs(cursor), range === 'all' ? 0 : startSecs), end: secs(next), label, longLabel });
    cursor = next;
  }
  return buckets;
}

/** Index of the bucket holding `at`, or -1. Buckets are sorted and contiguous. */
function bucketIndex(buckets: Bucket[], at: number): number {
  let lo = 0;
  let hi = buckets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (at < buckets[mid].start) hi = mid - 1;
    else if (at >= buckets[mid].end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

export type DashboardView = {
  buckets: Bucket[];
  /** Per bucket: [reactions, comments, reposts, zaps]. */
  engagementSeries: number[][];
  /** Per bucket: [sats]. */
  satsSeries: number[][];
  totals: Engagement;
  articlesPublished: number;
  perArticle: Map<string, Engagement>;
  supporters: { pubkey: string; tally: Engagement }[];
};

export const TOP_SUPPORTERS = 10;

/** Everything the page shows for one range. */
export function buildView(
  range: RangeKey,
  articles: ArticleSummary[],
  events: EngagementEvent[],
  now: Date
): DashboardView {
  const from = rangeStart(range, now);
  const inRange = events.filter((e) => e.at >= from);
  const earliest = Math.min(
    ...articles.map((a) => a.created_at).filter((t) => t > 0),
    ...events.map((e) => e.at).filter((t) => t > 0),
    secs(now)
  );
  const buckets = bucketsFor(range, now, earliest);

  const engagementSeries = buckets.map(() => [0, 0, 0, 0]);
  const satsSeries = buckets.map(() => [0]);
  const totals = emptyEngagement();
  const perArticle = new Map<string, Engagement>(articles.map((a) => [a.id, emptyEngagement()]));
  const bySupporter = new Map<string, Engagement>();
  const column = { reaction: 0, comment: 1, repost: 2, zap: 3 } as const;

  for (const event of inRange) {
    addTo(totals, event);
    const tally = perArticle.get(event.article);
    if (tally) addTo(tally, event);
    let supporter = bySupporter.get(event.by);
    if (!supporter) bySupporter.set(event.by, (supporter = emptyEngagement()));
    addTo(supporter, event);

    const i = bucketIndex(buckets, event.at);
    if (i < 0) continue;
    engagementSeries[i][column[event.type]]++;
    if (event.type === 'zap') satsSeries[i][0] += event.sats ?? 0;
  }

  const supporters = [...bySupporter.entries()]
    .map(([pubkey, tally]) => ({ pubkey, tally }))
    .sort((a, b) => b.tally.sats - a.tally.sats || totalEngagement(b.tally) - totalEngagement(a.tally))
    .slice(0, TOP_SUPPORTERS);

  const published = articles.filter((a) => a.created_at >= from);

  return {
    buckets,
    engagementSeries,
    satsSeries,
    totals,
    articlesPublished: published.length,
    perArticle,
    supporters,
  };
}

/** Pubkeys worth fetching profiles for: the top supporters of every range. */
export function supporterPubkeys(articles: ArticleSummary[], events: EngagementEvent[], now: Date): string[] {
  const out = new Set<string>();
  for (const { key } of RANGES) {
    for (const s of buildView(key, articles, events, now).supporters) out.add(s.pubkey);
  }
  return [...out];
}

// ---- Publishing heatmap -----------------------------------------------------

export type HeatmapDay = {
  /** Local midnight, unix seconds. */
  at: number;
  articles: ArticleSummary[];
  /** False for days outside the range (padding in the first week). */
  inRange: boolean;
};

export type PublishingView = {
  /** Columns of 7 days, Monday first; the last column stops at today. */
  weeks: HeatmapDay[][];
  published: number;
  longestStreak: number;
  currentStreak: number;
  /** Average days between consecutive articles, or null with fewer than two. */
  averageGapDays: number | null;
};

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Days and weekly streaks of publishing within the range. */
export function buildPublishing(range: RangeKey, articles: ArticleSummary[], now: Date): PublishingView {
  const from = rangeStart(range, now);
  const published = articles.filter((a) => a.created_at >= from && a.created_at > 0).sort((a, b) => a.created_at - b.created_at);
  const firstSecs = range === 'all' ? (published[0]?.created_at ?? secs(now)) : from;

  const byDay = new Map<string, ArticleSummary[]>();
  for (const article of published) {
    const key = dayKey(new Date(article.created_at * 1000));
    byDay.set(key, [...(byDay.get(key) ?? []), article]);
  }

  const rangeFirstDay = startOfDay(new Date(firstSecs * 1000));
  const today = startOfDay(now);
  const cursor = startOfWeek(rangeFirstDay);
  const weeks: HeatmapDay[][] = [];
  while (cursor <= today) {
    const week: HeatmapDay[] = [];
    for (let i = 0; i < 7 && cursor <= today; i++) {
      week.push({ at: secs(cursor), articles: byDay.get(dayKey(cursor)) ?? [], inRange: cursor >= rangeFirstDay });
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
  }

  // Streaks count consecutive weeks with at least one article.
  const active = weeks.map((week) => week.some((d) => d.articles.length > 0));
  let longestStreak = 0;
  let run = 0;
  for (const on of active) {
    run = on ? run + 1 : 0;
    longestStreak = Math.max(longestStreak, run);
  }
  // The current week still counts as unbroken until it ends.
  let i = active.length - 1;
  if (i >= 0 && !active[i]) i--;
  let currentStreak = 0;
  while (i >= 0 && active[i]) {
    currentStreak++;
    i--;
  }

  const gaps = published.slice(1).map((a, k) => (a.created_at - published[k].created_at) / 86400);
  const averageGapDays = gaps.length > 0 ? gaps.reduce((s, g) => s + g, 0) / gaps.length : null;

  return { weeks, published: published.length, longestStreak, currentStreak, averageGapDays };
}

// ---- Hashtag performance ----------------------------------------------------

export type HashtagPerformance = {
  tag: string;
  articles: number;
  /** Lifetime interactions per article. */
  avgInteractions: number;
  /** Lifetime sats per article. */
  avgSats: number;
};

/** Minimum articles per tag, when enough tags reach it, so one article can't top the chart. */
const MIN_ARTICLES_PER_TAG = 2;
const MIN_TAGS_SHOWN = 3;

/**
 * Hashtags on articles published in the range, with those articles' lifetime
 * engagement averaged per article.
 */
export function buildHashtagPerformance(
  range: RangeKey,
  articles: ArticleSummary[],
  events: EngagementEvent[],
  now: Date
): { tags: HashtagPerformance[]; minArticles: number } {
  const from = rangeStart(range, now);
  const lifetime = new Map<string, Engagement>();
  for (const event of events) {
    let tally = lifetime.get(event.article);
    if (!tally) lifetime.set(event.article, (tally = emptyEngagement()));
    addTo(tally, event);
  }

  const byTag = new Map<string, { articles: number; interactions: number; sats: number }>();
  for (const article of articles) {
    if (article.created_at < from) continue;
    const tally = lifetime.get(article.id) ?? emptyEngagement();
    for (const tag of new Set(article.hashtags.map((t) => t.toLowerCase().trim()).filter(Boolean))) {
      const entry = byTag.get(tag) ?? { articles: 0, interactions: 0, sats: 0 };
      entry.articles++;
      entry.interactions += totalEngagement(tally);
      entry.sats += tally.sats;
      byTag.set(tag, entry);
    }
  }

  const all = [...byTag.entries()].map(([tag, e]) => ({
    tag,
    articles: e.articles,
    avgInteractions: e.interactions / e.articles,
    avgSats: e.sats / e.articles,
  }));
  const repeated = all.filter((t) => t.articles >= MIN_ARTICLES_PER_TAG);
  return repeated.length >= MIN_TAGS_SHOWN
    ? { tags: repeated, minArticles: MIN_ARTICLES_PER_TAG }
    : { tags: all, minArticles: 1 };
}

// ---- One article ------------------------------------------------------------

const ENGAGEMENT_COLUMN = { reaction: 0, comment: 1, repost: 2, zap: 3 } as const;

/** [reactions, comments, reposts, zaps] and [sats] per bucket. */
function seriesFor(buckets: Bucket[], events: EngagementEvent[]) {
  const engagement = buckets.map(() => [0, 0, 0, 0]);
  const sats = buckets.map(() => [0]);
  for (const event of events) {
    // Engagement from before the first bucket (e.g. on an earlier draft) counts in the first.
    const i = event.at < (buckets[0]?.start ?? 0) ? 0 : bucketIndex(buckets, event.at);
    if (i < 0) continue;
    engagement[i][ENGAGEMENT_COLUMN[event.type]]++;
    if (event.type === 'zap') sats[i][0] += event.sats ?? 0;
  }
  return { engagement, sats };
}

export type ArticleDetail = {
  totals: Engagement;
  /** Daily, from the publishing day: up to 30 days. */
  early: { buckets: Bucket[]; engagement: number[][]; sats: number[][] };
  /** Monthly, from the publishing month to now. */
  lifetime: { buckets: Bucket[]; engagement: number[][]; sats: number[][] };
  /** Share of all interactions that arrived in the first 7 days, once the article is a week old. */
  firstWeekShare: number | null;
  reactions: { emoji: string; url?: string; count: number }[];
  supporters: { pubkey: string; tally: Engagement }[];
};

export const EARLY_DAYS = 30;

export function buildArticleDetail(article: ArticleSummary, allEvents: EngagementEvent[], now: Date): ArticleDetail {
  const events = allEvents.filter((e) => e.article === article.id);
  const totals = emptyEngagement();
  const bySupporter = new Map<string, Engagement>();
  const reactionCounts = new Map<string, { emoji: string; url?: string; count: number }>();
  for (const event of events) {
    addTo(totals, event);
    let tally = bySupporter.get(event.by);
    if (!tally) bySupporter.set(event.by, (tally = emptyEngagement()));
    addTo(tally, event);
    if (event.type === 'reaction') {
      // "+" is a plain like (NIP-25): counted with 👍.
      const emoji = !event.emoji || event.emoji === '+' ? '👍' : event.emoji;
      const entry = reactionCounts.get(emoji) ?? { emoji, url: event.emojiUrl, count: 0 };
      entry.count++;
      reactionCounts.set(emoji, entry);
    }
  }

  // Daily buckets from the publishing day.
  const published = startOfDay(new Date(article.created_at * 1000));
  const today = startOfDay(now);
  const days: Bucket[] = [];
  for (let n = 0; n < EARLY_DAYS; n++) {
    const day = new Date(published);
    day.setDate(day.getDate() + n);
    if (day > today) break;
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    const date = day.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    days.push({ start: secs(day), end: secs(next), label: `Day ${n + 1}`, longLabel: `Day ${n + 1} · ${date}` });
  }
  const lifetimeBuckets = bucketsFor('all', now, article.created_at);

  const weekEnd = secs(published) + 7 * 86400;
  const total = totalEngagement(totals);
  const firstWeekShare =
    total > 0 && secs(now) >= weekEnd ? events.filter((e) => e.at < weekEnd).length / total : null;

  return {
    totals,
    early: { buckets: days, ...seriesFor(days, events) },
    lifetime: { buckets: lifetimeBuckets, ...seriesFor(lifetimeBuckets, events) },
    firstWeekShare,
    reactions: [...reactionCounts.values()].sort((a, b) => b.count - a.count),
    supporters: [...bySupporter.entries()]
      .map(([pubkey, tally]) => ({ pubkey, tally }))
      .sort((a, b) => b.tally.sats - a.tally.sats || totalEngagement(b.tally) - totalEngagement(a.tally)),
  };
}

// ---- Change since the previous period --------------------------------------

/** First second of the period before the range, of the same length. Null for all time. */
export function previousRangeStart(range: RangeKey, now: Date): number | null {
  if (range === 'all') return null;
  const start = new Date(rangeStart(range, now) * 1000);
  if (range === '1y') return secs(new Date(start.getFullYear() - 1, start.getMonth(), 1));
  start.setDate(start.getDate() - (range === '30d' ? 30 : 90));
  return secs(start);
}

export type PeriodComparison = { totals: Engagement; published: number };

/** Totals for the period just before the range, to compare against. Null for all time. */
export function buildPreviousPeriod(
  range: RangeKey,
  articles: ArticleSummary[],
  events: EngagementEvent[],
  now: Date
): PeriodComparison | null {
  const from = previousRangeStart(range, now);
  if (from === null) return null;
  const to = rangeStart(range, now);
  const totals = emptyEngagement();
  for (const event of events) if (event.at >= from && event.at < to) addTo(totals, event);
  const published = articles.filter((a) => a.created_at >= from && a.created_at < to).length;
  return { totals, published };
}

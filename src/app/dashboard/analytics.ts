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
  hashtags: { tag: string; count: number }[];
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
  const tagCounts = new Map<string, number>();
  for (const article of published) {
    for (const tag of new Set(article.hashtags.map((t) => t.toLowerCase().trim()).filter(Boolean))) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const hashtags = [...tagCounts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count);

  return {
    buckets,
    engagementSeries,
    satsSeries,
    totals,
    articlesPublished: published.length,
    perArticle,
    supporters,
    hashtags,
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

'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { nip19 } from 'nostr-tools';
import {
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
  BoltIcon,
  ChatBubbleLeftIcon,
  HandThumbUpIcon,
  SparklesIcon,
} from '@heroicons/react/24/outline';
import { type ArticleSummary, type EngagementEvent, type SupporterProfile, totalEngagement } from '@/nostr/dashboardStats';
import { buildArticleDetail, EARLY_DAYS } from './analytics';
import ColumnChart, { type ChartSeries } from './ColumnChart';
import Supporters from './Supporters';
import dashboardStyles from './page.module.css';
import styles from './ArticleDetailView.module.css';

const ENGAGEMENT_SERIES: ChartSeries[] = [
  { name: 'Reactions', color: '#338ced' },
  { name: 'Comments', color: '#e76624' },
  { name: 'Reposts', color: '#00a888' },
  { name: 'Zaps', color: '#d28e05' },
];
const SATS_SERIES: ChartSeries[] = [{ name: 'Sats', color: '#8b5cf6' }];
const formatSats = (n: number) => `${Math.round(n).toLocaleString()} sats`;
const MAX_PEOPLE = 20;

type Period = 'early' | 'lifetime';

/** Reaction as shown; custom emoji show their image. */
function ReactionGlyph({ emoji, url }: { emoji: string; url?: string }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={emoji} className={styles.customEmoji} loading="lazy" referrerPolicy="no-referrer" />;
  }
  return <span>{emoji}</span>;
}

type Props = {
  article: ArticleSummary;
  /** Null until engagement has loaded. */
  events: EngagementEvent[] | null;
  profiles: Record<string, SupporterProfile>;
  refreshing: boolean;
  authorPath: string;
  /** Called with the people shown, so their profiles can be fetched. */
  onPeople?: (pubkeys: string[]) => void;
};

/** One article's engagement: how it built up, which reactions, and who engaged. */
export default function ArticleDetailView({ article, events, profiles, refreshing, authorPath, onPeople }: Props) {
  const [period, setPeriod] = useState<Period>('early');
  const detail = useMemo(() => (events ? buildArticleDetail(article, events, new Date()) : null), [article, events]);
  const people = useMemo(() => detail?.supporters.slice(0, MAX_PEOPLE) ?? [], [detail]);

  useEffect(() => {
    if (people.length > 0) onPeople?.(people.map((p) => p.pubkey));
  }, [people, onPeople]);

  const loading = !detail;
  const series = detail ? detail[period] : null;
  const pending = <span className={dashboardStyles['stat-pending']} aria-label="Loading" />;

  const total = detail ? totalEngagement(detail.totals) : 0;
  // Chart headers report what the chart shows: the first days, or everything.
  const periodInteractions = series ? series.engagement.flat().reduce((a, b) => a + b, 0) : 0;
  const periodSats = series ? series.sats.flat().reduce((a, b) => a + b, 0) : 0;
  const earlyDays = Math.min(EARLY_DAYS, series?.buckets.length ?? 0);
  const periodWords =
    period === 'lifetime' ? 'in total' : earlyDays === 1 ? 'on the first day' : `in the first ${earlyDays} days`;
  const ageDays = Math.floor((Date.now() / 1000 - article.created_at) / 86400);

  return (
    <main>
      <div className={dashboardStyles.dashboard}>
        <header className={styles.header}>
          <p className={styles.eyebrow}>Article stats</p>
          <h1 className={styles.title}>{article.title}</h1>
          <p className={styles.meta}>
            Published{' '}
            {new Date(article.created_at * 1000).toLocaleDateString(undefined, {
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })}
            {article.minutes ? ` · ${article.minutes} min read` : ''}
            {' · '}
            <Link href={`/reader/${authorPath}/${article.dTag || article.id}`} className={styles.readLink}>
              Read article
              <ArrowTopRightOnSquareIcon className={styles.readIcon} aria-hidden="true" />
            </Link>
          </p>
          {article.hashtags.length > 0 && (
            <ul className={styles.tags}>
              {[...new Set(article.hashtags.map((t) => t.toLowerCase()))].map((tag) => (
                <li key={tag}>#{tag}</li>
              ))}
            </ul>
          )}
          <p className={dashboardStyles['dashboard-status']} aria-live="polite">
            {refreshing ? 'Updating…' : '\u00a0'}
          </p>
        </header>

        <div className={dashboardStyles['stats-grid']}>
          {[
            { label: 'Interactions', value: total, Icon: SparklesIcon },
            { label: 'Reactions', value: detail?.totals.reactions, Icon: HandThumbUpIcon },
            { label: 'Comments', value: detail?.totals.comments, Icon: ChatBubbleLeftIcon },
            { label: 'Reposts', value: detail?.totals.reposts, Icon: ArrowPathIcon },
          ].map(({ label, value, Icon }) => (
            <div key={label} className={dashboardStyles['stat-card']}>
              <div className={dashboardStyles['stat-icon']}>
                <Icon className={dashboardStyles.icon} />
              </div>
              <div className={dashboardStyles['stat-content']}>
                <h3 className={dashboardStyles['stat-number']}>{loading ? pending : (value ?? 0).toLocaleString()}</h3>
                <p className={dashboardStyles['stat-label']}>{label}</p>
              </div>
            </div>
          ))}
          <div className={dashboardStyles['stat-card']}>
            <div className={dashboardStyles['stat-icon']}>
              <BoltIcon className={dashboardStyles.icon} />
            </div>
            <div className={dashboardStyles['stat-content']}>
              <h3 className={dashboardStyles['stat-number']}>{loading ? pending : detail.totals.zaps}</h3>
              <p className={dashboardStyles['stat-label']}>Zaps</p>
              {detail && (
                <p className={dashboardStyles['stat-subtext']}>
                  ⚡ {Math.round(detail.totals.sats).toLocaleString()} sats
                </p>
              )}
            </div>
          </div>
        </div>

        {detail?.firstWeekShare !== null && detail?.firstWeekShare !== undefined && (
          <p className={styles.insight}>
            <strong>{Math.round(detail.firstWeekShare * 100)}%</strong> of its interactions came in the first week
            after publishing.
          </p>
        )}

        <div className={dashboardStyles['range-row']}>
          <div className={dashboardStyles['range-control']} role="group" aria-label="Period">
            {(
              [
                ['early', `First ${EARLY_DAYS} days`],
                ['lifetime', 'All time'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`${dashboardStyles['range-button']} ${
                  period === key ? dashboardStyles['range-button-active'] : ''
                }`}
                aria-pressed={period === key}
                onClick={() => setPeriod(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <span className={dashboardStyles['range-description']}>
            {period === 'early'
              ? ageDays < EARLY_DAYS
                ? `Daily, since publishing ${ageDays + 1} day${ageDays === 0 ? '' : 's'} ago`
                : 'Daily, from the publishing day'
              : 'Monthly, since publishing'}
          </span>
        </div>

        <ColumnChart
          title="Engagement"
          summary={detail ? `${periodInteractions.toLocaleString()} interactions ${periodWords}` : undefined}
          series={ENGAGEMENT_SERIES}
          buckets={series?.buckets ?? []}
          values={series?.engagement ?? []}
          loading={loading}
        />

        <ColumnChart
          title="Sats earned"
          summary={detail ? `${Math.round(periodSats).toLocaleString()} sats ${periodWords}` : undefined}
          series={SATS_SERIES}
          buckets={series?.buckets ?? []}
          values={series?.sats ?? []}
          format={formatSats}
          loading={loading}
        />

        <section className={styles.card} aria-labelledby="reactions-title">
          <h2 id="reactions-title" className={styles.cardTitle}>
            Reactions
          </h2>
          {loading ? (
            <p className={styles.empty}>Loading reactions…</p>
          ) : detail.reactions.length === 0 ? (
            <p className={styles.empty}>No reactions yet.</p>
          ) : (
            <ul className={styles.reactions}>
              {detail.reactions.map((r) => (
                <li key={r.emoji} className={styles.reaction}>
                  <span className={styles.reactionGlyph}>
                    <ReactionGlyph emoji={r.emoji} url={r.url} />
                  </span>
                  <span className={styles.reactionCount}>{r.count.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <Supporters
          title="People who engaged"
          emptyText="No one has engaged with this article yet."
          supporters={people}
          profiles={profiles}
          loading={loading}
          npubOf={(pk) => nip19.npubEncode(pk)}
        />
        {detail && detail.supporters.length > MAX_PEOPLE && (
          <p className={styles.more}>
            Showing the top {MAX_PEOPLE} of {detail.supporters.length} people.
          </p>
        )}
      </div>
    </main>
  );
}

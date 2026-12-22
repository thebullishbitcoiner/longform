"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { nip19 } from 'nostr-tools';
import {
  ArrowPathIcon,
  BoltIcon,
  ChatBubbleLeftIcon,
  BanknotesIcon,
  DocumentTextIcon,
  HandThumbUpIcon,
} from '@heroicons/react/24/outline';
import { AuthGuard } from '@/components/AuthGuard';
import { addTo, emptyEngagement, type Engagement } from '@/nostr/dashboardStats';
import {
  buildHashtagPerformance,
  buildPreviousPeriod,
  buildPublishing,
  buildView,
  RANGES,
  type RangeKey,
} from './analytics';
import ColumnChart, { type ChartSeries } from './ColumnChart';
import ArticlesTable from './ArticlesTable';
import Supporters from './Supporters';
import PublishingHeatmap from './PublishingHeatmap';
import HashtagPerformance from './HashtagPerformance';
import Delta from './Delta';
import { useDashboardData } from './useDashboardData';
import styles from './page.module.css';

const RANGE_KEY = 'longform_dashboardRange';
const PREVIOUS_LABEL: Record<RangeKey, string> = {
  '30d': 'previous 30 days',
  '90d': 'previous 90 days',
  '1y': 'previous 12 months',
  all: '',
};

/** Categorical slots 1-4, validated for colour-vision deficiency on the #18181b card surface. */
const ENGAGEMENT_SERIES: ChartSeries[] = [
  { name: 'Reactions', color: '#338ced' },
  { name: 'Comments', color: '#e76624' },
  { name: 'Reposts', color: '#00a888' },
  { name: 'Zaps', color: '#d28e05' },
];
const SATS_SERIES: ChartSeries[] = [{ name: 'Sats', color: '#8b5cf6' }];

const formatSats = (n: number) => `${Math.round(n).toLocaleString()} sats`;

function readRange(): RangeKey {
  if (typeof window === 'undefined') return '1y';
  const saved = localStorage.getItem(RANGE_KEY);
  return RANGES.some((r) => r.key === saved) ? (saved as RangeKey) : '1y';
}

const DashboardPage: React.FC = () => {
  const { data, profiles, refreshing } = useDashboardData();
  const [range, setRange] = useState<RangeKey>('1y');

  useEffect(() => setRange(readRange()), []);
  const chooseRange = (key: RangeKey) => {
    setRange(key);
    try {
      localStorage.setItem(RANGE_KEY, key);
    } catch {
      /* not remembered */
    }
  };


  const view = useMemo(
    () => (data ? buildView(range, data.articles, data.events ?? [], new Date()) : null),
    [data, range]
  );
  const publishing = useMemo(() => (data ? buildPublishing(range, data.articles, new Date()) : null), [data, range]);
  const hashtagPerformance = useMemo(
    () => (data ? buildHashtagPerformance(range, data.articles, data.events ?? [], new Date()) : null),
    [data, range]
  );
  /** Lifetime engagement per article, for the heatmap's day details. */
  const lifetime = useMemo(() => {
    if (!data?.events) return null;
    const map = new Map<string, Engagement>();
    for (const event of data.events) {
      let tally = map.get(event.article);
      if (!tally) map.set(event.article, (tally = emptyEngagement()));
      addTo(tally, event);
    }
    return map;
  }, [data]);
  const engagementLoaded = !!data?.events;
  const rangeInfo = RANGES.find((r) => r.key === range)!;
  const previous = useMemo(
    () => (data ? buildPreviousPeriod(range, data.articles, data.events ?? [], new Date()) : null),
    [data, range]
  );
  const previousLabel = PREVIOUS_LABEL[range];
  const fmt = (n: number) => Math.round(n).toLocaleString();
  const tiles = view
    ? [
        {
          label: range === 'all' ? 'Articles' : 'Published',
          value: view.articlesPublished,
          previous: previous?.published ?? null,
          needsEngagement: false,
          Icon: DocumentTextIcon,
        },
        { label: 'Reactions', value: view.totals.reactions, previous: previous?.totals.reactions ?? null, needsEngagement: true, Icon: HandThumbUpIcon },
        { label: 'Comments', value: view.totals.comments, previous: previous?.totals.comments ?? null, needsEngagement: true, Icon: ChatBubbleLeftIcon },
        { label: 'Reposts', value: view.totals.reposts, previous: previous?.totals.reposts ?? null, needsEngagement: true, Icon: ArrowPathIcon },
        { label: 'Zaps', value: view.totals.zaps, previous: previous?.totals.zaps ?? null, needsEngagement: true, Icon: BoltIcon },
        {
          label: 'Sats',
          value: view.totals.sats,
          previous: previous?.totals.sats ?? null,
          needsEngagement: true,
          Icon: BanknotesIcon,
          format: fmt,
        },
      ]
    : [];

  const pending = <span className={styles['stat-pending']} aria-label="Loading" />;

  return (
    <AuthGuard>
      {!data && refreshing ? (
        <main>
          <div className="loading-content">
            <div className="loading-spinner"></div>
            <p className="loading-text">Loading your dashboard...</p>
          </div>
        </main>
      ) : !data || !view ? (
        <main>
          <div className={styles['dashboard-error']}>
            <p>Failed to load dashboard data.</p>
          </div>
        </main>
      ) : (
        <main>
          <div className={styles.dashboard}>
            <div className={styles['dashboard-header']}>
              <h1 className={styles['dashboard-title']}>Dashboard</h1>
              <p className={styles['dashboard-subtitle']}>Analytics for your longform articles</p>
              <p className={styles['dashboard-status']} aria-live="polite">
                {refreshing ? 'Updating…' : '\u00a0'}
              </p>
            </div>

            {/* One range control scopes everything below it. */}
            <div className={styles['range-row']}>
              <div className={styles['range-control']} role="group" aria-label="Time range">
                {RANGES.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    className={`${styles['range-button']} ${range === r.key ? styles['range-button-active'] : ''}`}
                    aria-pressed={range === r.key}
                    onClick={() => chooseRange(r.key)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <span className={styles['range-description']}>Showing {rangeInfo.description}</span>
            </div>

            <div className={styles['stats-grid']}>
              {tiles.map(({ label, value, previous: before, needsEngagement, Icon, format }) => (
                <div key={label} className={styles['stat-card']}>
                  <div className={styles['stat-icon']}>
                    <Icon className={styles.icon} />
                  </div>
                  <div className={styles['stat-content']}>
                    <h3 className={styles['stat-number']}>
                      {needsEngagement && !engagementLoaded ? pending : (format ?? fmt)(value)}
                    </h3>
                    <p className={styles['stat-label']}>{label}</p>
                    {before !== null && (!needsEngagement || engagementLoaded) && (
                      <Delta current={value} previous={before} period={previousLabel} format={format} />
                    )}
                  </div>
                </div>
              ))}
            </div>

            <ColumnChart
              title="Engagement"
              summary={
                engagementLoaded
                  ? `${(view.totals.reactions + view.totals.comments + view.totals.reposts + view.totals.zaps).toLocaleString()} interactions`
                  : undefined
              }
              series={ENGAGEMENT_SERIES}
              buckets={view.buckets}
              values={view.engagementSeries}
              loading={!engagementLoaded}
            />

            <ColumnChart
              title="Sats earned"
              summary={
                engagementLoaded
                  ? `${Math.round(view.totals.sats).toLocaleString()} sats from ${view.totals.zaps.toLocaleString()} zap${view.totals.zaps === 1 ? '' : 's'}`
                  : undefined
              }
              series={SATS_SERIES}
              buckets={view.buckets}
              values={view.satsSeries}
              format={formatSats}
              loading={!engagementLoaded}
            />

            {publishing && <PublishingHeatmap view={publishing} lifetime={lifetime} />}

            <Supporters
              supporters={view.supporters}
              profiles={profiles}
              loading={!engagementLoaded}
              npubOf={(pk) => nip19.npubEncode(pk)}
            />

            <ArticlesTable
              articles={data.articles}
              perArticle={view.perArticle}
              loading={!engagementLoaded}
              rangeDescription={rangeInfo.description}
            />

            {hashtagPerformance && (
              <HashtagPerformance
                tags={hashtagPerformance.tags}
                minArticles={hashtagPerformance.minArticles}
                loading={!engagementLoaded}
              />
            )}
          </div>
        </main>
      )}
    </AuthGuard>
  );
};

export default DashboardPage;

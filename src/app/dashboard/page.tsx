"use client";

import React, { useEffect, useMemo, useState } from 'react';
import { nip19 } from 'nostr-tools';
import { ChatBubbleLeftIcon, BoltIcon, ArrowPathIcon, DocumentTextIcon, HandThumbUpIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { useNostr } from '@/contexts/NostrContext';
import { AuthGuard } from '@/components/AuthGuard';
import { nostrDebug } from '@/nostr/debug';
import { CONTACT_LIST_RELAYS } from '@/config/relays';
import {
  addTo,
  type DashboardData,
  emptyEngagement,
  type Engagement,
  loadArticles,
  loadCachedDashboard,
  loadEngagement,
  loadProfiles,
  saveCachedDashboard,
  type SupporterProfile,
} from '@/nostr/dashboardStats';
import {
  buildHashtagPerformance,
  buildPublishing,
  buildView,
  RANGES,
  type RangeKey,
  supporterPubkeys,
} from './analytics';
import ColumnChart, { type ChartSeries } from './ColumnChart';
import ArticlesTable from './ArticlesTable';
import Supporters from './Supporters';
import PublishingHeatmap from './PublishingHeatmap';
import HashtagPerformance from './HashtagPerformance';
import styles from './page.module.css';

const RANGE_KEY = 'longform_dashboardRange';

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
  const { ndk, isAuthenticated, currentUser } = useNostr();
  const pubkey = currentUser?.pubkey;
  const [data, setData] = useState<DashboardData | null>(null);
  const [profiles, setProfiles] = useState<Record<string, SupporterProfile>>({});
  /** True while anything is still being fetched (cached data may be on screen). */
  const [refreshing, setRefreshing] = useState(true);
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

  useEffect(() => {
    if (!ndk || !isAuthenticated || !pubkey) {
      setRefreshing(false);
      return;
    }
    let cancelled = false;
    const cached = loadCachedDashboard(pubkey);
    setData(cached);
    setProfiles(cached?.profiles ?? {});
    setRefreshing(true);

    let shown = !!cached;
    (async () => {
      try {
        const { articles, relays, writeRelays } = await loadArticles(ndk, pubkey);
        if (cancelled) return;
        // Show articles and hashtags right away; keep cached engagement until fresh numbers arrive.
        setData((prev) => ({ articles, events: prev?.events ?? null }));
        shown = true;

        const events = await loadEngagement(ndk, pubkey, articles, relays, writeRelays);
        if (cancelled) return;
        const fresh = { articles, events };
        setData(fresh);
        nostrDebug('Dashboard: loaded', articles.length, 'articles,', events.length, 'engagement events');

        // Names and pictures for the people in the supporters lists.
        const wanted = supporterPubkeys(articles, events, new Date());
        const fetched = await loadProfiles(ndk, wanted, [...new Set([...relays, ...CONTACT_LIST_RELAYS])]).catch(
          () => ({}) as Record<string, SupporterProfile>
        );
        if (cancelled) return;
        const merged = { ...(cached?.profiles ?? {}), ...fetched };
        const kept = Object.fromEntries(wanted.filter((pk) => merged[pk]).map((pk) => [pk, merged[pk]]));
        setProfiles(kept);
        saveCachedDashboard(pubkey, fresh, kept);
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
  }, [ndk, isAuthenticated, pubkey]);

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

  const authorPath = encodeURIComponent(currentUser?.nip05 || currentUser?.npub || pubkey || '');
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
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <DocumentTextIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{view.articlesPublished}</h3>
                  <p className={styles['stat-label']}>{range === 'all' ? 'Articles' : 'Published'}</p>
                </div>
              </div>
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <BoltIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{engagementLoaded ? view.totals.zaps : pending}</h3>
                  <p className={styles['stat-label']}>Zaps</p>
                  {engagementLoaded && (
                    <p className={styles['stat-subtext']}>⚡ {Math.round(view.totals.sats).toLocaleString()} sats</p>
                  )}
                </div>
              </div>
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <HandThumbUpIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{engagementLoaded ? view.totals.reactions : pending}</h3>
                  <p className={styles['stat-label']}>Reactions</p>
                </div>
              </div>
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <ChatBubbleLeftIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{engagementLoaded ? view.totals.comments : pending}</h3>
                  <p className={styles['stat-label']}>Comments</p>
                </div>
              </div>
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <ArrowPathIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{engagementLoaded ? view.totals.reposts : pending}</h3>
                  <p className={styles['stat-label']}>Reposts</p>
                </div>
              </div>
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

            {publishing && <PublishingHeatmap view={publishing} lifetime={lifetime} authorPath={authorPath} />}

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
              authorPath={authorPath}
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

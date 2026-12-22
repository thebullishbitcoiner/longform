"use client";

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChatBubbleLeftIcon, BoltIcon, ArrowPathIcon, DocumentTextIcon, HandThumbUpIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { useNostr } from '@/contexts/NostrContext';
import { AuthGuard } from '@/components/AuthGuard';
import { nostrDebug } from '@/nostr/debug';
import {
  type DashboardData,
  type Engagement,
  loadArticles,
  loadCachedDashboard,
  loadEngagement,
  saveCachedDashboard,
  totalEngagement,
} from '@/nostr/dashboardStats';
import styles from './page.module.css';

const TOP_ARTICLES = 5;
const MIN_TAG_FONT = 12;
const MAX_TAG_FONT = 30;

const ZERO: Engagement = { zaps: 0, zapAmount: 0, reactions: 0, comments: 0, reposts: 0 };

const DashboardPage: React.FC = () => {
  const { ndk, isAuthenticated, currentUser } = useNostr();
  const pubkey = currentUser?.pubkey;
  const [data, setData] = useState<DashboardData | null>(null);
  /** True while anything is still being fetched (cached data may be on screen). */
  const [refreshing, setRefreshing] = useState(true);

  useEffect(() => {
    if (!ndk || !isAuthenticated || !pubkey) {
      setRefreshing(false);
      return;
    }
    let cancelled = false;
    const cached = loadCachedDashboard(pubkey);
    setData(cached);
    setRefreshing(true);

    let shown = !!cached;
    (async () => {
      try {
        const { articles, relays, writeRelays } = await loadArticles(ndk, pubkey);
        if (cancelled) return;
        // Show articles and hashtags right away; keep cached engagement until fresh numbers arrive.
        setData((prev) => ({ articles, engagement: prev?.engagement ?? null }));
        shown = true;

        const engagement = await loadEngagement(ndk, pubkey, articles, relays, writeRelays);
        if (cancelled) return;
        const fresh = { articles, engagement };
        setData(fresh);
        saveCachedDashboard(pubkey, fresh);
        nostrDebug('Dashboard: loaded', articles.length, 'articles from', relays.length, 'relays');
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

  const view = useMemo(() => {
    if (!data) return null;
    const engagementLoaded = data.engagement !== null;
    const rows = data.articles.map((article) => ({
      ...article,
      ...(data.engagement?.[article.id] ?? ZERO),
    }));
    const totals = rows.reduce(
      (sum, row) => ({
        zaps: sum.zaps + row.zaps,
        zapAmount: sum.zapAmount + row.zapAmount,
        reactions: sum.reactions + row.reactions,
        comments: sum.comments + row.comments,
        reposts: sum.reposts + row.reposts,
      }),
      { ...ZERO }
    );
    const best = [...rows]
      .sort((a, b) => totalEngagement(b) - totalEngagement(a) || b.created_at - a.created_at)
      .slice(0, TOP_ARTICLES);

    const counts = new Map<string, number>();
    for (const article of data.articles) {
      for (const tag of new Set(article.hashtags.map((t) => t.toLowerCase().trim()).filter(Boolean))) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    const maxCount = Math.max(1, ...counts.values());
    const hashtags = [...counts.entries()]
      .map(([tag, count]) => ({
        tag,
        count,
        fontSize: MIN_TAG_FONT + (count / maxCount) * (MAX_TAG_FONT - MIN_TAG_FONT),
        opacity: 0.6 + (count / maxCount) * 0.4,
      }))
      .sort((a, b) => b.count - a.count);

    return { engagementLoaded, totals, best, hashtags, articleCount: data.articles.length };
  }, [data]);

  const authorPath = encodeURIComponent(currentUser?.nip05 || currentUser?.npub || pubkey || '');
  const pending = <span className={styles['stat-pending']} aria-label="Loading" />;

  return (
    <AuthGuard>
      {!view && refreshing ? (
        <main>
          <div className="loading-content">
            <div className="loading-spinner"></div>
            <p className="loading-text">Loading your dashboard...</p>
          </div>
        </main>
      ) : !view ? (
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

            <div className={styles['stats-grid']}>
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <DocumentTextIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{view.articleCount}</h3>
                  <p className={styles['stat-label']}>Total Articles</p>
                </div>
              </div>
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <BoltIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{view.engagementLoaded ? view.totals.zaps : pending}</h3>
                  <p className={styles['stat-label']}>Total Zaps</p>
                  {view.engagementLoaded && (
                    <p className={styles['stat-subtext']}>⚡ {Math.round(view.totals.zapAmount).toLocaleString()} sats</p>
                  )}
                </div>
              </div>
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <HandThumbUpIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{view.engagementLoaded ? view.totals.reactions : pending}</h3>
                  <p className={styles['stat-label']}>Total Reactions</p>
                </div>
              </div>
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <ChatBubbleLeftIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{view.engagementLoaded ? view.totals.comments : pending}</h3>
                  <p className={styles['stat-label']}>Total Comments</p>
                </div>
              </div>
              <div className={styles['stat-card']}>
                <div className={styles['stat-icon']}>
                  <ArrowPathIcon className={styles.icon} />
                </div>
                <div className={styles['stat-content']}>
                  <h3 className={styles['stat-number']}>{view.engagementLoaded ? view.totals.reposts : pending}</h3>
                  <p className={styles['stat-label']}>Total Reposts</p>
                </div>
              </div>
            </div>

            <div className={styles['best-performing-section']}>
              <h2 className={styles['section-title']}>Best Performing Articles</h2>
              {view.best.length > 0 ? (
                <div className={styles['articles-list']}>
                  {view.best.map((article) => (
                    <Link
                      key={article.id}
                      href={`/reader/${authorPath}/${article.dTag || article.id}`}
                      className={styles['article-card']}
                    >
                      <div className={styles['article-header']}>
                        <h3 className={styles['article-title']}>{article.title}</h3>
                        <div className={styles['article-date']}>
                          {new Date(article.created_at * 1000).toLocaleDateString()}
                        </div>
                      </div>
                      <div className={styles['article-stats']}>
                        <div className={styles['stat-item']}>
                          <BoltIcon className={styles['stat-icon-small']} />
                          <span>{view.engagementLoaded ? article.zaps : '–'}</span>
                        </div>
                        <div className={styles['stat-item']}>
                          <HandThumbUpIcon className={styles['stat-icon-small']} />
                          <span>{view.engagementLoaded ? article.reactions : '–'}</span>
                        </div>
                        <div className={styles['stat-item']}>
                          <ChatBubbleLeftIcon className={styles['stat-icon-small']} />
                          <span>{view.engagementLoaded ? article.comments : '–'}</span>
                        </div>
                        <div className={styles['stat-item']}>
                          <ArrowPathIcon className={styles['stat-icon-small']} />
                          <span>{view.engagementLoaded ? article.reposts : '–'}</span>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <div className={styles['no-articles']}>
                  <p>No articles found. Start writing to see your stats!</p>
                </div>
              )}
            </div>

            <div className={styles['hashtags-section']}>
              <h2 className={styles['section-title']}>Hashtags</h2>
              {view.hashtags.length > 0 ? (
                <div className={styles['hashtags-cloud']}>
                  {view.hashtags.map((hashtag) => (
                    <span
                      key={hashtag.tag}
                      className={styles['hashtag-tag']}
                      style={{ fontSize: `${hashtag.fontSize}px`, opacity: hashtag.opacity }}
                      title={`${hashtag.tag} (used ${hashtag.count} time${hashtag.count !== 1 ? 's' : ''})`}
                    >
                      {hashtag.tag} ({hashtag.count})
                    </span>
                  ))}
                </div>
              ) : (
                <div className={styles['no-hashtags']}>
                  <p>No hashtags found. Add hashtags to your articles to see them here!</p>
                </div>
              )}
            </div>
          </div>
        </main>
      )}
    </AuthGuard>
  );
};

export default DashboardPage;

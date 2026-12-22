'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useNostr } from '@/contexts/NostrContext';
import { AuthGuard } from '@/components/AuthGuard';
import PageSkeleton from '@/components/PageSkeleton';
import ArticleDetailView from '../../ArticleDetailView';
import { useDashboardData } from '../../useDashboardData';
import dashboardStyles from '../../page.module.css';
import styles from '../../ArticleDetailView.module.css';

/** Stats for one of the user's articles, by its d tag (or event id). */
export default function ArticleDashboardPage() {
  const params = useParams<{ d: string }>();
  const key = decodeURIComponent(params?.d ?? '');
  const { currentUser } = useNostr();
  const { data, profiles, refreshing, ensureProfiles } = useDashboardData();

  const article = useMemo(
    () => data?.articles.find((a) => a.dTag === key) ?? data?.articles.find((a) => a.id === key) ?? null,
    [data, key]
  );
  const authorPath = encodeURIComponent(currentUser?.nip05 || currentUser?.npub || currentUser?.pubkey || '');

  return (
    <AuthGuard>
      {article ? (
        <ArticleDetailView
          article={article}
          events={data?.events ?? null}
          profiles={profiles}
          refreshing={refreshing}
          authorPath={authorPath}
          onPeople={ensureProfiles}
        />
      ) : (
        <main>
          {refreshing || !data ? (
            <PageSkeleton variant="dashboard" />
          ) : (
            <div className={dashboardStyles['dashboard-error']}>
              <p>This article wasn&apos;t found among your published articles.</p>
              <Link href="/dashboard" className={styles.backLink}>
                Back to the dashboard
              </Link>
            </div>
          )}
        </main>
      )}
    </AuthGuard>
  );
}

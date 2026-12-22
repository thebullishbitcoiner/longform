'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { type ArticleSummary, type Engagement, totalEngagement } from '@/nostr/dashboardStats';
import styles from './ArticlesTable.module.css';

type SortKey = 'published' | 'reactions' | 'comments' | 'reposts' | 'zaps' | 'sats' | 'total';

const COLUMNS: { key: Exclude<SortKey, 'published'>; label: string }[] = [
  { key: 'total', label: 'Total' },
  { key: 'reactions', label: 'Reactions' },
  { key: 'comments', label: 'Comments' },
  { key: 'reposts', label: 'Reposts' },
  { key: 'zaps', label: 'Zaps' },
  { key: 'sats', label: 'Sats' },
];

type Props = {
  articles: ArticleSummary[];
  perArticle: Map<string, Engagement>;
  loading: boolean;
  authorPath: string;
  rangeDescription: string;
};

const valueOf = (key: SortKey, article: ArticleSummary, e: Engagement): number =>
  key === 'published' ? article.created_at : key === 'total' ? totalEngagement(e) : e[key];

/** Every article with its engagement in the range, sortable by any column. */
export default function ArticlesTable({ articles, perArticle, loading, authorPath, rangeDescription }: Props) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'published', desc: true });

  const rows = useMemo(() => {
    const withStats = articles.map((article) => ({
      article,
      stats: perArticle.get(article.id) ?? { zaps: 0, sats: 0, reactions: 0, comments: 0, reposts: 0 },
    }));
    return withStats.sort((a, b) => {
      const diff = valueOf(sort.key, a.article, a.stats) - valueOf(sort.key, b.article, b.stats);
      // Ties fall back to newest first.
      return (sort.desc ? -diff : diff) || b.article.created_at - a.article.created_at;
    });
  }, [articles, perArticle, sort]);

  const sortBy = (key: SortKey) =>
    setSort((cur) => (cur.key === key ? { key, desc: !cur.desc } : { key, desc: true }));

  const header = (key: SortKey, label: string, className?: string) => {
    const active = sort.key === key;
    return (
      <th
        key={key}
        scope="col"
        className={className}
        aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
      >
        <button type="button" className={`${styles.sortButton} ${active ? styles.sortActive : ''}`} onClick={() => sortBy(key)}>
          {label}
          <span className={styles.arrow} aria-hidden="true">
            {active ? (sort.desc ? '↓' : '↑') : ''}
          </span>
        </button>
      </th>
    );
  };

  return (
    <section className={styles.card} aria-labelledby="articles-title">
      <div className={styles.head}>
        <h2 id="articles-title" className={styles.title}>
          Articles
        </h2>
        <p className={styles.note}>Engagement, {rangeDescription}</p>
      </div>

      {articles.length === 0 ? (
        <p className={styles.empty}>No articles found. Start writing to see your stats!</p>
      ) : (
        <div className={styles.scroll}>
          <table className={`${styles.table} ${loading ? styles.tableLoading : ''}`}>
            <thead>
              <tr>
                {header('published', 'Article', styles.titleCol)}
                {COLUMNS.map((c) => header(c.key, c.label))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ article, stats }) => (
                <tr key={article.id}>
                  <th scope="row" className={styles.titleCol}>
                    <Link href={`/reader/${authorPath}/${article.dTag || article.id}`} className={styles.articleLink}>
                      {article.title}
                    </Link>
                    <span className={styles.meta}>
                      {new Date(article.created_at * 1000).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                      {article.minutes ? ` · ${article.minutes} min read` : ''}
                    </span>
                  </th>
                  {COLUMNS.map((c) => (
                    <td key={c.key} className={c.key === 'total' ? styles.totalCell : undefined}>
                      {loading ? '–' : valueOf(c.key, article, stats).toLocaleString()}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

'use client';

import { useState } from 'react';
import type { HashtagPerformance as Tag } from './analytics';
import styles from './HashtagPerformance.module.css';

type Metric = 'avgInteractions' | 'avgSats' | 'articles';

const METRICS: { key: Metric; label: string; describe: string }[] = [
  { key: 'avgInteractions', label: 'Interactions', describe: 'Average interactions per article' },
  { key: 'avgSats', label: 'Sats', describe: 'Average sats per article' },
  { key: 'articles', label: 'Articles', describe: 'Articles using the tag' },
];

const MAX_TAGS = 12;

const formatMetric = (metric: Metric, value: number) =>
  metric === 'articles'
    ? value.toLocaleString()
    : value >= 10
      ? Math.round(value).toLocaleString()
      : value.toLocaleString(undefined, { maximumFractionDigits: 1 });

type Props = {
  tags: Tag[];
  minArticles: number;
  loading: boolean;
};

/** Which topics land: hashtags ranked by engagement, sats or use. */
export default function HashtagPerformance({ tags, minArticles, loading }: Props) {
  const [metric, setMetric] = useState<Metric>('avgInteractions');
  const info = METRICS.find((m) => m.key === metric)!;
  const needsEngagement = metric !== 'articles';

  const sorted = [...tags]
    .sort((a, b) => b[metric] - a[metric] || b.articles - a.articles || a.tag.localeCompare(b.tag))
    .slice(0, MAX_TAGS);
  const max = Math.max(...sorted.map((t) => t[metric]), 0);

  return (
    <section className={styles.card} aria-labelledby="hashtags-title">
      <div className={styles.head}>
        <h2 id="hashtags-title" className={styles.title}>
          Hashtag performance
        </h2>
        <div className={styles.metrics} role="group" aria-label="Measure">
          {METRICS.map((m) => (
            <button
              key={m.key}
              type="button"
              className={`${styles.metric} ${metric === m.key ? styles.metricActive : ''}`}
              aria-pressed={metric === m.key}
              onClick={() => setMetric(m.key)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <p className={styles.note}>
        {info.describe}
        {needsEngagement ? ' (lifetime)' : ''}, for articles published in this period
        {minArticles > 1 ? `; tags on at least ${minArticles} articles` : ''}.
      </p>

      {tags.length === 0 ? (
        <p className={styles.empty}>No hashtags on articles published in this period.</p>
      ) : needsEngagement && loading ? (
        <p className={styles.empty}>Loading engagement…</p>
      ) : (
        <ol className={styles.bars}>
          {sorted.map((t) => {
            const value = t[metric];
            const width = max > 0 ? Math.max((value / max) * 100, value > 0 ? 1.5 : 0) : 0;
            return (
              <li key={t.tag} className={styles.row}>
                <span className={styles.label}>
                  <span className={styles.tag}>#{t.tag}</span>
                  <span className={styles.sub}>
                    {t.articles} article{t.articles === 1 ? '' : 's'}
                  </span>
                </span>
                <span className={styles.track}>
                  <span className={styles.area}>
                    <span className={styles.bar} style={{ width: `${width}%` }} />
                    <span className={styles.value} style={{ left: `${width}%` }}>
                      {formatMetric(metric, value)}
                    </span>
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {sorted.length < tags.length && (
        <p className={styles.more}>
          Top {sorted.length} of {tags.length} tags
        </p>
      )}
    </section>
  );
}

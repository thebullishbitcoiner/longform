'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { Engagement } from '@/nostr/dashboardStats';
import { totalEngagement } from '@/nostr/dashboardStats';
import type { HeatmapDay, PublishingView } from './analytics';
import styles from './PublishingHeatmap.module.css';

type Props = {
  view: PublishingView;
  /** Lifetime engagement per article id, once loaded. */
  lifetime: Map<string, Engagement> | null;
  authorPath: string;
};

const WEEKDAYS = ['Mon', '', 'Wed', '', 'Fri', '', ''];

const levelOf = (count: number) => (count === 0 ? 0 : count === 1 ? 1 : 2);

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

const longDate = (at: number) =>
  new Date(at * 1000).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/** Calendar of publishing days in the range, one column per week. */
export default function PublishingHeatmap({ view, lifetime, authorPath }: Props) {
  const [selected, setSelected] = useState<HeatmapDay | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Start scrolled to the most recent weeks.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
    setSelected(null);
  }, [view]);

  // Month label over the first week that starts in a new month.
  const monthLabels = view.weeks.map((week, i) => {
    const first = new Date(week[0].at * 1000);
    const prev = i > 0 ? new Date(view.weeks[i - 1][0].at * 1000) : null;
    if (prev && prev.getMonth() === first.getMonth()) return '';
    if (!prev && first.getDate() > 7) return '';
    return first.toLocaleDateString(undefined, { month: 'short' });
  });

  const gap = view.averageGapDays;

  return (
    <section className={styles.card} aria-labelledby="publishing-title">
      <div className={styles.head}>
        <h2 id="publishing-title" className={styles.title}>
          Publishing
        </h2>
      </div>

      <dl className={styles.facts}>
        <div>
          <dt>Articles</dt>
          <dd>{view.published.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Longest streak</dt>
          <dd>{plural(view.longestStreak, 'week')}</dd>
        </div>
        <div>
          <dt>Current streak</dt>
          <dd>{plural(view.currentStreak, 'week')}</dd>
        </div>
        <div>
          <dt>Average gap</dt>
          <dd>{gap === null ? '–' : gap < 1.5 ? '1 day' : `${Math.round(gap)} days`}</dd>
        </div>
      </dl>

      <div className={styles.scroll} ref={scrollRef}>
        <div className={styles.grid} role="grid" aria-label="Days you published">
          <div className={styles.weekdays} aria-hidden="true">
            <span className={styles.monthSpacer} />
            {WEEKDAYS.map((d, i) => (
              <span key={i} className={styles.weekday}>
                {d}
              </span>
            ))}
          </div>
          {view.weeks.map((week, w) => (
            <div key={week[0].at} className={styles.week} role="row">
              <span className={styles.month} aria-hidden="true">
                {monthLabels[w]}
              </span>
              {week.map((day) => {
                const count = day.articles.length;
                const label = `${longDate(day.at)}: ${count === 0 ? 'nothing published' : day.articles.map((a) => a.title).join(', ')}`;
                return (
                  <button
                    key={day.at}
                    type="button"
                    role="gridcell"
                    className={`${styles.cell} ${styles[`level${levelOf(count)}`]} ${day.inRange ? '' : styles.outOfRange} ${
                      selected?.at === day.at ? styles.selected : ''
                    }`}
                    aria-label={label}
                    disabled={!day.inRange}
                    onPointerEnter={(e) => e.pointerType === 'mouse' && setSelected(day)}
                    onFocus={() => setSelected(day)}
                    onClick={() => setSelected(day)}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className={styles.footer}>
        <div className={styles.detail} aria-live="polite">
          {!selected ? (
            <span className={styles.hint}>Tap or hover a day to see what you published.</span>
          ) : selected.articles.length === 0 ? (
            <span>
              <strong>{longDate(selected.at)}</strong> · nothing published
            </span>
          ) : (
            <>
              <strong>{longDate(selected.at)}</strong>
              {selected.articles.map((article) => {
                const tally = lifetime?.get(article.id);
                return (
                  <span key={article.id} className={styles.detailArticle}>
                    <Link href={`/reader/${authorPath}/${article.dTag || article.id}`}>{article.title}</Link>
                    {tally && (
                      <span className={styles.detailStats}>
                        {' '}
                        · {plural(totalEngagement(tally), 'interaction')}
                        {tally.sats > 0 ? ` · ${Math.round(tally.sats).toLocaleString()} sats` : ''}
                      </span>
                    )}
                  </span>
                );
              })}
            </>
          )}
        </div>
        <div className={styles.legend} aria-hidden="true">
          <span>None</span>
          <span className={`${styles.legendCell} ${styles.level0}`} />
          <span className={`${styles.legendCell} ${styles.level1}`} />
          <span className={`${styles.legendCell} ${styles.level2}`} />
          <span>2+</span>
        </div>
      </div>
    </section>
  );
}

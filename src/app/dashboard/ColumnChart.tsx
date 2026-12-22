'use client';

import { useEffect, useId, useRef, useState } from 'react';
import styles from './ColumnChart.module.css';

export type ChartSeries = { name: string; color: string };
export type ChartBucket = { label: string; longLabel: string };

type Props = {
  title: string;
  /** One-line summary under the title (e.g. the range total). */
  summary?: React.ReactNode;
  series: ChartSeries[];
  buckets: ChartBucket[];
  /** values[bucket][series] */
  values: number[][];
  format?: (n: number) => string;
  /** Shown instead of the plot while data loads. */
  loading?: boolean;
};

const HEIGHT = 200;
const MARGIN = { top: 8, right: 4, bottom: 24, left: 40 };
const MAX_BAR = 24;
const GAP = 2;
const RADIUS = 4;
const MIN_LABEL_SPACING = 44;

const defaultFormat = (n: number) => n.toLocaleString();

/** Round the axis maximum up to a whole 1, 2 or 5 × a power of ten step, in about `ticks` steps. */
function niceScale(max: number, ticks = 4): { top: number; step: number } {
  if (max <= 0) return { top: ticks, step: 1 };
  const raw = max / ticks;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power);
  return { top: step * Math.ceil(max / step), step };
}

const compact = (n: number) =>
  n >= 10000 ? new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString();

/** Bar segment with a 4px rounded data end (top) and a square base. */
function roundedTop(x: number, y: number, w: number, h: number): string {
  const r = Math.min(RADIUS, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * Stacked column chart drawn in SVG. Each bucket is a hit target (hover,
 * tap or keyboard focus) that shows every series' value in a tooltip; a
 * table view under the chart carries the same numbers without hovering.
 */
export default function ColumnChart({ title, summary, series, buckets, values, format = defaultFormat, loading }: Props) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  /** Pointer type of the press in progress, so focus from a tap isn't treated as keyboard focus. */
  const pressRef = useRef<string | null>(null);
  const titleId = useId();

  // A changed range or data set clears the selection.
  useEffect(() => setActive(null), [buckets, values]);

  const plotW = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const totals = values.map((row) => row.reduce((a, b) => a + b, 0));
  const { top, step } = niceScale(Math.max(0, ...totals));
  const ticks: number[] = [];
  for (let t = 0; t <= top; t += step) ticks.push(t);
  const y = (v: number) => MARGIN.top + plotH - (v / top) * plotH;

  const band = buckets.length > 0 ? plotW / buckets.length : 0;
  const barW = Math.max(1, Math.min(MAX_BAR, band - GAP));
  const labelEvery = Math.max(1, Math.ceil(MIN_LABEL_SPACING / Math.max(band, 1)));
  const grandTotal = totals.reduce((a, b) => a + b, 0);

  const tooltipLeft =
    active === null ? 0 : Math.min(Math.max(MARGIN.left + band * (active + 0.5), 80), Math.max(80, width - 80));

  return (
    <section className={styles.card} aria-labelledby={titleId}>
      <div className={styles.head}>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        {summary && <p className={styles.summary}>{summary}</p>}
      </div>

      {series.length > 1 && (
        <ul className={styles.legend} aria-label="Legend">
          {series.map((s) => (
            <li key={s.name} className={styles.legendItem}>
              <span className={styles.swatch} style={{ background: s.color }} aria-hidden="true" />
              {s.name}
            </li>
          ))}
        </ul>
      )}

      <div
        ref={wrapRef}
        className={`${styles.plot} ${loading ? styles.plotLoading : ''}`}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
      >
        {loading && <p className={styles.loadingNote}>Loading engagementâ€¦</p>}
        {width > 0 && !loading && (
          <svg width={width} height={HEIGHT} role="img" aria-label={`${title}, ${buckets.length} periods`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(t)} y2={y(t)} className={styles.grid} />
                <text x={MARGIN.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className={styles.tick}>
                  {compact(t)}
                </text>
              </g>
            ))}

            {buckets.map((bucket, i) => {
              const x = MARGIN.left + band * i + (band - barW) / 2;
              const row = values[i] ?? [];
              const lastNonZero = row.reduce((last, v, s) => (v > 0 ? s : last), -1);
              let base = 0;
              const dim = active !== null && active !== i;
              return (
                <g key={bucket.longLabel} opacity={dim ? 0.45 : 1}>
                  {row.map((v, s) => {
                    if (v <= 0) return null;
                    const y0 = y(base);
                    base += v;
                    const y1 = y(base);
                    // 2px surface gap above every segment that has another on top.
                    const h = Math.max(1, y0 - y1 - (s < lastNonZero ? GAP : 0));
                    const yTop = y0 - h;
                    return s === lastNonZero ? (
                      <path key={s} d={roundedTop(x, yTop, barW, h)} fill={series[s].color} />
                    ) : (
                      <rect key={s} x={x} y={yTop} width={barW} height={h} fill={series[s].color} />
                    );
                  })}
                  {i % labelEvery === 0 && (
                    <text x={x + barW / 2} y={HEIGHT - 6} textAnchor="middle" className={styles.tick}>
                      {bucket.label}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Hit targets: the whole column band, taller and wider than the bar. */}
            {buckets.map((bucket, i) => (
              <rect
                key={`hit-${bucket.longLabel}`}
                x={MARGIN.left + band * i}
                y={MARGIN.top}
                width={band}
                height={plotH}
                className={styles.hit}
                tabIndex={0}
                aria-label={`${bucket.longLabel}: ${series.map((s, si) => `${s.name} ${format(values[i]?.[si] ?? 0)}`).join(', ')}`}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setActive(i)}
                onPointerDown={(e) => (pressRef.current = e.pointerType)}
                onClick={() => {
                  const press = pressRef.current;
                  pressRef.current = null;
                  // Mouse: hover already shows it. Touch: tap toggles. Keyboard (Enter): toggles.
                  if (press === 'mouse') setActive(i);
                  else setActive((cur) => (cur === i && press === null ? null : i));
                }}
                onFocus={() => pressRef.current === null && setActive(i)}
                onBlur={() => setActive(null)}
              />
            ))}
          </svg>
        )}

        {active !== null && buckets[active] && !loading && (
          <div className={styles.tooltip} style={{ left: tooltipLeft }} role="status">
            <div className={styles.tooltipLabel}>{buckets[active].longLabel}</div>
            {series.map((s, si) => (
              <div key={s.name} className={styles.tooltipRow}>
                <span className={styles.lineKey} style={{ background: s.color }} aria-hidden="true" />
                <strong className={styles.tooltipValue}>{format(values[active]?.[si] ?? 0)}</strong>
                <span className={styles.tooltipName}>{s.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {!loading && grandTotal === 0 && <p className={styles.empty}>Nothing in this period yet.</p>}

      {!loading && (
        <details className={styles.tableView}>
          <summary>Show as table</summary>
          <div className={styles.tableScroll}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Period</th>
                  {series.map((s) => (
                    <th key={s.name} scope="col">
                      {s.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {buckets.map((bucket, i) => (
                  <tr key={bucket.longLabel}>
                    <th scope="row">{bucket.longLabel}</th>
                    {series.map((s, si) => (
                      <td key={s.name}>{format(values[i]?.[si] ?? 0)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

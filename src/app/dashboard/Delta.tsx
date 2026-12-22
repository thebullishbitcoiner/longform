'use client';

import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon } from '@heroicons/react/20/solid';
import styles from './Delta.module.css';

type Props = {
  current: number;
  previous: number;
  /** e.g. "previous 30 days" */
  period: string;
  format?: (n: number) => string;
};

/**
 * Change against the previous period of the same length. Direction is shown
 * by the arrow and the sign, not by colour alone; more is better here.
 */
export default function Delta({ current, previous, period, format = (n) => n.toLocaleString() }: Props) {
  const diff = current - previous;
  const direction = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
  const Icon = direction === 'up' ? ArrowUpRightIcon : direction === 'down' ? ArrowDownRightIcon : MinusIcon;
  const pct = previous > 0 ? Math.round((diff / previous) * 100) : null;
  const signed = `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${format(Math.abs(diff))}`;
  const label =
    direction === 'flat'
      ? 'No change'
      : pct === null
        ? signed
        : `${signed} (${diff > 0 ? '+' : '−'}${Math.abs(pct)}%)`;

  return (
    <p className={styles.delta} title={`${format(previous)} in the ${period}`}>
      <Icon className={`${styles.icon} ${styles[direction]}`} aria-hidden="true" />
      <span className={styles.value}>{label}</span>
      <span className={styles.period}>vs {period}</span>
    </p>
  );
}

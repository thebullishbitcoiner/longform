'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useNostr } from '@/contexts/NostrContext';
import { checkArticleCoverage, rebroadcast, type CoverageReport } from '@/nostr/rebroadcast';
import styles from './RelayCoverage.module.css';

const hostOf = (url: string) => url.replace(/^wss?:\/\//, '').replace(/\/+$/, '');

/**
 * Shown on the user's own profile: which of their relays are missing which
 * articles, with a button to rebroadcast (copy the signed articles, unchanged)
 * to those relays.
 */
export default function RelayCoverage() {
  const { ndk, currentUser } = useNostr();
  const pubkey = currentUser?.pubkey;
  const [report, setReport] = useState<CoverageReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);

  const check = useCallback(async () => {
    if (!pubkey) return;
    setChecking(true);
    setCheckFailed(false);
    try {
      setReport(await checkArticleCoverage(ndk, pubkey));
    } catch (error) {
      console.error('[rebroadcast] coverage check failed', error);
      setCheckFailed(true);
    } finally {
      setChecking(false);
    }
  }, [ndk, pubkey]);

  useEffect(() => {
    void check();
  }, [check]);

  if (!pubkey) return null;

  if (checkFailed && !report) {
    return (
      <div className={styles.note}>
        Couldn&apos;t check which of your relays have your articles.{' '}
        <button className={styles.linkButton} onClick={() => void check()}>
          Try again
        </button>
      </div>
    );
  }

  if (checking && !report) {
    return <div className={styles.note}>Checking which of your relays have your articles…</div>;
  }
  if (!report) return null;

  if (report.writeRelays.length === 0) {
    return (
      <div className={styles.note}>
        You haven&apos;t published a relay list, so other apps can&apos;t tell where to find your articles. Add your
        relays in Settings.
      </div>
    );
  }

  const missingAnywhere = new Set(report.relays.flatMap((r) => r.missing.map((e) => e.tagId())));
  const unchecked = report.relays.filter((r) => !r.checked);
  const plan = report.relays.filter((r) => r.missing.length > 0).map((r) => ({ url: r.url, events: r.missing }));
  const toSend = plan.reduce((n, p) => n + p.events.length, 0);

  const run = async () => {
    if (progress) return;
    setLastResult(null);
    setProgress({ done: 0, total: toSend });
    try {
      const result = await rebroadcast(ndk, plan, (done, total) => setProgress({ done, total }));
      const summary =
        result.failed.length === 0
          ? `Copied ${result.sent} article${result.sent === 1 ? '' : 's'} to your relays.`
          : `Copied ${result.sent}. Failed: ${result.failed
              .map((f) => `${hostOf(f.url)} (${f.count}, ${f.reason})`)
              .join('; ')}`;
      setLastResult(summary);
      if (result.failed.length === 0) toast.success(summary);
      else toast.error('Some relays refused the articles. See details on your profile.');
    } finally {
      setProgress(null);
      void check();
    }
  };

  if (missingAnywhere.size === 0 && unchecked.length === 0) {
    return (
      <div className={styles.note}>
        ✓ All {report.articles.length} of your articles are on all {report.writeRelays.length} of your relays.
        {lastResult && <span className={styles.detail}> {lastResult}</span>}
      </div>
    );
  }

  return (
    <section className={styles.banner} aria-live="polite">
      {missingAnywhere.size > 0 ? (
        <p className={styles.headline}>
          {missingAnywhere.size} of your {report.articles.length} articles are missing from some of your relays. Apps
          that look for your articles on your relays won&apos;t find them.
        </p>
      ) : (
        <p className={styles.headline}>Some of your relays couldn&apos;t be checked.</p>
      )}

      <ul className={styles.relays}>
        {report.relays.map((r) => (
          <li key={r.url}>
            <span className={styles.relay}>{hostOf(r.url)}</span>{' '}
            {!r.checked ? (
              <span className={styles.warn}>couldn&apos;t check{r.reason ? ` (${r.reason})` : ''}</span>
            ) : r.missing.length === 0 ? (
              <span className={styles.ok}>has all</span>
            ) : (
              <span>missing {r.missing.length}</span>
            )}
          </li>
        ))}
      </ul>

      {toSend > 0 && (
        <button className={styles.button} onClick={() => void run()} disabled={!!progress || checking}>
          {progress ? `Rebroadcasting… ${progress.done}/${progress.total}` : 'Rebroadcast to my relays'}
        </button>
      )}
      {lastResult && <p className={styles.detail}>{lastResult}</p>}
      <p className={styles.hint}>
        Rebroadcasting sends the original signed articles unchanged. Nothing is re-signed or edited.
      </p>
    </section>
  );
}

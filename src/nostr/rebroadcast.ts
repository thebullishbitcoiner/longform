import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent, NDKRelaySet } from '@nostr-dev-kit/ndk';
import { KIND_DELETION, KIND_LONGFORM_ARTICLE } from '@/nostr/kinds';
import { fetchFromEachRelay, queryEachRelay, relaysForAuthor } from '@/nostr/authorEvents';
import { fetchWriteRelaysForAuthors } from '@/nostr/outboxFeed';
import { canAuthTo, isAuthRequired } from '@/nostr/relayAuth';

/**
 * Rebroadcast ("republish"): copy the user's already-signed articles, unchanged,
 * to the relays in their own relay list. Nothing is re-signed, so ids, dates,
 * zaps and comments stay attached. Apps that read from an author's relays
 * (the outbox model) can then find every article.
 */

const PUBLISH_TIMEOUT_MS = 10_000;
const AUTH_RETRY_DELAY_MS = 3_000;

export type RelayCoverage = {
  url: string;
  /** False when the relay didn't answer completely (refused, timed out). */
  checked: boolean;
  reason?: string;
  /** Latest article versions this relay doesn't have. */
  missing: NDKEvent[];
};

export type CoverageReport = {
  writeRelays: string[];
  /** Latest version of every article, excluding deleted ones. */
  articles: NDKEvent[];
  relays: RelayCoverage[];
};

const addressOf = (event: NDKEvent) => event.tagId();

/** Article versions the user deleted (NIP-09): by event id, or by address up to the deletion time. */
export function isDeleted(event: NDKEvent, deletions: NDKEvent[]): boolean {
  return deletions.some((deletion) =>
    deletion.tags.some(
      (t) =>
        (t[0] === 'e' && t[1] === event.id) ||
        (t[0] === 'a' && t[1] === addressOf(event) && deletion.created_at! >= event.created_at!)
    )
  );
}

export async function userWriteRelays(ndk: NDK, pubkey: string): Promise<string[]> {
  const lists = await fetchWriteRelaysForAuthors(ndk, [pubkey]);
  return lists.get(pubkey) ?? [];
}

/** Which of the user's relays are missing which of their articles. */
export async function checkArticleCoverage(ndk: NDK, pubkey: string): Promise<CoverageReport> {
  const [writeRelays, everywhere] = await Promise.all([userWriteRelays(ndk, pubkey), relaysForAuthor(ndk, pubkey)]);
  const [allArticles, deletions] = await Promise.all([
    fetchFromEachRelay(ndk, { kinds: [KIND_LONGFORM_ARTICLE], authors: [pubkey] }, everywhere),
    fetchFromEachRelay(ndk, { kinds: [KIND_DELETION], authors: [pubkey] }, everywhere),
  ]);
  const articles = allArticles.filter((e) => e.pubkey === pubkey && !isDeleted(e, deletions));

  const perRelay = await queryEachRelay(ndk, { kinds: [KIND_LONGFORM_ARTICLE], authors: [pubkey] }, writeRelays);
  const relays = perRelay.map(({ url, status, reason, events }) => {
    const has = new Map<string, number>();
    for (const e of events) has.set(addressOf(e), Math.max(has.get(addressOf(e)) ?? 0, e.created_at!));
    const missing = articles.filter((a) => (has.get(addressOf(a)) ?? -1) < a.created_at!);
    return { url, checked: status === 'eose', reason, missing };
  });

  return { writeRelays, articles, relays };
}

export type RebroadcastResult = {
  sent: number;
  failed: { url: string; reason: string; count: number }[];
};

async function publishTo(ndk: NDK, event: NDKEvent, url: string): Promise<void> {
  // Same signed event, unchanged: NDK only signs events that have no signature.
  const copy = new NDKEvent(ndk, event.rawEvent());
  await copy.publish(NDKRelaySet.fromRelayUrls([url], ndk), PUBLISH_TIMEOUT_MS);
}

function failureReason(error: unknown): string {
  const relayErrors = (error as { errors?: Map<unknown, Error> })?.errors;
  const first = relayErrors ? [...relayErrors.values()][0] : undefined;
  return (first ?? (error as Error))?.message ?? 'rejected';
}

/**
 * Send each relay the articles it's missing. Relays run in parallel, one event
 * at a time per relay. A rejection asking for NIP-42 auth on one of the user's
 * relays is retried once after NDK has had time to authenticate.
 */
export async function rebroadcast(
  ndk: NDK,
  plan: { url: string; events: NDKEvent[] }[],
  onProgress?: (done: number, total: number) => void
): Promise<RebroadcastResult> {
  const total = plan.reduce((n, p) => n + p.events.length, 0);
  let done = 0;
  let sent = 0;
  const failures = new Map<string, { reason: string; count: number }>();

  await Promise.all(
    plan.map(async ({ url, events }) => {
      for (const event of events) {
        try {
          try {
            await publishTo(ndk, event, url);
          } catch (error) {
            if (!(isAuthRequired(failureReason(error)) && canAuthTo(url))) throw error;
            await new Promise((r) => setTimeout(r, AUTH_RETRY_DELAY_MS));
            await publishTo(ndk, event, url);
          }
          sent++;
        } catch (error) {
          const entry = failures.get(url) ?? { reason: failureReason(error), count: 0 };
          entry.count++;
          failures.set(url, entry);
        } finally {
          onProgress?.(++done, total);
        }
      }
    })
  );

  return { sent, failed: [...failures].map(([url, f]) => ({ url, ...f })) };
}

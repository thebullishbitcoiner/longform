import { useCallback, useEffect, useRef, useState } from 'react';
import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent, type NDKSubscription } from '@nostr-dev-kit/ndk';
import { getSatoshisAmountFromBolt11, getZapEndpoint, makeZapRequest } from 'nostr-tools/nip57';
import type { Event as NostrEvent } from 'nostr-tools';
import toast from 'react-hot-toast';
import {
  KIND_LONGFORM_ARTICLE,
  KIND_METADATA,
  KIND_ZAP,
  longformArticleCoordinate,
} from '@/nostr/kinds';
import { fetchEventBounded } from '@/utils/ndkFetch';
import type { BlogPost } from '@/contexts/BlogContext';

/** Relays listed in the zap request: where the wallet publishes the zap receipt. */
const MAX_RECEIPT_RELAYS = 8;
const LNURL_TIMEOUT_MS = 10000;

/** What is zapped: an article (id and d tag), or a person (pubkey alone). */
type ZapTarget = Pick<BlogPost, 'pubkey'> & { id?: string; dTag?: string };

interface UseZapParams {
  post: ZapTarget | null;
  isAuthenticated: boolean;
  /** NDK with the user's signer, used to sign the zap request. */
  writeNdk: NDK | null;
  /** NDK used to look up the author's profile and watch for the receipt. */
  readNdk: NDK | null;
  dParam?: string;
  /** Called once the payment went through, so zap counts refresh. */
  onZapped: (postId: string) => Promise<void> | void;
}

async function fetchJson(url: string): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LNURL_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    return (await res.json()) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * NIP-57 zap for a longform article: resolve the author's LNURL endpoint from
 * their profile, sign a zap request (kind 9734) tagging the article, get an
 * invoice from the endpoint and pay it in the bitcoin-connect modal. Paying
 * from an external wallet (QR) is detected by watching for the zap receipt.
 */
export function useZap({ post, isAuthenticated, writeNdk, readNdk, dParam, onZapped }: UseZapParams) {
  const [showZapModal, setShowZapModal] = useState(false);
  const [isZapping, setIsZapping] = useState(false);
  const receiptSubRef = useRef<NDKSubscription | null>(null);

  const handleZapIconClick = useCallback(() => {
    if (!isAuthenticated) {
      toast.error('Please log in to zap.');
      return;
    }
    setShowZapModal(true);
  }, [isAuthenticated]);

  const stopReceiptWatch = useCallback(() => {
    receiptSubRef.current?.stop();
    receiptSubRef.current = null;
  }, []);

  useEffect(() => stopReceiptWatch, [stopReceiptWatch]);

  const sendZap = useCallback(
    async (amountSats: number, comment: string) => {
      if (!post || !writeNdk || isZapping) return;
      if (!Number.isInteger(amountSats) || amountSats <= 0) {
        toast.error('Enter a whole number of sats.');
        return;
      }
      const lookupNdk = readNdk ?? writeNdk;
      setIsZapping(true);

      let invoice: string;
      try {
        const profileEvent = await fetchEventBounded(lookupNdk, {
          kinds: [KIND_METADATA],
          authors: [post.pubkey],
        });
        if (!profileEvent) {
          toast.error("Couldn't load the author's profile to find their Lightning address.");
          return;
        }

        const endpoint = await getZapEndpoint(profileEvent.rawEvent() as NostrEvent);
        if (!endpoint) {
          toast.error("This author's Lightning address doesn't accept zaps.");
          return;
        }

        const amountMsats = amountSats * 1000;
        const relays = writeNdk.pool
          .connectedRelays()
          .map((r) => r.url)
          .slice(0, MAX_RECEIPT_RELAYS);

        // No event: a zap to the person (their profile), not to an article.
        const template = makeZapRequest({
          profile: post.pubkey,
          event: post.id ?? null,
          amount: amountMsats,
          comment,
          relays,
        });
        const dTag = post.id ? post.dTag || dParam : undefined;
        if (dTag) {
          template.tags.push(['a', longformArticleCoordinate(post.pubkey, dTag)]);
          template.tags.push(['k', String(KIND_LONGFORM_ARTICLE)]);
        }

        const zapRequest = new NDKEvent(writeNdk, template);
        await zapRequest.sign();

        const callback = new URL(endpoint);
        callback.searchParams.set('amount', String(amountMsats));
        callback.searchParams.set('nostr', JSON.stringify(zapRequest.rawEvent()));
        const response = await fetchJson(callback.toString());

        if (typeof response.pr !== 'string') {
          const reason = typeof response.reason === 'string' ? response.reason : 'no invoice returned';
          toast.error(`The author's wallet refused the zap: ${reason}`);
          return;
        }
        if (getSatoshisAmountFromBolt11(response.pr) !== amountSats) {
          toast.error("The author's wallet returned an invoice for the wrong amount. Zap cancelled.");
          return;
        }
        invoice = response.pr;
      } catch (error) {
        console.error('Zap setup failed:', error);
        toast.error("Couldn't reach the author's wallet. Please try again.");
        return;
      } finally {
        setIsZapping(false);
      }

      setShowZapModal(false);
      const { launchPaymentModal, closeModal } = await import('@getalby/bitcoin-connect');

      let finished = false;
      const finish = (paid: boolean) => {
        if (finished) return;
        finished = true;
        stopReceiptWatch();
        if (paid) {
          toast.success(`Zapped ${amountSats.toLocaleString()} sats ⚡`);
          // The receipt can take a moment to reach relays.
          setTimeout(() => void onZapped(post.id ?? ''), 2500);
        }
      };

      const { setPaid } = launchPaymentModal({
        invoice,
        onPaid: () => finish(true),
        onCancelled: () => finish(false),
      });

      // Paying by QR from another wallet doesn't report back to the modal, so
      // watch for the zap receipt carrying this invoice and mark it paid.
      stopReceiptWatch();
      receiptSubRef.current = lookupNdk.subscribe(
        { kinds: [KIND_ZAP], '#p': [post.pubkey], since: Math.floor(Date.now() / 1000) - 60 },
        { closeOnEose: false, groupable: false },
        {
          onEvent: (receipt: NDKEvent) => {
            const bolt11 = receipt.tags.find((t) => t[0] === 'bolt11')?.[1];
            if (bolt11 !== invoice) return;
            const preimage = receipt.tags.find((t) => t[0] === 'preimage')?.[1] ?? '';
            setPaid({ preimage });
            finish(true);
            setTimeout(() => closeModal(), 1500);
          },
        }
      );
    },
    [post, writeNdk, readNdk, dParam, isZapping, onZapped, stopReceiptWatch]
  );

  return {
    showZapModal,
    setShowZapModal,
    isZapping,
    handleZapIconClick,
    sendZap,
  };
}

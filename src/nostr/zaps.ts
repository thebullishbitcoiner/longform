import { decode } from 'bolt11';
import type { NDKEvent } from '@nostr-dev-kit/ndk';

/** Bolt11 / NIP-57 description payload may embed a JSON zap request with a `content` comment. */
function zapRequestCommentFromDescriptionPayload(payload: string): string | undefined {
  const raw = payload.trim();
  if (!raw.startsWith('{')) return undefined;
  try {
    const obj = JSON.parse(raw) as { content?: unknown };
    if (typeof obj.content === 'string') {
      const t = obj.content.trim();
      return t || undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function parseZapReceiptEvent(zap: NDKEvent): {
  zapperPubkey: string;
  amount: number;
  rawDescriptionLine: string;
  zapRequestComment?: string;
} | null {
  try {
    const bolt11Tag = zap.tags.find((tag) => tag[0] === 'bolt11');
    const descriptionTag = zap.tags.find((tag) => tag[0] === 'description');
    const zapperPubkeyTag = zap.tags.find((tag) => tag[0] === 'P');
    const zapperPubkey = zapperPubkeyTag?.[1] || zap.pubkey;

    let amount = 0;
    let descriptionFromBolt11 = '';
    if (bolt11Tag?.[1]) {
      try {
        const decoded = decode(bolt11Tag[1].trim());
        amount = decoded.satoshis || 0;
        descriptionFromBolt11 = decoded.tagsObject?.description || '';
      } catch {
        const amountTag = zap.tags.find((tag) => tag[0] === 'amount');
        if (amountTag?.[1]) amount = parseInt(amountTag[1], 10) / 1000;
      }
    } else {
      const amountTag = zap.tags.find((tag) => tag[0] === 'amount');
      if (amountTag?.[1]) amount = parseInt(amountTag[1], 10) / 1000;
    }

    const rawDescriptionLine = descriptionFromBolt11 || descriptionTag?.[1] || zap.content || '';
    const zapRequestComment = zapRequestCommentFromDescriptionPayload(rawDescriptionLine);

    return { zapperPubkey, amount, rawDescriptionLine, zapRequestComment };
  } catch {
    return null;
  }
}

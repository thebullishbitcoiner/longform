import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent, NDKRelaySet } from '@nostr-dev-kit/ndk';
import { CONTACT_LIST_RELAYS } from '@/config/relays';
import { fetchFromEachRelay, relaysForAuthorDetailed } from '@/nostr/authorEvents';
import { KIND_CONTACT_LIST } from '@/nostr/kinds';

/**
 * Following (NIP-02). The follow list is one replaceable event holding every
 * account the user follows, so a change rewrites the whole list: it must start
 * from the newest copy, keep every other entry (and the relay hints and
 * content other apps store there) exactly, and never replace a list it
 * couldn't find with a nearly empty one.
 */

export type FollowList = { event: NDKEvent | null; relays: string[] };

/** The user's newest follow list, asked of their relays, ours and the big indexers. */
export async function loadFollowList(ndk: NDK, pubkey: string): Promise<FollowList> {
  const { relays } = await relaysForAuthorDetailed(ndk, pubkey);
  const askAt = [...new Set([...relays, ...CONTACT_LIST_RELAYS])];
  const events = await fetchFromEachRelay(ndk, { kinds: [KIND_CONTACT_LIST], authors: [pubkey] }, askAt);
  // Replaceable: fetchFromEachRelay already keeps the newest per author.
  const event = events.find((e) => e.pubkey === pubkey) ?? null;
  return { event, relays: askAt };
}

export function follows(list: FollowList, target: string): boolean {
  return !!list.event?.tags.some((t) => t[0] === 'p' && t[1] === target);
}

/**
 * Follow or unfollow one account. Publishes a new list built from the newest
 * one; refuses when no list was found, rather than overwrite one it missed.
 */
export async function setFollowing(ndk: NDK, me: string, target: string, follow: boolean): Promise<FollowList> {
  if (!ndk.signer) throw new Error('Log in to follow people.');
  const current = await loadFollowList(ndk, me);
  if (!current.event) {
    throw new Error("Couldn't find your follow list on your relays. To avoid replacing it, nothing was changed.");
  }
  const already = follows(current, target);
  if (already === follow) return current;

  const tags = follow
    ? [...current.event.tags, ['p', target]]
    : current.event.tags.filter((t) => !(t[0] === 'p' && t[1] === target));

  const next = new NDKEvent(ndk, {
    kind: KIND_CONTACT_LIST,
    content: current.event.content,
    tags,
    created_at: Math.max(Math.floor(Date.now() / 1000), (current.event.created_at ?? 0) + 1),
  });
  await next.sign();
  await next.publish(NDKRelaySet.fromRelayUrls(current.relays, ndk), 10_000);
  return { event: next, relays: current.relays };
}

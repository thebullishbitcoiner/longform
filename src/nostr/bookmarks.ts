import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent } from '@nostr-dev-kit/ndk';
import { KIND_BOOKMARK_LIST, KIND_LONGFORM_ARTICLE, longformArticleCoordinate } from '@/nostr/kinds';
import type { Nip07Signer } from '@/utils/nip07Signer';

/**
 * NIP-51 bookmark list (kind 10003), shared with other Nostr clients.
 *
 * Longform saves bookmarks privately: as `a` (or `e`) items inside the
 * encrypted content. Public items (the event's tags), usually written by
 * other apps, are kept exactly as they are; the only public change Longform
 * ever makes is removing an article the user explicitly un-saves.
 *
 * Every write starts from the newest list. If the existing private items
 * can't be decrypted, nothing is written, so they can never be lost.
 * Content encrypted with legacy NIP-04 is read and rewritten as NIP-44.
 */

export type BookmarkListState = {
  /** Public items: the event's tags, preserved verbatim. */
  tags: string[][];
  /** Decrypted private items; null when the content exists but couldn't be read. */
  privateTags: string[][] | null;
  createdAt: number;
};

export type BookmarkLoadResult =
  | { status: 'ok'; state: BookmarkListState | null }
  | { status: 'unavailable' };

const LOAD_TIMEOUT_MS = 10000;

export function articleBookmarkCoordinate(post: { pubkey: string; dTag?: string }): string | null {
  return post.dTag ? longformArticleCoordinate(post.pubkey, post.dTag) : null;
}

function isNip04Ciphertext(content: string): boolean {
  return content.includes('?iv=');
}

function parsePrivateTags(plain: string): string[][] | null {
  try {
    const parsed: unknown = JSON.parse(plain);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (t): t is string[] => Array.isArray(t) && t.every((v) => typeof v === 'string')
    );
  } catch {
    return null;
  }
}

/** Decrypt the private items of a bookmark event; null if they can't be read. */
export async function decryptPrivateBookmarks(
  signer: Nip07Signer | null,
  event: NDKEvent
): Promise<string[][] | null> {
  const content = event.content?.trim() ?? '';
  if (!content) return [];
  if (!signer) return null;
  try {
    const plain = isNip04Ciphertext(content)
      ? await signer.decrypt(event.ndk!.getUser({ pubkey: event.pubkey }), content)
      : await signer.decryptNip44(content);
    return parsePrivateTags(plain);
  } catch (error) {
    console.warn('[bookmarks] could not decrypt private bookmarks', error);
    return null;
  }
}

export async function bookmarkStateFromEvent(
  signer: Nip07Signer | null,
  event: NDKEvent
): Promise<BookmarkListState> {
  return {
    tags: event.tags.map((t) => [...t]),
    privateTags: await decryptPrivateBookmarks(signer, event),
    createdAt: event.created_at,
  };
}

/** Bookmarked article coordinates and event ids, public and private combined. */
export function bookmarkedItems(state: BookmarkListState | null): {
  coordinates: Set<string>;
  eventIds: Set<string>;
} {
  const coordinates = new Set<string>();
  const eventIds = new Set<string>();
  const prefix = `${KIND_LONGFORM_ARTICLE}:`;
  for (const tag of [...(state?.tags ?? []), ...(state?.privateTags ?? [])]) {
    if (tag[0] === 'a' && tag[1]?.startsWith(prefix)) coordinates.add(tag[1]);
    else if (tag[0] === 'e' && tag[1]) eventIds.add(tag[1]);
  }
  return { coordinates, eventIds };
}

export async function loadBookmarkList(
  ndk: NDK,
  signer: Nip07Signer | null,
  pubkey: string
): Promise<BookmarkLoadResult> {
  if (ndk.pool.connectedRelays().length === 0) return { status: 'unavailable' };

  let events: Set<NDKEvent> | 'timeout';
  try {
    events = await Promise.race([
      ndk.fetchEvents(
        { kinds: [KIND_BOOKMARK_LIST], authors: [pubkey] },
        { closeOnEose: true, groupable: false }
      ),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), LOAD_TIMEOUT_MS)),
    ]);
  } catch {
    return { status: 'unavailable' };
  }
  if (events === 'timeout') return { status: 'unavailable' };

  const latest = [...events]
    .filter((e) => e.pubkey === pubkey)
    .sort((a, b) => b.created_at - a.created_at)[0];
  if (!latest) return { status: 'ok', state: null };
  return { status: 'ok', state: await bookmarkStateFromEvent(signer, latest) };
}

/**
 * Apply one add/remove for an article. Adding writes a private item only.
 * Removing drops the article from private items and, because the user asked
 * for it to be gone, from public items too; every other public tag is kept.
 */
export function applyBookmarkChange(
  state: BookmarkListState | null,
  post: { id: string; pubkey: string; dTag?: string },
  bookmarked: boolean
): BookmarkListState {
  const privateTags = state ? state.privateTags : [];
  if (privateTags === null) {
    throw new Error('Existing private bookmarks could not be decrypted; refusing to overwrite them');
  }

  const coordinate = articleBookmarkCoordinate(post);
  const isThisArticle = (t: string[]) =>
    (t[0] === 'a' && coordinate !== null && t[1] === coordinate) || (t[0] === 'e' && t[1] === post.id);

  const publicTags = state?.tags ?? [];
  const nextPrivate = privateTags.filter((t) => !isThisArticle(t));

  if (!bookmarked) {
    return {
      tags: publicTags.filter((t) => !isThisArticle(t)),
      privateTags: nextPrivate,
      createdAt: state?.createdAt ?? 0,
    };
  }

  nextPrivate.push(coordinate ? ['a', coordinate] : ['e', post.id]);
  return { tags: publicTags, privateTags: nextPrivate, createdAt: state?.createdAt ?? 0 };
}

export async function publishBookmarkList(
  ndk: NDK,
  signer: Nip07Signer,
  next: BookmarkListState
): Promise<BookmarkListState> {
  if (next.privateTags === null) throw new Error('Private bookmarks unavailable');
  const createdAt = Math.max(Math.floor(Date.now() / 1000), next.createdAt + 1);

  const event = new NDKEvent(ndk);
  event.kind = KIND_BOOKMARK_LIST;
  event.tags = next.tags;
  event.content = next.privateTags.length > 0
    ? await signer.encryptNip44(JSON.stringify(next.privateTags))
    : '';
  event.created_at = createdAt;
  await event.publish();
  return { tags: next.tags, privateTags: next.privateTags, createdAt };
}

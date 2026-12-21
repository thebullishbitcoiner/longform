import { useCallback, useState } from 'react';
import type NDK from '@nostr-dev-kit/ndk';
import { NDKEvent } from '@nostr-dev-kit/ndk';
import toast from 'react-hot-toast';
import { KIND_GENERIC_REPOST, KIND_LONGFORM_ARTICLE, longformArticleCoordinate } from '@/nostr/kinds';
import type { BlogPost } from '@/contexts/BlogContext';

interface UseRepostParams {
  post: BlogPost | null;
  isAuthenticated: boolean;
  ndk: NDK | null;
  dParam?: string;
  /** Called after a successful repost so counts and the reposts list refresh. */
  onReposted: (postId: string) => Promise<void> | void;
}

/**
 * Reposts a longform article as a NIP-18 generic repost (kind 16), since kind 6
 * is reserved for kind-1 notes. Asks for confirmation first: a repost is public.
 */
export function useRepost({ post, isAuthenticated, ndk, dParam, onReposted }: UseRepostParams) {
  const [showRepostConfirm, setShowRepostConfirm] = useState(false);
  const [isSubmittingRepost, setIsSubmittingRepost] = useState(false);

  const handleRepostIconClick = useCallback(() => {
    if (!isAuthenticated) {
      toast.error('Please log in to repost this article.');
      return;
    }
    setShowRepostConfirm(true);
  }, [isAuthenticated]);

  const confirmRepost = useCallback(async () => {
    setShowRepostConfirm(false);
    if (!post || !ndk || isSubmittingRepost) return;

    setIsSubmittingRepost(true);
    try {
      const relayHint = ndk.pool.connectedRelays()[0]?.url ?? '';
      const dTag = post.dTag || dParam;

      const event = new NDKEvent(ndk);
      event.kind = KIND_GENERIC_REPOST;
      event.content = '';
      event.created_at = Math.floor(Date.now() / 1000);
      event.tags = [
        ['e', post.id, relayHint],
        ['p', post.pubkey],
        ['k', String(KIND_LONGFORM_ARTICLE)],
      ];
      if (dTag) {
        event.tags.push(['a', longformArticleCoordinate(post.pubkey, dTag), relayHint]);
      }
      event.tags.push(['client', 'Longform._']);

      await event.publish();
      toast.success('Reposted');
      await onReposted(post.id);
    } catch (error) {
      console.error('Repost failed:', error);
      toast.error('Failed to repost. Please try again.');
    } finally {
      setIsSubmittingRepost(false);
    }
  }, [post, ndk, dParam, isSubmittingRepost, onReposted]);

  return {
    showRepostConfirm,
    setShowRepostConfirm,
    isSubmittingRepost,
    handleRepostIconClick,
    confirmRepost,
  };
}

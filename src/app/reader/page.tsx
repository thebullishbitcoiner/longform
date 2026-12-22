'use client';

import { useState, useEffect, memo, useRef, useCallback, useMemo, Suspense } from 'react';
import { useNostr } from '@/contexts/NostrContext';
import { useBlog, BlogPost } from '@/contexts/BlogContext';
import toast from 'react-hot-toast';
import styles from './page.module.css';
import { motion, useMotionValue, useTransform, useAnimation, PanInfo } from 'framer-motion';
import NDK from '@nostr-dev-kit/ndk';
import { NDKRelaySet, NDKSubscription, type NDKEvent } from '@nostr-dev-kit/ndk';
import { BookmarkIcon } from '@heroicons/react/24/outline';
import { BookmarkIcon as BookmarkSolidIcon } from '@heroicons/react/24/solid';
import ErrorBoundary from '@/components/ErrorBoundary';
import { useRouter, useSearchParams } from 'next/navigation';
import { generateNip05Url, getUserIdentifier } from '@/utils/nostr';
import { AuthGuard } from '@/components/AuthGuard';
import { CONTACT_LIST_RELAYS } from '@/config/relays';
import { appScrollRoot } from '@/utils/appScroll';
import { getCachedFollows, cacheFollows } from '@/utils/storage';
import { KIND_CONTACT_LIST, KIND_LONGFORM_ARTICLE } from '@/nostr/kinds';
import { getTagValue, getTagValues } from '@/utils/nostrTags';
import { fetchEventsBounded } from '@/utils/ndkFetch';
import { fetchWriteRelaysForAuthors, planOutboxRelays } from '@/nostr/outboxFeed';
import { articleBookmarkCoordinate } from '@/nostr/bookmarks';
import { nostrDebug } from '@/nostr/debug';

const PAGE_SIZE = 21;
const AUTHORS_PER_FILTER = 100;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

type ReaderFilter = 'all' | 'read' | 'unread' | 'saved';

function eventToBlogPost(event: NDKEvent): BlogPost {
  return {
    id: event.id,
    pubkey: event.pubkey,
    created_at: event.created_at,
    content: event.content,
    title: getTagValue(event.tags, 'title') || 'Untitled',
    summary: getTagValue(event.tags, 'summary') || '',
    published_at: parseInt(getTagValue(event.tags, 'published_at') || event.created_at.toString()),
    image: getTagValue(event.tags, 'image'),
    tags: getTagValues(event.tags, 't'),
    dTag: getTagValue(event.tags, 'd'),
    client: getTagValue(event.tags, 'client'),
  };
}

const PostCard = memo(({ post, onClick, onHover, ndk }: { post: BlogPost; onClick: (post: BlogPost) => void; onHover: (post: BlogPost) => void; ndk: NDK }) => {
  const { isPostRead, markPostAsRead, markPostAsUnread, getAuthorProfile, isBookmarked, toggleBookmark } = useBlog();
  const saved = isBookmarked(post);
  const x = useMotionValue(0);
  const controls = useAnimation();

  // Transform x position to opacity for the action indicators
  const leftOpacity = useTransform(x, [-30, -15], [1, 0]);
  const rightOpacity = useTransform(x, [15, 30], [0, 1]);
  
  // Transform x position to scale for the card
  const scale = useTransform(x, [-100, 0, 100], [0.98, 1, 0.98]);

  // Add haptic feedback if available
  const vibrate = useCallback((pattern: number | number[]) => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(pattern);
    }
  }, []);

  const handleDragEnd = useCallback(async (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    const threshold = 150; // Reduced threshold for easier triggering
    const velocity = info.velocity.x;
    
    if ((info.offset.x < -threshold || velocity < -800) && !isPostRead(post.id)) {
      vibrate(50); // Short vibration for read action
      await controls.start({ 
        x: -600,
        opacity: 0,
        transition: { 
          duration: 0.2,
          ease: [0.4, 0, 0.2, 1] // Custom easing for smoother animation
        }
      });
      markPostAsRead(post.id);
      toast.success('Marked as read');
      controls.set({ x: 0, opacity: 1 });
    } else if ((info.offset.x > threshold || velocity > 800) && isPostRead(post.id)) {
      vibrate(50); // Short vibration for unread action
      await controls.start({ 
        x: 600,
        opacity: 0,
        transition: { 
          duration: 0.2,
          ease: [0.4, 0, 0.2, 1] // Custom easing for smoother animation
        }
      });
      markPostAsUnread(post.id);
      toast.success('Marked as unread');
      controls.set({ x: 0, opacity: 1 });
    } else {
      vibrate(20); // Light vibration for bounce back
      controls.start({ 
        x: 0,
        transition: {
          type: "spring",
          stiffness: 500, // Increased stiffness for snappier response
          damping: 30, // Adjusted damping for better bounce
          mass: 0.8 // Added mass for more natural feel
        }
      });
    }
  }, [controls, isPostRead, markPostAsRead, markPostAsUnread, post.id, vibrate]);

  // Memoize the read status to prevent unnecessary re-renders
  const isRead = useMemo(() => isPostRead(post.id), [isPostRead, post.id]);
  
  // Memoize the author display name - check both post.author and centralized cache
  const authorDisplay = useMemo(() => {
    // First check if we have author info in the post itself
    if (post.author?.displayName || post.author?.name) {
      return post.author.displayName || post.author.name;
    }
    
    // If not, check the centralized author profiles cache
    const cachedProfile = getAuthorProfile(post.pubkey);
    if (cachedProfile?.displayName || cachedProfile?.name) {
      return cachedProfile.displayName || cachedProfile.name;
    }
    
    // Fallback to truncated pubkey
    return post.pubkey.slice(0, 8) + '...';
  }, [post.author?.displayName, post.author?.name, post.pubkey, getAuthorProfile]);
  
  // Memoize the formatted date
  const formattedDate = useMemo(() => {
    return new Date(post.created_at * 1000).toLocaleDateString();
  }, [post.created_at]);

  return (
    <div className={styles.swipeContainer}>
      <motion.div 
        className={`${styles.swipeAction} ${styles.swipeActionLeft}`}
        style={{ opacity: leftOpacity }}
        initial={{ opacity: 0 }}
      >
        Mark as read
      </motion.div>
      <motion.div 
        className={`${styles.swipeAction} ${styles.swipeActionRight}`}
        style={{ opacity: rightOpacity }}
        initial={{ opacity: 0 }}
      >
        Mark as unread
      </motion.div>
      <motion.div
        drag="x"
        dragConstraints={{ left: -300, right: 300 }}
        dragElastic={0.1} // Reduced elastic for more controlled feel
        dragDirectionLock
        dragTransition={{ bounceStiffness: 400, bounceDamping: 30 }}
        onDragEnd={handleDragEnd}
        animate={controls}
        style={{ x, scale }}
        className={`${styles.postCard} ${isRead ? styles.read : ''}`}
      >
        <a 
          href={`/reader/${post.pubkey}/${post.dTag || post.id.slice(0, 8)}`}
          onClick={async (e) => { 
            e.preventDefault(); 
            await onClick(post); 
          }} 
          onMouseEnter={(e) => { e.preventDefault(); onHover(post); }} 
          className={styles.postCardLink}
          onAuxClick={async (e) => {
            // Handle middle-click (button 1) to open in new tab
            if (e.button === 1) {
              e.preventDefault();
              try {
                // Generate URL directly without calling onClick
                const authorIdentifier = await getUserIdentifier(ndk, post.pubkey);
                const dTag = post.dTag || post.id.slice(0, 8);
                const url = generateNip05Url(authorIdentifier, dTag);
                window.open(url, '_blank');
              } catch (error) {
                console.error('Error opening in new tab:', error);
              }
            }
          }}
          onContextMenu={async (e) => {
            // Update href when right-clicking to get the correct URL for copying
            try {
              const authorIdentifier = await getUserIdentifier(ndk, post.pubkey);
              const dTag = post.dTag || post.id.slice(0, 8);
              const url = generateNip05Url(authorIdentifier, dTag);
              if (e.currentTarget) {
                e.currentTarget.href = url;
              }
            } catch (error) {
              console.error('Error updating href for context menu:', error);
            }
          }}
        >
          <div className={styles.readIndicator} />
          <div className={styles.postCardContent}>
            <div className={styles.postCardHeader}>
              <h2 className={styles.postCardTitle}>{post.title}</h2>
              <div className={styles.postCardMeta}>
                <span className={styles.postCardAuthor}>
                  {authorDisplay}
                </span>
                <div className={styles.postCardDate}>
                  <time>{formattedDate}</time>
                </div>
              </div>
            </div>
            {post.summary && (
              <p className={styles.postCardSummary}>{post.summary}</p>
            )}
          </div>
        </a>
        <button
          type="button"
          className={`${styles.bookmarkButton} ${saved ? styles.bookmarkButtonActive : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            toggleBookmark(post);
          }}
          onPointerDownCapture={(e) => e.stopPropagation()}
          aria-pressed={saved}
          aria-label={saved ? 'Remove from saved' : 'Save for later'}
          title={saved ? 'Remove from saved' : 'Save for later'}
        >
          {saved ? <BookmarkSolidIcon /> : <BookmarkIcon />}
        </button>
      </motion.div>
    </div>
  );
}, (prevProps, nextProps) => {
  // Custom comparison function for React.memo
  // Note: We don't need to compare author profiles here because the memoized authorDisplay
  // will automatically update when the context's authorProfiles change
  return (
    prevProps.post.id === nextProps.post.id &&
    prevProps.post.title === nextProps.post.title &&
    prevProps.post.summary === nextProps.post.summary &&
    prevProps.post.created_at === nextProps.post.created_at &&
    prevProps.post.author?.displayName === nextProps.post.author?.displayName &&
    prevProps.post.author?.name === nextProps.post.author?.name &&
    prevProps.onClick === nextProps.onClick &&
    prevProps.onHover === nextProps.onHover &&
    prevProps.ndk === nextProps.ndk
  );
});

PostCard.displayName = 'PostCard';

// Error logging utility for mobile debugging
const logError = (error: Error, context: string) => {
  const errorInfo = {
    message: error.message,
    stack: error.stack,
    context,
    timestamp: new Date().toISOString(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
    url: typeof window !== 'undefined' ? window.location.href : 'unknown'
  };
  
  // Log to console if available
  console.error('🚨 MOBILE ERROR:', errorInfo);
  
  // Store in localStorage for debugging
  try {
    const existingErrors = JSON.parse(localStorage.getItem('mobile-errors') || '[]');
    existingErrors.push(errorInfo);
    // Keep only last 10 errors
    if (existingErrors.length > 10) {
      existingErrors.splice(0, existingErrors.length - 10);
    }
    localStorage.setItem('mobile-errors', JSON.stringify(existingErrors));
  } catch (e) {
    console.error('Failed to save error to localStorage:', e);
  }
  
  // Show error in UI if possible
  if (typeof toast !== 'undefined') {
    toast.error(`Error: ${error.message}`);
  }
};

const FILTERS: ReaderFilter[] = ['all', 'unread', 'read', 'saved'];

function filterFromParam(value: string | null): ReaderFilter {
  return FILTERS.includes(value as ReaderFilter) ? (value as ReaderFilter) : 'all';
}

// useSearchParams needs a Suspense boundary in the app router.
export default function ReaderPageWithSuspense() {
  return (
    <Suspense fallback={null}>
      <ReaderPage />
    </Suspense>
  );
}

function ReaderPage() {
  // Add error boundary for the entire component
  useEffect(() => {
    const handleError = (event: ErrorEvent) => {
      logError(new Error(event.message), 'Global error handler');
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      logError(new Error(event.reason?.message || 'Unhandled promise rejection'), 'Unhandled promise rejection');
    };

    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  const { ndk, isLoading, isAuthenticated, isConnected } = useNostr();
  const { getSortedPosts, addPost, isPostRead, fetchProfileOnce, isBookmarked, bookmarkedArticles } = useBlog();
  const router = useRouter();
  
  // Declare all state variables first
  const [follows, setFollows] = useState<string[]>([]);
  // The filter lives in the URL (/reader?filter=saved) so it can be linked to,
  // e.g. from the bottom tab bar, and survives a refresh.
  const searchParams = useSearchParams();
  const filter = filterFromParam(searchParams.get('filter'));
  const setFilter = useCallback(
    (next: ReaderFilter) => {
      router.replace(next === 'all' ? '/reader' : `/reader?filter=${next}`, { scroll: false });
    },
    [router]
  );
  const [isLoadingFollows, setIsLoadingFollows] = useState(false);
  const [isLoadingPosts, setIsLoadingPosts] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [postsToShow, setPostsToShow] = useState(PAGE_SIZE); // Track how many posts to display (infinite scroll batches)
  const [isNavigating, setIsNavigating] = useState(false); // Track navigation state
  
  // Now we can use the state variables in useMemo
  const sortedPosts = getSortedPosts();
  
  // Every post matching the current filter (the grid renders the first postsToShow).
  const totalAvailablePosts = useMemo(() => {
    if (filter === 'saved') {
      // Saved articles come from anyone, not just follows. Keep the newest
      // version of each article if several edits are cached.
      const newest = new Map<string, BlogPost>();
      for (const post of sortedPosts) {
        if (!isBookmarked(post)) continue;
        const key = articleBookmarkCoordinate(post) ?? post.id;
        const prev = newest.get(key);
        if (!prev || post.created_at > prev.created_at) newest.set(key, post);
      }
      return sortedPosts.filter((post) => newest.get(articleBookmarkCoordinate(post) ?? post.id) === post);
    }

    if (follows.length === 0) return [];
    return sortedPosts.filter((post) => {
      if (!follows.includes(post.pubkey)) return false;
      switch (filter) {
        case 'read':
          return isPostRead(post.id);
        case 'unread':
          return !isPostRead(post.id);
        default:
          return true;
      }
    });
  }, [sortedPosts, follows, filter, isPostRead, isBookmarked]);

  const filteredPosts = useMemo(
    () => totalAvailablePosts.slice(0, postsToShow),
    [totalAvailablePosts, postsToShow]
  );

  // Create columns for masonry layout
  const columns = useMemo(() => {
    const columnCount = typeof window !== 'undefined' 
      ? (window.innerWidth >= 1536 ? 4 : window.innerWidth >= 1280 ? 3 : window.innerWidth >= 768 ? 2 : 1)
      : 1;
    
    if (columnCount === 1) {
      return [filteredPosts];
    }
    
    const cols: BlogPost[][] = Array.from({ length: columnCount }, () => []);
    
    filteredPosts.forEach((post, index) => {
      const columnIndex = index % columnCount;
      cols[columnIndex].push(post);
    });
    
    return cols;
  }, [filteredPosts]);
  
  const totalAvailableCount = totalAvailablePosts.length;
  const hasMorePosts = totalAvailableCount > postsToShow;

  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = loadMoreSentinelRef.current;
    if (!node || !hasMorePosts) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const hit = entries.some((e) => e.isIntersecting);
        if (!hit) return;
        setPostsToShow((prev) => {
          if (prev >= totalAvailableCount) return prev;
          return Math.min(prev + PAGE_SIZE, totalAvailableCount);
        });
      },
      { root: appScrollRoot(), rootMargin: '320px 0px', threshold: 0 }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMorePosts, postsToShow, totalAvailableCount, filter]);

  const processedEvents = useRef(new Map<string, number>()); // Map of eventId -> timestamp
  const subscriptionRef = useRef<NDKSubscription | null>(null);
  const loadingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const eventCountRef = useRef(0);
  const outboxSubscriptionsRef = useRef<NDKSubscription[]>([]);
  const subscriptionKeyRef = useRef<string | null>(null);
  const subscriptionNdkRef = useRef<NDK | null>(null);
  const subscriptionGenerationRef = useRef(0);

  const fetchFollows = useCallback(async () => {
    if (isNavigating) return;
    if (!ndk || !isAuthenticated || !isConnected || isLoading) {
      setFollows([]);
      return;
    }

    setIsLoadingFollows(true);
    
    try {
      // Get current user
      const user = await ndk.signer?.user();
      
      if (isNavigating) return;

      if (!user?.pubkey) {
        setFollows([]);
        return;
      }

      // Restore cached follows immediately so we can show cached posts while fetching
      const cached = getCachedFollows(user.pubkey);
      if (cached?.length) {
        setFollows(cached);
      }

      // Ask the contact-list relay plus every connected relay; take the newest list.
      const lookupRelays = [
        ...new Set([...CONTACT_LIST_RELAYS, ...ndk.pool.connectedRelays().map((r) => r.url)]),
      ];
      const events = await fetchEventsBounded(
        ndk,
        { kinds: [KIND_CONTACT_LIST], authors: [user.pubkey] },
        { closeOnEose: true, groupable: false },
        NDKRelaySet.fromRelayUrls(lookupRelays, ndk)
      );

      if (isNavigating) return;

      const mostRecent = [...events]
        .filter((event) => event.pubkey === user.pubkey)
        .sort((a, b) => b.created_at - a.created_at)[0];

      if (mostRecent) {
        const cleanedFollows = mostRecent.tags
          .filter((tag) => tag[0] === 'p' && /^[0-9a-f]{64}$/i.test(tag[1] ?? ''))
          .map((tag) => tag[1]);
        setFollows(cleanedFollows);
        cacheFollows(user.pubkey, cleanedFollows);
      } else if (!cached?.length) {
        // Nothing found anywhere and nothing cached: treat as following nobody.
        // With a cached list we keep it, since an empty answer is more often a
        // slow or failing relay than a deleted contact list.
        setFollows([]);
      }
    } catch {
      // Keep whatever follows we already have; a failed lookup shouldn't empty the feed.
    } finally {
      setIsLoadingFollows(false);
    }
  }, [ndk, isAuthenticated, isConnected, isLoading, isNavigating]);

  // Fetch follows when authentication status changes
  useEffect(() => {
    if (isAuthenticated && isConnected && !isLoading) {
      fetchFollows();
    } else if (!isAuthenticated) {
      // Only clear follows on logout; a brief disconnect (such as the relay
      // swap right after login) used to empty the feed.
      setFollows([]);
    }
  }, [isAuthenticated, isConnected, isLoading, fetchFollows]);

  // New follow list: let events through again so the resubscription can re-add them.
  // Cached posts are kept: the grid only shows posts from current follows, and
  // wiping them on every mount (when follows start out empty) made the feed
  // depend entirely on which relays answered fastest after a reload.
  useEffect(() => {
    processedEvents.current.clear();
  }, [follows]);

  // Reset postsToShow when filter changes
  useEffect(() => {
    setPostsToShow(PAGE_SIZE);
  }, [filter]);

  const stopFeedSubscriptions = useCallback(() => {
    // Bump the generation so any in-flight outbox setup knows it is stale.
    subscriptionGenerationRef.current++;
    subscriptionRef.current?.stop();
    subscriptionRef.current = null;
    for (const sub of outboxSubscriptionsRef.current) sub.stop();
    outboxSubscriptionsRef.current = [];
    subscriptionKeyRef.current = null;
    subscriptionNdkRef.current = null;
  }, []);

  const handleFeedEvent = useCallback((event: NDKEvent) => {
    if (isNavigating) return;
    if (processedEvents.current.has(event.id)) return;
    processedEvents.current.set(event.id, Date.now());

    eventCountRef.current++;

    // Clear the loading timeout since we received an event
    if (loadingTimeoutRef.current) {
      clearTimeout(loadingTimeoutRef.current);
      loadingTimeoutRef.current = null;
    }

    if (eventCountRef.current >= 5) {
      setIsLoadingPosts(false);
    }

    try {
      addPost(eventToBlogPost(event));
      if (!isNavigating) {
        fetchProfileOnce(event.pubkey, async () => {
          const user = ndk.getUser({ pubkey: event.pubkey });
          const profile = await user.fetchProfile();
          if (profile) {
            return {
              name: profile.name,
              displayName: profile.displayName,
              nip05: profile.nip05,
              image: profile.image,
              picture: profile.picture
            };
          }
          return null;
        });
      }
    } catch {
      // Skip malformed event
    }
  }, [ndk, addPost, fetchProfileOnce, isNavigating]);

  const setupSubscription = useCallback(async () => {
    if (isNavigating) return;

    if (!ndk || follows.length === 0 || !isAuthenticated || !isConnected) {
      stopFeedSubscriptions();
      return;
    }

    // Resubscribe whenever the follow list or the NDK instance (relay set) changes.
    // Previously an "already active" guard kept the first subscription forever, so a
    // feed started from cached follows or a pre-login relay set never picked up the rest.
    const key = [...follows].sort().join(',');
    if (subscriptionRef.current && subscriptionKeyRef.current === key && subscriptionNdkRef.current === ndk) {
      return;
    }

    stopFeedSubscriptions();
    const generation = subscriptionGenerationRef.current;
    subscriptionKeyRef.current = key;
    subscriptionNdkRef.current = ndk;
    eventCountRef.current = 0;

    setIsLoadingPosts(true);
    if (loadingTimeoutRef.current) clearTimeout(loadingTimeoutRef.current);
    loadingTimeoutRef.current = setTimeout(() => {
      setIsLoadingPosts(false);
    }, 10000);

    // One filter per batch of authors. Relays cap each filter's results (often
    // ~500, newest first) and some reject huge author lists, so a single filter
    // over every follow silently dropped older articles.
    const filter = chunk(follows, AUTHORS_PER_FILTER).map((authors) => ({
      kinds: [KIND_LONGFORM_ARTICLE],
      authors,
    }));

    try {
      subscriptionRef.current = ndk.subscribe(
        filter,
        {
          closeOnEose: false, // keep open for new posts
          groupable: false // send immediately
        },
        {
          onEvent: handleFeedEvent,
          onEose: () => {
            if (loadingTimeoutRef.current) {
              clearTimeout(loadingTimeoutRef.current);
              loadingTimeoutRef.current = null;
            }
            setIsLoadingPosts(false);
          }
        }
      );
    } catch {
      if (loadingTimeoutRef.current) {
        clearTimeout(loadingTimeoutRef.current);
        loadingTimeoutRef.current = null;
      }
      setIsLoadingPosts(false);
      subscriptionKeyRef.current = null;
      return;
    }

    // Outbox: also read each followed author's articles from the relays they
    // publish to (NIP-65), the same way the profile page does. Without this the
    // feed only sees what happens to be on the reader's own relays.
    try {
      const writeRelays = await fetchWriteRelaysForAuthors(ndk, follows);
      if (generation !== subscriptionGenerationRef.current) return;

      const poolUrls = ndk.pool.connectedRelays().map((r) => r.url);
      const plan = planOutboxRelays(writeRelays, poolUrls);
      nostrDebug('[reader] outbox relays for feed:', [...plan.keys()]);

      for (const [relayUrl, authors] of plan) {
        if (generation !== subscriptionGenerationRef.current) return;
        const sub = ndk.subscribe(
          chunk(authors, AUTHORS_PER_FILTER).map((batch) => ({ kinds: [KIND_LONGFORM_ARTICLE], authors: batch })),
          {
            closeOnEose: false,
            groupable: false,
            relaySet: NDKRelaySet.fromRelayUrls([relayUrl], ndk),
          },
          { onEvent: handleFeedEvent }
        );
        outboxSubscriptionsRef.current.push(sub);
      }
    } catch (e) {
      nostrDebug('[reader] outbox feed setup failed', e);
    }
  }, [ndk, follows, isAuthenticated, isConnected, isNavigating, handleFeedEvent, stopFeedSubscriptions]);

  // Set up the subscription when dependencies are ready
  useEffect(() => {
    // Defer subscription setup to prevent blocking navigation
    const timeoutId = setTimeout(() => {
      if (follows.length > 0 && isAuthenticated && isConnected && !isLoading) {
        void setupSubscription();
      }
    }, 100); // Small delay to prioritize navigation

    return () => clearTimeout(timeoutId);
  }, [follows, isAuthenticated, isConnected, isLoading, setupSubscription]);

  useEffect(() => {
    return () => {
      stopFeedSubscriptions();
      if (loadingTimeoutRef.current) {
        clearTimeout(loadingTimeoutRef.current);
      }
    };
  }, [stopFeedSubscriptions]);

  // Saved tab: fetch bookmarked articles that aren't cached yet (e.g. from
  // authors the user doesn't follow), from their authors' relays too.
  const requestedSavedRef = useRef(new Set<string>());
  useEffect(() => {
    if (filter !== 'saved' || !ndk || !isConnected) return;

    const cachedCoordinates = new Set<string>();
    const cachedIds = new Set<string>();
    for (const post of sortedPosts) {
      cachedIds.add(post.id);
      const coordinate = articleBookmarkCoordinate(post);
      if (coordinate) cachedCoordinates.add(coordinate);
    }

    const dTagsByAuthor = new Map<string, string[]>();
    for (const coordinate of bookmarkedArticles.coordinates) {
      if (cachedCoordinates.has(coordinate) || requestedSavedRef.current.has(coordinate)) continue;
      const [, author, ...rest] = coordinate.split(':');
      const dTag = rest.join(':');
      if (!/^[0-9a-f]{64}$/i.test(author ?? '')) continue;
      requestedSavedRef.current.add(coordinate);
      dTagsByAuthor.set(author, [...(dTagsByAuthor.get(author) ?? []), dTag]);
    }
    const missingIds = [...bookmarkedArticles.eventIds].filter(
      (id) => !cachedIds.has(id) && !requestedSavedRef.current.has(id)
    );
    missingIds.forEach((id) => requestedSavedRef.current.add(id));

    if (dTagsByAuthor.size === 0 && missingIds.length === 0) return;

    void (async () => {
      setIsLoadingPosts(true);
      try {
        const authors = [...dTagsByAuthor.keys()];
        const writeRelays = authors.length > 0 ? await fetchWriteRelaysForAuthors(ndk, authors) : new Map();
        const poolUrls = ndk.pool.connectedRelays().map((r) => r.url);
        const extra = [...planOutboxRelays(writeRelays, poolUrls, 8).keys()];
        const relaySet = NDKRelaySet.fromRelayUrls([...poolUrls, ...extra], ndk);

        const filters = [
          ...[...dTagsByAuthor].map(([author, dTags]) => ({
            kinds: [KIND_LONGFORM_ARTICLE],
            authors: [author],
            '#d': dTags,
          })),
          ...(missingIds.length > 0 ? [{ kinds: [KIND_LONGFORM_ARTICLE], ids: missingIds }] : []),
        ];
        const events = await fetchEventsBounded(ndk, filters, { closeOnEose: true, groupable: false }, relaySet);
        for (const event of events) {
          addPost(eventToBlogPost(event));
          fetchProfileOnce(event.pubkey, async () => {
            const profile = await ndk.getUser({ pubkey: event.pubkey }).fetchProfile();
            return profile
              ? {
                  name: profile.name,
                  displayName: profile.displayName,
                  nip05: profile.nip05,
                  image: profile.image,
                  picture: profile.picture,
                }
              : null;
          });
        }
      } catch (e) {
        nostrDebug('[reader] fetching saved articles failed', e);
      } finally {
        setIsLoadingPosts(false);
      }
    })();
  }, [filter, ndk, isConnected, sortedPosts, bookmarkedArticles, addPost, fetchProfileOnce]);

  // Reset navigation state when returning to reader page
  useEffect(() => {
    const handleRouteChange = () => {
      if (window.location.pathname === '/reader') setIsNavigating(false);
    };

    // Check current route on mount
    handleRouteChange();

    // Listen for route changes
    window.addEventListener('popstate', handleRouteChange);
    
    return () => {
      window.removeEventListener('popstate', handleRouteChange);
    };
  }, []);

  const handleCardClick = useCallback(async (post: BlogPost) => {
    setIsNavigating(true);
    
    try {
      // Get the best identifier for the author
      const authorIdentifier = await getUserIdentifier(ndk, post.pubkey);
      
      // Use the d tag from the post if available, otherwise fallback to event ID
      const dTag = post.dTag || post.id.slice(0, 8);
      
      const url = generateNip05Url(authorIdentifier, dTag);
      router.push(url);
    } catch (error) {
      console.error('Error generating URL:', error);
      // Fallback to home page if we can't generate the URL
      router.push('/');
    }
  }, [router, setIsNavigating, ndk]);

  const handleCardHover = useCallback(async (post: BlogPost) => {
    try {
      // Get the best identifier for the author
      const authorIdentifier = await getUserIdentifier(ndk, post.pubkey);
      
      // Use the d tag from the post if available, otherwise fallback to event ID
      const dTag = post.dTag || post.id.slice(0, 8);
      
      const url = generateNip05Url(authorIdentifier, dTag);
      router.prefetch(url);
    } catch (error) {
      console.error('Error prefetching URL:', error);
      // Skip prefetching if we can't generate the URL
    }
  }, [router, ndk]);

  // Add error handling for the main render logic
  try {

    return (
      <AuthGuard requireConnection={true}>
        <ErrorBoundary>
          {follows.length === 0 && (isLoadingFollows || isLoading || !isConnected || !isAuthenticated) ? (
            <div className={styles.container}>
              <div className={styles.content}>
                <div className="loading-content">
                  <div className="loading-spinner"></div>
                  <p className="loading-text">Loading your reads...</p>
                </div>
              </div>
            </div>
          ) : (
            <div className={styles.container}>
            <div className={styles.content}>
              {(isLoadingFollows || isLoadingPosts) && (
                <div className={styles.updatingBanner} role="status" aria-live="polite">
                  Updating…
                </div>
              )}
              <div className={styles.header}>
                <h1 className={styles.title}>Reads</h1>
                <div className={styles.filterButtons}>
                <button
                  onClick={() => setFilter('all')}
                  className={`${styles.filterButton} ${filter === 'all' ? styles.filterButtonActive : ''}`}
                >
                  All
                </button>
                <button
                  onClick={() => setFilter('unread')}
                  className={`${styles.filterButton} ${filter === 'unread' ? styles.filterButtonActive : ''}`}
                >
                  Unread
                </button>
                <button
                  onClick={() => setFilter('read')}
                  className={`${styles.filterButton} ${filter === 'read' ? styles.filterButtonActive : ''}`}
                >
                  Read
                </button>
                <button
                  onClick={() => setFilter('saved')}
                  className={`${styles.filterButton} ${filter === 'saved' ? styles.filterButtonActive : ''}`}
                >
                  Saved
                </button>
              </div>
            </div>
            <div className={styles.postsGrid}>
               {filteredPosts.length === 0 && filter === 'saved' ? (
                 <div className={styles.emptyState}>
                   No saved articles yet. Tap the bookmark on any article to save it for later.
                 </div>
               ) : filteredPosts.length === 0 && follows.length === 0 ? (
                 <div className={styles.emptyState}>
                   You don&apos;t follow anyone yet. Follow some people on Nostr to see their longform posts here!
                 </div>
               ) : filteredPosts.length === 0 && follows.length > 0 ? (
                 <div className={styles.emptyState}>
                   {filter === 'all' ? (
                     "No blog posts found from people you follow."
                   ) : filter === 'read' ? (
                     "No read posts found."
                   ) : (
                     "No unread posts found."
                   )}
                 </div>
               ) : (
                 columns.map((column, columnIndex) => (
                   <div key={`${columnIndex}-${column.length}`} className={styles.column}>
                     {column.map((post) => (
                       <PostCard key={post.id} post={post} onClick={handleCardClick} onHover={handleCardHover} ndk={ndk} />
                     ))}
                   </div>
                 ))
               )}
             </div>
            
            {/* Footer: count + infinite-scroll sentinel */}
            {filteredPosts.length > 0 && (
              <div className={styles.readerListFooter}>
                <div className={styles.readerListStatus} role="status" aria-live="polite">
                  Showing {Math.min(postsToShow, totalAvailableCount)} / {totalAvailableCount} articles
                </div>
                {hasMorePosts && (
                  <>
                    <div
                      ref={loadMoreSentinelRef}
                      className={styles.loadSentinel}
                      aria-hidden
                    />
                    <p className={styles.loadMoreHint}>Scroll for more</p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
          )}
        </ErrorBoundary>
      </AuthGuard>
    );
  } catch (error) {
    // Log the error and show a user-friendly error message
    logError(error as Error, 'Render error');
    setRenderError((error as Error).message);
    
    return (
      <AuthGuard requireConnection={true}>
        <ErrorBoundary>
          <div className={styles.container}>
            <div className={styles.content}>
              <div style={{ 
                padding: '20px', 
                background: '#fee', 
                border: '1px solid #fcc', 
                borderRadius: '8px',
                margin: '20px 0'
              }}>
                <h2>Something went wrong</h2>
                <p>An error occurred while loading the page. Please try refreshing.</p>
                <p><strong>Error:</strong> {renderError}</p>
                <button 
                  onClick={() => window.location.reload()} 
                  style={{
                    padding: '10px 20px',
                    background: '#007bff',
                    color: 'white',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer'
                  }}
                >
                  Refresh Page
                </button>
              </div>
            </div>
          </div>
        </ErrorBoundary>
      </AuthGuard>
    );
  }
} 
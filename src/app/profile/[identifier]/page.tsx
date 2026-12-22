'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useNostr } from '@/contexts/NostrContext';
import { usePlatformStatus } from '@/contexts/PlatformStatusContext';
import { loadProfileBackground } from '@/nostr/profileData';
import { resolveNip05, hexToNpub } from '@/utils/nostr';
import { fetchAuthorEvents, relaysForAuthor } from '@/nostr/authorEvents';
import { rebroadcast, userWriteRelays } from '@/nostr/rebroadcast';
import RelayCoverage from '@/components/RelayCoverage';
import { readingMinutes } from '@/utils/readingTime';
import { loadProfileView, saveProfileView, type ProfileView } from '@/utils/profileViewCache';
import { fetchEventsBounded, fetchEventBounded } from '@/utils/ndkFetch';
import NDK, { NDKEvent } from '@nostr-dev-kit/ndk';
import Link from 'next/link';
import { ArrowLeftIcon, UserIcon, ClipboardDocumentIcon, EllipsisVerticalIcon } from '@heroicons/react/24/outline';
import Image from 'next/image';
import styles from './page.module.css';
import { getCachedHighlights, cacheUserHighlights, getCachedPosts, cacheUserPosts } from '@/utils/storage';
import { hexToNote1 } from '@/utils/nostr';
import toast from 'react-hot-toast';
import { useBlog } from '@/contexts/BlogContext';
import { DEFAULT_RELAYS } from '@/config/relays';
import JsonModal from '@/components/JsonModal';
import ConfirmModal from '@/components/ConfirmModal';
import { useHighlights } from '@/utils/highlights';
import { KIND_DELETION, KIND_HIGHLIGHT, KIND_LONGFORM_ARTICLE } from '@/nostr/kinds';
import { nostrDebug } from '@/nostr/debug';

// Create a standalone NDK instance for public access
const createStandaloneNDK = () => {
  return new NDK({
    explicitRelayUrls: DEFAULT_RELAYS
  });
};

interface UserProfile {
  pubkey: string;
  name?: string;
  displayName?: string;
  picture?: string;
  banner?: string;
  about?: string;
  nip05?: string;
  npub: string;
}

interface ProfilePost {
  id: string;
  title: string;
  summary: string;
  published_at: number;
  image?: string;
  tags: string[];
  dTag?: string;
  /** Estimated reading time in minutes, from the article text. */
  readingMinutes?: number;
  event?: NDKEvent; // Store the original NDKEvent for JSON viewing
}

interface ProfileHighlight {
  id: string;
  content: string;
  created_at: number;
  postId: string;
  postAuthor: string;
  postAuthorDisplayName?: string;
  postAuthorNip05?: string;
  postDTag?: string;
  event?: NDKEvent; // Store the original NDKEvent for JSON viewing
}

type TabType = 'posts' | 'highlights';

export default function ProfilePage() {
  const params = useParams();
  const { ndk: contextNdk, isAuthenticated, currentUser } = useNostr();
  const { getAuthorProfile, fetchProfileOnce } = useBlog();
  const { checkProStatus, checkLegendStatus } = usePlatformStatus();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [posts, setPosts] = useState<ProfilePost[]>([]);
  const [highlights, setHighlights] = useState<ProfileHighlight[]>([]);
  const [loading, setLoading] = useState(true);
  /** Posts still loading after the profile itself is shown (drives the placeholders). */
  const [postsLoading, setPostsLoading] = useState(false);
  const [highlightsLoading, setHighlightsLoading] = useState(false);
  const [highlightsLoaded, setHighlightsLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [standaloneNdk, setStandaloneNdk] = useState<NDK | null>(null);
  const [activeTab, setActiveTab] = useState<TabType>('posts');
  const [jsonModal, setJsonModal] = useState<{ visible: boolean; data: Record<string, unknown> | null }>({
    visible: false,
    data: null
  });
  const [contextMenu, setContextMenu] = useState<{ visible: boolean; highlightId: string | null; postId: string | null; x: number; y: number }>({
    visible: false,
    highlightId: null,
    postId: null,
    x: 0,
    y: 0
  });
  const [isProfilePro, setIsProfilePro] = useState(false);
  const [isProfileLegend, setIsProfileLegend] = useState(false);
  const [profileBackground, setProfileBackground] = useState<string | null>(null);
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: (() => void) | null;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: null
  });

  // Use highlights hook for deletion functionality only (disable auto-fetch since we fetch profile highlights separately)
  const { deleteHighlight } = useHighlights({ autoFetch: false });

  // Initialize standalone NDK if context NDK is not available
  useEffect(() => {
    if (!contextNdk && !standaloneNdk) {
      const ndk = createStandaloneNDK();
      ndk.connect().then(() => {
        setStandaloneNdk(ndk);
      }).catch(error => {
        console.error('Failed to connect standalone NDK:', error);
      });
    }
  }, [contextNdk, standaloneNdk]);

  // Close context menu when clicking outside or scrolling
  useEffect(() => {
    const handleClickOutside = () => {
      if (contextMenu.visible) {
        closeContextMenu();
      }
    };

    const handleScroll = () => {
      if (contextMenu.visible) {
        closeContextMenu();
      }
    };

    document.addEventListener('click', handleClickOutside);
    document.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('scroll', handleScroll, { passive: true });
    
    return () => {
      document.removeEventListener('click', handleClickOutside);
      document.removeEventListener('scroll', handleScroll);
      window.removeEventListener('scroll', handleScroll);
    };
  }, [contextMenu.visible]);

  // Load highlights data when highlights tab is activated
  const loadHighlights = async () => {
    if (highlightsLoaded || highlightsLoading || !profile) return;

    setHighlightsLoading(true);
    const ndkToUse = contextNdk || standaloneNdk;
    
    if (!ndkToUse) {
      setHighlightsLoading(false);
      return;
    }

    try {
      // Check cache first
      const cachedHighlights = getCachedHighlights(profile.pubkey);
      if (cachedHighlights && cachedHighlights.length > 0) {
        nostrDebug(`Profile: Using cached highlights (${cachedHighlights.length} items)`);
        
                 // Convert cached highlights to ProfileHighlight format (without author info initially)
         const profileHighlights = cachedHighlights.map(highlight => ({
           id: highlight.id,
           content: highlight.content,
           created_at: highlight.created_at,
           postId: highlight.postId,
           postAuthor: highlight.postAuthor,
           postAuthorDisplayName: undefined,
           postAuthorNip05: highlight.postAuthorNip05,
           postDTag: highlight.postDTag,
           event: undefined // Don't create synthetic events for cached highlights
         })).sort((a, b) => b.created_at - a.created_at);
        
        setHighlights(profileHighlights);
        setHighlightsLoaded(true);
        setHighlightsLoading(false);
        
                 // Background fetch author info for cached highlights progressively
         setTimeout(async () => {
           try {
             const authorPubkeys = new Set<string>();
             cachedHighlights.forEach(highlight => {
               if (highlight.postAuthor) {
                 authorPubkeys.add(highlight.postAuthor);
               }
             });

                           // Fetch profiles progressively using the existing cached system, prioritizing recent highlights
              const fetchCachedAuthorProfile = async (authorPubkey: string) => {
                // Check if already cached
                let cachedProfile = getAuthorProfile(authorPubkey);
                if (!cachedProfile) {
                  // Fetch and cache the profile
                  await fetchProfileOnce(authorPubkey, async () => {
                    const authorUser = ndkToUse.getUser({ pubkey: authorPubkey });
                    const profile = await authorUser.fetchProfile();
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
                  // Get the profile again after caching
                  cachedProfile = getAuthorProfile(authorPubkey);
                }
                
                // Update highlights for this author immediately
                if (cachedProfile) {
                  setHighlights(prevHighlights => 
                    prevHighlights.map(highlight => {
                      if (highlight.postAuthor === authorPubkey) {
                        const postAuthorDisplayName = cachedProfile?.displayName || cachedProfile?.name || authorPubkey.slice(0, 8) + '...';
                        return {
                          ...highlight,
                          postAuthorDisplayName,
                          postAuthorNip05: cachedProfile?.nip05,
                        };
                      }
                      return highlight;
                    })
                  );
                }
              };
              
              // Sort author pubkeys by their highlight recency (most recent first)
              const authorPubkeysByRecency = Array.from(authorPubkeys).sort((a, b) => {
                // Find the most recent highlight for each author
                const aHighlights = cachedHighlights.filter(h => h.postAuthor === a);
                const bHighlights = cachedHighlights.filter(h => h.postAuthor === b);
                
                const aMostRecent = Math.max(...aHighlights.map(h => h.created_at));
                const bMostRecent = Math.max(...bHighlights.map(h => h.created_at));
                
                return bMostRecent - aMostRecent; // Most recent first
              });
              
              // Fetch author profiles sequentially, starting with most recent
              for (const authorPubkey of authorPubkeysByRecency) {
                await fetchCachedAuthorProfile(authorPubkey);
              }
             
             nostrDebug(`Profile: Updated cached highlights with author info for ${authorPubkeys.size} authors`);
           } catch (error) {
             console.error('Error fetching author profiles for cached highlights:', error);
           }
         }, 100); // Small delay to ensure UI shows immediately
        
        return;
      }

      // Fetch user's highlights (kind 9802) if no cache available
      nostrDebug(`Profile: Fetching highlights from network for ${profile.pubkey}`);
      const highlightsQuery = await fetchEventsBounded(ndkToUse, {
        kinds: [KIND_HIGHLIGHT],
        authors: [profile.pubkey],
        limit: 100,
      });

      const highlightsArray = Array.from(highlightsQuery);
      nostrDebug(`Profile: Found ${highlightsArray.length} highlights`);

      // Update count immediately when we get the raw highlights
      setHighlights(() => {
        const tempHighlights = highlightsArray.map(event => {
          // Parse the "a" tag to get author pubkey and d tag
          const aTag = event.tags.find(tag => tag[0] === 'a')?.[1];
          let postAuthor = '';
          let postDTag = '';
          
          if (aTag) {
            // Parse "a" tag format: "kind:author_pubkey:d_tag"
            const aTagParts = aTag.split(':');
            if (aTagParts.length >= 3) {
              postAuthor = aTagParts[1]; // author pubkey
              postDTag = aTagParts[2];   // d tag
            }
          }
          
          // Fallback to "p" tag if "a" tag parsing fails
          if (!postAuthor) {
            postAuthor = event.tags.find(tag => tag[0] === 'p')?.[1] || '';
          }
          
          return {
            id: event.id,
            content: event.content,
            created_at: event.created_at * 1000,
            postId: event.tags.find(tag => tag[0] === 'e')?.[1] || '', // Keep e tag for backward compatibility
            postAuthor,
            postAuthorDisplayName: undefined,
            postAuthorNip05: undefined,
            postDTag,
            startOffset: event.tags.find(tag => tag[0] === 'start')?.[1] ? parseInt(event.tags.find(tag => tag[0] === 'start')?.[1] || '0') : undefined,
            endOffset: event.tags.find(tag => tag[0] === 'end')?.[1] ? parseInt(event.tags.find(tag => tag[0] === 'end')?.[1] || '0') : undefined,
            event: event, // Store the original NDKEvent
          };
        });
        return tempHighlights.sort((a, b) => b.created_at - a.created_at);
      });

      // Get unique author pubkeys from highlights
      const authorPubkeys = new Set<string>();
      highlightsArray.forEach(event => {
        // Try to get author from "a" tag first
        const aTag = event.tags.find(tag => tag[0] === 'a')?.[1];
        let postAuthor = '';
        
        if (aTag) {
          const aTagParts = aTag.split(':');
          if (aTagParts.length >= 3) {
            postAuthor = aTagParts[1]; // author pubkey from a tag
          }
        }
        
        // Fallback to "p" tag if "a" tag parsing fails
        if (!postAuthor) {
          postAuthor = event.tags.find(tag => tag[0] === 'p')?.[1] || '';
        }
        
        if (postAuthor) {
          authorPubkeys.add(postAuthor);
        }
      });

                     // Fetch profiles for all authors progressively, prioritizing recent highlights
        const authorProfiles = new Map<string, { name?: string; displayName?: string; nip05?: string; image?: string; picture?: string }>();
        const fetchAuthorProfile = async (authorPubkey: string) => {
          try {
            const authorUser = ndkToUse.getUser({ pubkey: authorPubkey });
            const authorProfile = await authorUser.fetchProfile();
            const profileData = {
              name: authorProfile?.name,
              displayName: authorProfile?.displayName,
              nip05: authorProfile?.nip05,
              image: authorProfile?.image,
              picture: authorProfile?.picture
            };
            authorProfiles.set(authorPubkey, profileData);
            
            // Update highlights for this author immediately
            setHighlights(prevHighlights => 
              prevHighlights.map(highlight => {
                if (highlight.postAuthor === authorPubkey) {
                  const postAuthorDisplayName = profileData.displayName || profileData.name || authorPubkey.slice(0, 8) + '...';
                  return {
                    ...highlight,
                    postAuthorDisplayName,
                    postAuthorNip05: profileData.nip05,
                  };
                }
                return highlight;
              })
            );
          } catch (error) {
            console.error(`Failed to fetch profile for author ${authorPubkey}:`, error);
          }
        };
        
        // Sort author pubkeys by their highlight recency (most recent first)
        const authorPubkeysByRecency = Array.from(authorPubkeys).sort((a, b) => {
          // Find the most recent highlight for each author
          const aHighlights = highlightsArray.filter(event => {
            const postAuthor = event.tags.find(tag => tag[0] === 'p')?.[1];
            return postAuthor === a;
          });
          const bHighlights = highlightsArray.filter(event => {
            const postAuthor = event.tags.find(tag => tag[0] === 'p')?.[1];
            return postAuthor === b;
          });
          
          const aMostRecent = Math.max(...aHighlights.map(h => h.created_at));
          const bMostRecent = Math.max(...bHighlights.map(h => h.created_at));
          
          return bMostRecent - aMostRecent; // Most recent first
        });
        
        // Fetch author profiles sequentially, starting with most recent
        for (const authorPubkey of authorPubkeysByRecency) {
          await fetchAuthorProfile(authorPubkey);
        }

      // Now update with full data using "a" tag information
      const profileHighlights: ProfileHighlight[] = highlightsArray
        .map(event => {
          // Parse the "a" tag to get author pubkey and d tag
          const aTag = event.tags.find(tag => tag[0] === 'a')?.[1];
          let postAuthor = '';
          let postDTag = '';
          
          if (aTag) {
            // Parse "a" tag format: "kind:author_pubkey:d_tag"
            const aTagParts = aTag.split(':');
            if (aTagParts.length >= 3) {
              postAuthor = aTagParts[1]; // author pubkey
              postDTag = aTagParts[2];   // d tag
            }
          }
          
          // Fallback to "p" tag if "a" tag parsing fails
          if (!postAuthor) {
            postAuthor = event.tags.find(tag => tag[0] === 'p')?.[1] || '';
          }
          
          const postId = event.tags.find(tag => tag[0] === 'e')?.[1] || ''; // Keep for backward compatibility

          // Get author display name
          const authorProfile = authorProfiles.get(postAuthor);
          const postAuthorDisplayName = authorProfile?.displayName || authorProfile?.name || postAuthor.slice(0, 8) + '...';

          return {
            id: event.id,
            content: event.content,
            created_at: event.created_at * 1000, // Convert seconds to milliseconds
            postId,
            postAuthor,
            postAuthorDisplayName,
            postAuthorNip05: authorProfile?.nip05,
            postDTag,
            event: event, // Store the original NDKEvent
          };
        })
        .sort((a, b) => b.created_at - a.created_at);

      nostrDebug('Profile: Updating highlights with full data:', profileHighlights.length, 'highlights');
      nostrDebug('Profile: Sample highlight with author data:', profileHighlights[0]);
      
                    // Cache the highlights for faster future loading
        const highlightsForCache = profileHighlights.map(highlight => ({
          id: highlight.id,
          content: highlight.content,
          created_at: highlight.created_at,
          postId: highlight.postId,
          postAuthor: highlight.postAuthor,
          postAuthorNip05: highlight.postAuthorNip05,
          postDTag: highlight.postDTag,
          eventTags: highlight.event?.tags || [], // Store the original event tags
          eventData: highlight.event ? {
            id: highlight.event.id,
            pubkey: highlight.event.pubkey,
            created_at: highlight.event.created_at || 0,
            kind: highlight.event.kind || KIND_HIGHLIGHT,
            tags: highlight.event.tags || [],
            content: highlight.event.content || '',
            sig: highlight.event.sig || ''
          } : undefined // Store the complete event data for JSON viewing
        }));
      cacheUserHighlights(profile.pubkey, highlightsForCache);
      nostrDebug(`Profile: Cached ${highlightsForCache.length} highlights for future use`);
      
      setHighlights(profileHighlights);
      setHighlightsLoaded(true);
    } catch (error) {
      console.error('Error loading highlights:', error);
    } finally {
      setHighlightsLoading(false);
    }
  };

  // Handle tab change
  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
  };

  // Load highlights in background after initial page load
  useEffect(() => {
    if (profile && !highlightsLoaded && !highlightsLoading) {
      // Use setTimeout to ensure this runs after the initial render
      const timer = setTimeout(() => {
        loadHighlights();
      }, 100);
      
      return () => clearTimeout(timer);
    }
  }, [profile, highlightsLoaded, highlightsLoading]);

  // Function to fetch and cache posts
  const fetchAndCachePosts = async (ndkToUse: NDK, pubkey: string) => {
    // Ask the author's relays, ours, and article archives, each one separately
    // (NDK's own fetch stopped once the fastest relays answered).
    const relays = await relaysForAuthor(ndkToUse, pubkey);
    const [postsQuery, deletionQuery] = await Promise.all([
      fetchAuthorEvents(ndkToUse, pubkey, { kinds: [KIND_LONGFORM_ARTICLE] }, relays),
      fetchAuthorEvents(ndkToUse, pubkey, { kinds: [KIND_DELETION] }, relays),
    ]);

    // Create a set of deleted event IDs
    const deletedEventIds = new Set<string>();
    deletionQuery.forEach(deletionEvent => {
      deletionEvent.tags.forEach((tag: string[]) => {
        if (tag[0] === 'e') {
          deletedEventIds.add(tag[1]);
        }
      });
    });

    nostrDebug(`Profile: Deleted event IDs processed: ${Array.from(deletedEventIds).length}`);

    const allPosts = Array.from(postsQuery);
    nostrDebug(`Profile: Found ${allPosts.length} total posts`);

    const profilePosts: ProfilePost[] = allPosts
      .filter(event => {
        // Filter out deleted posts
        const isDeleted = deletedEventIds.has(event.id);
        if (isDeleted) {
          nostrDebug(`Profile: Removing deleted post: ${event.id}`);
        }
        return !isDeleted;
      })
      .map(event => {
        const title = event.tags.find(tag => tag[0] === 'title')?.[1] || 'Untitled';
        const summary = event.tags.find(tag => tag[0] === 'summary')?.[1] || '';
        const image = event.tags.find(tag => tag[0] === 'image')?.[1];
        const tags = event.tags.filter(tag => tag[0] === 't').map(tag => tag[1]);
        const dTag = event.tags.find(tag => tag[0] === 'd')?.[1];

        // event.created_at is always in seconds (Unix timestamp)
        const timestamp = event.created_at * 1000; // Convert seconds to milliseconds

        return {
          id: event.id,
          title,
          summary,
          published_at: timestamp,
          image,
          tags,
          dTag,
          readingMinutes: readingMinutes(event.content),
          event: event, // Store the original NDKEvent
        };
      })
      .sort((a, b) => b.published_at - a.published_at);

    nostrDebug(`Profile: Posts after filtering deletions: ${profilePosts.length}`);
    
    // Cache the posts for faster future loading
    const postsForCache = profilePosts.map(post => ({
      id: post.id,
      title: post.title,
      summary: post.summary,
      published_at: post.published_at,
      image: post.image,
      tags: post.tags,
      dTag: post.dTag,
      eventData: post.event ? {
        id: post.event.id,
        pubkey: post.event.pubkey,
        created_at: post.event.created_at || 0,
        kind: post.event.kind || KIND_LONGFORM_ARTICLE,
        tags: post.event.tags || [],
        content: post.event.content || '',
        sig: post.event.sig || ''
      } : undefined // Store the complete event data for JSON viewing
    }));
    cacheUserPosts(pubkey, postsForCache);
    nostrDebug(`Profile: Cached ${postsForCache.length} posts for future use`);
    
    setPosts(profilePosts);
  };

  // Resolve identifier and fetch profile
  useEffect(() => {
    let cancelled = false;

    const applyCachedPosts = (pubkey: string): boolean => {
      const cachedPosts = getCachedPosts(pubkey);
      if (!cachedPosts || cachedPosts.length === 0) return false;
      nostrDebug(`Profile: Using cached posts (${cachedPosts.length} items)`);
      setPosts(
        cachedPosts
          .map((post) => ({
            id: post.id,
            title: post.title,
            summary: post.summary,
            published_at: post.published_at,
            image: post.image,
            tags: post.tags,
            dTag: post.dTag,
            readingMinutes: readingMinutes(post.eventData?.content),
            event: undefined, // Don't create synthetic events for cached posts
          }))
          .sort((a, b) => b.published_at - a.published_at)
      );
      return true;
    };

    const applyView = (view: ProfileView) => {
      setProfile(view.profile);
      setIsProfilePro(view.isPro);
      setIsProfileLegend(view.isLegend);
      setProfileBackground(view.background);
    };

    const loadProfile = async () => {
      if (!params.identifier) {
        setError('No identifier provided');
        setLoading(false);
        return;
      }

      const ndkToUse = contextNdk || standaloneNdk;
      if (!ndkToUse) {
        return; // Wait for NDK to be available
      }

      const identifier = decodeURIComponent(params.identifier as string);
      nostrDebug('Profile: loading', identifier);

      // Stale-while-revalidate: show the last view of this profile immediately,
      // then refresh it in the background. Without this every visit waited on
      // NIP-05 resolution, the profile fetch and the PRO/Legend checks in turn.
      const cachedView = loadProfileView(identifier);
      setError(null);
      // Never carry over another profile's highlights or posts.
      setHighlights([]);
      setHighlightsLoaded(false);
      if (cachedView) {
        applyView(cachedView);
        const hadPosts = applyCachedPosts(cachedView.profile.pubkey);
        if (!hadPosts) setPosts([]);
        setPostsLoading(!hadPosts);
        setLoading(false);
      } else {
        setLoading(true);
        setIsProfilePro(false);
        setIsProfileLegend(false);
        setProfileBackground(null);
        setPosts([]);
      }

      try {
        const pubkey = cachedView?.profile.pubkey ?? (await resolveNip05(ndkToUse, identifier));
        if (cancelled) return;
        if (!pubkey) {
          setError('Could not resolve user identifier');
          setLoading(false);
          return;
        }

        const npub = hexToNpub(pubkey);
        if (!npub) {
          setError('Invalid public key');
          setLoading(false);
          return;
        }

        // Profile metadata, PRO and Legend status, and the custom background
        // are independent: fetch them in parallel.
        const [userProfile, isPro, isLegend, background] = await Promise.all([
          ndkToUse.getUser({ pubkey }).fetchProfile().catch(() => null),
          checkProStatus(npub)
            .then((status) => status.isPro)
            .catch((error) => {
              console.error('Error checking PRO status:', error);
              return false;
            }),
          checkLegendStatus(npub).catch((error) => {
            console.error('Error checking Legend status:', error);
            return false;
          }),
          loadProfileBackground(ndkToUse, pubkey).catch(() => null),
        ]);
        if (cancelled) return;

        const fresh: ProfileView = {
          profile: {
            pubkey,
            npub,
            name: userProfile?.name ?? cachedView?.profile.name,
            displayName: userProfile?.displayName ?? cachedView?.profile.displayName,
            picture: userProfile?.image ?? cachedView?.profile.picture,
            banner: userProfile?.banner ?? cachedView?.profile.banner,
            about: userProfile?.bio ?? cachedView?.profile.about,
            nip05: userProfile?.nip05 ?? cachedView?.profile.nip05,
          },
          isPro,
          isLegend,
          // Customizations are a PRO/Legend feature.
          background: isPro || isLegend ? background ?? null : null,
        };
        applyView(fresh);
        saveProfileView(identifier, fresh);

        // First visit: show the profile now; posts fill in behind placeholder cards.
        if (!cachedView) {
          setLoading(false);
          setPostsLoading(!applyCachedPosts(pubkey));
        }

        try {
          // Refresh posts (shown from cache meanwhile, if there were any).
          await fetchAndCachePosts(ndkToUse, pubkey);
        } catch (error) {
          console.error('Error fetching posts:', error);
        }
        if (!cancelled) setPostsLoading(false);
      } catch (error) {
        if (cancelled) return;
        console.error('Error loading profile:', error);
        // A cached view stays usable if the refresh fails.
        if (!cachedView) setError('Failed to load profile');
        setLoading(false);
        setPostsLoading(false);
      }
    };

    loadProfile();
    return () => {
      cancelled = true;
    };
  }, [params.identifier, contextNdk, standaloneNdk]);

  if (loading) {
    return (
      <div className={styles.container}>
        <div className={styles.mainContent}>
          <div className="loading-content">
            <div className="loading-spinner"></div>
            <p className="loading-text">Loading profile...</p>
          </div>
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className={styles.container}>
        <div className={styles.mainContent}>
          <div className={styles.error}>
            <h1>Profile not found</h1>
            <p>{error || 'The requested profile could not be found.'}</p>
            {isAuthenticated && (
              <Link href="/" className={styles.backLink}>
                <ArrowLeftIcon className={styles.icon} />
                Back to home
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  const displayName = profile.displayName || profile.name || profile.npub.slice(0, 8) + '...';
  const truncatedNpub = `${profile.npub.slice(0, 12)}…${profile.npub.slice(-6)}`;

  const handleCopyNpub = async () => {
    try {
      await navigator.clipboard.writeText(profile.npub);
      // You could add a toast notification here if you want
    } catch (error) {
      console.error('Failed to copy npub:', error);
    }
  };

  const handleCopyNoteId = async (noteId: string) => {
    try {
      // Convert hex to note1 format
      const note1Id = hexToNote1(noteId);
      const textToCopy = note1Id || noteId; // Fallback to hex if conversion fails
      
      await navigator.clipboard.writeText(textToCopy);
      toast.success('Note ID copied to clipboard!');
    } catch (error) {
      console.error('Failed to copy note ID:', error);
      toast.error('Failed to copy note ID');
    }
  };

  const openHighlightJson = async (highlight: ProfileHighlight) => {
    if (highlight.event) {
      // Use the actual NDKEvent if available
      const fullEvent = {
        id: highlight.event.id,
        pubkey: highlight.event.pubkey,
        created_at: highlight.event.created_at,
        kind: highlight.event.kind,
        tags: highlight.event.tags,
        content: highlight.event.content,
        sig: highlight.event.sig
      };
      setJsonModal({ visible: true, data: fullEvent });
    } else {
      // Check if we have cached event data first
      const cachedHighlights = getCachedHighlights(profile.pubkey);
      const cachedHighlight = cachedHighlights?.find(h => h.id === highlight.id);
      
      if (cachedHighlight?.eventData) {
        // Use cached event data
        nostrDebug('Using cached event data for highlight:', highlight.id);
        setJsonModal({ visible: true, data: cachedHighlight.eventData });
      } else {
        // For cached highlights without original event, try to fetch it from the network
        try {
          nostrDebug('Attempting to fetch original highlight event:', highlight.id);
          const ndkToUse = contextNdk || standaloneNdk;
          if (ndkToUse) {
            // Try to fetch the original event by ID
            const originalEvent = await fetchEventBounded(ndkToUse, highlight.id);
            if (originalEvent) {
              nostrDebug('Successfully fetched original highlight event');
              const fullEvent = {
                id: originalEvent.id,
                pubkey: originalEvent.pubkey,
                created_at: originalEvent.created_at,
                kind: originalEvent.kind,
                tags: originalEvent.tags,
                content: originalEvent.content,
                sig: originalEvent.sig
              };
              setJsonModal({ visible: true, data: fullEvent });
            } else {
              // Show cached data if original event not found
              const simplifiedEvent = {
                id: highlight.id,
                content: highlight.content,
                postId: highlight.postId,
                postAuthor: highlight.postAuthor,
                created_at: Math.floor(highlight.created_at / 1000),
                note: 'Original event not found on network. Showing cached data.'
              };
              setJsonModal({ visible: true, data: simplifiedEvent });
            }
          } else {
            // No NDK available, show cached data
            const simplifiedEvent = {
              id: highlight.id,
              content: highlight.content,
              postId: highlight.postId,
              postAuthor: highlight.postAuthor,
              created_at: Math.floor(highlight.created_at / 1000),
              note: 'No network connection available. Showing cached data.'
            };
            setJsonModal({ visible: true, data: simplifiedEvent });
          }
        } catch (error) {
          console.error('Error fetching original highlight event:', error);
          // Show cached data if fetch fails
          const simplifiedEvent = {
            id: highlight.id,
            content: highlight.content,
            postId: highlight.postId,
            postAuthor: highlight.postAuthor,
            created_at: Math.floor(highlight.created_at / 1000),
            note: 'Error fetching original event. Showing cached data.'
          };
          setJsonModal({ visible: true, data: simplifiedEvent });
        }
      }
    }
    setContextMenu({ visible: false, highlightId: null, postId: null, x: 0, y: 0 });
  };

  const openPostJson = async (post: ProfilePost) => {
    if (post.event) {
      // Use the actual NDKEvent if available
      const fullEvent = {
        id: post.event.id,
        pubkey: post.event.pubkey,
        created_at: post.event.created_at,
        kind: post.event.kind,
        tags: post.event.tags,
        content: post.event.content,
        sig: post.event.sig
      };
      setJsonModal({ visible: true, data: fullEvent });
    } else {
      // Check if we have cached event data first
      const cachedPosts = getCachedPosts(profile.pubkey);
      const cachedPost = cachedPosts?.find(p => p.id === post.id);
      
      if (cachedPost?.eventData) {
        // Use cached event data
        nostrDebug('Using cached event data for post:', post.id);
        setJsonModal({ visible: true, data: cachedPost.eventData });
      } else {
        // For cached posts without original event, try to fetch it from the network
        try {
          nostrDebug('Attempting to fetch original post event:', post.id);
          const ndkToUse = contextNdk || standaloneNdk;
          if (ndkToUse) {
            // Try to fetch the original event by ID
            const originalEvent = await fetchEventBounded(ndkToUse, post.id);
            if (originalEvent) {
              nostrDebug('Successfully fetched original post event');
              const fullEvent = {
                id: originalEvent.id,
                pubkey: originalEvent.pubkey,
                created_at: originalEvent.created_at,
                kind: originalEvent.kind,
                tags: originalEvent.tags,
                content: originalEvent.content,
                sig: originalEvent.sig
              };
              setJsonModal({ visible: true, data: fullEvent });
            } else {
              // Show cached data if original event not found
              const simplifiedEvent = {
                id: post.id,
                pubkey: profile.pubkey,
                created_at: Math.floor(post.published_at / 1000),
                kind: KIND_LONGFORM_ARTICLE,
                tags: [
                  ['d', post.dTag || post.id],
                  ['title', post.title],
                  ['summary', post.summary],
                  ['client', 'Longform._'],
                  ...(post.image ? [['image', post.image]] : []),
                  ...post.tags.map(tag => ['t', tag])
                ],
                content: '',
                sig: '',
                note: 'Original event not found on network. Showing cached data.'
              };
              setJsonModal({ visible: true, data: simplifiedEvent });
            }
          } else {
            // No NDK available, show cached data
            const simplifiedEvent = {
              id: post.id,
              pubkey: profile.pubkey,
              created_at: Math.floor(post.published_at / 1000),
              kind: KIND_LONGFORM_ARTICLE,
              tags: [
                ['d', post.dTag || post.id],
                ['title', post.title],
                ['summary', post.summary],
                ['client', 'Longform._'],
                ...(post.image ? [['image', post.image]] : []),
                ...post.tags.map(tag => ['t', tag])
              ],
              content: '',
              sig: '',
              note: 'No network connection available. Showing cached data.'
            };
            setJsonModal({ visible: true, data: simplifiedEvent });
          }
        } catch (error) {
          console.error('Error fetching original post event:', error);
          // Show cached data if fetch fails
          const simplifiedEvent = {
            id: post.id,
            pubkey: profile.pubkey,
            created_at: Math.floor(post.published_at / 1000),
            kind: KIND_LONGFORM_ARTICLE,
            tags: [
              ['d', post.dTag || post.id],
              ['title', post.title],
              ['summary', post.summary],
              ['client', 'Longform._'],
              ...(post.image ? [['image', post.image]] : []),
              ...post.tags.map(tag => ['t', tag])
            ],
            content: '',
            sig: '',
            note: 'Error fetching original event. Showing cached data.'
          };
          setJsonModal({ visible: true, data: simplifiedEvent });
        }
      }
    }
    setContextMenu({ visible: false, highlightId: null, postId: null, x: 0, y: 0 });
  };

  const openHighlightContextMenu = (event: React.MouseEvent, highlightId: string) => {
    event.preventDefault();
    event.stopPropagation();
    
    // Calculate position to keep menu on screen
    const menuWidth = 140; // Increased menu width
    const menuHeight = 120; // Increased menu height for multiple items
    const padding = 10;
    const buttonOffset = 10; // Reduced offset to position menu closer to the button
    
    let x = event.clientX;
    let y = event.clientY + buttonOffset; // Position below the button
    
    // Adjust horizontal position to keep menu on screen
    if (x + menuWidth > window.innerWidth - padding) {
      x = window.innerWidth - menuWidth - padding;
    }
    if (x < padding) {
      x = padding;
    }
    
    // Adjust vertical position to keep menu on screen
    if (y + menuHeight > window.innerHeight - padding) {
      y = event.clientY - menuHeight - buttonOffset; // Position above the button if not enough space below
    }
    if (y < padding) {
      y = padding;
    }
    
    setContextMenu({
      visible: true,
      highlightId,
      postId: null,
      x,
      y
    });
  };

  const openPostContextMenu = (event: React.MouseEvent, postId: string) => {
    event.preventDefault();
    event.stopPropagation();
    
    // Calculate position to keep menu on screen
    const menuWidth = 140; // Increased menu width
    const menuHeight = 120; // Increased menu height for multiple items
    const padding = 10;
    const buttonOffset = 10; // Reduced offset to position menu closer to the button
    
    let x = event.clientX;
    let y = event.clientY + buttonOffset; // Position below the button
    
    // Adjust horizontal position to keep menu on screen
    if (x + menuWidth > window.innerWidth - padding) {
      x = window.innerWidth - menuWidth - padding;
    }
    if (x < padding) {
      x = padding;
    }
    
    // Adjust vertical position to keep menu on screen
    if (y + menuHeight > window.innerHeight - padding) {
      y = event.clientY - menuHeight - buttonOffset; // Position above the button if not enough space below
    }
    if (y < padding) {
      y = padding;
    }
    
    setContextMenu({
      visible: true,
      highlightId: null,
      postId,
      x,
      y
    });
  };

  const closeContextMenu = () => {
    setContextMenu({ visible: false, highlightId: null, postId: null, x: 0, y: 0 });
  };

  const handleDeleteHighlight = (highlightId: string) => {
    const highlight = highlights.find(h => h.id === highlightId);
    if (!highlight) return;

    setConfirmModal({
      isOpen: true,
      title: 'Delete Highlight',
      message: `Are you sure you want to delete this highlight? This action cannot be undone.`,
      onConfirm: () => performDeleteHighlight(highlightId)
    });
  };

  const performDeleteHighlight = async (highlightId: string) => {
    try {
      const success = await deleteHighlight(highlightId);
      if (success) {
        // Remove from local state
        setHighlights(prev => prev.filter(h => h.id !== highlightId));
        toast.success('Highlight deleted successfully');
      } else {
        toast.error('Failed to delete highlight');
      }
    } catch (error) {
      console.error('Error deleting highlight:', error);
      toast.error('Failed to delete highlight');
    }
  };

  const handleConfirmModalClose = () => {
    setConfirmModal({
      isOpen: false,
      title: '',
      message: '',
      onConfirm: null
    });
  };

  const handleConfirmModalConfirm = () => {
    if (confirmModal.onConfirm) {
      confirmModal.onConfirm();
    }
    handleConfirmModalClose();
  };

  const isOwnProfile = isAuthenticated && !!currentUser?.pubkey && currentUser.pubkey === profile?.pubkey;

  /** Rebroadcast one article, unchanged, to the user's own relays. */
  const handleRebroadcastPost = async (postId: string) => {
    const post = posts.find((p) => p.id === postId);
    if (!post?.event || !currentUser?.pubkey) {
      toast.error('Could not find this article to rebroadcast.');
      return;
    }
    const toastId = toast.loading('Rebroadcasting…');
    try {
      const relays = await userWriteRelays(contextNdk, currentUser.pubkey);
      if (relays.length === 0) {
        toast.error('You have no relay list. Add your relays in Settings first.', { id: toastId });
        return;
      }
      const result = await rebroadcast(contextNdk, relays.map((url) => ({ url, events: [post.event!] })));
      if (result.failed.length === 0) {
        toast.success(`Sent to ${result.sent} relay${result.sent === 1 ? '' : 's'}`, { id: toastId });
      } else {
        toast.error(
          `Sent to ${result.sent}; refused by ${result.failed.map((f) => f.url.replace(/^wss?:\/\//, '')).join(', ')}`,
          { id: toastId }
        );
      }
    } catch (error) {
      console.error('Rebroadcast failed:', error);
      toast.error('Rebroadcast failed.', { id: toastId });
    }
  };

  const renderPostsTab = () => (
    <>
      {isOwnProfile && <RelayCoverage />}
      {postsLoading && posts.length === 0 ? (
        <div className={styles.postsGrid} aria-busy="true" aria-label="Loading posts">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={styles.postCardWrapper} aria-hidden="true">
              <div className={`${styles.postCard} ${styles.skeletonCard}`}>
                <div className={`${styles.postImage} ${styles.skeleton}`} />
                <div className={styles.postContent}>
                  <div className={`${styles.skeleton} ${styles.skeletonTitle}`} />
                  <div className={`${styles.skeleton} ${styles.skeletonLine}`} />
                  <div className={`${styles.skeleton} ${styles.skeletonLineShort}`} />
                  <div className={`${styles.skeleton} ${styles.skeletonMeta}`} />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : posts.length === 0 ? (
        <div className={styles.noPosts}>
          <p>No posts found for this user.</p>
        </div>
      ) : (
        <div className={styles.postsGrid}>
          {posts.map((post) => (
            <div key={post.id} className={styles.postCardWrapper}>
              <Link
                href={`/reader/${encodeURIComponent(profile.nip05 || profile.npub)}/${post.dTag || post.id}`}
                className={styles.postCard}
                onClick={(e) => {
                  // Don't navigate if clicking on the context menu
                  if ((e.target as HTMLElement).closest(`[data-context-menu]`)) {
                    e.preventDefault();
                  }
                }}
              >
                {post.image && (
                  <div className={styles.postImage}>
                    <Image
                      src={post.image}
                      alt={post.title}
                      width={400}
                      height={300}
                      sizes="(max-width: 640px) 40vw, 300px"
                      className={styles.postImageContent}
                    />
                  </div>
                )}
                <div className={styles.postContent}>
                  <div className={styles.postHeader}>
                    <button
                      className={styles.contextMenuButton}
                      onClick={(e) => openPostContextMenu(e, post.id)}
                      data-context-menu
                      aria-label={`More options for ${post.title}`}
                    >
                      <EllipsisVerticalIcon className={styles.contextMenuIcon} />
                    </button>
                  </div>
                  {/* No author byline: every post on a profile is by this author. */}
                  <h3 className={styles.postTitle}>{post.title}</h3>
                  {post.summary && (
                    <p className={styles.postSummary}>{post.summary}</p>
                  )}
                  <p className={styles.postMeta}>
                    <time dateTime={new Date(post.published_at).toISOString()}>
                      {new Date(post.published_at).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </time>
                    {post.readingMinutes !== undefined && (
                      <>
                        <span aria-hidden="true"> · </span>
                        {post.readingMinutes} min read
                      </>
                    )}
                  </p>
                </div>
              </Link>
            </div>
          ))}
        </div>
      )}
    </>
  );

  const renderHighlightsTab = () => (
    <>
      {highlights.length === 0 ? (
        <div className={styles.noHighlights}>
          <p>No highlights found for this user.</p>
        </div>
      ) : (
        <div className={styles.highlightsGrid}>
          {highlights.map((highlight) => {
          // Generate the correct link using data from "a" tag (author pubkey and d tag)
          // This is more reliable than using "e" tag which can become incorrect
          const authorIdentifier = highlight.postAuthorNip05 || highlight.postAuthor;
          const postIdentifier = highlight.postDTag || highlight.postId;
          

          
          return (
            <Link 
              key={highlight.id} 
              href={`/reader/${encodeURIComponent(authorIdentifier)}/${postIdentifier}`}
              className={styles.highlightCard}
              onClick={(e) => {
                // Don't navigate if clicking on the context menu
                if ((e.target as HTMLElement).closest(`[data-context-menu]`)) {
                  e.preventDefault();
                }
              }}
            >
              <div className={styles.highlightContent}>
                <div className={styles.highlightHeader}>
                  <button 
                    className={styles.contextMenuButton}
                    onClick={(e) => openHighlightContextMenu(e, highlight.id)}
                    data-context-menu
                  >
                    <EllipsisVerticalIcon className={styles.contextMenuIcon} />
                  </button>
                </div>
                <blockquote className={styles.highlightText}>
                  &ldquo;{highlight.content}&rdquo;
                </blockquote>
                {highlight.postAuthorDisplayName && highlight.postAuthorDisplayName !== highlight.postAuthor.slice(0, 8) + '...' && (
                  <div className={styles.highlightAttribution}>
                    <span className={styles.highlightAuthor}>
                      — {highlight.postAuthorDisplayName}
                    </span>
                  </div>
                )}
              </div>
            </Link>
          );
        })}
      </div>
      )}
    </>
  );


  return (
    <div 
      className={`${styles.container} ${profileBackground ? styles.hasBackground : ''}`}
      style={profileBackground ? {
        backgroundImage: `url(${profileBackground})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
        backgroundAttachment: 'fixed',
      } as React.CSSProperties : undefined}
    >
      <div className={styles.mainContent}>
        <div className={styles.profile}>
          <div className={styles.bannerWrapper}>
            <div
              className={`${styles.banner} ${!profile.banner ? styles.bannerPlaceholder : ''}`}
              style={profile.banner ? { backgroundImage: `url(${profile.banner})` } : undefined}
            />
            <div className={styles.profileImage}>
              {profile.picture ? (
                <Image
                  src={profile.picture}
                  alt={displayName}
                  width={104}
                  height={104}
                  sizes="(max-width: 640px) 88px, 104px"
                  className={`${styles.avatar} ${isProfileLegend ? styles.legendAvatar : ''}`}
                  unoptimized
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                    e.currentTarget.nextElementSibling?.classList.remove(styles.hidden);
                  }}
                />
              ) : null}
              {(!profile.picture || profile.picture === '') && (
                <div className={`${styles.avatarPlaceholder} ${profile.picture ? styles.hidden : ''} ${isProfileLegend ? styles.legendAvatar : ''}`}>
                  <UserIcon className={styles.placeholderIcon} />
                </div>
              )}
            </div>
          </div>

          <div className={styles.profileHeader}>
            <div className={styles.profileInfo}>
              <div className={styles.profileNameContainer}>
                <h1 className={styles.profileName}>
                  {displayName}
                </h1>
                {isProfileLegend && (
                  <span className={styles.legendBadge}>Legend</span>
                )}
                {!isProfileLegend && isProfilePro && (
                  <span className={styles.proBadge}>PRO</span>
                )}
              </div>
              <div className={styles.handleRow}>
                <span className={styles.handleValue} title={profile.npub}>
                  {profile.nip05 || truncatedNpub}
                </span>
                <button
                  onClick={handleCopyNpub}
                  className={styles.copyButton}
                  title="Copy npub"
                >
                  <ClipboardDocumentIcon className={styles.copyIcon} />
                </button>
              </div>
              {profile.about && (
                <p className={styles.profileBio}>{profile.about}</p>
              )}
            </div>
          </div>

          <div className={styles.tabsContainer}>
            <div className={styles.tabsHeader}>
              <button
                className={`${styles.tabButton} ${activeTab === 'posts' ? styles.activeTab : ''}`}
                onClick={() => handleTabChange('posts')}
              >
                Posts ({posts.length})
              </button>
              <button
                className={`${styles.tabButton} ${activeTab === 'highlights' ? styles.activeTab : ''}`}
                onClick={() => handleTabChange('highlights')}
              >
                Highlights ({highlights.length})
              </button>
            </div>

            <div className={styles.tabContent}>
              {activeTab === 'posts' && renderPostsTab()}
              {activeTab === 'highlights' && renderHighlightsTab()}
            </div>
          </div>
        </div>
      </div>

      {/* Context Menu */}
      {contextMenu.visible && (
        <div 
          className={styles.contextMenu}
          style={{ 
            left: contextMenu.x, 
            top: contextMenu.y 
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.postId && (
            <button 
              className={styles.contextMenuItem}
              onClick={async () => {
                await handleCopyNoteId(contextMenu.postId!);
                closeContextMenu();
              }}
            >
              Copy Note ID
            </button>
          )}
          {contextMenu.postId && isOwnProfile && (
            <button
              className={styles.contextMenuItem}
              onClick={() => {
                const postId = contextMenu.postId!;
                closeContextMenu();
                void handleRebroadcastPost(postId);
              }}
            >
              Rebroadcast
            </button>
          )}
          {contextMenu.highlightId && (
            <>
              <button 
                className={styles.contextMenuItem}
                onClick={async () => {
                  await handleCopyNoteId(contextMenu.highlightId!);
                  closeContextMenu();
                }}
              >
                Copy Note ID
              </button>
              <button 
                className={styles.contextMenuItem}
                onClick={() => {
                  handleDeleteHighlight(contextMenu.highlightId!);
                  closeContextMenu();
                }}
              >
                Delete Highlight
              </button>
            </>
          )}
          <button 
            className={styles.contextMenuItem}
            onClick={async () => {
              if (contextMenu.highlightId) {
                const highlight = highlights.find(h => h.id === contextMenu.highlightId);
                if (highlight) {
                  await openHighlightJson(highlight);
                }
              } else if (contextMenu.postId) {
                const post = posts.find(p => p.id === contextMenu.postId);
                if (post) {
                  await openPostJson(post);
                }
              }
            }}
          >
            View JSON
          </button>
        </div>
      )}

      {/* JSON Modal */}
      <JsonModal
        isOpen={jsonModal.visible}
        onClose={() => setJsonModal({ visible: false, data: null })}
        data={jsonModal.data}
      />
      
      <ConfirmModal
        isOpen={confirmModal.isOpen}
        onClose={handleConfirmModalClose}
        onConfirm={handleConfirmModalConfirm}
        title={confirmModal.title}
        message={confirmModal.message}
      />
    </div>
  );
} 
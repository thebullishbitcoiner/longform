'use client';

import { createContext, useContext, useState, ReactNode, useEffect, useRef } from 'react';
import { safeSetItem, STORAGE_KEYS } from '@/utils/storage';
import { useNostr } from '@/contexts/NostrContext';
import { useReadStateSync } from '@/hooks/useReadStateSync';
import { useBookmarks } from '@/hooks/useBookmarks';
import type { AuthorProfile, BlogPost } from '@/types/content';

export type { AuthorProfile, BlogPost };


export type BlogContextType = {
  posts: BlogPost[];
  authorProfiles: Record<string, AuthorProfile>;
  readPosts: Set<string>;
  addPost: (post: BlogPost) => void;
  updateAuthorProfile: (pubkey: string, profile: AuthorProfile) => void;
  getPost: (id: string) => BlogPost | undefined;
  getPostByAuthorAndD: (pubkey: string, dTag: string) => BlogPost | undefined;
  getSortedPosts: () => BlogPost[];
  isPostRead: (id: string) => boolean;
  markPostAsRead: (id: string) => void;
  markPostAsUnread: (id: string) => void;
  /** NIP-51 bookmarks ("read later") */
  isBookmarked: (post: BlogPost) => boolean;
  toggleBookmark: (post: BlogPost) => void;
  bookmarkedArticles: { coordinates: Set<string>; eventIds: Set<string> };
  clearPosts: () => void;
  getAuthorProfile: (pubkey: string) => AuthorProfile | undefined;
  isProfileFetched: (pubkey: string) => boolean;
  fetchProfileOnce: (pubkey: string, fetchFn: () => Promise<AuthorProfile | null>) => Promise<AuthorProfile | null>;
};

const BlogContext = createContext<BlogContextType>({
  posts: [],
  authorProfiles: {},
  readPosts: new Set(),
  addPost: () => {},
  updateAuthorProfile: () => {},
  getPost: () => undefined,
  getPostByAuthorAndD: () => undefined,
  getSortedPosts: () => [],
  isPostRead: () => false,
  markPostAsRead: () => {},
  markPostAsUnread: () => {},
  isBookmarked: () => false,
  toggleBookmark: () => {},
  bookmarkedArticles: { coordinates: new Set(), eventIds: new Set() },
  clearPosts: () => {},
  getAuthorProfile: () => undefined,
  isProfileFetched: () => false,
  fetchProfileOnce: async () => null,
});

export const useBlog = () => useContext(BlogContext);

interface BlogProviderProps {
  children: ReactNode;
}

export function BlogProvider({ children }: BlogProviderProps) {
  const { ndk, isAuthenticated, isConnected, currentUser } = useNostr();

  const [posts, setPosts] = useState<BlogPost[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const cachedPosts = localStorage.getItem(STORAGE_KEYS.POSTS);
        return cachedPosts ? JSON.parse(cachedPosts) : [];
      } catch (error) {
        console.error('Error loading posts from storage:', error);
        return [];
      }
    }
    return [];
  });

  const { readPosts, markPostAsRead, markPostAsUnread } = useReadStateSync({
    ndk,
    isAuthenticated,
    isConnected,
    pubkey: currentUser?.pubkey,
  });

  const { isBookmarked, toggleBookmark, bookmarkedArticles } = useBookmarks({
    ndk,
    isAuthenticated,
    isConnected,
    pubkey: currentUser?.pubkey,
  });

  const [authorProfiles, setAuthorProfiles] = useState<Record<string, AuthorProfile>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const cachedProfiles = localStorage.getItem(STORAGE_KEYS.AUTHOR_PROFILES);
        return cachedProfiles ? JSON.parse(cachedProfiles) : {};
      } catch (error) {
        console.error('Error loading author profiles from storage:', error);
        return {};
      }
    }
    return {};
  });

  const fetchingProfiles = useRef<Set<string>>(new Set());
  const profileFetchPromises = useRef<Map<string, Promise<AuthorProfile | null>>>(new Map());

  const clearPostsRef = useRef(() => {
    setPosts([]);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_KEYS.POSTS);
    }
  });

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const success = safeSetItem(STORAGE_KEYS.POSTS, JSON.stringify(posts));
      if (!success) {
        console.warn('Failed to save posts due to storage constraints');
      }
    }
  }, [posts]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const success = safeSetItem(STORAGE_KEYS.AUTHOR_PROFILES, JSON.stringify(authorProfiles));
      if (!success) {
        console.warn('Failed to save author profiles due to storage constraints');
      }
    }
  }, [authorProfiles]);

  const addPost = (post: BlogPost) => {
    setPosts(prev => {
      const existingPostIndex = prev.findIndex(p => p.id === post.id);

      if (existingPostIndex !== -1) {
        if (post.created_at > prev[existingPostIndex].created_at) {
          const newPosts = [...prev];
          newPosts[existingPostIndex] = post;
          return newPosts;
        }
        return prev;
      }

      return [post, ...prev];
    });
  };

  const getPost = (id: string) => {
    return posts.find(post => post.id === id);
  };

  const getPostByAuthorAndD = (pubkey: string, dTag: string) => {
    return posts.find(
      p => p.pubkey === pubkey && (p.dTag === dTag || p.id.slice(0, 8) === dTag)
    );
  };

  const getSortedPosts = () => {
    return [...posts].sort((a, b) => b.created_at - a.created_at);
  };

  const updateAuthorProfile = (pubkey: string, profile: AuthorProfile) => {
    setAuthorProfiles(prev => ({
      ...prev,
      [pubkey]: profile
    }));

    setPosts(prev => prev.map(post => {
      if (post.pubkey === pubkey) {
        return { ...post, author: profile };
      }
      return post;
    }));
  };

  const getAuthorProfile = (pubkey: string) => {
    return authorProfiles[pubkey];
  };

  const isProfileFetched = (pubkey: string) => {
    return pubkey in authorProfiles || fetchingProfiles.current.has(pubkey);
  };

  const fetchProfileOnce = async (pubkey: string, fetchFn: () => Promise<AuthorProfile | null>) => {
    if (pubkey in authorProfiles) {
      return authorProfiles[pubkey];
    }

    if (profileFetchPromises.current.has(pubkey)) {
      return await profileFetchPromises.current.get(pubkey)!;
    }

    fetchingProfiles.current.add(pubkey);
    const fetchPromise = fetchFn().then(profile => {
      if (profile) {
        updateAuthorProfile(pubkey, profile);
      }
      fetchingProfiles.current.delete(pubkey);
      profileFetchPromises.current.delete(pubkey);
      return profile;
    }).catch(error => {
      console.error('Error fetching profile for:', pubkey, error);
      fetchingProfiles.current.delete(pubkey);
      profileFetchPromises.current.delete(pubkey);
      return null;
    });

    profileFetchPromises.current.set(pubkey, fetchPromise);
    return await fetchPromise;
  };

  const isPostRead = (id: string) => {
    return readPosts.has(id);
  };

  return (
    <BlogContext.Provider value={{
      posts,
      authorProfiles,
      readPosts,
      addPost,
      updateAuthorProfile,
      getPost,
      getPostByAuthorAndD,
      getSortedPosts,
      isPostRead,
      markPostAsRead,
      markPostAsUnread,
      isBookmarked,
      toggleBookmark,
      bookmarkedArticles,
      clearPosts: clearPostsRef.current,
      getAuthorProfile,
      isProfileFetched,
      fetchProfileOnce,
    }}>
      {children}
    </BlogContext.Provider>
  );
}

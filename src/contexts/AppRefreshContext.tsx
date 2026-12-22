'use client';

import { createContext, Fragment, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { APP_VERSION } from '@/config/version';

const VERSION_CHECK_TIMEOUT_MS = 2500;
/** While the app is open and visible. */
const CHECK_INTERVAL_MS = 15 * 60 * 1000;
/** Checks triggered by focus or visibility are skipped if one ran this recently. */
const MIN_CHECK_GAP_MS = 60 * 1000;
/** After this long in the background, a waiting update is applied on return. */
const AUTO_APPLY_AFTER_HIDDEN_MS = 30 * 60 * 1000;
/** First check after the app starts, so it doesn't compete with initial loading. */
const FIRST_CHECK_DELAY_MS = 5000;

type AppRefresh = {
  /**
   * Refresh the current page's data without reloading the app: the page is
   * remounted so it refetches, while login, relay connections and caches stay.
   * If a newer version of Longform is deployed, reloads fully to load it.
   */
  refresh: () => Promise<void>;
  /** Bumped on each soft refresh; RefreshBoundary remounts its children on change. */
  generation: number;
  /** The newer deployed version, once one has been detected. */
  updateAvailable: string | null;
  /** Reload the app to run the newer version. */
  applyUpdate: () => void;
};

const AppRefreshContext = createContext<AppRefresh>({
  refresh: async () => window.location.reload(),
  generation: 0,
  updateAvailable: null,
  applyUpdate: () => window.location.reload(),
});

export const useAppRefresh = () => useContext(AppRefreshContext);

/** The deployed version, or null when it can't be checked (offline, slow). */
async function deployedVersion(): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VERSION_CHECK_TIMEOUT_MS);
    const res = await fetch('/api/version', { cache: 'no-store', signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const { version } = (await res.json()) as { version?: string };
    return typeof version === 'string' && version ? version : null;
  } catch {
    return null;
  }
}

/** The editor holds unsaved work, so it's never reloaded without being asked. */
const safeToReloadUnasked = () => !window.location.pathname.startsWith('/editor');

export function AppRefreshProvider({ children }: { children: ReactNode }) {
  const [generation, setGeneration] = useState(0);
  const [updateAvailable, setUpdateAvailable] = useState<string | null>(null);
  const lastCheckRef = useRef(0);
  const hiddenSinceRef = useRef<number | null>(null);

  const applyUpdate = useCallback(() => window.location.reload(), []);

  /** Ask the server which version is live; remember it if it's newer than this one. */
  const checkForUpdate = useCallback(async (force = false): Promise<string | null> => {
    if (!force && Date.now() - lastCheckRef.current < MIN_CHECK_GAP_MS) return null;
    lastCheckRef.current = Date.now();
    const version = await deployedVersion();
    if (version && version !== APP_VERSION) {
      setUpdateAvailable(version);
      return version;
    }
    return null;
  }, []);

  const refresh = useCallback(async () => {
    if (await checkForUpdate(true)) {
      window.location.reload();
      return;
    }
    setGeneration((g) => g + 1);
    // Resolve after the remounted page has rendered.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, [checkForUpdate]);

  useEffect(() => {
    const first = setTimeout(() => void checkForUpdate(true), FIRST_CHECK_DELAY_MS);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') void checkForUpdate();
    }, CHECK_INTERVAL_MS);

    const onVisibility = async () => {
      if (document.visibilityState === 'hidden') {
        hiddenSinceRef.current = Date.now();
        return;
      }
      const hiddenFor = hiddenSinceRef.current ? Date.now() - hiddenSinceRef.current : 0;
      hiddenSinceRef.current = null;
      const newer = await checkForUpdate(hiddenFor >= AUTO_APPLY_AFTER_HIDDEN_MS);
      // Back after a long time away: start on the new version, like a fresh launch.
      if (newer && hiddenFor >= AUTO_APPLY_AFTER_HIDDEN_MS && safeToReloadUnasked()) window.location.reload();
    };
    const onFocus = () => void checkForUpdate();

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [checkForUpdate]);

  return (
    <AppRefreshContext.Provider value={{ refresh, generation, updateAvailable, applyUpdate }}>
      {children}
    </AppRefreshContext.Provider>
  );
}

/** Wraps the page content (not the header or tab bar): remounted on each soft refresh. */
export function RefreshBoundary({ children }: { children: ReactNode }) {
  const { generation } = useAppRefresh();
  return <Fragment key={generation}>{children}</Fragment>;
}

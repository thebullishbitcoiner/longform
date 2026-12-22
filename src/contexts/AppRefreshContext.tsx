'use client';

import { createContext, Fragment, ReactNode, useCallback, useContext, useState } from 'react';
import { APP_VERSION } from '@/config/version';

const VERSION_CHECK_TIMEOUT_MS = 2500;

type AppRefresh = {
  /**
   * Refresh the current page's data without reloading the app: the page is
   * remounted so it refetches, while login, relay connections and caches stay.
   * If a newer version of Longform is deployed, reloads fully to load it.
   */
  refresh: () => Promise<void>;
  /** Bumped on each soft refresh; RefreshBoundary remounts its children on change. */
  generation: number;
};

const AppRefreshContext = createContext<AppRefresh>({
  refresh: async () => window.location.reload(),
  generation: 0,
});

export const useAppRefresh = () => useContext(AppRefreshContext);

async function newerVersionDeployed(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VERSION_CHECK_TIMEOUT_MS);
    const res = await fetch('/api/version', { cache: 'no-store', signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const { version } = (await res.json()) as { version?: string };
    return typeof version === 'string' && version !== APP_VERSION;
  } catch {
    return false; // offline or slow: a soft refresh still helps
  }
}

export function AppRefreshProvider({ children }: { children: ReactNode }) {
  const [generation, setGeneration] = useState(0);

  const refresh = useCallback(async () => {
    if (await newerVersionDeployed()) {
      window.location.reload();
      return;
    }
    setGeneration((g) => g + 1);
    // Resolve after the remounted page has rendered.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, []);

  return <AppRefreshContext.Provider value={{ refresh, generation }}>{children}</AppRefreshContext.Provider>;
}

/** Wraps the page content (not the header or tab bar): remounted on each soft refresh. */
export function RefreshBoundary({ children }: { children: ReactNode }) {
  const { generation } = useAppRefresh();
  return <Fragment key={generation}>{children}</Fragment>;
}

'use client';

import { useCallback, useEffect, useState } from 'react';

/** How articles are shown: text size step, typeface and page theme. Kept on this device. */
export type ReaderPrefs = {
  /** 0-3: small, default, large, extra large. */
  size: number;
  font: 'sans' | 'serif';
  theme: 'dark' | 'sepia';
};

export const DEFAULT_READER_PREFS: ReaderPrefs = { size: 1, font: 'sans', theme: 'dark' };

/** Body text per size step: phones (17px default, the iOS reading size) and wider screens. */
export const READER_SIZES_PHONE = ['0.9375rem', '1.0625rem', '1.1875rem', '1.3125rem'];
export const READER_SIZES_WIDE = ['1rem', '1.125rem', '1.25rem', '1.375rem'];

const KEY = 'longform_readerPrefs';
const EVENT = 'longform:readerPrefs';

function read(): ReaderPrefs {
  if (typeof window === 'undefined') return DEFAULT_READER_PREFS;
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ReaderPrefs>;
    return {
      size: typeof parsed.size === 'number' && parsed.size >= 0 && parsed.size <= 3 ? parsed.size : 1,
      font: parsed.font === 'serif' ? 'serif' : 'sans',
      theme: parsed.theme === 'sepia' ? 'sepia' : 'dark',
    };
  } catch {
    return DEFAULT_READER_PREFS;
  }
}

export function useReaderPrefs(): [ReaderPrefs, (change: Partial<ReaderPrefs>) => void] {
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_READER_PREFS);

  useEffect(() => {
    setPrefs(read());
    // Other open tabs and components stay in step.
    const sync = () => setPrefs(read());
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const update = useCallback((change: Partial<ReaderPrefs>) => {
    const next = { ...read(), ...change };
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* not remembered, still applied */
    }
    setPrefs(next);
    window.dispatchEvent(new Event(EVENT));
  }, []);

  return [prefs, update];
}

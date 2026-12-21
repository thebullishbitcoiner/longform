'use client';

import { useEffect, useState } from 'react';

/** True when running as an installed app (PWA), where there's no browser UI to refresh or go back. */
export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia('(display-mode: standalone)').matches;
}

export function useStandalone(): boolean {
  const [standalone, setStandalone] = useState(false);
  useEffect(() => {
    setStandalone(isStandaloneDisplay());
    const query = window.matchMedia('(display-mode: standalone)');
    const onChange = () => setStandalone(isStandaloneDisplay());
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return standalone;
}

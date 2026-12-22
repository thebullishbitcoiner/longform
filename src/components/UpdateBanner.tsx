'use client';

import { useState } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useAppRefresh } from '@/contexts/AppRefreshContext';
import './UpdateBanner.css';

/** Offers a reload once a newer version of Longform has been deployed. */
export default function UpdateBanner() {
  const { updateAvailable, applyUpdate } = useAppRefresh();
  const [dismissed, setDismissed] = useState<string | null>(null);

  if (!updateAvailable || dismissed === updateAvailable) return null;

  return (
    <div className="update-banner" role="status">
      <span className="update-banner-text">A new version of Longform is available.</span>
      <button type="button" className="update-banner-reload" onClick={applyUpdate}>
        Reload
      </button>
      <button
        type="button"
        className="update-banner-dismiss"
        aria-label="Dismiss"
        onClick={() => setDismissed(updateAvailable)}
      >
        <XMarkIcon />
      </button>
    </div>
  );
}

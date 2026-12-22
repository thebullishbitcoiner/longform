'use client';

import { useRouter } from 'next/navigation';
import { PencilIcon } from '@heroicons/react/24/solid';
import { newDraftPath } from '@/utils/drafts';
import './WriteFab.css';

/** Floating "write" button on Home: starts a new draft. */
export default function WriteFab() {
  const router = useRouter();
  return (
    <button type="button" className="write-fab" aria-label="Write a new article" onClick={() => router.push(newDraftPath())}>
      <PencilIcon className="write-fab-icon" aria-hidden="true" />
    </button>
  );
}

/**
 * Last-seen view of each profile page (resolved pubkey, metadata, PRO/Legend
 * status, custom background), so returning to a profile renders instantly
 * while a fresh copy loads in the background.
 */

export type ProfileView = {
  profile: {
    pubkey: string;
    npub: string;
    name?: string;
    displayName?: string;
    picture?: string;
    banner?: string;
    about?: string;
    nip05?: string;
    website?: string;
    /** Lightning address, for zaps. */
    lud16?: string;
    lud06?: string;
  };
  isPro: boolean;
  isLegend: boolean;
  background: string | null;
};

type Stored = Record<string, ProfileView & { savedAt: number }>;

const KEY = 'longform_profileViews';
const MAX_ENTRIES = 30;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function readAll(): Stored {
  if (typeof window === 'undefined') return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Stored) : {};
  } catch {
    return {};
  }
}

export function loadProfileView(identifier: string): ProfileView | null {
  const entry = readAll()[identifier];
  if (!entry || Date.now() - entry.savedAt > MAX_AGE_MS) return null;
  if (!/^[0-9a-f]{64}$/i.test(entry.profile?.pubkey ?? '')) return null;
  return { profile: entry.profile, isPro: !!entry.isPro, isLegend: !!entry.isLegend, background: entry.background ?? null };
}

export function saveProfileView(identifier: string, view: ProfileView): void {
  if (typeof window === 'undefined') return;
  try {
    const all = readAll();
    all[identifier] = { ...view, savedAt: Date.now() };
    // Keep the most recently saved entries only.
    const trimmed = Object.fromEntries(
      Object.entries(all)
        .sort((a, b) => b[1].savedAt - a[1].savedAt)
        .slice(0, MAX_ENTRIES)
    );
    localStorage.setItem(KEY, JSON.stringify(trimmed));
  } catch {
    /* storage full or blocked: the next visit just loads from the network */
  }
}

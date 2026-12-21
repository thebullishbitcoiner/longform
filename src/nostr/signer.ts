import type NDK from '@nostr-dev-kit/ndk';
import type { NDKSigner } from '@nostr-dev-kit/ndk';

/**
 * The signer interface the app relies on, whatever the login method:
 * a browser extension (NIP-07) or a remote signer (NIP-46). On top of
 * NDKSigner it adds self-encryption, used for private app data (read state,
 * bookmarks, drafts, emoji lists, preferred relays).
 */
export interface AppSigner extends NDKSigner {
  readonly kind: 'nip07' | 'nip46';
  /** Whether NIP-44 encryption is available (needed for private app data). */
  supportsNip44(): boolean;
  /** NIP-44 encrypt to the user's own key. */
  encryptNip44(value: string): Promise<string>;
  /** NIP-44 decrypt from the user's own key. */
  decryptNip44(value: string): Promise<string>;
  /** Stop background connections (remote signers); no-op otherwise. */
  stop?(): void;
}

export function isAppSigner(signer: unknown): signer is AppSigner {
  return (
    typeof signer === 'object' &&
    signer !== null &&
    'kind' in signer &&
    ((signer as AppSigner).kind === 'nip07' || (signer as AppSigner).kind === 'nip46') &&
    typeof (signer as AppSigner).encryptNip44 === 'function'
  );
}

/** The app signer attached to an NDK instance, if any. */
export function getAppSigner(ndk: NDK | null | undefined): AppSigner | null {
  const signer = ndk?.signer;
  return isAppSigner(signer) ? signer : null;
}

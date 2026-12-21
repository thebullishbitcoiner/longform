import NDK, {
  NDKNip46Signer,
  NDKUser,
  type NDKEncryptionScheme,
  type NostrEvent,
} from '@nostr-dev-kit/ndk';
import type { AppSigner } from '@/nostr/signer';

/**
 * NIP-46 remote signing ("Nostr Connect"): the user's key stays in a signer
 * app (Amber, nsec.app, a bunker); Longform holds only a throwaway local key
 * the signer has authorised, and sends it signing requests over relays.
 */

/** Relay used for nostrconnect:// pairing when the user scans a QR code. */
export const NOSTRCONNECT_RELAY = 'wss://relay.nsec.app';

/** Permissions requested from the signer up front, so it can pre-approve them. */
const REQUESTED_PERMS = [
  'sign_event:0',
  'sign_event:1',
  'sign_event:3',
  'sign_event:5',
  'sign_event:6',
  'sign_event:7',
  'sign_event:16',
  'sign_event:1111',
  'sign_event:9734',
  'sign_event:9802',
  'sign_event:10002',
  'sign_event:10003',
  'sign_event:10013',
  'sign_event:10030',
  'sign_event:24242',
  'sign_event:27235',
  'sign_event:30023',
  'sign_event:30024',
  'sign_event:30078',
  'sign_event:31234',
  'nip04_encrypt',
  'nip04_decrypt',
  'nip44_encrypt',
  'nip44_decrypt',
].join(',');

const CONNECT_TIMEOUT_MS = 120_000; // the user has to approve in their signer app
const REQUEST_TIMEOUT_MS = 60_000;
const LISTEN_TIMEOUT_MS = 8_000;

/** What's needed to reconnect after a refresh without pairing again. */
export type Nip46SessionData = {
  bunkerPubkey: string;
  relays: string[];
  /** Hex secret of the local client key the signer authorised (not the user's key). */
  localKey: string;
};

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    );
  });
}

/** NDK keeps startListening private, but restoring a paired session needs it. */
function startListening(inner: NDKNip46Signer): Promise<void> {
  return (inner as unknown as { startListening(): Promise<void> }).startListening();
}

/** Close the signer's relay connections (used when cancelling or logging out). */
function shutdown(inner: NDKNip46Signer): void {
  try {
    inner.stop();
    const pool = (inner.rpc as unknown as { pool?: { relays: Map<string, { disconnect(): void }> } }).pool;
    pool?.relays.forEach((relay) => relay.disconnect());
  } catch {
    /* best effort */
  }
}

/** Remote signer wrapped in the app's signer interface, with request timeouts. */
export class Nip46AppSigner implements AppSigner {
  readonly kind = 'nip46' as const;
  private readonly self: NDKUser;

  constructor(
    readonly inner: NDKNip46Signer,
    private readonly userPubkey: string
  ) {
    this.self = new NDKUser({ pubkey: userPubkey });
  }

  get pubkey(): string {
    return this.userPubkey;
  }

  get userSync(): NDKUser {
    return this.self;
  }

  async user(): Promise<NDKUser> {
    return this.self;
  }

  async blockUntilReady(): Promise<NDKUser> {
    return this.self;
  }

  sign(event: NostrEvent): Promise<string> {
    return withTimeout(this.inner.sign(event), REQUEST_TIMEOUT_MS, 'Your remote signer did not respond to the signing request.');
  }

  async encryptionEnabled(): Promise<NDKEncryptionScheme[]> {
    return ['nip04', 'nip44'];
  }

  encrypt(recipient: NDKUser, value: string, scheme: NDKEncryptionScheme = 'nip04'): Promise<string> {
    return withTimeout(this.inner.encrypt(recipient, value, scheme), REQUEST_TIMEOUT_MS, 'Your remote signer did not respond.');
  }

  decrypt(sender: NDKUser, value: string, scheme: NDKEncryptionScheme = 'nip04'): Promise<string> {
    return withTimeout(this.inner.decrypt(sender, value, scheme), REQUEST_TIMEOUT_MS, 'Your remote signer did not respond.');
  }

  supportsNip44(): boolean {
    return true;
  }

  encryptNip44(value: string): Promise<string> {
    return this.encrypt(this.self, value, 'nip44');
  }

  decryptNip44(value: string): Promise<string> {
    return this.decrypt(this.self, value, 'nip44');
  }

  toPayload(): string {
    return this.inner.toPayload();
  }

  stop(): void {
    shutdown(this.inner);
  }

  sessionData(): Nip46SessionData {
    return {
      bunkerPubkey: this.inner.bunkerPubkey!,
      relays: this.inner.relayUrls ?? [],
      localKey: this.inner.localSigner.privateKey,
    };
  }
}

/** A dedicated NDK for signer traffic; the RPC layer opens its own relay pool. */
function rpcNdk(): NDK {
  return new NDK({ explicitRelayUrls: [] });
}

export type ConnectOptions = {
  /** Some signers (e.g. nsec.app) ask the user to approve in a web page. */
  onAuthUrl?: (url: string) => void;
};

/** Pair using a bunker:// link pasted by the user. */
export async function connectWithBunkerUri(uri: string, opts: ConnectOptions = {}): Promise<Nip46AppSigner> {
  const trimmed = uri.trim();
  if (!trimmed.startsWith('bunker://')) {
    throw new Error('That doesn\'t look like a bunker:// link.');
  }
  const url = new URL(trimmed);
  if (url.searchParams.getAll('relay').length === 0) {
    throw new Error('The bunker link has no relay. Copy the full link from your signer.');
  }

  const inner = NDKNip46Signer.bunker(rpcNdk(), trimmed);
  if (opts.onAuthUrl) inner.on('authUrl', opts.onAuthUrl);
  try {
    const user = await withTimeout(inner.blockUntilReady(), CONNECT_TIMEOUT_MS, 'Timed out waiting for your signer to approve the connection.');
    return new Nip46AppSigner(inner, user.pubkey);
  } catch (error) {
    shutdown(inner);
    throw error;
  }
}

export type NostrConnectPairing = {
  /** nostrconnect:// URI to show as a QR code or open in a signer app. */
  uri: string;
  /** Resolves once the signer app approves the connection. */
  ready: Promise<Nip46AppSigner>;
  cancel: () => void;
};

/** Start a nostrconnect:// pairing that a signer app scans or opens. */
export function startNostrConnect(opts: ConnectOptions = {}): NostrConnectPairing {
  const inner = NDKNip46Signer.nostrconnect(rpcNdk(), NOSTRCONNECT_RELAY, undefined, {
    name: 'Longform',
    url: typeof window !== 'undefined' ? window.location.origin : undefined,
    perms: REQUESTED_PERMS,
  });
  if (opts.onAuthUrl) inner.on('authUrl', opts.onAuthUrl);

  let cancelled = false;
  const ready = (async () => {
    await withTimeout(inner.blockUntilReady(), 10 * 60_000, 'Pairing timed out. Try again.');
    if (cancelled) throw new Error('cancelled');
    // NDK assumes the signer's key is the user's key, which isn't true for
    // every signer (nsec.app uses a separate key), so ask for it explicitly.
    inner.userPubkey = null;
    const pubkey = await withTimeout(inner.getPublicKey(), REQUEST_TIMEOUT_MS, 'Your signer did not share your public key.');
    if (!/^[0-9a-f]{64}$/i.test(pubkey ?? '')) throw new Error('Your signer returned an invalid public key.');
    inner.userPubkey = pubkey;
    return new Nip46AppSigner(inner, pubkey);
  })();
  ready.catch(() => shutdown(inner));

  return {
    uri: inner.nostrConnectUri!,
    ready,
    cancel: () => {
      cancelled = true;
      shutdown(inner);
    },
  };
}

/** Reconnect a previously paired signer after a refresh, without a new pairing. */
export async function restoreNip46Signer(userPubkey: string, data: Nip46SessionData): Promise<Nip46AppSigner> {
  const inner = new NDKNip46Signer(rpcNdk(), false, data.localKey, data.relays);
  inner.bunkerPubkey = data.bunkerPubkey;
  inner.userPubkey = userPubkey;
  // Listen for the signer's replies; requests sent before this is up could be missed.
  await withTimeout(startListening(inner), LISTEN_TIMEOUT_MS, 'Could not reach your signer\'s relay.').catch((e) => {
    console.warn('[nip46] listening for signer replies is slow to start', e);
  });
  return new Nip46AppSigner(inner, userPubkey);
}

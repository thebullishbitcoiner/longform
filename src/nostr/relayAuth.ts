import type NDK from '@nostr-dev-kit/ndk';
import { NDKRelaySet, type NDKRelay } from '@nostr-dev-kit/ndk';
import { KIND_RELAY_LIST } from '@/nostr/kinds';

/**
 * NIP-42 relay authentication. Paid and private relays (e.g. relay.nostr.build)
 * refuse reads, and often writes, until the client signs a challenge with the
 * user's key. NDK only does this if given a policy, and Longform had none, so
 * such relays silently returned nothing and rejected publishes.
 *
 * Authenticating tells the relay who you are, so Longform only does it for
 * relays in the logged-in user's own relay list (NIP-65), never for relays it
 * merely queries, such as another author's relays or article archives.
 */

const normalize = (url: string) => url.trim().toLowerCase().replace(/\/+$/, '');

let authRelays = new Set<string>();

/** Relays the user listed themselves; the only ones Longform will authenticate to. */
export function setAuthRelays(urls: string[]): void {
  authRelays = new Set(urls.map(normalize));
}

export function canAuthTo(url: string): boolean {
  return authRelays.has(normalize(url));
}

/** Answer AUTH challenges for the user's own relays, signing with the logged-in signer. */
export function installRelayAuth(ndk: NDK): void {
  ndk.relayAuthDefaultPolicy = async (relay: NDKRelay) => {
    // `true` makes NDK sign a kind-22242 event with ndk.signer and send it.
    return !!ndk.signer && canAuthTo(relay.url);
  };
}

/** True when a CLOSED/OK reason means the relay wants authentication first. */
export function isAuthRequired(reason: string | undefined): boolean {
  return !!reason && reason.startsWith('auth-required');
}

/**
 * Authenticate to the user's relays right after login. Many relays only send
 * the AUTH challenge when a request arrives, and NDK does not retry a publish
 * that was rejected as auth-required, so without this the first publishes to
 * a paid relay were silently dropped.
 */
export function warmUpRelayAuth(ndk: NDK, pubkey: string): void {
  for (const url of authRelays) {
    const sub = ndk.subscribe(
      { kinds: [KIND_RELAY_LIST], authors: [pubkey], limit: 1 },
      { closeOnEose: true, groupable: false, relaySet: NDKRelaySet.fromRelayUrls([url], ndk) }
    );
    // The query only exists to prompt the challenge; stop it after a while either way.
    setTimeout(() => sub.stop(), 15000);
  }
}

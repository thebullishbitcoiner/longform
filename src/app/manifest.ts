import type { MetadataRoute } from 'next';

/** Web app manifest (served at /manifest.webmanifest) so Longform installs as a PWA with its logo. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Longform._',
    short_name: 'Longform',
    description: 'A focused space for Nostr longform.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#000000',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

import { Literata } from 'next/font/google';

/** Serif for the reading setting: designed for long-form reading on screens. Downloaded only when used. */
export const literata = Literata({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-reader-serif',
  preload: false,
});

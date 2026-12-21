/** Average adult silent-reading speed for non-fiction, in words per minute. */
const WORDS_PER_MINUTE = 238;

/**
 * Estimated reading time of a Markdown article, in whole minutes (at least 1).
 * Code blocks, images, link targets, Nostr references and Markdown syntax
 * aren't counted as words.
 */
export function readingMinutes(markdown: string | undefined | null): number | undefined {
  if (!markdown) return undefined;
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ') // fenced code
    .replace(/`[^`]*`/g, ' ') // inline code
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links: keep the text
    .replace(/(?:nostr:)?n(?:pub|profile|event|ote|addr)1[0-9a-z]+/gi, ' ') // Nostr references
    .replace(/https?:\/\/\S+/g, ' ') // bare URLs
    .replace(/<[^>]+>/g, ' ') // HTML tags
    .replace(/[#>*_~|-]+/g, ' '); // Markdown punctuation
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  if (words === 0) return undefined;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

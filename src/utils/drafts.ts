/** Editor URL for a new, not yet saved draft (the editor treats temp_ ids as new). */
export function newDraftPath(): string {
  return `/editor/temp_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

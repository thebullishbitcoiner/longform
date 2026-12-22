/**
 * Where the page scrolls. Normally that's the document. In the installed app
 * on phones (while the tab bar shows) the document is frozen and a fixed
 * frame, #app-scroll, scrolls instead: iOS drags fixed bottom bars along with
 * document scrolling, but not with an inner scroll area.
 */

export const APP_SCROLL_ID = 'app-scroll';

/** The inner scroll area, when it's the one scrolling; null when the document scrolls. */
export function appScrollRoot(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  if (!document.documentElement.classList.contains('has-tabbar')) return null;
  return document.getElementById(APP_SCROLL_ID);
}

/** The element whose scrollTop is the page's scroll position. */
export function appScroller(): Element {
  return appScrollRoot() ?? document.scrollingElement ?? document.documentElement;
}

export function appScrollTop(): number {
  const root = appScrollRoot();
  return root ? root.scrollTop : window.scrollY;
}

export function appScrollTo(options: ScrollToOptions): void {
  const root = appScrollRoot();
  if (root) root.scrollTo(options);
  else window.scrollTo(options);
}

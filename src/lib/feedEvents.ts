/** Aufforderung an sichtbare Feeds: neue Beiträge laden und an den Anfang springen */
const EVENT = 'fs:feed-refresh';

export function requestFeedRefresh() {
  window.dispatchEvent(new CustomEvent(EVENT));
}

export function onFeedRefresh(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

/** Nächster scrollbarer Vorfahr (Spalte in der Spaltenansicht) – sonst das Fenster */
export function scrollParent(el: Element | null): HTMLElement | Window {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n;
    if (n.dataset.scrollRoot !== undefined) return n;
  }
  return window;
}

export function scrollToTop(el: Element | null, smooth = false) {
  scrollParent(el).scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
}

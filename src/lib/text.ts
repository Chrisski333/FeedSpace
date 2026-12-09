const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('de', { granularity: 'grapheme' }) : null;

export function graphemeLength(s: string): number {
  if (!segmenter) return [...s].length;
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
}

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

/** Zeichenzählung wie bei Mastodon: URLs zählen pauschal (Standard 23 Zeichen), @user@domain nur als @user */
export function mastodonLength(s: string, charsPerUrl = 23): number {
  const replaced = s
    .replace(URL_RE, 'x'.repeat(charsPerUrl))
    .replace(/(^|[^\w])@(\w+)@[\w.-]+\w/g, (_m, pre, user) => `${pre}@${user}`);
  return [...replaced].length;
}

/**
 * Teilt einen langen Text in mehrere Beiträge (Thread) auf – z. B. wenn ein
 * Mastodon-Text gleichzeitig auf Bluesky (300 Zeichen) veröffentlicht wird.
 */
export function splitIntoThread(text: string, max: number): string[] {
  if (graphemeLength(text) <= max) return [text];
  const reserve = 6; // Platz für " (1/9)"
  const limit = max - reserve;
  const words = text.split(/(\s+)/);
  const parts: string[] = [];
  let cur = '';
  for (const w of words) {
    if (graphemeLength(cur + w) > limit) {
      if (cur.trim()) parts.push(cur.trim());
      cur = w.trimStart();
      // einzelnes überlanges Wort hart umbrechen
      while (graphemeLength(cur) > limit) {
        parts.push(cur.slice(0, limit));
        cur = cur.slice(limit);
      }
    } else {
      cur += w;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  if (parts.length === 1) return parts;
  return parts.map((p, i) => `${p} (${i + 1}/${parts.length})`);
}

export function extractFirstUrl(text: string): string | undefined {
  const m = text.match(URL_RE);
  return m?.[0];
}

/** Erkennt das aktuell getippte @-Kürzel oder #-Tag am Cursor (Autovervollständigung). */
export function tokenAtCursor(text: string, pos: number): { kind: '@' | '#'; query: string; start: number } | null {
  const before = text.slice(0, pos);
  const m = before.match(/(^|\s)([@#])([\w.\-@]*)$/);
  if (!m) return null;
  return { kind: m[2] as '@' | '#', query: m[3], start: pos - m[3].length - 1 };
}

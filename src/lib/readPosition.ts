/**
 * Lesestand je Feed: Zeitpunkt des neuesten Beitrags, den man gesehen hat.
 * Wird lokal gespeichert (und bei Mastodon zusätzlich als „Marker“ auf dem Server).
 */
const KEY = 'fs.readpos';

type Store = Record<string, { sortAt: string; at: number }>;

function load(): Store {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Store;
  } catch {
    return {};
  }
}

export function getReadPos(signature: string): string | undefined {
  return load()[signature]?.sortAt;
}

/** Nur vorwärts: Ein älterer Stand überschreibt keinen neueren */
export function setReadPos(signature: string, sortAt: string) {
  const s = load();
  const prev = s[signature]?.sortAt;
  if (prev && Date.parse(prev) >= Date.parse(sortAt)) return;
  s[signature] = { sortAt, at: Date.now() };
  // Höchstens 200 Feeds merken
  const entries = Object.entries(s).sort((a, b) => b[1].at - a[1].at).slice(0, 200);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* Speicher voll – Lesestand ist nicht kritisch */
  }
}

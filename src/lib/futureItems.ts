/**
 * Vordatierte RSS-Einträge (Datum in der Zukunft): Sie erscheinen dort im Feed,
 * wo FeedSpace sie zum ersten Mal gesehen hat, und bleiben dort, bis ihr Datum
 * erreicht ist. Danach werden sie nach ihrem eigentlichen Datum einsortiert.
 */

const KEY = 'fs.rss-future';
/** Kleine Uhrabweichungen der Server nicht als „Zukunft“ werten */
const TOLERANCE_MS = 2 * 60_000;
const KEEP_MS = 120 * 86_400_000;

type Store = Record<string, number>;
let memo: Store | null = null;

function load(): Store {
  if (memo) return memo;
  try {
    memo = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Store;
  } catch {
    memo = {};
  }
  return memo!;
}

function save(s: Store) {
  memo = s;
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* Speicher voll oder nicht verfügbar – dann eben nur für diese Sitzung */
  }
}

export function isFutureDated(iso: string, now = Date.now()): boolean {
  const t = Date.parse(iso);
  return !Number.isNaN(t) && t > now + TOLERANCE_MS;
}

/** Sortierzeitpunkt eines RSS-Eintrags unter Berücksichtigung der Vordatierung */
export function effectiveSortAt(key: string, createdAt: string, now = Date.now()): string {
  const s = load();
  if (isFutureDated(createdAt, now)) {
    let seen = s[key];
    if (!seen) {
      seen = now;
      const next: Store = { ...s, [key]: seen };
      // Alte Einträge aufräumen
      for (const [k, v] of Object.entries(next)) if (now - v > KEEP_MS) delete next[k];
      save(next);
    }
    return new Date(seen).toISOString();
  }
  if (s[key]) {
    const next = { ...s };
    delete next[key];
    save(next);
  }
  return createdAt;
}

/** Nur für Tests */
export function resetFutureItems() {
  memo = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* egal */
  }
}

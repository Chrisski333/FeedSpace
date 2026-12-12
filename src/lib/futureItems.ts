/**
 * Datumsgedächtnis für RSS-Einträge. FeedSpace merkt sich für jeden Eintrag,
 * wann er zum ersten Mal auftauchte und welches Datum er damals trug. Daraus
 * ergibt sich seine Stelle im Feed (`sortAt`):
 *
 * - Vordatierte Einträge (Datum in der Zukunft) stehen dort, wo FeedSpace sie
 *   entdeckt hat, bis ihr Datum erreicht ist; danach an ihrer Datumsstelle.
 * - Setzt ein Feed das Datum eines bereits bekannten Eintrags später neu
 *   (manche Nachrichtenseiten tun das bei jeder Überarbeitung, andere liefern
 *   als Datum einfach den Abrufzeitpunkt), bleibt der Eintrag an seiner alten
 *   Stelle – er taucht also nicht immer wieder oben im Feed auf.
 * - Einträge ganz ohne (lesbares) Datum stehen dort, wo sie entdeckt wurden.
 */

const KEY = 'fs.rss-dates';
/** Vorgänger (1.0.0): nur vordatierte Einträge, Schlüssel → Entdeckungszeit */
const LEGACY_KEY = 'fs.rss-future';
/** Kleine Uhrabweichungen der Server nicht als „Zukunft“ werten */
const TOLERANCE_MS = 2 * 60_000;
const KEEP_MS = 90 * 86_400_000;
const MAX_ENTRIES = 15_000;

/** s = zuerst gesehen (ms), d = damals angegebenes Datum (ms; null = keins, -1 = unbekannt) */
interface Rec {
  s: number;
  d: number | null;
}
type Store = Record<string, Rec>;

let memo: Store | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Kurzer, stabiler Hash, damit lange GUIDs/URLs den Speicher nicht füllen */
export function hashKey(key: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function load(): Store {
  if (memo) return memo;
  memo = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, [number, number | null]>;
    for (const [k, [s, d]] of Object.entries(raw)) memo[k] = { s, d };
    // Vordatierte Einträge aus 1.0.0 übernehmen (Datum unbekannt → beim nächsten Abruf)
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      for (const [k, s] of Object.entries(JSON.parse(legacy) as Record<string, number>)) memo[hashKey(k)] ??= { s, d: -1 };
      localStorage.removeItem(LEGACY_KEY);
      scheduleSave();
    }
  } catch {
    /* beschädigt oder nicht verfügbar – neu anfangen */
  }
  return memo;
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flush();
  }, 500);
}

function flush() {
  const s = load();
  const now = Date.now();
  let entries = Object.entries(s).filter(([, r]) => now - r.s < KEEP_MS);
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => b[1].s - a[1].s);
    entries = entries.slice(0, MAX_ENTRIES);
  }
  if (entries.length !== Object.keys(s).length) memo = Object.fromEntries(entries);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries.map(([k, r]) => [k, [r.s, r.d]]))));
  } catch {
    /* Speicher voll oder nicht verfügbar – dann eben nur für diese Sitzung */
  }
}

export function isFutureDated(iso: string | undefined, now = Date.now()): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return !Number.isNaN(t) && t > now + TOLERANCE_MS;
}

/**
 * Stelle eines RSS-Eintrags im Feed.
 * @param createdAt angegebenes Datum des Eintrags (undefined = keins)
 */
export function effectiveSortAt(key: string, createdAt: string | undefined, now = Date.now()): string {
  const s = load();
  const k = hashKey(key);
  const parsed = createdAt ? Date.parse(createdAt) : NaN;
  const t = Number.isNaN(parsed) ? null : parsed;
  let rec = s[k];
  if (!rec) {
    rec = s[k] = { s: now, d: t };
    scheduleSave();
  } else if (rec.d === -1) {
    // aus 1.0.0 übernommen: Datum jetzt nachtragen
    rec.d = t;
    scheduleSave();
  }
  const iso = (ms: number) => new Date(ms).toISOString();
  // Ohne Datum: Stelle der Entdeckung
  if (t === null) return iso(rec.s);
  // Vordatiert: Stelle der Entdeckung, bis das Datum erreicht ist
  if (t > now + TOLERANCE_MS) return iso(Math.min(rec.s, t));
  // Bisher ohne Datum: nachgereichtes Datum nur übernehmen, wenn es vor dem ersten Sehen liegt
  if (rec.d === null) {
    if (t > rec.s + TOLERANCE_MS) return iso(rec.s);
    rec.d = t;
    scheduleSave();
    return createdAt!;
  }
  // Gleiches Datum wie beim ersten Sehen (auch: vordatiert und inzwischen erreicht)
  // oder vom Feed nach vorn korrigiert
  if (t <= rec.d) {
    if (t < rec.d) {
      rec.d = t;
      scheduleSave();
    }
    return createdAt!;
  }
  // Datum später als beim ersten Sehen: Der Feed hat es nachträglich verschoben.
  // War der Eintrag beim Entdecken vordatiert, gilt das neue Datum als das richtige.
  if (rec.d > rec.s + TOLERANCE_MS) {
    rec.d = t;
    scheduleSave();
    // (hier liegt t nicht mehr in der Zukunft, also gilt seine Datumsstelle)
    return createdAt!;
  }
  // Sonst bleibt der Eintrag an seiner alten Stelle
  return iso(rec.d);
}

/** Nur für Tests */
export function resetFutureItems() {
  memo = null;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* egal */
  }
}

/** Nur für Tests: sofort speichern bzw. neu laden */
export function flushFutureItems() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  flush();
  memo = null;
}

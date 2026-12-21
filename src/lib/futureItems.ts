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
 * - Wahlweise (je RSS-Konto) wird nach Empfangszeit statt nach Datum sortiert:
 *   Dann zählt, wann FeedSpace einen Eintrag zuerst abgerufen hat.
 * - Wird ein Eintrag dagegen inhaltlich deutlich überarbeitet (neuer Titel oder
 *   spürbar geänderter Text – erkannt über einen kleinen Fingerabdruck), rückt
 *   er als „überarbeitet“ wieder nach oben; höchstens einmal pro Stunde.
 */

const KEY = 'fs.rss-dates';
/** Vorgänger (1.0.0): nur vordatierte Einträge, Schlüssel → Entdeckungszeit */
const LEGACY_KEY = 'fs.rss-future';
/** Kleine Uhrabweichungen der Server nicht als „Zukunft“ werten */
const TOLERANCE_MS = 2 * 60_000;
const KEEP_MS = 90 * 86_400_000;
const MAX_ENTRIES = 8_000;
/** Ein überarbeiteter Eintrag rückt höchstens so oft wieder nach oben */
const UPDATE_COOLDOWN_MS = 60 * 60_000;

/** Fingerabdruck des Inhalts: [Titel-Hash, Wortzahl, MinHash-Signatur des Texts] */
export type Fingerprint = [string, number, string];

/**
 * s = zuerst gesehen (ms), d = damals angegebenes Datum (ms; null = keins, -1 = unbekannt),
 * f = Fingerabdruck beim Entdecken bzw. bei der letzten gemeldeten Überarbeitung,
 * u = Zeitpunkt der letzten gemeldeten Überarbeitung
 */
interface Rec {
  s: number;
  d: number | null;
  f?: Fingerprint;
  u?: number;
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
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, [number, number | null, Fingerprint?, number?]>;
    for (const [k, [s, d, f, u]] of Object.entries(raw)) memo[k] = { s, d, ...(f ? { f } : {}), ...(u ? { u } : {}) };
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
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries.map(([k, r]) => [k, r.u ? [r.s, r.d, r.f ?? null, r.u] : r.f ? [r.s, r.d, r.f] : [r.s, r.d]]))));
  } catch {
    /* Speicher voll oder nicht verfügbar – dann eben nur für diese Sitzung */
  }
}

const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
const SIG = 24;

/** Fingerabdruck aus Titel und Text eines Eintrags */
export function fingerprint(title: string | undefined, text: string | undefined): Fingerprint {
  const w = words(text ?? '');
  // MinHash über Wortpaare (je 1 Byte): schätzt, wie viel Text gleich geblieben ist
  const grams = w.length > 1 ? w.slice(1).map((x, i) => `${w[i]} ${x}`) : w;
  const mins = new Array<number>(SIG).fill(0xffffffff);
  for (const g of grams) {
    let h = 2166136261;
    for (let i = 0; i < g.length; i++) h = Math.imul(h ^ g.charCodeAt(i), 16777619);
    for (let j = 0; j < SIG; j++) {
      let x = Math.imul(h ^ Math.imul(j + 1, 0x9e3779b1), 0x85ebca6b);
      x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
      x = (x ^ (x >>> 16)) >>> 0;
      if (x < mins[j]) mins[j] = x;
    }
  }
  const sig = grams.length ? mins.map((m) => (m & 0xff).toString(16).padStart(2, '0')).join('') : '';
  return [hashKey(words(title ?? '').join(' ')), w.length, sig];
}

/** Anteil gleicher Wortpaare (geschätzt, 0…1) */
export function textSimilarity(a: Fingerprint, b: Fingerprint): number {
  if (!a[2] || !b[2] || a[2].length !== b[2].length) return a[2] === b[2] ? 1 : 0;
  let same = 0;
  for (let j = 0; j < a[2].length; j += 2) if (a[2].slice(j, j + 2) === b[2].slice(j, j + 2)) same++;
  return same / (a[2].length / 2);
}

/** Deutliche Überarbeitung: anderer Titel oder spürbar anderer Text */
export function isSignificantChange(a: Fingerprint, b: Fingerprint): boolean {
  if (a[0] !== b[0]) return true;
  const n = Math.max(a[1], b[1]);
  if (Math.abs(a[1] - b[1]) > Math.max(25, n * 0.15)) return true;
  if (n < 20) return false; // sehr kurze Texte: nur Titel und Länge zählen
  return textSimilarity(a, b) < 0.75;
}

export function isFutureDated(iso: string | undefined, now = Date.now()): boolean {
  if (!iso) return false;
  const t = Date.parse(iso);
  return !Number.isNaN(t) && t > now + TOLERANCE_MS;
}

/**
 * Stelle eines RSS-Eintrags im Feed (nur nach Datum, ohne Überarbeitungen).
 * @param createdAt angegebenes Datum des Eintrags (undefined = keins)
 */
function datePosition(rec: Rec, t: number | null, createdAt: string | undefined, now: number): string {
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

export interface RssPosition {
  /** Stelle im Feed */
  sortAt: string;
  /** Datum, mit dem der Eintrag anzuzeigen ist (ursprüngliches Datum bei Verschiebungen) */
  shownAt: string | undefined;
  /** Zeitpunkt der zuletzt gemeldeten deutlichen Überarbeitung */
  revisedAt?: string;
}

/** Einstellungen je RSS-Konto */
export interface RssPositionOptions {
  /** 'date' (Standard): nach Datum des Eintrags; 'received': nach Zeitpunkt, zu dem FeedSpace ihn zuerst abgerufen hat */
  sortBy?: 'date' | 'received';
  /** Deutlich überarbeitete Einträge wieder nach oben holen (Standard: ja) */
  reportRevisions?: boolean;
  /**
   * Erster Abruf dieses Feeds: Neue Einträge gelten dann als zu ihrem (vergangenen) Datum
   * empfangen – sonst stünde beim Sortieren nach Empfangszeit der ganze Bestand eines frisch
   * abonnierten Feeds gleichzeitig ganz oben.
   */
  initial?: boolean;
}

/**
 * Stelle eines RSS-Eintrags im Feed samt Überarbeitungen.
 * @param createdAt angegebenes Datum des Eintrags (undefined = keins)
 * @param fp Fingerabdruck des Inhalts (ohne: keine Erkennung von Überarbeitungen)
 */
export function rssPosition(key: string, createdAt: string | undefined, fp?: Fingerprint, now = Date.now(), opts: RssPositionOptions = {}): RssPosition {
  const s = load();
  const k = hashKey(key);
  const parsed = createdAt ? Date.parse(createdAt) : NaN;
  const t = Number.isNaN(parsed) ? null : parsed;
  const reportRevisions = opts.reportRevisions !== false;
  let rec = s[k];
  if (!rec) {
    // Beim ersten Abruf eines Feeds zählt ein plausibles (vergangenes) Datum als Empfangszeit
    const seen = opts.initial && t !== null && t <= now ? t : now;
    rec = s[k] = { s: seen, d: t, ...(fp ? { f: fp } : {}) };
    scheduleSave();
  } else if (rec.d === -1) {
    // aus 1.0.0 übernommen: Datum jetzt nachtragen
    rec.d = t;
    scheduleSave();
  }
  const base = datePosition(rec, t, createdAt, now);
  const future = t !== null && t > now + TOLERANCE_MS;
  const moved = t !== null && !future && Date.parse(base) < t - 60_000;
  const shownAt = t === null || moved ? base : createdAt;
  // Stelle ohne Überarbeitungen: nach Datum oder nach Empfangszeit
  const position = opts.sortBy === 'received' ? new Date(rec.s).toISOString() : base;
  if (!fp || future) return { sortAt: position, shownAt };
  if (!rec.f) {
    // Eintrag aus älterer Version ohne Fingerabdruck: ab jetzt vergleichen
    rec.f = fp;
    scheduleSave();
  } else if (isSignificantChange(rec.f, fp)) {
    if (!reportRevisions) {
      // Abgeschaltet: neuen Stand still als Vergleichsbasis übernehmen
      rec.f = fp;
      scheduleSave();
    } else if (now - (rec.u ?? rec.s) >= UPDATE_COOLDOWN_MS) {
      // Deutlich überarbeitet: wieder nach oben – zum vom Feed genannten Zeitpunkt, falls plausibel
      rec.u = t !== null && t > (rec.u ?? rec.s) && t <= now + TOLERANCE_MS ? Math.min(t, now) : now;
      rec.f = fp;
      scheduleSave();
    }
  }
  if (reportRevisions && rec.u && rec.u > Date.parse(position)) {
    const revisedAt = new Date(rec.u).toISOString();
    return { sortAt: revisedAt, shownAt: rec.d !== null && rec.d > 0 && rec.d < rec.u ? new Date(rec.d).toISOString() : shownAt, revisedAt };
  }
  return { sortAt: position, shownAt };
}

/** Wurde dieser Feed schon einmal abgerufen? (für `initial`) */
export function isFeedKnown(feedId: string): boolean {
  return !!load()[hashKey(`feed|${feedId}`)];
}

/** Abruf eines Feeds vermerken (hält die Markierung frisch) */
export function markFeedFetched(feedId: string, now = Date.now()) {
  load()[hashKey(`feed|${feedId}`)] = { s: now, d: null };
  scheduleSave();
}

/** Nur die Stelle im Feed (ohne Erkennung von Überarbeitungen) */
export function effectiveSortAt(key: string, createdAt: string | undefined, now = Date.now()): string {
  return rssPosition(key, createdAt, undefined, now).sortAt;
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

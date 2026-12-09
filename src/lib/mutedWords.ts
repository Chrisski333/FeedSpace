/**
 * Stummgeschaltete Wörter wie in der Bluesky-App anwenden:
 * - Ziel „tag“: nur Hashtags; Ziel „content“: Text und Hashtags
 * - Einzelne Wörter passen nur als ganzes Wort (Groß-/Kleinschreibung egal),
 *   Wortgruppen und Sprachen ohne Leerzeichen als Teilzeichenkette
 * - abgelaufene Einträge zählen nicht; „exclude-following“ verschont Personen, denen man folgt
 */
export interface MutedWordRule {
  value: string;
  targets: string[];
  actorTarget?: string;
  expiresAt?: string;
}

const CJK = /[぀-ヿ㐀-鿿가-힯]/;

const norm = (s: string) => s.toLocaleLowerCase().normalize('NFKC');

export function matchMutedWord(
  rules: readonly MutedWordRule[],
  input: { text: string; tags: string[]; authorFollowed?: boolean; isOwn?: boolean },
  now = Date.now(),
): string | undefined {
  if (input.isOwn || !rules.length) return undefined;
  const text = norm(input.text);
  const tags = input.tags.map((t) => norm(t.replace(/^#/, '')));
  for (const r of rules) {
    if (r.expiresAt && Date.parse(r.expiresAt) <= now) continue;
    if (r.actorTarget === 'exclude-following' && input.authorFollowed) continue;
    const word = norm(r.value.trim().replace(/^#/, ''));
    if (!word) continue;
    // Hashtags (beide Ziele)
    if (tags.includes(word)) return r.value;
    if (!r.targets.includes('content')) continue;
    if (/\s/.test(word) || CJK.test(word)) {
      if (text.includes(word)) return r.value;
      continue;
    }
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^\\p{L}\\p{N}_])#?${escaped}($|[^\\p{L}\\p{N}_])`, 'u').test(text)) return r.value;
  }
  return undefined;
}

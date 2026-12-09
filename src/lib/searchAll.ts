import type { SearchKind } from '../api/client';
import { getClient, hasFeedSearch } from '../api/registry';
import type { Account, SearchResults, UFeedGenerator, UPost, UProfile, UTrend } from '../api/types';

export interface CombinedResults extends SearchResults {
  /** Konto, über das ein Hashtag bzw. Feed geöffnet wird */
  tagAccount: Record<string, string>;
  feedAccount: Record<string, string>;
  errors: { accountId: string; handle: string; error: string }[];
}

/** Abwechselnd aus mehreren Listen nehmen (behält die Reihenfolge je Konto, z. B. „Top“) */
function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

/**
 * Suche über alle Konten gleichzeitig. Der Cursor ist ein JSON-Objekt mit dem
 * Cursor je Konto; Konten ohne weitere Seiten fallen heraus.
 */
export async function searchAll(accounts: Account[], q: string, kind: SearchKind, cursor?: string): Promise<CombinedResults> {
  const cursors: Record<string, string> | null = cursor ? JSON.parse(cursor) : null;
  const active = accounts.filter((a) => (cursors ? a.id in cursors : true) && (kind !== 'feeds' || hasFeedSearch(a)));
  const results = await Promise.all(
    active.map(async (a) => {
      try {
        return { a, r: await getClient(a.id).search(q, kind, cursors?.[a.id] || undefined) };
      } catch (e) {
        return { a, error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
  const ok = results.filter((x): x is { a: Account; r: SearchResults } => 'r' in x);

  // Beiträge: dieselbe Quelle nur einmal; „Neueste“ chronologisch, sonst abwechselnd
  const seen = new Set<string>();
  const uniq = (list: UPost[]) => list.filter((p) => (seen.has(p.canonical) ? false : (seen.add(p.canonical), true)));
  const postLists = ok.map((x) => x.r.posts);
  const posts =
    kind === 'latest' ? uniq(postLists.flat().sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt))) : uniq(interleave(postLists));

  const profiles: UProfile[] = interleave(ok.map((x) => x.r.profiles));

  const tagMap = new Map<string, UTrend>();
  const tagAccount: Record<string, string> = {};
  for (const x of ok)
    for (const t of x.r.tags) {
      const k = t.name.toLowerCase();
      const prev = tagMap.get(k);
      if (!prev) {
        tagMap.set(k, { ...t });
        tagAccount[t.name] = x.a.id;
      } else {
        prev.uses = (prev.uses ?? 0) + (t.uses ?? 0) || undefined;
        prev.accounts = (prev.accounts ?? 0) + (t.accounts ?? 0) || undefined;
      }
    }

  const feeds: UFeedGenerator[] = [];
  const feedAccount: Record<string, string> = {};
  for (const x of ok)
    for (const g of x.r.feeds ?? []) {
      if (feedAccount[g.uri]) continue;
      feedAccount[g.uri] = x.a.id;
      feeds.push(g);
    }

  const next: Record<string, string> = {};
  for (const x of ok) if (x.r.cursor) next[x.a.id] = x.r.cursor;
  return {
    posts,
    profiles,
    tags: [...tagMap.values()],
    feeds,
    tagAccount,
    feedAccount,
    cursor: Object.keys(next).length ? JSON.stringify(next) : undefined,
    errors: results.filter((x): x is { a: Account; error: string } => 'error' in x).map((x) => ({ accountId: x.a.id, handle: x.a.handle, error: x.error })),
  };
}

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, SearchResults, UPost } from '../api/types';

const post = (id: string, extra: Partial<UPost> = {}): UPost =>
  ({
    key: `a|${id}`,
    sourceId: 'a',
    protocol: 'atproto',
    id,
    canonical: id,
    author: { id: 'x', handle: 'x', displayName: 'X' },
    createdAt: '2026-12-01T10:00:00Z',
    sortAt: '2026-12-01T10:00:00Z',
    content: { text: id },
    media: [],
    isReply: false,
    counts: { replies: 0, reposts: 0, likes: 0 },
    viewer: {},
    ...extra,
  }) as UPost;

describe('Doppelte Beiträge ausblenden', () => {
  it('entfernt Beiträge, die schon als Vorgänger oder Thread-Anfang gezeigt werden', async () => {
    const { hideShownAsContext } = await import('../components/Feed');
    const parent = post('p');
    const root = post('r');
    const reply = post('c', { isReply: true, parent, root });
    const repostOfParent = post('p', { repostedBy: { id: 'y', handle: 'y', displayName: 'Y' } });
    const out = hideShownAsContext([reply, parent, root, repostOfParent, post('z')]);
    expect(out.map((p) => p.id + (p.repostedBy ? '+rp' : ''))).toEqual(['c', 'p+rp', 'z']);
  });
});

describe('Lesestand', () => {
  beforeEach(() => localStorage.clear());
  it('merkt sich nur neuere Stände', async () => {
    const { getReadPos, setReadPos } = await import('../lib/readPosition');
    setReadPos('feed', '2026-12-01T10:00:00Z');
    setReadPos('feed', '2026-11-30T10:00:00Z');
    expect(getReadPos('feed')).toBe('2026-12-01T10:00:00Z');
    setReadPos('feed', '2026-12-02T10:00:00Z');
    expect(getReadPos('feed')).toBe('2026-12-02T10:00:00Z');
  });
});

describe('Suche über alle Konten', () => {
  it('führt Ergebnisse zusammen, entfernt Doppelte und meldet Fehler je Konto', async () => {
    vi.resetModules();
    const results: Record<string, SearchResults | Error> = {
      b: { posts: [post('1', { createdAt: '2026-12-01T09:00:00Z' }), post('2', { createdAt: '2026-12-01T12:00:00Z' })], profiles: [], tags: [{ kind: 'tag', name: 'Astro', uses: 3 }], cursor: 'b2' },
      m: { posts: [post('2'), post('3', { createdAt: '2026-12-01T11:00:00Z' })], profiles: [], tags: [{ kind: 'tag', name: 'astro', uses: 2 }] },
      x: new Error('kaputt'),
    };
    vi.doMock('../api/registry', () => ({
      hasFeedSearch: () => true,
      getClient: (id: string) => ({
        search: async () => {
          const r = results[id];
          if (r instanceof Error) throw r;
          return r;
        },
      }),
    }));
    const { searchAll } = await import('../lib/searchAll');
    const acc = (id: string) => ({ id, handle: id }) as Account;
    const r = await searchAll([acc('b'), acc('m'), acc('x')], 'astro', 'latest');
    expect(r.posts.map((p) => p.id)).toEqual(['2', '3', '1']);
    expect(r.tags).toHaveLength(1);
    expect(r.tags[0].uses).toBe(5);
    expect(r.tagAccount.Astro).toBe('b');
    expect(JSON.parse(r.cursor!)).toEqual({ b: 'b2' });
    expect(r.errors).toEqual([{ accountId: 'x', handle: 'x', error: 'kaputt' }]);
    vi.doUnmock('../api/registry');
  });
});

describe('Sortieren per Drag-and-Drop', () => {
  it('sortiert ein Element vor oder hinter ein anderes', async () => {
    const { moveId } = await import('../lib/dragSort');
    expect(moveId(['a', 'b', 'c', 'd'], 'a', 'c', false)).toEqual(['b', 'a', 'c', 'd']);
    expect(moveId(['a', 'b', 'c', 'd'], 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveId(['a', 'b', 'c', 'd'], 'd', 'a', false)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveId(['a', 'b'], 'a', 'a', true)).toEqual(['a', 'b']);
  });
  it('ordnet Tabs nach gespeicherter Reihenfolge, neue hinten', async () => {
    const { sortByOrder } = await import('../state/mixes');
    const tabs = ['all', 'mix1', 'acc:x', 'acc:y'].map((id) => ({ id }));
    expect(sortByOrder(tabs, ['acc:y', 'all']).map((t) => t.id)).toEqual(['acc:y', 'all', 'mix1', 'acc:x']);
  });
});

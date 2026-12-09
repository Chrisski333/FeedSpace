import { describe, expect, it } from 'vitest';
import { MergedFeed } from '../api/merge';
import type { Page, UPost } from '../api/types';

function post(src: string, id: string, minute: number, canonical = `${src}:${id}`): UPost {
  const t = new Date(Date.UTC(2026, 0, 1, 12, minute)).toISOString();
  return {
    key: `${src}|${id}`,
    sourceId: src,
    protocol: 'activitypub',
    id,
    canonical,
    author: { id: 'a', handle: 'a', displayName: 'A' },
    createdAt: t,
    sortAt: t,
    content: { text: id },
    media: [],
    isReply: false,
    counts: { replies: 0, reposts: 0, likes: 0 },
    viewer: {},
  };
}

/** Paginierte Quelle aus einer absteigend sortierten Liste */
function source(key: string, posts: UPost[], pageSize = 2) {
  let calls = 0;
  return {
    key,
    get calls() {
      return calls;
    },
    fetch: async (cursor?: string): Promise<Page<UPost>> => {
      calls++;
      const start = Number(cursor ?? 0);
      const items = posts.slice(start, start + pageSize);
      return { items, cursor: start + pageSize < posts.length ? String(start + pageSize) : undefined };
    },
  };
}

describe('MergedFeed', () => {
  it('führt Quellen über Seitengrenzen chronologisch zusammen', async () => {
    const a = source('a', [post('a', '1', 50), post('a', '2', 40), post('a', '3', 10), post('a', '4', 5)]);
    const b = source('b', [post('b', '1', 45), post('b', '2', 30), post('b', '3', 20), post('b', '4', 1)]);
    const feed = new MergedFeed([a, b]);
    const first = await feed.next(3);
    const rest = await feed.next(10);
    const all = [...first, ...rest].map((p) => p.key);
    expect(all).toEqual(['a|1', 'b|1', 'a|2', 'b|2', 'b|3', 'a|3', 'a|4', 'b|4']);
    expect(feed.exhausted).toBe(true);
  });

  it('entfernt Duplikate über Konten hinweg', async () => {
    const a = source('a', [post('a', '1', 50, 'https://x/1'), post('a', '2', 40, 'https://x/2')]);
    const b = source('b', [post('b', '9', 50, 'https://x/1'), post('b', '8', 30, 'https://x/3')]);
    const feed = new MergedFeed([a, b], { dedupe: true });
    const out = await feed.next(10);
    expect(out.map((p) => p.canonical)).toEqual(['https://x/1', 'https://x/2', 'https://x/3']);
  });

  it('meldet Fehler einzelner Quellen, ohne die anderen zu blockieren', async () => {
    const a = source('a', [post('a', '1', 50)]);
    const broken = { key: 'kaputt', fetch: async (): Promise<Page<UPost>> => Promise.reject(new Error('offline')) };
    const feed = new MergedFeed([a, broken]);
    const out = await feed.next(10);
    expect(out).toHaveLength(1);
    expect(feed.errors).toEqual([{ key: 'kaputt', error: 'offline' }]);
  });

  it('wendet Filter an und lädt bei leeren Seiten weiter', async () => {
    const posts = [post('a', '1', 50), post('a', '2', 40), post('a', '3', 30), post('a', '4', 20)];
    posts[0].isReply = true;
    posts[1].isReply = true;
    const feed = new MergedFeed([source('a', posts)], { filter: (p) => !p.isReply });
    const out = await feed.next(10);
    expect(out.map((p) => p.id)).toEqual(['3', '4']);
  });
});

describe('MergedFeed – Robustheit', () => {
  it('bricht ab, wenn eine Quelle keinen Fortschritt macht', async () => {
    let calls = 0;
    const stuck = {
      key: 'stuck',
      fetch: async (): Promise<Page<UPost>> => {
        calls++;
        return { items: [post('s', String(calls), 50 - calls)], cursor: 'immer-gleich' };
      },
    };
    const feed = new MergedFeed([stuck]);
    await feed.next(25);
    expect(calls).toBeLessThanOrEqual(2);
    expect(feed.exhausted).toBe(true);
  });
});

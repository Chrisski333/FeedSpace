import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MastodonClient } from '../api/mastodon';
import type { Account, RssAccount, RssFeed } from '../api/types';
import { effectiveSortAt, isFutureDated, resetFutureItems } from '../lib/futureItems';
import { feedsOf, migrateRss } from '../state/rss';

const feed = (url: string, extra: Partial<RssFeed> = {}): RssFeed => ({ id: url, url, title: url, addedAt: '', ...extra }) as RssFeed;

describe('RSS-Konten', () => {
  it('macht aus Ordnern eigene RSS-Konten, Feeds ohne Ordner kommen nach „RSS-Feeds“', () => {
    const out = migrateRss({ feeds: [feed('a', { folder: 'Sport' }), feed('b'), feed('c', { folder: 'Sport' }), feed('d', { folder: 'Technik' })] }, 1);
    expect(out.accounts!.map((a) => a.name)).toEqual(['RSS-Feeds', 'Sport', 'Technik']);
    const byName = Object.fromEntries(out.accounts!.map((a) => [a.name, a.id]));
    expect(out.feeds!.map((f) => f.accountId)).toEqual([byName.Sport, byName['RSS-Feeds'], byName.Sport, byName.Technik]);
    expect(out.feeds!.every((f) => !('folder' in f))).toBe(true);
  });

  it('lässt bereits migrierte Daten unverändert', () => {
    const state = { feeds: [feed('a', { accountId: 'x' })], accounts: [] };
    expect(migrateRss(state, 2)).toBe(state);
  });

  it('ordnet Feeds ohne gültiges Konto dem ersten Konto zu', () => {
    const accounts: RssAccount[] = [
      { id: 'n', name: 'Nachrichten', color: '#000', addedAt: '' },
      { id: 's', name: 'Sport', color: '#111', addedAt: '' },
    ];
    const feeds = [feed('a', { accountId: 'n' }), feed('b', { accountId: 's' }), feed('c'), feed('d', { accountId: 'weg' })];
    expect(feedsOf(feeds, accounts, 'n').map((f) => f.url)).toEqual(['a', 'c', 'd']);
    expect(feedsOf(feeds, accounts, 's').map((f) => f.url)).toEqual(['b']);
  });
});

describe('Vordatierte RSS-Einträge', () => {
  beforeEach(() => resetFutureItems());

  it('erkennt Einträge aus der Zukunft (mit kleiner Toleranz)', () => {
    const now = Date.parse('2026-05-01T12:00:00Z');
    expect(isFutureDated('2026-05-01T12:01:00Z', now)).toBe(false);
    expect(isFutureDated('2026-05-02T12:00:00Z', now)).toBe(true);
    expect(isFutureDated('kein Datum', now)).toBe(false);
  });

  it('bleibt bis zum Erreichen des Datums an der Stelle der Entdeckung, danach am echten Datum', () => {
    const found = Date.parse('2026-05-01T12:00:00Z');
    const date = '2026-05-03T08:00:00Z';
    expect(effectiveSortAt('k', date, found)).toBe(new Date(found).toISOString());
    // später erneut geladen: weiterhin der Zeitpunkt der Entdeckung
    expect(effectiveSortAt('k', date, found + 86_400_000)).toBe(new Date(found).toISOString());
    // Datum erreicht: echte Position
    expect(effectiveSortAt('k', date, Date.parse(date) + 1000)).toBe(date);
  });

  it('ändert normale Einträge nicht', () => {
    expect(effectiveSortAt('x', '2020-01-01T00:00:00Z')).toBe('2020-01-01T00:00:00Z');
  });
});

const pf: Account = {
  id: 'p',
  protocol: 'activitypub',
  software: 'pixelfed',
  server: 'pixel.example',
  userId: '7',
  handle: 'me@pixel.example',
  displayName: 'Ich',
  color: '#000',
  addedAt: '',
  activitypub: { instance: 'https://pixel.example', accessToken: 't' },
  limits: { maxChars: 500, maxMedia: 4, apiVersion: 1 },
} as Account;

function mockFetch(routes: Record<string, unknown>) {
  const calls: { method: string; path: string; body?: string }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push({ method: init?.method ?? 'GET', path: u.pathname + u.search, body: typeof init?.body === 'string' ? init.body : undefined });
    const body = routes[u.pathname];
    if (body === undefined) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe('Pixelfed: Stories und Sammlungen', () => {
  it('liest das Story-Karussell', async () => {
    mockFetch({
      '/api/v1.1/stories/carousel': {
        self: { user: { id: '7', username: 'me', is_author: true }, nodes: [] },
        nodes: [
          { id: 'pfs:1', user: { id: '9', username: 'anna', username_acct: 'anna', avatar: 'a.png' }, seen: false, nodes: [{ id: '11', type: 'photo', src: 's.jpg', duration: 6, seen: false, created_at: '2026-05-01T10:00:00Z' }] },
          { id: 'pfs:2', user: { id: '8', username_acct: 'bob@other.example' }, seen: true, nodes: [] },
        ],
      },
    });
    const r = await new MastodonClient(pf).getStories();
    expect(r.self).toBeUndefined();
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ handle: 'anna@pixel.example', seen: false, items: [{ id: '11', type: 'photo', duration: 6 }] });
  });

  it('liest, legt an und füllt Sammlungen', async () => {
    const calls = mockFetch({
      '/api/v1.1/collections/self': [{ id: 3, pid: '7', title: 'Urlaub', visibility: 'draft', thumb: 'https://pixel.example/storage/no-preview.png', url: 'u' }],
      '/api/v1.2/collections': { id: 4, title: 'Neu', visibility: 'public', post_count: 0, account: { id: '7' } },
      '/api/v1.1/collections/add': {},
    });
    const c = new MastodonClient(pf);
    const list = await c.getPixelfedCollections('7');
    expect(list[0]).toMatchObject({ id: '3', ownerId: '7', title: 'Urlaub', visibility: 'draft', thumb: undefined, published: false });
    const created = await c.createPixelfedCollection({ title: 'Neu', visibility: 'public' });
    expect(created).toMatchObject({ id: '4', ownerId: '7', postCount: 0 });
    await c.addToPixelfedCollection('4', '123');
    expect(JSON.parse(calls.at(-1)!.body!)).toEqual({ collection_id: 4, post_id: 123 });
  });

  it('meldet verständlich, wenn der Server das Anlegen nicht kennt', async () => {
    mockFetch({});
    await expect(new MastodonClient(pf).createPixelfedCollection({ title: 'x', visibility: 'public' })).rejects.toThrow(/nur auf seiner Website/);
  });
});

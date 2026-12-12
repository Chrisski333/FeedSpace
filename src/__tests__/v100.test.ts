import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MastodonClient } from '../api/mastodon';
import type { Account, RssAccount, RssFeed } from '../api/types';
import { effectiveSortAt, flushFutureItems, hashKey, isFutureDated, resetFutureItems } from '../lib/futureItems';
import { toIso } from '../api/rss';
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

  it('lässt Einträge, deren Datum der Feed später neu setzt, an ihrer alten Stelle', () => {
    // relativ zu „jetzt“, weil beim Speichern alte Einträge (> 90 Tage) verworfen werden
    const t0 = Date.now() - 7_200_000;
    const orig = new Date(t0 - 600_000).toISOString();
    expect(effectiveSortAt('bump', orig, t0)).toBe(orig);
    // eine Minute später liefert der Feed denselben Eintrag mit „jetzt“ als Datum
    for (let i = 1; i <= 5; i++) {
      const now = t0 + i * 60_000;
      expect(effectiveSortAt('bump', new Date(now).toISOString(), now)).toBe(orig);
    }
    // auch über einen Neustart hinweg (gespeichert)
    flushFutureItems();
    expect(effectiveSortAt('bump', new Date(t0 + 3_600_000).toISOString(), t0 + 3_600_000)).toBe(orig);
  });

  it('setzt Einträge ohne Datum an die Stelle ihrer Entdeckung', () => {
    const t0 = Date.parse('2026-05-01T12:00:00Z');
    expect(effectiveSortAt('nodate', undefined, t0)).toBe(new Date(t0).toISOString());
    expect(effectiveSortAt('nodate', undefined, t0 + 600_000)).toBe(new Date(t0).toISOString());
  });

  it('springt bei immer weiter in die Zukunft verschobenem Datum nicht nach oben', () => {
    const t0 = Date.parse('2026-05-01T12:00:00Z');
    expect(effectiveSortAt('fwd', new Date(t0 + 3_600_000).toISOString(), t0)).toBe(new Date(t0).toISOString());
    expect(effectiveSortAt('fwd', new Date(t0 + 7_200_000).toISOString(), t0 + 3_600_001)).toBe(new Date(t0).toISOString());
  });

  it('übernimmt vordatierte Einträge aus Version 1.0.0', () => {
    const t0 = Date.parse('2026-05-01T12:00:00Z');
    localStorage.setItem('fs.rss-future', JSON.stringify({ 'f|x': t0 }));
    expect(effectiveSortAt('f|x', '2026-05-03T00:00:00.000Z', t0 + 60_000)).toBe(new Date(t0).toISOString());
    expect(localStorage.getItem('fs.rss-future')).toBeNull();
    expect(hashKey('f|x')).toMatch(/^[0-9a-z]+$/);
  });

  it('liest auch deutsche Datumsangaben', () => {
    expect(toIso('Sa, 12 Dez 2026 10:00:00 +0100')).toBe('2026-12-12T09:00:00.000Z');
    expect(toIso('Mi, 04 Mär 2026 08:30:00 MEZ')).toBe('2026-03-04T07:30:00.000Z');
    expect(toIso('So, 03 Mai 2026 08:30:00 MESZ')).toBe('2026-05-03T06:30:00.000Z');
    expect(toIso('Tue, 10 Jun 2025 08:00:00 GMT')).toBe('2025-06-10T08:00:00.000Z');
    expect(toIso('Quatsch')).toBeUndefined();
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

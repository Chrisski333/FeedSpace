import { afterEach, describe, expect, it, vi } from 'vitest';
import { MastodonClient } from '../api/mastodon';
import type { Account } from '../api/types';

const acc = (apiVersion: number): Account => ({
  id: 'm5',
  protocol: 'activitypub',
  software: 'mastodon',
  server: 'm5.example',
  userId: '1',
  handle: 'me@m5.example',
  displayName: 'Ich',
  color: '#000',
  addedAt: '',
  activitypub: { instance: 'https://m5.example', accessToken: 't' },
  limits: { maxChars: 500, maxMedia: 4, apiVersion },
});

/** fetch-Attrappe: merkt sich die URLs und antwortet je Pfad */
function mockFetch(routes: Record<string, unknown>) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    calls.push(u.pathname + u.search);
    const body = routes[u.pathname] ?? {};
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('Mastodon 5.0', () => {
  it('filtert die Startseite auf dem Server (API-Version 12)', async () => {
    const calls = mockFetch({ '/api/v1/timelines/home': [] });
    await new MastodonClient(acc(12)).getFeed('home', undefined, { excludeReplies: true, excludeReposts: true });
    expect(calls[0]).toContain('exclude_replies=true');
    expect(calls[0]).toContain('exclude_reblogs=true');
    const old = mockFetch({ '/api/v1/timelines/home': [] });
    await new MastodonClient(acc(7)).getFeed('home', undefined, { excludeReplies: true });
    expect(old[0]).not.toContain('exclude_replies');
  });

  it('kennt Collections ab API-Version 10 und liest sie ein', async () => {
    expect(new MastodonClient(acc(9)).features.collections).toBe(false);
    const c = new MastodonClient(acc(10));
    expect(c.features.collections).toBe(true);
    mockFetch({
      '/api/v1/collections/7': {
        collection: { id: '7', account_id: '1', uri: 'https://m5.example/ap/1/collections/7', url: 'https://m5.example/collections/7', name: 'Astro', description: '<p>Sterne</p>', local: true, sensitive: false, discoverable: false, tag: { name: 'astro' }, item_count: 1, items: [{ id: 'i1', account_id: '2', state: 'pending', created_at: '' }], created_at: '' },
        accounts: [{ id: '2', username: 'ana', acct: 'ana', display_name: 'Ana', emojis: [], feature_approval: { automatic: ['public'], manual: [], current_user: 'automatic' } }],
      },
    });
    const r = await c.getCollection('7');
    expect(r.collection).toMatchObject({ name: 'Astro', description: 'Sterne', discoverable: false, tag: 'astro', itemCount: 1 });
    expect(r.collection.items[0]).toEqual({ id: 'i1', accountId: '2', state: 'pending' });
    expect(r.accounts[0].featureApproval).toBe('automatic');
  });

  it('bildet Mitteilungen zu Collections und Ersatztexte ab', async () => {
    const calls = mockFetch({
      '/api/v1/notifications': [
        { id: '3', type: 'added_to_collection', created_at: '2026-12-01T10:00:00Z', account: { id: '9', acct: 'bob', username: 'bob', emojis: [] }, collection: { id: '7', account_id: '9', name: 'Gute Leute', items: [] } },
        { id: '2', type: 'brand_new_type', created_at: '2026-12-01T09:00:00Z', account: { id: '9', acct: 'bob', username: 'bob', emojis: [] }, fallback: { title: 'Etwas Neues', summary: 'Bitte im Web ansehen' } },
      ],
      '/api/v1/markers': {},
    });
    const page = await new MastodonClient(acc(12)).getNotifications();
    expect(calls[0]).toContain('supported_types');
    expect(page.items[0]).toMatchObject({ type: 'collection', collectionEvent: 'added', collection: { name: 'Gute Leute' } });
    expect(page.items[1]).toMatchObject({ type: 'other', fallback: { title: 'Etwas Neues', summary: 'Bitte im Web ansehen' } });
  });

  it('liest neue Profilangaben (Bildbeschreibung, ungültiges Handle)', () => {
    const p = new MastodonClient(acc(12)).profile({ id: '5', username: 'x', acct: 'x@y', emojis: [], avatar_description: 'Ein Fuchs', invalid_handle: true, feature_approval: { current_user: 'missing' } });
    expect(p).toMatchObject({ avatarAlt: 'Ein Fuchs', invalidHandle: true, featureApproval: 'denied' });
  });

  it('meldet Anmeldefehler mit HTTP 422 als abgelaufenen Zugang', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'This method requires an authenticated user' }), { status: 422 }));
    await expect(new MastodonClient(acc(12)).getFeed('home')).rejects.toThrow(/erneut anmelden/);
  });
});

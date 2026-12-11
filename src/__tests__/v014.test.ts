import { afterEach, describe, expect, it, vi } from 'vitest';
import { MastodonClient } from '../api/mastodon';
import { allowToRules, rulesToAllow, verificationOf } from '../api/atproto';
import type { Account, UPost } from '../api/types';
import { authorDomain, domainMatches, isPostFromMutedDomain, normalizeDomain } from '../lib/domains';
import { hasDomainBlocks, hasNotificationRequests, hasScheduledPosts } from '../lib/mastoFeatures';

const acc: Account = {
  id: 'm',
  protocol: 'activitypub',
  software: 'mastodon',
  server: 'm.example',
  userId: '1',
  handle: 'me@m.example',
  displayName: 'Ich',
  color: '#000',
  addedAt: '',
  activitypub: { instance: 'https://m.example', accessToken: 't' },
  limits: { maxChars: 500, maxMedia: 4, apiVersion: 12 },
};

function mockFetch(routes: Record<string, unknown>) {
  const calls: { method: string; path: string; body?: string }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push({ method: init?.method ?? 'GET', path: u.pathname + u.search, body: typeof init?.body === 'string' ? init.body : undefined });
    const body = routes[u.pathname] ?? {};
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe('Bluesky: Verifizierung und Interaktions-Einstellungen', () => {
  it('erkennt verifizierte Konten und Verifizierungsstellen', () => {
    expect(verificationOf({ verification: { verifiedStatus: 'valid', trustedVerifierStatus: 'none' } })).toBe('verified');
    expect(verificationOf({ verification: { verifiedStatus: 'none', trustedVerifierStatus: 'valid' } })).toBe('verifier');
    expect(verificationOf({ verification: { verifiedStatus: 'invalid' } })).toBeUndefined();
    expect(verificationOf({})).toBeUndefined();
  });

  it('übersetzt Antwort-Regeln in Threadgate-Regeln und zurück', () => {
    const rules = allowToRules(['mention', 'followers', 'list:at://did:plc:x/app.bsky.graph.list/1']);
    expect(rules).toEqual([
      { $type: 'app.bsky.feed.threadgate#mentionRule' },
      { $type: 'app.bsky.feed.threadgate#followerRule' },
      { $type: 'app.bsky.feed.threadgate#listRule', list: 'at://did:plc:x/app.bsky.graph.list/1' },
    ]);
    expect(rulesToAllow(rules)).toEqual(['mention', 'followers', 'list:at://did:plc:x/app.bsky.graph.list/1']);
    // kein allow = alle dürfen antworten, leeres allow = niemand
    expect(rulesToAllow(undefined)).toBeNull();
    expect(rulesToAllow([])).toEqual([]);
  });
});

describe('Server stummschalten', () => {
  it('normalisiert Eingaben zu Domains', () => {
    expect(normalizeDomain('https://Mastodon.Social/about')).toBe('mastodon.social');
    expect(normalizeDomain('@alice@bad.example')).toBe('bad.example');
    expect(normalizeDomain(' bad.example. ')).toBe('bad.example');
  });

  it('erkennt den Server eines Kontos und Subdomains', () => {
    expect(authorDomain({ handle: 'alice@bad.example' })).toBe('bad.example');
    expect(authorDomain({ handle: 'bob', url: 'https://local.example/@bob' })).toBe('local.example');
    expect(domainMatches('social.bad.example', ['bad.example'])).toBe(true);
    expect(domainMatches('notbad.example', ['bad.example'])).toBe(false);
  });

  it('blendet nur Fediverse-Beiträge des Servers aus', () => {
    const post = (handle: string, protocol: UPost['protocol'] = 'activitypub', repostedBy?: string) =>
      ({ protocol, author: { handle }, repostedBy: repostedBy ? { handle: repostedBy } : undefined }) as unknown as UPost;
    expect(isPostFromMutedDomain(post('a@bad.example'), ['bad.example'])).toBe(true);
    expect(isPostFromMutedDomain(post('a@good.example', 'activitypub', 'b@bad.example'), ['bad.example'])).toBe(true);
    expect(isPostFromMutedDomain(post('a@good.example'), ['bad.example'])).toBe(false);
    expect(isPostFromMutedDomain(post('bad.example', 'atproto'), ['bad.example'])).toBe(false);
  });
});

describe('Mastodon: geplante Beiträge, Mitteilungsanfragen, Server blockieren', () => {
  it('liest geplante Beiträge sortiert und ändert oder zieht sie zurück', async () => {
    const calls = mockFetch({
      '/api/v1/scheduled_statuses': [
        { id: 2, scheduled_at: '2027-01-02T10:00:00.000Z', params: { text: 'später', visibility: 'unlisted' }, media_attachments: [] },
        { id: 1, scheduled_at: '2027-01-01T10:00:00.000Z', params: { text: 'früher', spoiler_text: 'CW', poll: { options: ['a', 'b'] } }, media_attachments: [{}] },
      ],
    });
    const c = new MastodonClient(acc);
    const list = await c.getScheduledPosts();
    expect(list.map((p) => p.text)).toEqual(['früher', 'später']);
    expect(list[0]).toMatchObject({ id: '1', spoiler: 'CW', mediaCount: 1, pollOptions: ['a', 'b'] });
    await c.reschedulePost('1', '2027-01-03T10:00:00.000Z');
    await c.cancelScheduledPost('2');
    expect(calls[1]).toMatchObject({ method: 'PUT', path: '/api/v1/scheduled_statuses/1' });
    expect(calls[1].body).toContain('2027-01-03T10:00:00.000Z');
    expect(calls[2]).toMatchObject({ method: 'DELETE', path: '/api/v1/scheduled_statuses/2' });
  });

  it('nimmt Mitteilungsanfragen an oder verwirft sie und liest die Richtlinie', async () => {
    const calls = mockFetch({
      '/api/v1/notifications/requests': [{ id: 9, notifications_count: '3', updated_at: '', account: { id: '5', username: 'x', acct: 'x@far.example', display_name: 'X', emojis: [] } }],
      '/api/v2/notifications/policy': { for_not_following: 'accept', for_not_followers: 'filter', for_new_accounts: 'drop', for_private_mentions: 'filter', for_limited_accounts: 'filter', summary: { pending_requests_count: 4 } },
    });
    const c = new MastodonClient(acc);
    const reqs = await c.getNotificationRequests();
    expect(reqs[0]).toMatchObject({ id: '9', count: 3 });
    expect(reqs[0].account.handle).toBe('x@far.example');
    await c.answerNotificationRequest('9', true);
    await c.answerNotificationRequest('9', false);
    expect(calls.slice(1).map((x) => x.path)).toEqual(['/api/v1/notifications/requests/9/accept', '/api/v1/notifications/requests/9/dismiss']);
    const p = await c.getNotificationPolicy();
    expect(p).toMatchObject({ notFollowing: 'accept', notFollowers: 'filter', newAccounts: 'drop', pendingRequests: 4 });
    await c.setNotificationPolicy({ newAccounts: 'filter' });
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', path: '/api/v2/notifications/policy' });
    expect(JSON.parse(calls.at(-1)!.body!)).toEqual({ for_new_accounts: 'filter' });
  });

  it('blockiert und entsperrt ganze Server', async () => {
    const calls = mockFetch({ '/api/v1/domain_blocks': ['b.example', 'a.example'] });
    const c = new MastodonClient(acc);
    expect(await c.getBlockedDomains()).toEqual(['a.example', 'b.example']);
    await c.blockDomain('https://Bad.Example/', true);
    await c.blockDomain('bad.example', false);
    expect(calls[1]).toMatchObject({ method: 'POST', path: '/api/v1/domain_blocks' });
    expect(JSON.parse(calls[1].body!)).toEqual({ domain: 'bad.example' });
    expect(calls[2]).toMatchObject({ method: 'DELETE', path: '/api/v1/domain_blocks?domain=bad.example' });
  });

  it('bietet die Funktionen nur passender Server-Software an', () => {
    expect(hasNotificationRequests({ protocol: 'activitypub', software: 'mastodon' })).toBe(true);
    expect(hasNotificationRequests({ protocol: 'activitypub', software: 'pixelfed' })).toBe(false);
    expect(hasScheduledPosts({ protocol: 'activitypub', software: 'akkoma' })).toBe(true);
    expect(hasDomainBlocks({ protocol: 'activitypub', software: 'pixelfed' })).toBe(true);
    expect(hasDomainBlocks({ protocol: 'atproto', software: 'bluesky' })).toBe(false);
  });
});

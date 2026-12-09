import { describe, expect, it } from 'vitest';
import { MastodonClient, normalizeInstance } from '../api/mastodon';
import { AtprotoClient } from '../api/atproto';
import type { Account } from '../api/types';

const mastoAccount: Account = {
  id: 'm1',
  protocol: 'activitypub',
  software: 'mastodon',
  server: 'example.social',
  userId: '1',
  handle: 'me@example.social',
  displayName: 'Ich',
  color: '#000',
  addedAt: '',
  activitypub: { instance: 'https://example.social', accessToken: 't' },
  limits: { maxChars: 500, maxMedia: 4, supportsQuotes: true },
};

const bskyAccount: Account = {
  id: 'b1',
  protocol: 'atproto',
  software: 'bluesky',
  server: 'bsky.social',
  userId: 'did:plc:me',
  handle: 'me.bsky.social',
  displayName: 'Ich',
  color: '#000',
  addedAt: '',
  atproto: { service: 'https://bsky.social', session: { did: 'did:plc:me', handle: 'me.bsky.social', accessJwt: 'a', refreshJwt: 'r', active: true } },
};

const acct = (id: string, acct: string) => ({ id, acct, username: acct.split('@')[0], display_name: `Name ${id}`, avatar: 'https://x/a.png', url: `https://x/@${acct}`, emojis: [] });

describe('Mastodon-Adapter', () => {
  const c = new MastodonClient(mastoAccount);

  it('wandelt Boosts mit Inhaltswarnung, Medien und Umfrage um', () => {
    const p = c.status({
      id: '100',
      created_at: '2026-11-24T10:00:00Z',
      account: acct('2', 'booster@other.social'),
      reblog: {
        id: '50',
        uri: 'https://other.social/users/a/statuses/50',
        url: 'https://other.social/@a/50',
        created_at: '2026-11-24T09:00:00Z',
        account: acct('3', 'a@other.social'),
        content: '<p>Hallo <a href="https://x/tags/fedi" class="mention hashtag">#<span>fedi</span></a> :blob:</p>',
        spoiler_text: 'Spoiler',
        sensitive: true,
        visibility: 'public',
        emojis: [{ shortcode: 'blob', url: 'https://x/blob.png' }],
        media_attachments: [{ id: '7', type: 'image', url: 'https://x/i.jpg', preview_url: 'https://x/p.jpg', description: 'Alt', meta: { original: { width: 10, height: 5 } } }],
        poll: { id: '9', expired: false, multiple: false, votes_count: 3, options: [{ title: 'Ja', votes_count: 2 }, { title: 'Nein', votes_count: 1 }], voted: false, own_votes: [] },
        favourites_count: 4,
        reblogs_count: 2,
        replies_count: 1,
        favourited: true,
        tags: [{ name: 'fedi', url: 'https://x/tags/fedi' }],
        mentions: [],
      },
    })!;
    expect(p.id).toBe('50');
    expect(p.sortAt).toBe('2026-11-24T10:00:00Z');
    expect(p.repostedBy?.handle).toBe('booster@other.social');
    expect(p.contentWarning).toBe('Spoiler');
    expect(p.content.html).toContain('class="emoji"');
    expect(p.content.text).toContain('Hallo #fedi');
    expect(p.media[0]).toMatchObject({ id: '7', type: 'image', alt: 'Alt', width: 10 });
    expect(p.poll?.options[0]).toEqual({ title: 'Ja', votes: 2 });
    expect(p.viewer.liked).toBe(true);
    expect(p.canonical).toBe('https://other.social/users/a/statuses/50');
  });

  it('blendet gefilterte Beiträge aus bzw. warnt', () => {
    const base = { id: '1', created_at: '2026-01-01T00:00:00Z', account: acct('1', 'me'), content: '', media_attachments: [] };
    expect(c.status({ ...base, filtered: [{ filter: { title: 'X', filter_action: 'hide' } }] })).toBeNull();
    expect(c.status({ ...base, filtered: [{ filter: { title: 'Politik', filter_action: 'warn' } }] })?.contentWarning).toBe('Gefiltert: Politik');
  });

  it('erkennt Zitate (Mastodon 4.4+)', () => {
    const p = c.status({
      id: '1',
      created_at: '2026-01-01T00:00:00Z',
      account: acct('1', 'me'),
      content: '<p>Zitat</p>',
      media_attachments: [],
      quote: { state: 'accepted', quoted_status: { id: '2', created_at: '2026-01-01T00:00:00Z', account: acct('5', 'q@x.org'), content: '<p>Original</p>', media_attachments: [] } },
    })!;
    expect(p.quote && 'id' in p.quote ? p.quote.id : null).toBe('2');
    expect(p.isOwn).toBe(true);
  });

  it('normalisiert Instanz-Eingaben', () => {
    expect(normalizeInstance('@alice@chaos.social')).toBe('https://chaos.social');
    expect(normalizeInstance('mastodon.social/')).toBe('https://mastodon.social');
  });
});

describe('Bluesky-Adapter', () => {
  const c = new AtprotoClient(bskyAccount);

  it('wandelt Beiträge mit Facetten, Bildern, Zitat und Labels um', () => {
    const text = 'Hallo @bob.test #tag';
    const enc = new TextEncoder();
    const at = (s: string) => enc.encode(text.slice(0, text.indexOf(s))).length;
    const p = c.post(
      {
        uri: 'at://did:plc:alice/app.bsky.feed.post/abc',
        cid: 'cid1',
        author: { did: 'did:plc:alice', handle: 'alice.test', displayName: 'Alice' },
        indexedAt: '2026-11-24T10:00:00Z',
        record: {
          text,
          createdAt: '2026-11-24T09:59:00Z',
          langs: ['de'],
          facets: [
            { index: { byteStart: at('@bob'), byteEnd: at('@bob') + 9 }, features: [{ $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:bob' }] },
            { index: { byteStart: at('#tag'), byteEnd: at('#tag') + 4 }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: 'tag' }] },
          ],
        },
        embed: {
          $type: 'app.bsky.embed.recordWithMedia#view',
          media: { $type: 'app.bsky.embed.images#view', images: [{ thumb: 't.jpg', fullsize: 'f.jpg', alt: 'Bild', aspectRatio: { width: 4, height: 3 } }] },
          record: {
            record: {
              $type: 'app.bsky.embed.record#viewRecord',
              uri: 'at://did:plc:carol/app.bsky.feed.post/q',
              cid: 'cidq',
              author: { did: 'did:plc:carol', handle: 'carol.test' },
              value: { text: 'Zitiert', createdAt: '2026-11-23T00:00:00Z' },
              indexedAt: '2026-11-23T00:00:00Z',
            },
          },
        },
        labels: [{ val: 'nudity' }],
        likeCount: 3,
        viewer: { like: 'at://did:plc:me/app.bsky.feed.like/x' },
      },
      { reason: { $type: 'app.bsky.feed.defs#reasonRepost', by: { did: 'did:plc:me', handle: 'me.bsky.social' }, indexedAt: '2026-11-24T11:00:00Z' } },
    );
    expect(p.url).toBe('https://bsky.app/profile/alice.test/post/abc');
    expect(p.sortAt).toBe('2026-11-24T11:00:00Z');
    expect(p.content.segments?.map((s) => s.kind)).toEqual(['text', 'mention', 'text', 'tag']);
    expect(p.media[0]).toMatchObject({ type: 'image', url: 'f.jpg', alt: 'Bild' });
    expect(p.quote && 'id' in p.quote ? p.quote.author.handle : null).toBe('carol.test');
    expect(p.sensitive).toBe(true);
    expect(p.contentWarning).toBe('Nacktheit');
    expect(p.viewer.liked).toBe(true);
    expect(p.repostedBy?.handle).toBe('me.bsky.social');
  });

  it('erkennt HLS-Videos', () => {
    const p = c.post({
      uri: 'at://did:plc:a/app.bsky.feed.post/v',
      cid: 'c',
      author: { did: 'did:plc:a', handle: 'a.test' },
      record: { text: '', createdAt: '2026-01-01T00:00:00Z' },
      embed: { $type: 'app.bsky.embed.video#view', playlist: 'https://video.bsky.app/x/playlist.m3u8', thumbnail: 'th.jpg', aspectRatio: { width: 9, height: 16 } },
    });
    expect(p.media[0]).toMatchObject({ type: 'video', hls: true, previewUrl: 'th.jpg', height: 16 });
  });
});

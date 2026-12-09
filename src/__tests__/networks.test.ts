import { describe, expect, it } from 'vitest';
import { MisskeyClient } from '../api/misskey';
import { LemmyClient } from '../api/lemmy';
import { PeerTubeClient } from '../api/peertube';
import { apiFamily, feedTerms, hasFeedSearch } from '../api/registry';
import type { Account } from '../api/types';

const fedi = (software: Account['software'], instance: string): Account => ({
  id: `${software}1`,
  protocol: 'activitypub',
  software,
  server: new URL(instance).host,
  userId: '42',
  handle: `me@${new URL(instance).host}`,
  displayName: 'Ich',
  color: '#000',
  addedAt: '',
  activitypub: { instance, accessToken: 't' },
});

const mkUser = (id: string, username: string, host: string | null = null) => ({ id, username, host, name: `Name ${id}`, avatarUrl: 'https://mk/a.png', emojis: {} });

describe('Misskey-Adapter', () => {
  const c = new MisskeyClient(fedi('misskey', 'https://misskey.example'));

  it('erkennt reine Renotes als geteilt und summiert Reaktionen', () => {
    const p = c.note({
      id: 'r1',
      createdAt: '2026-11-24T10:00:00Z',
      user: mkUser('u2', 'booster'),
      text: null,
      renote: {
        id: 'n1',
        createdAt: '2026-11-24T09:00:00Z',
        user: mkUser('u3', 'alice', 'other.example'),
        userId: 'u3',
        text: '**Hallo** @bob@x.example #fedi $[shake wackel]',
        visibility: 'home',
        reactions: { '❤️': 3, ':blob:': 2 },
        myReaction: '❤️',
        renoteCount: 1,
        repliesCount: 4,
        files: [{ id: 'f1', type: 'image/png', url: 'https://mk/f.png', thumbnailUrl: 'https://mk/t.png', isSensitive: true, properties: { width: 4, height: 3 } }],
      },
    })!;
    expect(p.id).toBe('n1');
    expect(p.repostedBy?.handle).toBe('booster@misskey.example');
    expect(p.author.handle).toBe('alice@other.example');
    expect(p.counts).toMatchObject({ likes: 5, replies: 4, reposts: 1 });
    expect(p.viewer.liked).toBe(true);
    expect(p.visibility).toBe('unlisted');
    expect(p.sensitive).toBe(true);
    expect(p.media[0].type).toBe('image');
    expect(p.content.html).toContain('<b>Hallo</b>');
    expect(p.content.html).not.toContain('$[');
    expect(p.content.tags?.map((t) => t.name)).toContain('fedi');
  });

  it('behandelt Renotes mit Text als Zitat', () => {
    const p = c.note({
      id: 'q1',
      createdAt: '2026-11-24T10:00:00Z',
      user: mkUser('42', 'me'),
      userId: '42',
      text: 'Schau mal',
      renote: { id: 'n1', createdAt: '2026-11-24T09:00:00Z', user: mkUser('u3', 'alice'), text: 'Original' },
    })!;
    expect(p.repostedBy).toBeUndefined();
    expect(p.quote && 'id' in p.quote ? p.quote.id : undefined).toBe('n1');
    expect(p.isOwn).toBe(true);
  });
});

describe('Lemmy-Adapter', () => {
  const c = new LemmyClient(fedi('lemmy', 'https://lemmy.example'));
  const creator = { id: 7, name: 'bob', actor_id: 'https://lemmy.example/u/bob', display_name: 'Bob' };
  const community = { id: 3, name: 'fotos', title: 'Fotografie', actor_id: 'https://lemmy.example/c/fotos' };

  it('wandelt Beiträge mit Titel, Bild-Link und Stimmen um', () => {
    const p = c.postView({
      post: { id: 11, name: 'Sonnenuntergang', body: 'Am **Meer**', url: 'https://img.example/sun.jpg', ap_id: 'https://lemmy.example/post/11', published: '2026-11-24T10:00:00Z' },
      creator,
      community,
      counts: { comments: 2, upvotes: 10, downvotes: 1 },
      my_vote: -1,
      saved: true,
    });
    expect(p.id).toBe('p:11');
    expect(p.title).toBe('Sonnenuntergang');
    expect(p.media[0]).toMatchObject({ type: 'image', url: 'https://img.example/sun.jpg' });
    expect(p.community).toMatchObject({ id: '3', title: 'Fotografie', name: 'fotos@lemmy.example' });
    expect(p.counts).toMatchObject({ likes: 10, dislikes: 1, replies: 2 });
    expect(p.viewer).toMatchObject({ liked: false, disliked: true, bookmarked: true });
    expect(p.content.html).toContain('<strong>Meer</strong>');
    expect(p.disabledActions).toContain('repost');
  });

  it('leitet Eltern von Kommentaren aus dem Pfad ab', () => {
    const top = c.commentView({ comment: { id: 5, post_id: 11, path: '0.5', content: 'a', ap_id: 'x5', published: '2026-11-24T10:00:00Z' }, creator, counts: {} });
    const child = c.commentView({ comment: { id: 6, post_id: 11, path: '0.5.6', content: 'b', ap_id: 'x6', published: '2026-11-24T10:01:00Z' }, creator, counts: {} });
    expect(top.replyTo?.id).toBe('p:11');
    expect(child.replyTo?.id).toBe('c:5');
    expect(child.replyRoot?.id).toBe('p:11');
  });

  it('hat Forums-Eigenschaften', () => {
    expect(c.features).toMatchObject({ votes: true, reposts: false, titleRequired: true, communityRequired: true, followUsers: false });
  });
});

describe('PeerTube-Adapter', () => {
  const c = new PeerTubeClient(fedi('peertube', 'https://tube.example'));
  const video = {
    id: 1,
    uuid: 'abc-uuid',
    shortUUID: 'abc',
    name: 'Mein Video',
    description: 'Beschreibung',
    duration: 125,
    views: 1500,
    likes: 20,
    dislikes: 2,
    comments: 3,
    publishedAt: '2026-11-24T10:00:00Z',
    previewPath: '/lazy-static/previews/abc.jpg',
    channel: { name: 'kanal', host: 'tube.example', displayName: 'Kanal' },
    account: { name: 'me', host: 'tube.example' },
    streamingPlaylists: [{ playlistUrl: 'https://tube.example/static/hls/abc/master.m3u8', files: [] }],
  };

  it('zeigt Videos in Listen als Karte und in der Detailansicht als HLS-Medium', () => {
    const list = c.video(video);
    expect(list.media).toHaveLength(0);
    expect(list.card?.image).toBe('https://tube.example/lazy-static/previews/abc.jpg');
    expect(list.card?.embedUrl).toContain('/videos/embed/abc-uuid');
    expect(list.counts).toMatchObject({ likes: 20, dislikes: 2, views: 1500 });
    expect(list.card?.providerName).toContain('2:05');
    expect(list.isOwn).toBe(true);

    const detail = c.video(video, true);
    expect(detail.media[0]).toMatchObject({ type: 'video', hls: true, url: 'https://tube.example/static/hls/abc/master.m3u8' });
  });

  it('verknüpft Kommentare mit Video und Elternkommentar', () => {
    const k = c.comment({ id: 9, text: '<p>Super</p>', inReplyToCommentId: 8, createdAt: '2026-11-24T11:00:00Z', account: { name: 'x', host: 'other.example' } }, 'abc-uuid');
    expect(k.id).toBe('c:abc-uuid:9');
    expect(k.replyTo?.id).toBe('c:abc-uuid:8');
    expect(k.replyRoot?.id).toBe('v:abc-uuid');
    expect(k.disabledActions).toContain('like');
  });
});

describe('Registry', () => {
  it('ordnet Software den API-Familien zu', () => {
    expect(apiFamily({ protocol: 'atproto', software: 'spark' })).toBe('spark');
    expect(apiFamily({ protocol: 'atproto', software: 'skylight' })).toBe('bsky');
    expect(apiFamily({ protocol: 'activitypub', software: 'piefed' })).toBe('lemmy');
    expect(apiFamily({ protocol: 'activitypub', software: 'misskey' })).toBe('misskey');
    expect(apiFamily({ protocol: 'activitypub', software: 'peertube' })).toBe('peertube');
    expect(apiFamily({ protocol: 'activitypub', software: 'akkoma' })).toBe('mastodon');
  });

  it('benennt Feeds je Netzwerk', () => {
    expect(feedTerms({ protocol: 'activitypub', software: 'lemmy' }).plural).toBe('Communities');
    expect(feedTerms({ protocol: 'atproto', software: 'spark' }).canSave).toBe(true);
    expect(hasFeedSearch(fedi('mastodon', 'https://m.example'))).toBe(false);
    expect(hasFeedSearch(fedi('piefed', 'https://p.example'))).toBe(true);
  });
});

describe('Stummgeschaltete Wörter', () => {
  it('passt ganze Wörter, Wortgruppen und Hashtags', async () => {
    const { matchMutedWord } = await import('../lib/mutedWords');
    const rules = [
      { value: 'Spoiler', targets: ['content', 'tag'] },
      { value: 'Fußball WM', targets: ['content'] },
      { value: 'politik', targets: ['tag'] },
      { value: 'alt', targets: ['content'], expiresAt: '2000-01-01T00:00:00Z' },
      { value: 'krypto', targets: ['content'], actorTarget: 'exclude-following' },
    ];
    expect(matchMutedWord(rules, { text: 'Achtung, SPOILER!', tags: [] })).toBe('Spoiler');
    expect(matchMutedWord(rules, { text: 'Spoilerwarnung', tags: [] })).toBeUndefined();
    expect(matchMutedWord(rules, { text: 'Heute ist Fußball WM-Finale', tags: [] })).toBe('Fußball WM');
    expect(matchMutedWord(rules, { text: 'Etwas Politik', tags: [] })).toBeUndefined();
    expect(matchMutedWord(rules, { text: 'Text', tags: ['Politik'] })).toBe('politik');
    expect(matchMutedWord(rules, { text: 'ein alt Wort', tags: [] })).toBeUndefined();
    expect(matchMutedWord(rules, { text: 'krypto news', tags: [], authorFollowed: true })).toBeUndefined();
    expect(matchMutedWord(rules, { text: 'krypto news', tags: [] })).toBe('krypto');
    expect(matchMutedWord(rules, { text: 'Spoiler', tags: [], isOwn: true })).toBeUndefined();
  });
});

describe('Skylight-Adapter', () => {
  it('erkennt Videos wie Skylight: keine GIFs, Livestreams zählen mit', async () => {
    const { SkylightClient, isSkylightVideo, SKYLIGHT_FOR_YOU } = await import('../api/skylight');
    const c = new SkylightClient({
      id: 's1',
      protocol: 'atproto',
      software: 'skylight',
      server: 'bsky.social',
      userId: 'did:plc:me',
      handle: 'me.bsky.social',
      displayName: 'Ich',
      color: '#000',
      addedAt: '',
      atproto: { service: 'https://bsky.social', session: { did: 'did:plc:me', handle: 'me.bsky.social', accessJwt: 'a', refreshJwt: 'r', active: true } },
    });
    const author = { did: 'did:plc:x', handle: 'x.bsky.social' };
    const base = { cid: 'bafy', author, indexedAt: '2026-11-25T10:00:00Z', record: { text: 'Hi', createdAt: '2026-11-25T10:00:00Z' } };
    const video = c.post({ ...base, uri: 'at://did:plc:x/app.bsky.feed.post/1', embed: { $type: 'app.bsky.embed.video#view', playlist: 'https://video.bsky.app/p.m3u8', thumbnail: 'https://t' } });
    const gif = c.post({ ...base, uri: 'at://did:plc:x/app.bsky.feed.post/2', embed: { $type: 'app.bsky.embed.video#view', playlist: 'https://video.bsky.app/g.m3u8', presentation: 'gif' } });
    const live = c.post({ ...base, uri: 'at://did:plc:x/app.bsky.feed.post/3', record: { ...base.record, 'place.stream.livestream': { url: 'https://stream.place/x' } } });
    expect(isSkylightVideo(video)).toBe(true);
    expect(isSkylightVideo(gif)).toBe(false);
    expect(isSkylightVideo(live)).toBe(true);
    expect(live.live).toBe(true);
    const feeds = await c.listFeeds();
    expect(feeds[0]).toMatchObject({ id: 'foryou', uri: SKYLIGHT_FOR_YOU });
    expect(feeds.map((f) => f.id)).toEqual(expect.arrayContaining(['videos', 'stories', 'discover', 'live', 'videos:likes']));
    expect(c.isOwnFeed('at://did:plc:me/app.bsky.feed.generator/abc')).toBe(true);
    expect(c.isOwnFeed('at://did:plc:x/app.bsky.feed.generator/abc')).toBe(false);
  });
});

describe('Lemmy-Moderation', () => {
  it('liest den Moderationszustand und erkennt moderierte Communities', () => {
    const c = new LemmyClient(fedi('lemmy', 'https://lemmy.example'));
    const p = c.postView({
      post: { id: 1, name: 'T', body: '', ap_id: 'https://lemmy.example/post/1', published: '2026-11-24T10:00:00Z', removed: true, locked: true, featured_community: true },
      creator: { id: 7, name: 'bob', actor_id: 'https://lemmy.example/u/bob' },
      community: { id: 3, name: 'c', title: 'C', actor_id: 'https://lemmy.example/c/c' },
      counts: {},
    });
    expect(p.moderation).toEqual({ removed: true, locked: true, featured: true });
    // Ohne geladene Rechte: keine Moderation anbieten
    expect(c.canModerate(p)).toBe(false);
  });
});

describe('Thread-Nummerierung', () => {
  it('nummeriert eigene Fortsetzungen vom Thread-Anfang an', async () => {
    const { threadNumbering } = await import('../pages/Post');
    const mk = (key: string, author: string, isReply = true) =>
      ({ key, id: key, author: { id: author, handle: author, displayName: author }, isReply, content: { text: '' }, media: [], counts: { replies: 0, reposts: 0, likes: 0 }, viewer: {} }) as never;
    const t = {
      ancestors: [mk('1', 'ana', false)],
      focus: mk('2', 'ana'),
      replies: [
        { post: mk('x', 'ben'), replies: [] },
        { post: mk('3', 'ana'), replies: [{ post: mk('4', 'ana'), replies: [] }] },
      ],
    };
    const n = threadNumbering(t as never)!;
    expect([...n.entries()].map(([k, v]) => `${k}:${v.index}/${v.total}`)).toEqual(['1:1/4', '2:2/4', '3:3/4', '4:4/4']);
    // Fremde Beiträge in der Kette → keine Nummerierung ab dort
    expect(threadNumbering({ ancestors: [mk('1', 'ana', false)], focus: mk('2', 'ben'), replies: [] } as never)).toBeNull();
  });
});

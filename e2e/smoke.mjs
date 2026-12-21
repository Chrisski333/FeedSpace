#!/usr/bin/env node
/**
 * Rauchtest der Desktop-App: startet FeedSpace (Electron) mit einem frischen
 * Profil, beantwortet alle Netzwerkanfragen mit Testdaten (Bluesky, Mastodon,
 * RSS) und erstellt Screenshots der wichtigsten Ansichten.
 *
 *   npm run build && npm run e2e [-- ausgabeordner]
 *   (unter Linux ohne Bildschirm: xvfb-run -a npm run e2e)
 */
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { _electron } = await import('playwright-core');
const electronPath = require('electron');

const OUT = process.argv[2] ?? 'test-results/smoke';
mkdirSync(OUT, { recursive: true });

const now = Date.now();
const ago = (min) => new Date(now - min * 60_000).toISOString();

// ---------------------------------------------------------------------------
// Testdaten
// ---------------------------------------------------------------------------

const img = (seed, w = 800, h = 500) => `https://img.test/${seed}-${w}x${h}.svg`;

const bskyAuthor = (n, name) => ({ did: `did:plc:${n}`, handle: `${n}.bsky.social`, displayName: name, avatar: img(`av-${n}`, 100, 100) });
const CID = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm';
const bskyPost = (n, author, min, text, extra = {}) => ({
  uri: `at://${author.did}/app.bsky.feed.post/${n}`,
  cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm',
  author,
  record: { $type: 'app.bsky.feed.post', text, createdAt: ago(min), langs: ['de'] },
  indexedAt: ago(min),
  replyCount: 3,
  repostCount: 12,
  likeCount: 48,
  quoteCount: 2,
  viewer: {},
  labels: [],
  ...extra,
});

const ana = { ...bskyAuthor('ana', 'Ana Sternfeld'), verification: { verifications: [], verifiedStatus: 'valid', trustedVerifierStatus: 'none' } };
const ben = bskyAuthor('ben', 'Ben Orbit');
const timeline = {
  feed: [
    {
      post: bskyPost('p1', ana, 4, 'Gestern Abend die Milchstraße über den Alpen fotografiert 🌌 Was für ein Himmel!', {
        embed: {
          $type: 'app.bsky.embed.images#view',
          images: [
            { thumb: img('alps1'), fullsize: img('alps1'), alt: 'Milchstraße über Berggipfeln', aspectRatio: { width: 16, height: 10 } },
            { thumb: img('alps2'), fullsize: img('alps2'), alt: 'Zelt unter Sternen', aspectRatio: { width: 16, height: 10 } },
          ],
        },
        viewer: { like: 'at://did:plc:me/app.bsky.feed.like/1' },
      }),
    },
    {
      post: bskyPost('p2', ben, 30, 'Neuer Artikel über dezentrale soziale Netzwerke – lesenswert!', {
        embed: {
          $type: 'app.bsky.embed.external#view',
          external: { uri: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Das Fediverse erklärt (Video)', description: 'Wie AT Protocol und ActivityPub zusammenpassen.', thumb: img('yt', 1280, 720) },
        },
      }),
      reason: { $type: 'app.bsky.feed.defs#reasonRepost', by: ana, indexedAt: ago(12) },
    },
    // Antwort: Vorgänger kommt im Feed-Eintrag mit (reply.parent/root)
    {
      post: bskyPost('p4', ben, 2, 'Wo genau war das? Sieht nach Dolomiten aus.', {
        record: { $type: 'app.bsky.feed.post', text: 'Wo genau war das? Sieht nach Dolomiten aus.', createdAt: ago(2), reply: { root: { uri: 'at://did:plc:ana/app.bsky.feed.post/p0', cid: 'x' }, parent: { uri: 'at://did:plc:ana/app.bsky.feed.post/p0b', cid: 'x' } } },
      }),
      reply: {
        root: { $type: 'app.bsky.feed.defs#postView', ...bskyPost('p0', ana, 300, 'Thread: Meine liebsten Fotospots in den Alpen 🏔️') },
        parent: { $type: 'app.bsky.feed.defs#postView', ...bskyPost('p0b', ana, 240, 'Spot Nr. 3: Seceda bei Sonnenaufgang – unbedingt früh hin!', {
          record: { $type: 'app.bsky.feed.post', text: 'Spot Nr. 3: Seceda bei Sonnenaufgang – unbedingt früh hin!', createdAt: ago(240), reply: { root: { uri: 'at://did:plc:ana/app.bsky.feed.post/p0', cid: 'x' }, parent: { uri: 'at://did:plc:ana/app.bsky.feed.post/p0a', cid: 'x' } } },
        }) },
      },
    },
    // Enthält ein stummgeschaltetes Wort → darf nicht erscheinen
    { post: bskyPost('p3', ben, 20, 'Heute alles über Krypto und schnelles Geld!') },
  ],
  cursor: undefined,
};

const mAcct = (id, acct, name) => ({ id, username: acct.split('@')[0], acct, display_name: name, avatar: img(`m-${id}`, 100, 100), url: `https://masto.test/@${acct}`, emojis: [], bot: false });
const status = (id, account, min, content, extra = {}) => ({
  id,
  uri: `https://masto.test/users/x/statuses/${id}`,
  url: `https://masto.test/@x/${id}`,
  created_at: ago(min),
  account,
  content,
  spoiler_text: '',
  sensitive: false,
  visibility: 'public',
  language: 'de',
  media_attachments: [],
  mentions: [],
  tags: [],
  emojis: [],
  replies_count: 2,
  reblogs_count: 5,
  favourites_count: 21,
  favourited: false,
  reblogged: false,
  bookmarked: false,
  ...extra,
});
const clara = mAcct('201', 'clara', 'Clara Komet');
const dana = mAcct('202', 'dana@other.social', 'Dana Nebel');
const home = [
  status('303', clara, 6, '<p>Genau so mache ich es auch!</p>', { in_reply_to_id: '290', in_reply_to_account_id: 'd' }),
  status('301', clara, 8, '<p>Umfrage: Wie lest ihr eure Feeds? <a href="https://masto.test/tags/rss" class="mention hashtag" rel="tag">#<span>RSS</span></a></p>', {
    poll: { id: '9', expires_at: new Date(now + 86400000).toISOString(), expired: false, multiple: false, votes_count: 37, voters_count: 37, options: [{ title: 'RSS-Reader', votes_count: 20 }, { title: 'Im Social-Client', votes_count: 12 }, { title: 'Gar nicht', votes_count: 5 }], voted: false, own_votes: [] },
  }),
  status('302', dana, 20, '<p>Mein neues Foto vom Andromedanebel. Belichtung: 4 Stunden.</p>', {
    spoiler_text: 'Astrofotografie, großes Bild',
    sensitive: true,
    media_attachments: [{ id: 'm1', type: 'image', url: img('andromeda', 1200, 800), preview_url: img('andromeda', 600, 400), description: 'Die Andromedagalaxie als leuchtende Spirale', meta: { original: { width: 1200, height: 800 } } }],
  }),
];

const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel><title>Sternwarte-Blog</title><link>https://blog.test/</link><description>Neues aus dem All</description>
<item><title>Podcast: Folge 42 – Dunkle Materie</title><link>https://blog.test/42</link><guid>42</guid><pubDate>${new Date(now - 16 * 60000).toUTCString()}</pubDate>
<description>Wir sprechen über Dunkle Materie und warum Galaxien schneller rotieren, als sie sollten.</description>
<enclosure url="https://blog.test/42.mp3" type="audio/mpeg" length="1"/><itunes:duration>48:12</itunes:duration></item>
<item><title>Die Perseiden kommen</title><link>https://blog.test/perseiden</link><guid>p</guid><pubDate>${new Date(now - 60 * 60000).toUTCString()}</pubDate>
<content:encoded><![CDATA[<p>Im August ist es wieder so weit: bis zu <strong>100 Sternschnuppen</strong> pro Stunde.</p><img src="${img('meteor')}">]]></content:encoded></item>
</channel></rss>`;

// ---------------------------------------------------------------------------
// Netzwerk-Mocks
// ---------------------------------------------------------------------------

function buildRoutes() {
  const J = (body, status = 200) => ({ status, type: 'application/json', body: JSON.stringify(body) });
  const r = {};
  r['bsky.test/xrpc/com.atproto.server.refreshSession'] = J({ did: 'did:plc:me', handle: 'ich.bsky.social', accessJwt: 'a2', refreshJwt: 'r2', active: true });
  r['bsky.test/xrpc/com.atproto.server.getSession'] = J({ did: 'did:plc:me', handle: 'ich.bsky.social', active: true });
  r['bsky.test/xrpc/app.bsky.feed.getTimeline'] = J(timeline);
  r['bsky.test/xrpc/app.bsky.notification.getUnreadCount'] = J({ count: 3 });
  r['bsky.test/xrpc/app.bsky.actor.getPreferences'] = J({
    preferences: [
      { $type: 'app.bsky.actor.defs#savedFeedsPrefV2', items: [{ id: '1', type: 'timeline', value: 'following', pinned: true }] },
      { $type: 'app.bsky.actor.defs#mutedWordsPref', items: [{ id: 'w1', value: 'krypto', targets: ['content', 'tag'], actorTarget: 'all' }] },
    ],
  });
  r['bsky.test/xrpc/app.bsky.notification.listNotifications'] = J({
          notifications: [
            { uri: 'at://did:plc:ben/app.bsky.feed.like/1', cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm', author: ben, reason: 'like', reasonSubject: 'at://did:plc:me/app.bsky.feed.post/mine', record: {}, isRead: false, indexedAt: ago(2) },
            { uri: 'at://did:plc:ana/app.bsky.feed.like/2', cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm', author: ana, reason: 'like', reasonSubject: 'at://did:plc:me/app.bsky.feed.post/mine', record: {}, isRead: false, indexedAt: ago(3) },
            { uri: 'at://did:plc:ana/app.bsky.graph.follow/3', cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm', author: ana, reason: 'follow', record: {}, isRead: true, indexedAt: ago(90) },
          ],
        });
  r['bsky.test/xrpc/app.bsky.feed.getPosts'] = J({ posts: [bskyPost('mine', bskyAuthor('ich', 'Ich'), 60, 'Mein erster Beitrag aus FeedSpace ✨')] });
  r['bsky.test/xrpc/app.bsky.feed.getPostThread'] = J({
          thread: {
            $type: 'app.bsky.feed.defs#threadViewPost',
            post: { ...timeline.feed[0].post, threadgate: { uri: 'at://did:plc:ana/app.bsky.feed.threadgate/p1', cid: CID, record: { $type: 'app.bsky.feed.threadgate', post: 'at://did:plc:ana/app.bsky.feed.post/p1', hiddenReplies: ['at://did:plc:ben/app.bsky.feed.post/r1'], createdAt: ago(5) }, lists: [] } },
            replies: [
              {
                $type: 'app.bsky.feed.defs#threadViewPost',
                post: bskyPost('t2', ana, 3, 'Für alle, die fragen: Zelt stand auf 2.400 m, die Nacht war eiskalt 🥶', { record: { $type: 'app.bsky.feed.post', text: 'Für alle, die fragen: Zelt stand auf 2.400 m, die Nacht war eiskalt 🥶', createdAt: ago(3), reply: { root: { uri: 'at://did:plc:ana/app.bsky.feed.post/p1', cid: 'x' }, parent: { uri: 'at://did:plc:ana/app.bsky.feed.post/p1', cid: 'x' } } } }),
                replies: [],
              },
              { $type: 'app.bsky.feed.defs#threadViewPost', post: bskyPost('r1', ben, 2, 'Wahnsinn, welches Objektiv?'), replies: [{ $type: 'app.bsky.feed.defs#threadViewPost', post: bskyPost('r2', ana, 1, '14 mm f/1.8 😊'), replies: [] }] },
            ],
          },
        });
  r['bsky.test/xrpc/app.bsky.actor.getProfile'] = J({ ...ana, description: 'Astrofotografin · Nachthimmel & Berge 🏔️', banner: img('banner', 1500, 500), followersCount: 1834, followsCount: 211, postsCount: 942, viewer: { followedBy: 'at://did:plc:ana/app.bsky.graph.follow/1' } });
  r['bsky.test/xrpc/app.bsky.feed.getAuthorFeed'] = J(timeline);
  r['bsky.test/xrpc/chat.bsky.convo.listConvos'] = J({ convos: [{ id: 'c1', rev: '1', members: [{ ...ben }, { did: 'did:plc:me', handle: 'ich.bsky.social' }], lastMessage: { $type: 'chat.bsky.convo.defs#messageView', id: 'm', rev: '1', text: 'Treffen wir uns zur Sternennacht?', sender: { did: 'did:plc:ben' }, sentAt: ago(25) }, unreadCount: 1, muted: false }] });
  // ---------------- Lemmy ----------------
  const lemmyCommunity = { id: 3, name: 'astronomie', title: 'Astronomie', actor_id: 'https://lemmy.test/c/astronomie', icon: img('community', 64, 64) };
  const lemmyCreator = { id: 7, name: 'kepler', display_name: 'Johanna Kepler', actor_id: 'https://lemmy.test/u/kepler', avatar: img('kepler', 100, 100) };
  r['lemmy.test/api/v3/post/list'] = {
    ...J({
      posts: [
        {
          post: { id: 11, name: 'Welches Teleskop für Einsteiger?', body: 'Ich überlege, mir ein **Dobson** zu kaufen. Erfahrungen?', ap_id: 'https://lemmy.test/post/11', published: ago(8) },
          creator: lemmyCreator,
          community: lemmyCommunity,
          counts: { comments: 14, upvotes: 87, downvotes: 3 },
          my_vote: 0,
          saved: false,
        },
      ],
    }),
    pageParam: 'page',
    firstPage: '1',
    empty: JSON.stringify({ posts: [] }),
  };
  r['lemmy.test/api/v3/post/like'] = J({ post_view: {} });
  r['lemmy.test/api/v3/site'] = J({ my_user: { follows: [], moderates: [{ community: lemmyCommunity, moderator: { id: 42, name: 'ich' } }], local_user_view: { local_user: { admin: false } } } });
  r['lemmy.test/api/v3/post/report/list'] = {
    ...J({
      post_reports: [
        {
          post_report: { id: 5, reason: 'Werbung für einen Online-Shop', resolved: false, published: ago(40) },
          post: { id: 12, name: 'Günstige Teleskope!!!', body: 'Jetzt kaufen', ap_id: 'https://lemmy.test/post/12', published: ago(45) },
          community: lemmyCommunity,
          creator: { id: 9, name: 'melder', actor_id: 'https://lemmy.test/u/melder' },
          post_creator: { id: 10, name: 'shop', actor_id: 'https://other.test/u/shop' },
          counts: {},
        },
      ],
    }),
    pageParam: 'page',
    firstPage: '1',
    empty: JSON.stringify({ post_reports: [] }),
  };
  r['lemmy.test/api/v3/comment/report/list'] = J({ comment_reports: [] });
  r['lemmy.test/api/v3/user/unread_count'] = J({ replies: 1, mentions: 0, private_messages: 0 });
  r['lemmy.test/api/v3/community'] = J({ community_view: { community: { ...lemmyCommunity, description: 'Alles über Sterne, Planeten und Galaxien.' }, subscribed: 'NotSubscribed', counts: { subscribers: 4200 } } });
  r['lemmy.test/api/v3/community/follow'] = J({ community_view: { community: lemmyCommunity, subscribed: 'Subscribed', counts: {} } });
  r['lemmy.test/api/v3/community/list'] = J({ communities: [{ community: lemmyCommunity, subscribed: 'NotSubscribed', counts: { subscribers: 4200 } }] });

  // ---------------- PeerTube ----------------
  r['tube.test/api/v1/users/me/subscriptions/videos'] = {
    ...J({
      total: 1,
      data: [
        {
          id: 1,
          uuid: 'aurora-uuid',
          shortUUID: 'aurora',
          name: 'Polarlichter im Zeitraffer',
          description: '4K-Zeitraffer aus Lappland',
          duration: 312,
          views: 15400,
          likes: 932,
          dislikes: 4,
          comments: 21,
          publishedAt: ago(30),
          previewPath: '/static/previews/aurora-1280x720.svg',
          channel: { name: 'nordlicht', host: 'tube.test', displayName: 'Nordlicht-Kanal', avatars: [{ path: '/static/avatars/nordlicht-100x100.svg' }] },
          account: { name: 'nordlicht', host: 'tube.test' },
        },
      ],
    }),
    pageParam: 'start',
    firstPage: '0',
    empty: JSON.stringify({ total: 1, data: [] }),
  };
  r['tube.test/api/v1/users/me/notifications'] = J({ total: 0, data: [] });
  r['tube.test/api/v1/config'] = J({ live: { enabled: true, allowReplay: true, maxDuration: 3 * 3600 * 1000 } });
  r['tube.test/api/v1/users/me'] = J({ id: 42, username: 'ich', videoChannels: [{ id: 7, name: 'ich_channel', displayName: 'Mein Kanal' }] });
  r['tube.test/api/v1/users/me/videos'] = J({ total: 1, data: [{ uuid: 'live-uuid' }] });
  r['tube.test/api/v1/videos/live/live-uuid'] = J({ rtmpUrl: 'rtmp://tube.test:1935/live', rtmpsUrl: 'rtmps://tube.test:1936/live', streamKey: 'geheim-1234-abcd', permanentLive: true, saveReplay: false });
  r['tube.test/api/v1/videos/live-uuid'] = J({ uuid: 'live-uuid', shortUUID: 'liveshort', name: 'Sternwarte live', state: { id: 4, label: 'Waiting for livestream' }, previewPath: '/static/previews/live-1280x720.svg' });

  // ---------------- Misskey ----------------
  r['mk.test/api/notes/timeline'] = {
    ...J([
      {
        id: 'n1',
        createdAt: ago(12),
        userId: 'u9',
        user: { id: 'u9', username: 'luna', host: null, name: 'Luna', avatarUrl: img('luna', 100, 100), emojis: {} },
        text: 'Heute Nacht ist **Neumond** – perfekte Bedingungen! #astro',
        visibility: 'public',
        reactions: { '❤️': 12, '⭐': 5 },
        renoteCount: 3,
        repliesCount: 2,
        files: [],
      },
    ]),
    untilId: true,
  };
  r['mk.test/api/i'] = J({ id: '42', username: 'ich', unreadNotificationsCount: 0 });
  // Suche (für „Alle Konten“)
  // 0.1.4: Starterpacks, Moderationslisten, geplante Beiträge, Mitteilungsanfragen, Server blockieren
  const me = { did: 'did:plc:me', handle: 'ich.bsky.social', displayName: 'Ich' };
  const refList = { uri: 'at://did:plc:me/app.bsky.graph.list/sl1', cid: CID, name: 'Astro-Starter', purpose: 'app.bsky.graph.defs#referencelist', listItemCount: 2, indexedAt: ago(100), creator: me };
  const starterPack = {
    uri: 'at://did:plc:me/app.bsky.graph.starterpack/sp1',
    cid: CID,
    record: { $type: 'app.bsky.graph.starterpack', name: 'Astro-Starter', description: 'Die besten Konten rund um Sterne und Nachthimmel.', list: refList.uri, createdAt: ago(100) },
    creator: me,
    list: refList,
    joinedAllTimeCount: 128,
    feeds: [],
    indexedAt: ago(100),
  };
  r['bsky.test/xrpc/app.bsky.graph.getStarterPack'] = J({ starterPack });
  r['bsky.test/xrpc/app.bsky.graph.getActorStarterPacks'] = J({ starterPacks: [{ ...starterPack, record: starterPack.record, listItemCount: 2 }] });
  r['bsky.test/xrpc/app.bsky.graph.getList'] = J({
    list: refList,
    items: [
      { uri: 'at://did:plc:me/app.bsky.graph.listitem/1', subject: { ...ana, viewer: { following: 'at://did:plc:me/app.bsky.graph.follow/9' } } },
      { uri: 'at://did:plc:me/app.bsky.graph.listitem/2', subject: { ...ben, viewer: {} } },
    ],
  });
  r['bsky.test/xrpc/com.atproto.repo.applyWrites'] = J({ results: [] });
  const modList = { uri: 'at://did:plc:ben/app.bsky.graph.list/ml1', cid: CID, name: 'Spam-Blocker', purpose: 'app.bsky.graph.defs#modlist', listItemCount: 512, indexedAt: ago(100), creator: ben, viewer: { blocked: 'at://did:plc:me/app.bsky.graph.listblock/1' } };
  r['bsky.test/xrpc/app.bsky.graph.getListBlocks'] = J({ lists: [modList] });
  r['bsky.test/xrpc/app.bsky.graph.getListMutes'] = J({ lists: [] });
  r['masto.test/api/v1/scheduled_statuses'] = { ...J([{ id: '77', scheduled_at: new Date(Date.now() + 86400_000).toISOString(), params: { text: 'Geplanter Gruß zur Sternennacht 🌠', visibility: 'public' }, media_attachments: [] }]), paged: false };
  r['masto.test/api/v1/notifications/requests'] = { ...J([{ id: '31', notifications_count: '2', updated_at: ago(30), account: { id: '9', username: 'fremd', acct: 'fremd@far.example', display_name: 'Fremde Person', url: 'https://far.example/@fremd', avatar: img('fremd', 100, 100), emojis: [], fields: [] } }]), paged: false };
  r['masto.test/api/v2/notifications/policy'] = { ...J({ for_not_following: 'accept', for_not_followers: 'accept', for_new_accounts: 'filter', for_private_mentions: 'filter', for_limited_accounts: 'filter', summary: { pending_requests_count: 1, pending_notifications_count: 2 } }), paged: false };
  r['masto.test/api/v1/domain_blocks'] = { ...J(['spam.example']), paged: false };
  r['bsky.test/xrpc/app.bsky.feed.searchPosts'] = J({ posts: [bskyPost('s1', ben, 50, 'Sternschnuppen über Bayern heute 🌠')] });
  r['bsky.test/xrpc/app.bsky.actor.searchActors'] = J({ actors: [] });
  r['masto.test/api/v2/search'] = J({ accounts: [], hashtags: [{ name: 'sterne', url: 'https://masto.test/tags/sterne', history: [] }], statuses: [status('601', clara, 40, '<p>Polarlicht heute Nacht über Norddeutschland – Sterne überall</p>')] });
  r['masto.test/api/v2/filters'] = J([
    { id: 'f1', title: 'Spoiler', context: ['home', 'public'], filter_action: 'warn', expires_at: null, keywords: [{ id: 'k1', keyword: 'Spoiler', whole_word: true }] },
  ]);
  r['masto.test/api/v1/statuses/290'] = J(status('290', dana, 60, '<p>Ich lese alle Feeds nur noch in einer App – RSS und Fediverse zusammen.</p>'));
  r['masto.test/api/v1/timelines/home'] = { ...J(home), paged: true };
  r['masto.test/api/v1/notifications/unread_count'] = { ...J({ count: 1 }), paged: false };
  r['masto.test/api/v1/notifications'] = { ...J([{ id: '1', type: 'mention', created_at: ago(5), account: dana, status: status('399', dana, 5, '<p><span class="h-card"><a href="https://masto.test/@ich" class="u-url mention">@<span>ich</span></a></span> Danke für den Tipp mit FeedSpace!</p>') }]), paged: true };
  r['masto.test/api/v1/markers'] = { ...J({}), paged: false };
  r['masto.test/api/v1/lists'] = { ...J([{ id: '5', title: 'Astronomie' }]), paged: false };
  r['masto.test/api/v1/followed_tags'] = { ...J([{ name: 'astrodon' }]), paged: false };
  r['masto.test/api/v1/trends/tags'] = { ...J([{ name: 'Astrodon', url: 'x', history: [{ uses: '40', accounts: '22' }, { uses: '31', accounts: '18' }, { uses: '12', accounts: '9' }] }, { name: 'Fediverse', url: 'x', history: [{ uses: '25', accounts: '19' }, { uses: '30', accounts: '20' }] }]), paged: false };
  r['masto.test/api/v1/trends/links'] = { ...J([]), paged: false };
  r['masto.test/api/v1/conversations'] = { ...J([]), paged: false };
  r['blog.test/feed.xml'] = { status: 200, type: 'application/rss+xml', body: RSS };
  // Webseite mit Feed-Autodiscovery und ein Atom-Feed zum Abonnieren
  r['news.test/'] = {
    status: 200,
    type: 'text/html; charset=utf-8',
    body: '<!doctype html><html><head><title>Raumfahrt-News</title><link rel="alternate" type="application/atom+xml" title="Raumfahrt-News" href="/atom.xml"></head><body>Hallo</body></html>',
  };
  r['news.test/atom.xml'] = {
    status: 200,
    type: 'application/atom+xml',
    body: `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Raumfahrt-News</title><link href="https://news.test/"/><entry><id>urn:rn:1</id><title>Neue Mondmission gestartet</title><link href="https://news.test/mond"/><updated>${ago(30)}</updated><content type="html">&lt;p&gt;Die Rakete hob pünktlich ab.&lt;/p&gt;</content></entry></feed>`,
  };

  // 1.0.0: vordatierter RSS-Eintrag, nicht erreichbarer Feed, viele Feeds, Pixelfed
  r['future.test/feed.xml'] = {
    status: 200,
    type: 'application/rss+xml',
    body: `<?xml version="1.0"?><rss version="2.0"><channel><title>Zukunftsblog</title><link>https://future.test/</link>
<item><title>Vordatiert: Sonnenfinsternis-Vorschau</title><link>https://future.test/sofi</link><guid>sofi</guid><pubDate>${new Date(now + 3 * 86400000).toUTCString()}</pubDate><description>Erscheint erst in drei Tagen.</description></item>
<item><title>Ganz alter Artikel über Kometen</title><link>https://future.test/alt</link><guid>alt</guid><pubDate>${new Date(now - 3 * 86400000).toUTCString()}</pubDate><description>Alt.</description></item>
</channel></rss>`,
  };
  r['down.test/feed.xml'] = { status: 503, type: 'text/plain', body: 'Wartung' };
  for (let i = 1; i <= 14; i++)
    r[`many${i}.test/feed.xml`] = { status: 200, type: 'application/rss+xml', body: `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed Nr. ${i}</title><link>https://many${i}.test/</link><item><title>Artikel ${i}</title><link>https://many${i}.test/a</link><guid>a${i}</guid><pubDate>${new Date(now - (200 + i) * 60000).toUTCString()}</pubDate></item></channel></rss>` };
  const px = { id: '42', username: 'ich', acct: 'ich', display_name: 'Ich auf Pixelfed', avatar: img('px-me', 100, 100), url: 'https://pixel.test/ich', emojis: [], bot: false };
  const lena = { id: '51', username: 'lena', acct: 'lena', display_name: 'Lena Linse', avatar: img('px-lena', 100, 100), url: 'https://pixel.test/lena', emojis: [], bot: false };
  const pxPost = (id, min, text) => ({ ...status(id, px, min, `<p>${text}</p>`), url: `https://pixel.test/p/ich/${id}`, uri: `https://pixel.test/p/ich/${id}`, media_attachments: [{ id: `pm${id}`, type: 'image', url: img(`px${id}`, 1080, 1080), preview_url: img(`px${id}`, 400, 400), description: text, meta: { original: { width: 1080, height: 1080 } } }] });
  r['pixel.test/api/v1/timelines/home'] = { ...J([pxPost('701', 9, 'Milchstraße über dem Watzmann'), pxPost('702', 50, 'Mondaufgang am See')]), paged: true };
  r['pixel.test/api/v1/statuses/701'] = J(pxPost('701', 9, 'Milchstraße über dem Watzmann'));
  r['pixel.test/api/v1/accounts/42'] = J({ ...px, note: '<p>Nachtfotografie</p>', followers_count: 10, following_count: 5, statuses_count: 2, header: img('px-head', 1200, 400), created_at: ago(99999) });
  r['pixel.test/api/v1/accounts/42/statuses'] = { ...J([pxPost('701', 9, 'Milchstraße über dem Watzmann')]), paged: true };
  r['pixel.test/api/v1.1/stories/carousel'] = J({
    self: { user: { id: '42', username: 'ich', avatar: px.avatar, is_author: true }, nodes: [] },
    nodes: [
      { id: 'pfs:51', user: { id: '51', username: 'lena', username_acct: 'lena', avatar: lena.avatar, local: true }, seen: false, url: 'https://pixel.test/stories/lena', nodes: [{ id: '901', pid: '51', type: 'photo', src: img('story1', 720, 1280), duration: 10, seen: false, created_at: ago(30) }, { id: '902', pid: '51', type: 'photo', src: img('story2', 720, 1280), duration: 10, seen: false, created_at: ago(20) }] },
    ],
  });
  r['pixel.test/api/v1.1/stories/seen'] = J({});
  r['pixel.test/api/v1.1/collections/self'] = J([{ id: 77, pid: '42', title: 'Nachthimmel 2026', description: 'Meine besten Sternenfotos', visibility: 'public', thumb: img('px701', 400, 400), url: 'https://pixel.test/c/77', updated_at: ago(60), published_at: ago(60), post_count: 1 }]);
  r['pixel.test/api/v1.1/collections/view/77'] = J({ id: 77, pid: '42', title: 'Nachthimmel 2026', description: 'Meine besten Sternenfotos', visibility: 'public', thumb: img('px701', 400, 400), url: 'https://pixel.test/c/77', updated_at: ago(60), published_at: ago(60) });
  r['pixel.test/api/v1.1/collections/items/77'] = J([pxPost('701', 9, 'Milchstraße über dem Watzmann')]);
  return r;
}

const seed = {
  'fs.accounts': {
    state: {
      accounts: [
        {
          id: 'acc_b',
          protocol: 'atproto',
          software: 'bluesky',
          server: 'bsky.test',
          userId: 'did:plc:me',
          handle: 'ich.bsky.social',
          displayName: 'Ich auf Bluesky',
          avatar: img('me', 100, 100),
          color: '#3b82f6',
          addedAt: ago(1000),
          atproto: { service: 'https://bsky.test', session: { did: 'did:plc:me', handle: 'ich.bsky.social', accessJwt: 'a', refreshJwt: 'r', active: true } },
          limits: { maxChars: 300, maxMedia: 4 },
        },
        {
          id: 'acc_m',
          protocol: 'activitypub',
          software: 'mastodon',
          server: 'masto.test',
          userId: '1',
          handle: 'ich@masto.test',
          displayName: 'Ich auf Mastodon',
          avatar: img('me2', 100, 100),
          color: '#8b5cf6',
          addedAt: ago(900),
          activitypub: { instance: 'https://masto.test', accessToken: 't' },
          limits: { maxChars: 500, maxMedia: 4, supportsQuotes: true },
        },
      ],
    },
    version: 1,
  },
  'fs.rss': { state: { feeds: [{ id: 'rss_1', url: 'https://blog.test/feed.xml', title: 'Sternwarte-Blog', siteUrl: 'https://blog.test/', color: '#f97316', addedAt: ago(800), icon: img('blog', 64, 64) }], read: {}, saved: {} }, version: 1 },
  'fs.mixes': { state: { mixes: [{ id: 'mix_astro', name: 'Astronomie', icon: 'star', sources: [{ type: 'account', accountId: 'acc_m', feedId: 'home' }, { type: 'rss', feedId: 'rss_1' }], showReposts: true, showReplies: true }], hiddenTabs: [] }, version: 1 },
};

const fediAcc = (id, software, host, handle, name, color, extra = {}) => ({
  id,
  protocol: 'activitypub',
  software,
  server: host,
  userId: '42',
  handle,
  displayName: name,
  avatar: img(id, 100, 100),
  color,
  addedAt: ago(700),
  activitypub: { instance: `https://${host}`, accessToken: 't', ...extra },
});
const networksSeed = {
  'fs.accounts': {
    state: {
      accounts: [
        fediAcc('acc_l', 'lemmy', 'lemmy.test', 'ich@lemmy.test', 'Ich auf Lemmy', '#14854f'),
        fediAcc('acc_p', 'peertube', 'tube.test', 'ich@tube.test', 'Ich auf PeerTube', '#f1680d', { refreshToken: 'r', expiresAt: now + 3_600_000 }),
        fediAcc('acc_k', 'misskey', 'mk.test', 'ich@mk.test', 'Ich auf Misskey', '#86b300'),
      ],
    },
    version: 1,
  },
};

// ---------------------------------------------------------------------------
// Ablauf
// ---------------------------------------------------------------------------

const routes = buildRoutes();
const errors = [];

/** Startet die Desktop-App mit eigenem Profil und Netzwerk-Mocks im Hauptprozess */
async function run(name, size, theme, fn, data = seed) {
  const profile = mkdtempSync(join(tmpdir(), 'feedspace-e2e-'));
  const app = await _electron.launch({
    executablePath: electronPath,
    args: ['.', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
    env: { ...process.env, FEEDSPACE_USER_DATA: profile },
  });
  try {
    await app.evaluate(
      ({ protocol, nativeTheme, BrowserWindow }, { routes, theme, size }) => {
        nativeTheme.themeSource = theme;
        const win = BrowserWindow.getAllWindows()[0];
        win.setMinimumSize(320, 400);
        win.unmaximize();
        win.setContentSize(size.width, size.height);
        // Alle https-Anfragen (auch die des Hauptprozesses) mit Testdaten beantworten
        protocol.handle('https', async (req) => {
          const u = new URL(req.url);
          if (u.hostname === 'img.test' || u.pathname.startsWith('/static/')) {
            let h = 0;
            for (const c of u.pathname) h = (h * 31 + c.charCodeAt(0)) >>> 0;
            const [w, hh] = (u.pathname.match(/(\d+)x(\d+)/) ?? [0, 400, 300]).slice(1);
            const stars = Array.from({ length: 40 }, (_, i) => `<circle cx="${(h * (i + 3)) % w}" cy="${(h * (i + 7)) % hh}" r="${1 + (i % 3)}" fill="#fff" opacity="${0.3 + (i % 5) / 10}"/>`).join('');
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hh}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h % 360},70%,35%)"/><stop offset="1" stop-color="hsl(${(h + 60) % 360},70%,18%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>${stars}</svg>`;
            return new Response(svg, { headers: { 'content-type': 'image/svg+xml' } });
          }
          const hit = routes[u.host + u.pathname];
          if (!hit) return new Response(JSON.stringify({ error: 'NotMocked', message: u.pathname }), { status: 404, headers: { 'content-type': 'application/json' } });
          let paged = hit.paged && u.searchParams.has('max_id');
          // Weitere Seiten: Lemmy (?page=2), PeerTube (?start=20), Misskey (untilId im JSON-Körper)
          if (hit.pageParam && u.searchParams.has(hit.pageParam) && u.searchParams.get(hit.pageParam) !== hit.firstPage) paged = true;
          if (hit.untilId && req.method === 'POST') {
            const b = await req.clone().json().catch(() => ({}));
            if (b.untilId) paged = true;
          }
          return new Response(paged ? (hit.empty ?? '[]') : hit.body, { status: hit.status, headers: { 'content-type': hit.type, 'access-control-allow-origin': '*' } });
        });
      },
      { routes, theme, size },
    );
    const page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
    await page.waitForLoadState('domcontentloaded');
    await page.evaluate((s) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v));
    }, data);
    await page.reload();
    try {
      await fn(page, app);
    } catch (e) {
      await shot(page, `FEHLER-${name}`);
      throw e;
    }
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

const shot = (page, file) => page.screenshot({ path: `${OUT}/${file}.png` });
const go = (page, path) => page.evaluate((p) => {
  history.pushState({}, '', p);
  dispatchEvent(new PopStateEvent('popstate'));
}, path);

await run('desktop', { width: 1360, height: 900 }, 'light', async (page, app) => {
  await page.getByText('Gestern Abend die Milchstraße').first().waitFor();
  await page.getByText('Podcast: Folge 42').first().waitFor();
  await page.getByText('Umfrage: Wie lest ihr').first().waitFor();
  await page.waitForTimeout(400);
  if (await page.getByText('alles über Krypto').count()) throw new Error('Beitrag mit stummgeschaltetem Wort wird angezeigt');
  // Antworten zeigen ihren Vorgänger (Bluesky: mitgeliefert, Mastodon: nachgeladen)
  const bskyReply = page.locator('.reply-group', { hasText: 'Wo genau war das?' }).first();
  await bskyReply.getByText('Seceda bei Sonnenaufgang').waitFor();
  await bskyReply.getByText('Meine liebsten Fotospots').waitFor();
  await bskyReply.getByText('Thread ansehen').waitFor();
  await page.locator('.reply-group', { hasText: 'Genau so mache ich es auch' }).getByText('Ich lese alle Feeds nur noch in einer App').waitFor();
  await shot(page, '01-home-all');
  await bskyReply.scrollIntoViewIfNeeded();
  await shot(page, '01b-antwort-mit-kontext');

  // Lesestand: Stand künstlich zurücksetzen → beim nächsten Besuch „neue Beiträge seit …“
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('fs.readpos') ?? '{}');
    for (const k of Object.keys(s)) s[k] = { sortAt: new Date(Date.now() - 25 * 60_000).toISOString(), at: Date.now() };
    localStorage.setItem('fs.readpos', JSON.stringify(s));
  });
  await page.reload();
  await page.getByText('seit deinem letzten Besuch').first().waitFor();
  await page.locator('.read-divider').first().waitFor();
  await shot(page, '01c-lesestand');

  // Erneuter Klick auf „Startseite“: nach oben springen und neu laden
  await page.mouse.wheel(0, 1500);
  await page.waitForTimeout(300);
  await page.locator('.leftnav .navlink', { hasText: 'Startseite' }).click();
  await page.waitForFunction(() => window.scrollY === 0);
  await page.getByText('Gestern Abend die Milchstraße').first().waitFor();

  // Reihenfolge per Drag-and-Drop: Tab „Astronomie“ vor „Alles“ ziehen, Konten in der Seitenleiste tauschen
  await go(page, '/');
  const tabTexts = () => page.locator('.page-header .tabs .tab').allInnerTexts();
  await page.locator('.page-header .tabs .tab', { hasText: 'Astronomie' }).dragTo(page.locator('.page-header .tabs .tab', { hasText: 'Alles' }), { targetPosition: { x: 4, y: 10 } });
  await page.waitForFunction(() => document.querySelector('.page-header .tabs .tab')?.textContent?.includes('Astronomie'));
  console.log('Tabs nach dem Ziehen:', (await tabTexts()).join(' | '));
  const accNames = () => page.locator('.nav-accounts .navlink .bold').allInnerTexts();
  const before = await accNames();
  await page.locator('.nav-accounts .navlink').nth(1).dragTo(page.locator('.nav-accounts .navlink').nth(0), { targetPosition: { x: 20, y: 4 } });
  await page.waitForFunction((first) => document.querySelector('.nav-accounts .navlink .bold')?.textContent !== first, before[0]);
  console.log('Konten nach dem Ziehen:', (await accNames()).join(' | '));
  await shot(page, '01f-umsortiert');

  // Spaltenansicht
  await go(page, '/columns');
  await page.locator('.column').nth(2).waitFor();
  await page.locator('.column', { hasText: 'Mitteilungen' }).getByText('Danke für den Tipp').first().waitFor();
  await page.locator('.column').first().getByText('Gestern Abend die Milchstraße').first().waitFor();
  await page.waitForTimeout(500);
  await shot(page, '01d-spalten');

  // Suche über alle Konten
  await go(page, '/search?q=Sterne');
  await page.locator('.chip.active', { hasText: 'Alle Konten' }).waitFor();
  await page.getByText('Sternschnuppen über Bayern').first().waitFor();
  await page.getByText('Polarlicht heute Nacht').first().waitFor();
  await shot(page, '01e-suche-alle-konten');

  await page.getByRole('link', { name: 'Astronomie' }).first().click();
  await page.getByText('Die Perseiden kommen').first().waitFor();
  await shot(page, '02-mix');

  await go(page, '/post/acc_b/' + encodeURIComponent('at://did:plc:ana/app.bsky.feed.post/p1'));
  // Vom Autor ausgeblendete Antworten sind eingeklappt
  await page.getByText('1 vom Autor ausgeblendete Antwort anzeigen').waitFor();
  if (await page.getByText('Wahnsinn, welches Objektiv?').count()) throw new Error('Ausgeblendete Antwort wird direkt angezeigt');
  await page.getByText('1 vom Autor ausgeblendete Antwort anzeigen').click();
  await page.getByText('14 mm f/1.8').first().waitFor();
  // Thread derselben Person ist nummeriert
  await page.locator('.post', { hasText: 'Zelt stand auf 2.400 m' }).locator('.thread-pos', { hasText: '2/2' }).waitFor();
  await shot(page, '03-thread');

  await page.locator('.media-item').first().click();
  await page.locator('.lightbox').waitFor();
  await shot(page, '04-lightbox');
  await page.keyboard.press('Escape');

  // Menübefehl aus dem Hauptprozess: „Gehe zu → Mitteilungen“
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:navigate', '/notifications'));
  await page.getByText('Danke für den Tipp').first().waitFor();
  await page.getByText('gefällt dein Beitrag').first().waitFor();
  await shot(page, '05-notifications');

  await go(page, '/profile/acc_b/ana.bsky.social');
  await page.getByText('Astrofotografin').first().waitFor();
  await shot(page, '06-profile');

  await go(page, '/');
  await page.getByText('Gestern Abend die Milchstraße').first().waitFor();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('menu:compose'));
  await page.getByPlaceholder('Was gibt’s Neues?').fill('Hallo aus FeedSpace! Crosspost an Bluesky und Mastodon 🚀');
  await page.locator('.acc-toggle').nth(1).click();
  await shot(page, '07-composer');
  await page.keyboard.press('Escape');

  await go(page, '/rss');
  await page.getByText('Die Perseiden kommen').first().click();
  await page.getByText('100 Sternschnuppen').first().waitFor();
  await shot(page, '08-reader');

  // RSS-Feed über eine Webseite abonnieren (Autodiscovery)
  await go(page, '/rss');
  await page.getByRole('button', { name: 'Feed hinzufügen' }).click();
  await page.getByLabel('Adresse eines Feeds oder einer Webseite').fill('news.test');
  await shot(page, '08b-rss-abonnieren');
  await page.getByRole('button', { name: 'Feed suchen' }).click();
  await page.getByText('Neue Mondmission gestartet').first().waitFor();
  await shot(page, '08c-rss-abonniert');
  // Abo ist gespeichert und erscheint in der Verwaltung
  await go(page, '/rss');
  await page.getByRole('tab', { name: /Abos/ }).click();
  await page.getByText('Raumfahrt-News').first().waitFor();

  await go(page, '/feeds');
  await page.getByText('Kombinierte Feeds').first().waitFor();
  await page.waitForTimeout(500);
  await shot(page, '09-feeds');

  await go(page, '/messages');
  await page.getByText('Treffen wir uns').first().waitFor();
  await shot(page, '10-messages');

  await go(page, '/settings');
  await page.getByText('Systembenachrichtigungen').first().waitFor();
  await shot(page, '11-settings');

  // Mastodon-Filter verwalten
  await go(page, '/moderation/acc_m');
  await page.getByRole('tab', { name: 'Filter' }).click();
  await page.getByText('Mit Warnung anzeigen').first().waitFor();
  await shot(page, '11b-mastodon-filter');

  // Bluesky: stummgeschaltete Wörter
  await go(page, '/moderation/acc_b');
  await page.getByRole('tab', { name: 'Wörter' }).click();
  await page.getByText('Text und Hashtags · unbegrenzt').first().waitFor();
});

await run('neu-014', { width: 1360, height: 900 }, 'light', async (page) => {
  // Bluesky: Verifizierungshäkchen
  await page.getByText('Gestern Abend die Milchstraße').first().waitFor();
  await page.locator('.post', { hasText: 'Gestern Abend die Milchstraße' }).locator('.verified-badge').first().waitFor();

  // Starterpack: ansehen und allen folgen
  await go(page, '/starterpack/acc_b/' + encodeURIComponent('at://did:plc:me/app.bsky.graph.starterpack/sp1'));
  await page.getByText('Die besten Konten rund um Sterne').waitFor();
  await page.getByText('Ben Orbit').first().waitFor();
  await shot(page, '20-starterpack');
  await page.getByRole('button', { name: 'Allen folgen (1)' }).click();
  await page.getByText('Du folgst jetzt 1 weiteren Konto').waitFor();
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByText('Starterpack bearbeiten').waitFor();
  await page.locator('.modal .chip', { hasText: '@ben.bsky.social' }).waitFor();
  await page.waitForTimeout(300);
  await shot(page, '20b-starterpack-bearbeiten');
  await page.keyboard.press('Escape');

  // Moderationslisten
  await go(page, '/moderation/acc_b');
  await page.getByRole('tab', { name: 'Listen' }).click();
  await page.getByText('Spam-Blocker').waitFor();
  await shot(page, '21-moderationslisten');

  // Mastodon: Server blockieren und stummschalten
  await go(page, '/moderation/acc_m');
  await page.getByRole('tab', { name: 'Server' }).click();
  await page.getByText('spam.example').waitFor();
  await page.getByLabel('Server', { exact: true }).fill('https://laut.example/about');
  await page.getByRole('button', { name: 'Stummschalten' }).click();
  await page.locator('.feed-row', { hasText: 'laut.example' }).waitFor();
  await shot(page, '22-server');

  // Geplante Beiträge
  await go(page, '/scheduled/acc_m');
  await page.getByText('Geplanter Gruß zur Sternennacht').waitFor();
  await page.getByRole('button', { name: 'Zeitpunkt ändern' }).click();
  await page.getByLabel('Veröffentlichen am').waitFor();
  await shot(page, '23-geplant');
  await page.keyboard.press('Escape');

  // Mitteilungsanfragen
  await go(page, '/notifications');
  await page.getByText('1 Mitteilungsanfrage').waitFor();
  await page.getByText('1 Mitteilungsanfrage').click();
  await page.getByText('Fremde Person').waitFor();
  await shot(page, '24-mitteilungsanfragen');
  await page.getByRole('tab', { name: 'Einstellungen' }).click();
  await page.getByText('Neue Konten').waitFor();
  await shot(page, '25-mitteilungs-einstellungen');
});

const rssFeed = (id, url, title, folder, color = '#f97316') => ({ id, url, title, siteUrl: url, color, addedAt: ago(800), ...(folder ? { folder } : {}) });
const v100Seed = {
  'fs.accounts': {
    state: { accounts: [...seed['fs.accounts'].state.accounts, { ...fediAcc('acc_px', 'pixelfed', 'pixel.test', 'ich@pixel.test', 'Ich auf Pixelfed', '#e1306c'), userId: '42' }] },
    version: 1,
  },
  // Alter Speicherstand (Version 1 mit Ordnern) – wird zu RSS-Konten
  'fs.rss': {
    state: {
      feeds: [
        rssFeed('rss_1', 'https://blog.test/feed.xml', 'Sternwarte-Blog'),
        rssFeed('rss_f', 'https://future.test/feed.xml', 'Zukunftsblog'),
        rssFeed('rss_d', 'https://down.test/feed.xml', 'Kaputter Feed', 'Technik'),
        ...Array.from({ length: 14 }, (_, i) => rssFeed(`rss_m${i + 1}`, `https://many${i + 1}.test/feed.xml`, `Feed Nr. ${i + 1}`, ['Sport', 'Wissenschaft', 'Regionales', 'Kultur', 'Wirtschaft', 'Reisen', 'Podcasts'][i % 7])),
      ],
      read: {},
      saved: {},
    },
    version: 1,
  },
  'fs.columns': {
    state: {
      columns: [
        { id: 'c1', kind: 'mix', mixId: 'all' },
        { id: 'c2', kind: 'notifications' },
        { id: 'c3', kind: 'feed', accountId: 'acc_b', feedId: 'home' },
        { id: 'c4', kind: 'feed', accountId: 'acc_m', feedId: 'home' },
        { id: 'c5', kind: 'feed', accountId: 'acc_px', feedId: 'home' },
        { id: 'c6', kind: 'feed', accountId: 'acc_m', feedId: 'home', name: 'Letzte Spalte' },
      ],
      width: 'wide',
    },
    version: 1,
  },
  // Vor 45 Minuten entdeckt
  'fs.rss-future': { 'rss_f|sofi': now - 45 * 60_000 },
};

await run('neu-100', { width: 1200, height: 860 }, 'light', async (page) => {
  // Gemeinsamer Feed: vordatierter Artikel steht an der Stelle seiner Entdeckung, nicht ganz oben
  await page.getByText('Gestern Abend die Milchstraße').first().waitFor();
  const fut = page.locator('.post', { hasText: 'Vordatiert: Sonnenfinsternis-Vorschau' }).first();
  await fut.waitFor();
  await fut.getByText('vordatiert').first().waitFor({ state: 'attached' });
  const order = await page.locator('.post').evaluateAll((els) => els.map((e) => e.textContent ?? ''));
  const iFut = order.findIndex((t) => t.includes('Sonnenfinsternis-Vorschau'));
  const iNew = order.findIndex((t) => t.includes('Gestern Abend die Milchstraße'));
  const iOld = order.findIndex((t) => t.includes('Die Perseiden kommen'));
  if (iFut < iNew || iFut > iOld) throw new Error(`Vordatierter RSS-Eintrag steht an falscher Stelle (${iNew}/${iFut}/${iOld})`);

  // Pixelfed-Stories über dem Feed
  await page.locator('.stories-bar .story-ring').nth(1).waitFor();
  await shot(page, '30-stories-leiste');
  await page.getByRole('button', { name: 'Story von @lena@pixel.test' }).click();
  await page.locator('.story-viewer .story-progress').waitFor();
  await page.waitForTimeout(300);
  await shot(page, '31-story-ansehen');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await page.locator('.story-viewer').waitFor({ state: 'detached' });

  // Nicht erreichbarer Feed: Meldung lässt sich ausblenden
  const err = page.locator('.source-error', { hasText: 'Kaputter Feed' }).first();
  await err.waitFor();
  await err.getByRole('button', { name: 'Ausblenden' }).click();
  await err.waitFor({ state: 'detached' });

  // RSS steht nicht mehr in der Navigation, dafür RSS-Konten bei den Konten
  if (await page.locator('.leftnav .navlink', { hasText: /^RSS-Feeds$/ }).count()) throw new Error('RSS-Feeds steht noch in der Seitenleiste');
  for (const n of ['RSS-Feeds', 'Sport', 'Technik', 'Podcasts']) await page.locator(`.nav-accounts a[href^="/rss-account/"]`, { hasText: n }).first().waitFor();
  await shot(page, '32-rss-konten-seitenleiste');

  // Neues RSS-Konto anlegen und benennen
  await go(page, '/accounts/add?network=rss');
  await page.getByLabel('Name des Kontos').fill('Nachrichten');
  await page.getByRole('button', { name: 'Konto anlegen' }).click();
  await page.getByText('Feed abonnieren').first().waitFor();
  await page.getByLabel('Adresse eines Feeds oder einer Webseite').fill('news.test');
  await page.getByRole('button', { name: 'Feed suchen' }).click();
  await page.getByText('Neue Mondmission gestartet').first().waitFor();
  await shot(page, '33-rss-konto-nachrichten');
  await go(page, '/accounts');
  await page.getByText('RSS-Konten').first().waitFor();
  await page.getByText('Nachrichten').first().waitFor();
  await shot(page, '34-konten-mit-rss');

  // Einstellungen je RSS-Konto: Reihenfolge und Überarbeitungen
  const optBtn = page.getByRole('button', { name: 'Optionen für Nachrichten' });
  await optBtn.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await optBtn.click();
  await page.getByRole('menuitem', { name: 'Einstellungen …' }).click();
  await page.getByText('Einstellungen des RSS-Kontos').waitFor();
  await page.getByLabel('Nach Empfangszeit').check();
  await page.getByLabel('Überarbeitete Artikel melden').uncheck();
  await shot(page, '34b-rss-konto-einstellungen');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.locator('.feed-row', { hasText: 'Nachrichten' }).getByText('nach Empfangszeit · ohne Überarbeitungen').waitFor();
  const accSaved = await page.evaluate(() => JSON.parse(localStorage.getItem('fs.rss')).state.accounts.find((a) => a.name === 'Nachrichten'));
  if (accSaved.sortBy !== 'received' || accSaved.reportRevisions !== false) throw new Error('RSS-Konto-Einstellungen nicht gespeichert');
  // auch über die Seite des RSS-Kontos erreichbar
  await page.locator('.feed-row', { hasText: 'Nachrichten' }).locator('a').first().click();
  await page.locator('.page-header').getByRole('button', { name: 'Optionen', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen des Kontos …' }).click();
  await page.getByLabel('Nach Empfangszeit').waitFor();
  if (!(await page.getByLabel('Nach Empfangszeit').isChecked())) throw new Error('Einstellung im Dialog nicht übernommen');
  await page.keyboard.press('Escape');

  // Viele RSS-Konten: Reiter sind seitlich erreichbar, Abo-Liste bis zum Ende scrollbar
  await go(page, '/rss');
  const tabs = page.locator('.page-header .tabs');
  await tabs.waitFor();
  const last = page.getByRole('tab', { name: /Abos/ });
  await page.locator('.page-header .hscroll-btn.right').click();
  await page.waitForTimeout(600);
  await last.click();
  await page.getByText('Feed Nr. 14').first().scrollIntoViewIfNeeded();
  await page.getByText('Feed Nr. 14').first().click({ trial: true });
  await shot(page, '35-rss-viele-abos');

  // Spaltenansicht: Spalten jenseits des Fensters per Pfeil erreichbar
  await go(page, '/columns');
  await page.locator('.column').nth(5).waitFor({ state: 'attached' });
  const sc = page.locator('.columns-scroller');
  const x0 = await sc.evaluate((e) => e.scrollLeft);
  await page.locator('.columns-nav.right').click();
  await page.waitForFunction((x) => document.querySelector('.columns-scroller').scrollLeft > x, x0);
  // Mausrad über dem Spaltenkopf scrollt seitwärts
  const headBox = await page.locator('.column-head').first().boundingBox();
  const scBox = await sc.boundingBox();
  await page.mouse.move(scBox.x + scBox.width / 2, headBox.y + headBox.height / 2);
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 600);
  await page.waitForTimeout(600);
  const atEnd = await sc.evaluate((e) => e.scrollLeft + e.clientWidth >= e.scrollWidth - 2);
  if (!atEnd) throw new Error('Letzte Spalte ist nicht erreichbar');
  await page.locator('.column').nth(5).click({ trial: true, position: { x: 20, y: 20 } });
  await shot(page, '36-spalten-ende');

  // Spalten unterschiedlich breit: Ziehgriff und Menü
  await sc.evaluate((e) => (e.scrollLeft = 0));
  await page.waitForTimeout(300);
  const col0 = page.locator('.column').first();
  const w0 = (await col0.boundingBox()).width;
  const grip = (await col0.locator('.column-resize').boundingBox());
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 200);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 180, grip.y + 200, { steps: 6 });
  await page.mouse.up();
  const w1 = (await col0.boundingBox()).width;
  if (Math.abs(w0 - 180 - w1) > 4) throw new Error(`Spaltenbreite per Ziehen nicht geändert (${w0} → ${w1})`);
  await page.locator('.column').nth(1).getByRole('button', { name: 'Spaltenbreite' }).click();
  await page.getByRole('menuitem', { name: 'Schmal' }).click();
  if (Math.round((await page.locator('.column').nth(1).boundingBox()).width) !== 320) throw new Error('Spaltenbreite per Menü nicht geändert');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('fs.columns')).state.columns.slice(0, 2).map((c) => c.width));
  if (!saved[0] || saved[1] !== 320) throw new Error('Spaltenbreiten nicht gespeichert: ' + JSON.stringify(saved));
  await page.waitForTimeout(300);
  await shot(page, '36b-spalten-breiten');

  // Pixelfed-Sammlungen im Profil und als eigene Seite
  await go(page, '/profile/acc_px/42');
  await page.getByRole('tab', { name: 'Sammlungen' }).click();
  await page.getByText('Nachthimmel 2026').first().click();
  await page.getByText('Meine besten Sternenfotos').first().waitFor();
  await page.locator('.pf-grid-item img').first().waitFor();
  await shot(page, '37-pixelfed-sammlung');
}, v100Seed);

await run('dunkel-schmal', { width: 900, height: 1000 }, 'dark', async (page) => {
  await page.getByText('Gestern Abend die Milchstraße').first().waitFor();
  await page.waitForTimeout(400);
  await shot(page, '12-home-dunkel-schmal');
});

await run('kompakt', { width: 420, height: 860 }, 'light', async (page) => {
  await page.getByText('Gestern Abend die Milchstraße').first().waitFor();
  await page.waitForTimeout(400);
  await shot(page, '13-kompaktes-fenster');
});

await run('netzwerke', { width: 1360, height: 900 }, 'light', async (page) => {
  // Gemeinsamer Feed aus Lemmy, PeerTube und Misskey
  await page.getByText('Welches Teleskop für Einsteiger?').first().waitFor();
  await page.getByText('Polarlichter im Zeitraffer').first().waitFor();
  await page.getByText('perfekte Bedingungen').first().waitFor();
  await page.waitForTimeout(400);
  await shot(page, '15-neue-netzwerke');

  // PeerTube-Video spielt im Feed (eingebetteter Player der Instanz)
  await page.locator('.post', { hasText: 'Polarlichter' }).locator('.link-card').first().click();
  await page.locator('.post', { hasText: 'Polarlichter' }).locator('.embed-frame iframe').first().waitFor({ state: 'attached' });

  // Lemmy: Upvote
  const up = page.locator('.post', { hasText: 'Welches Teleskop' }).locator('.action.upvote').first();
  await up.click();
  await page.locator('.post', { hasText: 'Welches Teleskop' }).locator('.action.upvote.on').first().waitFor();

  // Lemmy-Community öffnen und abonnieren
  await page.locator('.post', { hasText: 'Welches Teleskop' }).getByRole('link', { name: 'Astronomie' }).first().click();
  await page.getByText('Alles über Sterne').first().waitFor();
  await page.getByRole('button', { name: 'Abonnieren' }).click();
  await shot(page, '16-lemmy-community');

  // Feeds-Seite bietet Community-Suche an
  await go(page, '/feeds');
  await page.getByText('Communities entdecken').first().waitFor();

  // Nachrichten: PeerTube hat keine Direktnachrichten
  await go(page, '/messages');
  await page.getByText('Nachrichten').first().waitFor();
  if (await page.locator('.chip', { hasText: 'ich@tube.test' }).count()) throw new Error('PeerTube-Konto erscheint bei Nachrichten');

  // Lemmy-Moderation: Menü am Beitrag und Meldungen
  await go(page, '/');
  const lemmyPost = page.locator('.post', { hasText: 'Welches Teleskop' }).first();
  await lemmyPost.waitFor();
  await lemmyPost.getByRole('button', { name: 'Weitere Optionen' }).click();
  await page.getByText('Moderation · Astronomie').first().waitFor();
  await page.getByText('In Community anheften').first().waitFor();
  await page.keyboard.press('Escape');
  await go(page, '/reports/acc_l');
  await page.getByText('Werbung für einen Online-Shop').first().waitFor();
  await page.getByText('Günstige Teleskope').first().waitFor();
  await shot(page, '16b-lemmy-meldungen');

  // PeerTube: Livestream-Zugangsdaten
  await go(page, '/live/acc_p');
  await page.getByText('Server-URL (RTMP)').first().waitFor();
  await page.getByText('rtmp://tube.test:1935/live').first().waitFor();
  await page.getByText('wartet auf deinen Stream').first().waitFor();
  await shot(page, '16c-peertube-livestreams');

  // Konto hinzufügen: alle Netzwerke wählbar
  await go(page, '/accounts/add');
  for (const n of ['Spark', 'Skylight', 'Misskey', 'Lemmy & PieFed', 'PeerTube']) await page.getByText(n, { exact: true }).first().waitFor();
  await shot(page, '17-konto-hinzufuegen');
}, networksSeed);

await run('leer', { width: 1280, height: 860 }, 'light', async (page) => {
  await page.getByText('Willkommen bei FeedSpace').first().waitFor();
  await shot(page, '14-willkommen');
}, {});

if (errors.length) {
  console.error('Fehler in der App:\n' + errors.join('\n'));
  process.exit(1);
}
console.log(`✓ Rauchtest der Desktop-App erfolgreich – Screenshots in ${OUT}`);

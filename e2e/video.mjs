#!/usr/bin/env node
/**
 * Videotest der Desktop-App: Ein Mastodon-Video (MP4) und ein Bluesky-Video (HLS)
 * müssen in der App tatsächlich abspielen (Wiedergabezeit läuft, kein Fehler).
 *
 *   npm run build && xvfb-run -a node e2e/video.mjs [ausgabeordner]
 */
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron } = await import('playwright-core');
const electronPath = require('electron');
const here = dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2] ?? 'test-results/video';
mkdirSync(OUT, { recursive: true });

const REAL = process.env.VIDEO_REAL === '1';
const MP4 = REAL ? 'https://files.mastodon.social/media_attachments/files/116/839/714/054/675/941/original/3ae728d2fb7bb7f8.mp4' : 'https://media.test/test.mp4';
const HLS = REAL
  ? 'https://video.bsky.app/watch/did%3Aplc%3Az72i7hdynmk6r22z27h6tvur/bafkreiapzmyzxc72yow7zhko4fgykat7ppbcvnz4wv7okwcwnesbasy5um/playlist.m3u8'
  : 'https://video.test/master.m3u8';
const fx = (f) => readFileSync(join(here, 'fixtures', f)).toString('base64');
const now = Date.now();
const ago = (m) => new Date(now - m * 60_000).toISOString();

const acct = { id: '9', username: 'vera', acct: 'vera', display_name: 'Vera Video', avatar: '', url: 'https://masto.test/@vera', emojis: [] };
const status = {
  id: '500',
  uri: 'https://masto.test/users/vera/statuses/500',
  url: 'https://masto.test/@vera/500',
  created_at: ago(3),
  account: acct,
  content: '<p>Mastodon-Video</p>',
  visibility: 'public',
  media_attachments: [{ id: 'v1', type: 'video', url: MP4, preview_url: '', description: 'Testbild', meta: { original: { width: 320, height: 240 } } }],
  emojis: [], tags: [], mentions: [], replies_count: 0, reblogs_count: 0, favourites_count: 0,
};
const bAuthor = { did: 'did:plc:vid', handle: 'vid.bsky.social', displayName: 'Bluesky-Video' };
const bPost = {
  uri: 'at://did:plc:vid/app.bsky.feed.post/v1',
  cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm',
  author: bAuthor,
  record: { $type: 'app.bsky.feed.post', text: 'Bluesky-Video', createdAt: ago(5) },
  embed: { $type: 'app.bsky.embed.video#view', cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm', playlist: HLS, thumbnail: 'https://video.test/thumb.jpg', aspectRatio: { width: 320, height: 240 } },
  indexedAt: ago(5), replyCount: 0, repostCount: 0, likeCount: 0, quoteCount: 0, viewer: {}, labels: [],
};

const J = (b) => ({ type: 'application/json', body: JSON.stringify(b) });
const routes = {
  'masto.test/api/v1/timelines/home': { ...J([status]), paged: true },
  'masto.test/api/v1/notifications/unread_count': J({ count: 0 }),
  'bsky.test/xrpc/com.atproto.server.refreshSession': J({ did: 'did:plc:me', handle: 'ich.bsky.social', accessJwt: 'a2', refreshJwt: 'r2', active: true }),
  'bsky.test/xrpc/com.atproto.server.getSession': J({ did: 'did:plc:me', handle: 'ich.bsky.social', active: true }),
  'bsky.test/xrpc/app.bsky.actor.getPreferences': J({ preferences: [] }),
  'bsky.test/xrpc/app.bsky.feed.getTimeline': J({ feed: [{ post: bPost }] }),
  'bsky.test/xrpc/app.bsky.notification.getUnreadCount': J({ count: 0 }),
  // Wie beim echten Dienst: Dateien mit passenden Inhaltstypen, HLS mit CORS
  'media.test/test.mp4': { type: 'video/mp4', b64: fx('test.mp4') },
  'video.test/master.m3u8': { type: 'application/vnd.apple.mpegurl', b64: fx('master.m3u8'), cors: true },
  'video.test/playlist.m3u8': { type: 'application/vnd.apple.mpegurl', b64: fx('playlist.m3u8'), cors: true },
  'video.test/seg0.ts': { type: 'video/mp2t', b64: fx('seg0.ts'), cors: true },
};

const seed = {
  'fs.accounts': {
    state: {
      accounts: [
        { id: 'acc_b', protocol: 'atproto', software: 'bluesky', server: 'bsky.test', userId: 'did:plc:me', handle: 'ich.bsky.social', displayName: 'Ich', color: '#3b82f6', addedAt: ago(100), atproto: { service: 'https://bsky.test', session: { did: 'did:plc:me', handle: 'ich.bsky.social', accessJwt: 'a', refreshJwt: 'r', active: true } } },
        { id: 'acc_m', protocol: 'activitypub', software: 'mastodon', server: 'masto.test', userId: '1', handle: 'ich@masto.test', displayName: 'Ich', color: '#8b5cf6', addedAt: ago(100), activitypub: { instance: 'https://masto.test', accessToken: 't' }, limits: { maxChars: 500, maxMedia: 4 } },
      ],
    },
    version: 1,
  },
};

const profile = mkdtempSync(join(tmpdir(), 'feedspace-video-'));
const app = await _electron.launch({ executablePath: electronPath, args: ['.', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])], env: { ...process.env, FEEDSPACE_USER_DATA: profile } });
const problems = [];
try {
  await app.evaluate(({ protocol, net }, routes) => {
    protocol.handle('https', (req) => {
      const u = new URL(req.url);
      const hit = routes[u.host + u.pathname];
      // Echte Medienserver durchreichen
      if (!hit && !u.host.endsWith('.test')) return net.fetch(req, { bypassCustomProtocolHandlers: true });
      if (!hit) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
      const body = hit.b64 ? Buffer.from(hit.b64, 'base64') : hit.paged && u.searchParams.has('max_id') ? '[]' : hit.body;
      const headers = { 'content-type': hit.type };
      if (hit.cors || !hit.b64) headers['access-control-allow-origin'] = '*';
      return new Response(body, { status: 200, headers });
    });
  }, routes);
  const page = await app.firstWindow();
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && problems.push(`Konsole: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`Seitenfehler: ${e.message}`));
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate((s) => {
    localStorage.clear();
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v));
    localStorage.setItem('fs.settings', JSON.stringify({ state: { autoplayVideos: false }, version: 1 }));
  }, seed);
  await page.reload();

  for (const label of ['Mastodon-Video', 'Bluesky-Video']) {
    const post = page.locator('.post', { hasText: label }).first();
    await post.waitFor({ timeout: 15_000 });
    // Wie ein Mensch: auf das Vorschaubild klicken, dann auf „Abspielen“
    const poster = post.locator('.video-poster-btn');
    if (await poster.count()) await poster.click();
    const video = post.locator('video').first();
    await video.waitFor({ state: 'attached', timeout: 10_000 });
    await page.waitForTimeout(800);
    const afterPoster = await video.evaluate((v) => ({ paused: v.paused, muted: v.muted, time: v.currentTime }));
    console.log(label, 'nach Klick aufs Vorschaubild:', JSON.stringify(afterPoster));
    if (afterPoster.paused) problems.push(`${label}: Klick auf „Abspielen“ startet das Video nicht`);
    if (afterPoster.muted) problems.push(`${label}: per Klick gestartetes Video läuft stumm`);
    if (afterPoster.paused) {
      // Wie ein Mensch: ins Video klicken
      await video.click();
      await page.waitForTimeout(800);
      const afterClick = await video.evaluate((v) => ({ paused: v.paused, time: v.currentTime }));
      console.log(label, 'nach Klick ins Video:', JSON.stringify(afterClick), 'URL:', page.url());
    }
    const result = await video.evaluate(
      (v) =>
        new Promise((resolve) => {
          const t0 = Date.now();
          const check = () => {
            if (v.currentTime > 0.5 || v.error || Date.now() - t0 > 8000)
              resolve({ time: v.currentTime, ready: v.readyState, error: v.error ? `${v.error.code} ${v.error.message}` : v.dataset.playError, src: v.currentSrc, paused: v.paused });
            else setTimeout(check, 200);
          };
          check();
        }),
    );
    console.log(label, JSON.stringify(result));
    if (!(result.time > 0.5)) problems.push(`${label} spielt nicht ab: ${JSON.stringify(result)}`);
    await page.screenshot({ path: `${OUT}/${label}.png` });
  }
} finally {
  await app.close();
  rmSync(profile, { recursive: true, force: true });
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('✓ Videos spielen in der Desktop-App');

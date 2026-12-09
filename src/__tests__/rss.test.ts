import { describe, expect, it } from 'vitest';
import { discoverFeeds, itemToPost, knownFeedUrl, parseFeed, parseOpml, toOpml } from '../api/rss';
import type { RssFeed } from '../api/types';

const RSS2 = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
  <title>Beispiel-Podcast</title>
  <link>https://example.org/</link>
  <description>Ein Test</description>
  <image><url>https://example.org/logo.png</url></image>
  <item>
    <title>Folge 2 &amp; mehr</title>
    <link>https://example.org/2</link>
    <guid>ep-2</guid>
    <pubDate>Tue, 10 Nov 2026 08:00:00 +0100</pubDate>
    <dc:creator>Erika</dc:creator>
    <description>Kurz</description>
    <content:encoded><![CDATA[<p>Langer <b>Text</b> <img src="/bild.jpg"><script>alert(1)</script></p>]]></content:encoded>
    <enclosure url="https://cdn.example.org/ep2.mp3" type="audio/mpeg" length="123"/>
    <itunes:duration>01:02:03</itunes:duration>
    <category>Technik</category>
  </item>
  <item>
    <title>Folge 1</title>
    <link>https://example.org/1</link>
    <pubDate>Mon, 09 Nov 2026 08:00:00 GMT</pubDate>
    <media:content url="https://example.org/foto.jpg" medium="image" width="800" height="600"/>
  </item>
</channel></rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
  <title>Kanal</title>
  <link rel="alternate" href="https://www.youtube.com/channel/UC123"/>
  <entry>
    <id>yt:video:abc</id>
    <yt:videoId>abcdefghijk</yt:videoId>
    <title>Ein Video</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=abcdefghijk"/>
    <published>2026-11-01T10:00:00+00:00</published>
    <media:group><media:description>Beschreibung</media:description><media:thumbnail url="https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg"/></media:group>
  </entry>
  <entry>
    <id>urn:2</id>
    <title type="html">Hallo &lt;em&gt;Welt&lt;/em&gt;</title>
    <link href="/posts/2"/>
    <updated>2026-11-02T10:00:00Z</updated>
    <content type="html">&lt;p&gt;Inhalt&lt;/p&gt;</content>
  </entry>
</feed>`;

const feed: RssFeed = { id: 'rss_1', url: 'https://example.org/feed.xml', title: 'Beispiel', color: '#f00', addedAt: '' };

describe('RSS-Parser', () => {
  it('liest RSS 2.0 mit Podcast-Enclosure, content:encoded und Medien', () => {
    const f = parseFeed(RSS2, feed.url);
    expect(f.title).toBe('Beispiel-Podcast');
    expect(f.icon).toBe('https://example.org/logo.png');
    expect(f.items).toHaveLength(2);
    const [a, b] = f.items;
    expect(a.title).toBe('Folge 2 & mehr');
    expect(a.guid).toBe('ep-2');
    expect(a.author).toBe('Erika');
    expect(a.published).toBe('2026-11-10T07:00:00.000Z');
    expect(a.media[0]).toMatchObject({ type: 'audio', url: 'https://cdn.example.org/ep2.mp3', durationSec: 3723 });
    expect(a.categories).toEqual(['Technik']);
    expect(b.media[0]).toMatchObject({ type: 'image', width: 800, height: 600 });
  });

  it('bereinigt HTML und macht relative URLs absolut', () => {
    const f = parseFeed(RSS2, feed.url);
    const post = itemToPost(feed, f, f.items[0]);
    expect(post.content.html).not.toContain('<script');
    expect(post.content.html).toContain('https://example.org/bild.jpg');
    expect(post.protocol).toBe('rss');
    expect(post.key).toBe('rss_1|ep-2');
    expect(post.title).toBe('Folge 2 & mehr');
  });

  it('liest Atom inkl. YouTube-Videos als abspielbare Karte', () => {
    const f = parseFeed(ATOM, 'https://www.youtube.com/feeds/videos.xml?channel_id=UC123');
    expect(f.items).toHaveLength(2);
    const yt = itemToPost(feed, f, f.items[0]);
    expect(yt.card?.embedUrl).toContain('youtube-nocookie.com/embed/abcdefghijk');
    expect(yt.media).toHaveLength(0);
    expect(f.items[1].title).toBe('Hallo Welt');
    expect(f.items[1].link).toBe('https://www.youtube.com/posts/2');
  });

  it('liest JSON Feed', () => {
    const json = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'JSON',
      items: [{ id: '1', url: 'https://x.org/1', content_text: 'Hallo\nWelt', date_published: '2026-01-01T00:00:00Z', attachments: [{ url: 'https://x.org/a.mp3', mime_type: 'audio/mpeg' }] }],
    });
    const f = parseFeed(json, 'https://x.org/feed.json');
    expect(f.items[0].html).toBe('Hallo<br>Welt');
    expect(f.items[0].media[0].type).toBe('audio');
  });

  it('findet Feeds in HTML-Seiten und kennt Plattform-Feeds', () => {
    const html = '<html><head><link rel="alternate" type="application/rss+xml" title="Blog" href="/feed/"></head></html>';
    expect(discoverFeeds(html, 'https://blog.example.com/post')).toEqual([{ url: 'https://blog.example.com/feed/', title: 'Blog' }]);
    expect(knownFeedUrl('https://www.reddit.com/r/de/')).toBe('https://www.reddit.com/r/de/.rss');
    expect(knownFeedUrl('https://github.com/owner/repo')).toBe('https://github.com/owner/repo/releases.atom');
    expect(knownFeedUrl('https://mastodon.social/@Gargron')).toBe('https://mastodon.social/@Gargron.rss');
  });

  it('exportiert und importiert OPML mit Ordnern', () => {
    const opml = toOpml([
      { ...feed, folder: 'Tech' },
      { ...feed, id: 'b', url: 'https://b.org/rss', title: 'B & C' },
    ]);
    const back = parseOpml(opml);
    expect(back).toEqual([
      { url: 'https://example.org/feed.xml', title: 'Beispiel', siteUrl: undefined, folder: 'Tech' },
      { url: 'https://b.org/rss', title: 'B & C', siteUrl: undefined, folder: undefined },
    ]);
  });
});

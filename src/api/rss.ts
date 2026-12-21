/* eslint-disable @typescript-eslint/no-explicit-any */
import { fingerprint, isFeedKnown, isFutureDated, markFeedFetched, rssPosition, type RssPositionOptions } from '../lib/futureItems';
import type { Page, RssFeed, UMedia, UPost } from './types';
import { fetchCrossOrigin, hostOf } from '../lib/http';
import { htmlToText, sanitizeHtml } from '../lib/html';
import { detectEmbed, directMediaType } from '../lib/embeds';

export interface ParsedFeed {
  title: string;
  siteUrl?: string;
  description?: string;
  icon?: string;
  items: ParsedItem[];
}

export interface ParsedItem {
  guid: string;
  title: string;
  link?: string;
  html: string;
  summary?: string;
  author?: string;
  published?: string;
  updated?: string;
  media: UMedia[];
  categories: string[];
  commentsUrl?: string;
}

const MEDIA_NS = 'http://search.yahoo.com/mrss/';
const CONTENT_NS = 'http://purl.org/rss/1.0/modules/content/';
const DC_NS = 'http://purl.org/dc/elements/1.1/';
const ITUNES_NS = 'http://www.itunes.com/dtds/podcast-1.0.dtd';
const YT_NS = 'http://www.youtube.com/xml/schemas/2015';

function text(el: Element | null | undefined): string {
  return el?.textContent?.trim() ?? '';
}

function child(el: Element, name: string, ns?: string): Element | null {
  for (const c of Array.from(el.children)) {
    if (ns ? c.namespaceURI === ns && c.localName === name : c.localName === name && (!c.namespaceURI || c.namespaceURI === el.namespaceURI || c.prefix === null)) return c;
  }
  return null;
}

function children(el: Element, name: string, ns?: string): Element[] {
  return Array.from(el.children).filter((c) => c.localName === name && (!ns || c.namespaceURI === ns));
}

const GERMAN_MONTHS: Record<string, string> = { mär: 'Mar', mrz: 'Mar', mai: 'May', okt: 'Oct', dez: 'Dec' };

export function toIso(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return new Date(t).toISOString();
  // RFC-822-Varianten mit deutschen Monats-/Tagesnamen und Zeitzonen
  const cleaned = s
    .replace(/\b(MESZ|CEST)\b/, '+0200')
    .replace(/\b(MEZ|CET)\b/, '+0100')
    .replace(/^\s*(Mo|Di|Mi|Do|Fr|Sa|So)[a-z]*\.?,\s*/i, '')
    .replace(/\b(Mär|Mrz|Mai|Okt|Dez)[a-z]*\.?/gi, (m) => GERMAN_MONTHS[m.slice(0, 3).toLowerCase()] ?? m)
    .replace(/\b(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\b/, (_, d, mo, y) => `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`);
  const t2 = Date.parse(cleaned);
  return Number.isNaN(t2) ? undefined : new Date(t2).toISOString();
}

function parseDuration(s: string): number | undefined {
  if (!s) return undefined;
  if (/^\d+$/.test(s)) return Number(s);
  const parts = s.split(':').map(Number);
  if (parts.some(Number.isNaN)) return undefined;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function mediaType(mime: string | null, url: string, medium?: string | null): UMedia['type'] {
  const m = (mime ?? '').toLowerCase();
  if (medium === 'image' || m.startsWith('image/')) return 'image';
  if (medium === 'video' || m.startsWith('video/')) return 'video';
  if (medium === 'audio' || m.startsWith('audio/')) return 'audio';
  return directMediaType(url) ?? 'unknown';
}

/** Medien aus <enclosure>, <media:content>, <media:group>, <media:thumbnail>, iTunes und YouTube */
function extractMedia(item: Element, base: string): UMedia[] {
  const out: UMedia[] = [];
  const seen = new Set<string>();
  const abs = (u: string) => {
    try {
      return new URL(u, base).toString();
    } catch {
      return u;
    }
  };
  const duration = parseDuration(text(child(item, 'duration', ITUNES_NS)));
  const itunesImage = child(item, 'image', ITUNES_NS)?.getAttribute('href') ?? undefined;
  let thumb: string | undefined =
    child(item, 'thumbnail', MEDIA_NS)?.getAttribute('url') ?? child(child(item, 'group', MEDIA_NS) ?? item, 'thumbnail', MEDIA_NS)?.getAttribute('url') ?? itunesImage ?? undefined;
  if (thumb) thumb = abs(thumb);

  // YouTube-Kanal-Feeds
  const ytId = text(child(item, 'videoId', YT_NS));
  if (ytId) {
    out.push({
      type: 'video',
      url: `https://www.youtube.com/watch?v=${ytId}`,
      previewUrl: thumb ?? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      width: 16,
      height: 9,
      mime: 'text/html',
    });
    return out;
  }

  for (const enc of children(item, 'enclosure')) {
    const url = enc.getAttribute('url') ?? enc.getAttribute('href');
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const type = mediaType(enc.getAttribute('type'), url);
    out.push({ type, url: abs(url), mime: enc.getAttribute('type') ?? undefined, durationSec: duration, previewUrl: type !== 'image' ? thumb : undefined });
  }
  const contents = [...children(item, 'content', MEDIA_NS), ...children(child(item, 'group', MEDIA_NS) ?? item, 'content', MEDIA_NS)];
  for (const mc of contents) {
    const url = mc.getAttribute('url');
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const type = mediaType(mc.getAttribute('type'), url, mc.getAttribute('medium'));
    if (type === 'unknown') continue;
    out.push({
      type,
      url: abs(url),
      mime: mc.getAttribute('type') ?? undefined,
      width: Number(mc.getAttribute('width')) || undefined,
      height: Number(mc.getAttribute('height')) || undefined,
      durationSec: Number(mc.getAttribute('duration')) || duration,
      alt: text(child(mc, 'description', MEDIA_NS)) || text(child(mc, 'title', MEDIA_NS)) || undefined,
      previewUrl: type !== 'image' ? thumb : undefined,
    });
  }
  // Atom: <link rel="enclosure">
  for (const l of children(item, 'link')) {
    if (l.getAttribute('rel') !== 'enclosure') continue;
    const url = l.getAttribute('href');
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ type: mediaType(l.getAttribute('type'), url), url: abs(url), mime: l.getAttribute('type') ?? undefined, previewUrl: thumb });
  }
  if (!out.some((m) => m.type === 'image') && thumb && !out.some((m) => m.previewUrl === thumb)) {
    out.unshift({ type: 'image', url: thumb });
  }
  return out;
}

export function parseFeed(xmlOrJson: string, feedUrl: string): ParsedFeed {
  const trimmed = xmlOrJson.trim();
  if (trimmed.startsWith('{')) return parseJsonFeed(JSON.parse(trimmed), feedUrl);
  const doc = new DOMParser().parseFromString(trimmed, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    // Manche Feeds sind kein valides XML – als HTML versuchen
    const htmlDoc = new DOMParser().parseFromString(trimmed, 'text/html');
    if (htmlDoc.querySelector('rss, feed, channel')) return parseXmlDoc(htmlDoc.documentElement, feedUrl);
    throw new Error('Der Feed konnte nicht gelesen werden (ungültiges XML).');
  }
  return parseXmlDoc(doc.documentElement, feedUrl);
}

function parseXmlDoc(root: Element, feedUrl: string): ParsedFeed {
  const name = root.localName.toLowerCase();
  if (name === 'feed') return parseAtom(root, feedUrl);
  if (name === 'rss' || name === 'rdf' || root.querySelector('channel')) return parseRss(root, feedUrl);
  throw new Error('Unbekanntes Feed-Format.');
}

function parseRss(root: Element, feedUrl: string): ParsedFeed {
  const channel = root.getElementsByTagName('channel')[0] ?? root;
  const siteUrl = text(child(channel, 'link')) || undefined;
  const base = siteUrl || feedUrl;
  // RSS 1.0 (RDF): Items liegen neben dem Channel
  const itemEls = Array.from(root.getElementsByTagName('item'));
  const items: ParsedItem[] = itemEls.map((item) => {
    const link = text(child(item, 'link')) || child(item, 'guid')?.textContent?.trim() || undefined;
    const encoded = text(child(item, 'encoded', CONTENT_NS));
    const desc = text(child(item, 'description'));
    const html = encoded || desc || text(child(item, 'summary', ITUNES_NS));
    const guid = text(child(item, 'guid')) || link || item.getAttribute('rdf:about') || text(child(item, 'title'));
    return {
      guid,
      title: htmlToText(text(child(item, 'title'))),
      link: link ? safeAbs(link, base) : undefined,
      html,
      summary: encoded && desc ? desc : undefined,
      author: text(child(item, 'creator', DC_NS)) || text(child(item, 'author')) || text(child(item, 'author', ITUNES_NS)) || undefined,
      published: toIso(text(child(item, 'pubDate')) || text(child(item, 'date', DC_NS))),
      media: extractMedia(item, base),
      categories: children(item, 'category').map((c) => text(c)).filter(Boolean),
      commentsUrl: text(child(item, 'comments')) || undefined,
    };
  });
  const image = child(channel, 'image');
  return {
    title: htmlToText(text(child(channel, 'title'))) || hostOf(feedUrl),
    siteUrl,
    description: htmlToText(text(child(channel, 'description'))) || undefined,
    icon: (image && text(child(image, 'url'))) || child(channel, 'image', ITUNES_NS)?.getAttribute('href') || undefined,
    items,
  };
}

function parseAtom(root: Element, feedUrl: string): ParsedFeed {
  const linkOf = (el: Element, rel = 'alternate') => {
    const links = children(el, 'link');
    const l = links.find((x) => (x.getAttribute('rel') ?? 'alternate') === rel && (!x.getAttribute('type') || x.getAttribute('type')?.includes('html'))) ?? links.find((x) => (x.getAttribute('rel') ?? 'alternate') === rel);
    return l?.getAttribute('href') ?? undefined;
  };
  const siteUrl = linkOf(root);
  const base = siteUrl ? safeAbs(siteUrl, feedUrl) : feedUrl;
  const items: ParsedItem[] = children(root, 'entry').map((entry) => {
    const content = child(entry, 'content');
    const summary = child(entry, 'summary');
    const contentHtml = content ? (content.getAttribute('type') === 'xhtml' ? content.innerHTML : text(content)) : '';
    const summaryHtml = summary ? (summary.getAttribute('type') === 'xhtml' ? summary.innerHTML : text(summary)) : '';
    const mediaGroup = child(entry, 'group', MEDIA_NS);
    const mediaDesc = mediaGroup ? text(child(mediaGroup, 'description', MEDIA_NS)) : '';
    const link = linkOf(entry);
    const author = child(entry, 'author');
    return {
      guid: text(child(entry, 'id')) || link || text(child(entry, 'title')),
      title: htmlToText(text(child(entry, 'title'))),
      link: link ? safeAbs(link, base) : undefined,
      html: contentHtml || summaryHtml || (mediaDesc ? mediaDesc.replace(/\n/g, '<br>') : ''),
      summary: contentHtml && summaryHtml ? summaryHtml : undefined,
      author: author ? text(child(author, 'name')) : undefined,
      published: toIso(text(child(entry, 'published')) || text(child(entry, 'updated'))),
      updated: toIso(text(child(entry, 'updated'))),
      media: extractMedia(entry, base),
      categories: children(entry, 'category').map((c) => c.getAttribute('label') ?? c.getAttribute('term') ?? '').filter(Boolean),
    };
  });
  return {
    title: htmlToText(text(child(root, 'title'))) || hostOf(feedUrl),
    siteUrl: siteUrl ? safeAbs(siteUrl, feedUrl) : undefined,
    description: htmlToText(text(child(root, 'subtitle'))) || undefined,
    icon: text(child(root, 'icon')) || text(child(root, 'logo')) || undefined,
    items,
  };
}

function parseJsonFeed(j: any, feedUrl: string): ParsedFeed {
  return {
    title: j.title ?? hostOf(feedUrl),
    siteUrl: j.home_page_url,
    description: j.description,
    icon: j.icon ?? j.favicon,
    items: (j.items ?? []).map((it: any) => ({
      guid: String(it.id ?? it.url),
      title: it.title ?? '',
      link: it.url ?? it.external_url,
      html: it.content_html ?? (it.content_text ? escapeText(it.content_text) : '') ?? '',
      summary: it.summary,
      author: it.authors?.[0]?.name ?? it.author?.name,
      published: toIso(it.date_published ?? it.date_modified),
      updated: toIso(it.date_modified),
      media: [
        ...(it.image ? [{ type: 'image' as const, url: it.image }] : []),
        ...(it.attachments ?? []).map((a: any) => ({
          type: mediaType(a.mime_type, a.url),
          url: a.url,
          mime: a.mime_type,
          durationSec: a.duration_in_seconds,
          alt: a.title,
        })),
      ],
      categories: it.tags ?? [],
    })),
  };
}

function escapeText(s: string): string {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!).replace(/\n/g, '<br>');
}

function safeAbs(u: string, base: string): string {
  try {
    return new URL(u, base).toString();
  } catch {
    return u;
  }
}

/** Findet Feed-Links in einer HTML-Seite (<link rel="alternate" type="application/rss+xml">) */
export function discoverFeeds(html: string, pageUrl: string): { url: string; title: string }[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: { url: string; title: string }[] = [];
  doc.querySelectorAll('link[rel~="alternate"], link[rel~="feed"]').forEach((l) => {
    const type = (l.getAttribute('type') ?? '').toLowerCase();
    const href = l.getAttribute('href');
    if (!href) return;
    if (/(rss|atom|feed)\+xml|application\/feed\+json|application\/json/.test(type) || l.getAttribute('rel')?.includes('feed')) {
      if (type === 'application/json' && !/feed/i.test(href)) return;
      out.push({ url: safeAbs(href, pageUrl), title: l.getAttribute('title') ?? '' });
    }
  });
  // YouTube-Kanalseiten
  const yt = html.match(/"(?:channelId|externalId)":"(UC[\w-]{22})"/);
  if (yt && /youtube\.com/.test(pageUrl) && !out.length) {
    out.push({ url: `https://www.youtube.com/feeds/videos.xml?channel_id=${yt[1]}`, title: 'YouTube-Kanal' });
  }
  return dedupeBy(out, (x) => x.url);
}

function dedupeBy<T>(arr: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  return arr.filter((x) => {
    const k = key(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Bekannte Feed-Adressen für Plattformen ohne Autodiscovery */
export function knownFeedUrl(input: string): string | undefined {
  try {
    const u = new URL(input);
    const h = u.hostname.replace(/^www\./, '');
    if (h === 'reddit.com' && u.pathname.startsWith('/r/')) return `https://www.reddit.com${u.pathname.replace(/\/$/, '')}/.rss`;
    if (h === 'youtube.com' && u.pathname.startsWith('/channel/')) return `https://www.youtube.com/feeds/videos.xml?channel_id=${u.pathname.split('/')[2]}`;
    if (h === 'youtube.com' && u.searchParams.get('list')) return `https://www.youtube.com/feeds/videos.xml?playlist_id=${u.searchParams.get('list')}`;
    if (h === 'github.com' && u.pathname.split('/').filter(Boolean).length === 2) return `https://github.com${u.pathname.replace(/\/$/, '')}/releases.atom`;
    if (h === 'bsky.app' && u.pathname.startsWith('/profile/')) return `https://bsky.app${u.pathname.replace(/\/$/, '')}/rss`;
    if (/^\/@[\w.]+\/?$/.test(u.pathname)) return `${u.origin}${u.pathname.replace(/\/$/, '')}.rss`; // Mastodon-Profile
  } catch {
    /* keine URL */
  }
  return undefined;
}

export interface FeedCandidate {
  url: string;
  title: string;
  feed?: ParsedFeed;
}

/** Ermittelt aus einer beliebigen Eingabe (Feed-URL oder Webseite) die abonnierbaren Feeds. */
export async function findFeeds(input: string): Promise<FeedCandidate[]> {
  let url = input.trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const known = knownFeedUrl(url);
  if (known) url = known;
  const res = await fetchCrossOrigin(url, { headers: { Accept: 'application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, text/html;q=0.8, */*;q=0.5' } });
  if (!res.ok) throw new Error(`Seite konnte nicht geladen werden (HTTP ${res.status}).`);
  const body = await res.text();
  const ct = res.headers.get('content-type') ?? '';
  const looksLikeFeed = /xml|rss|atom|feed\+json/.test(ct) || /^\s*(<\?xml|<rss|<feed|<rdf:RDF|\{\s*"version"\s*:\s*"https:\/\/jsonfeed)/i.test(body);
  if (looksLikeFeed && !/<html[\s>]/i.test(body.slice(0, 500))) {
    const feed = parseFeed(body, url);
    return [{ url, title: feed.title, feed }];
  }
  const found = discoverFeeds(body, url);
  if (!found.length) {
    // Übliche Pfade ausprobieren
    const origin = new URL(url).origin;
    for (const path of ['/feed', '/rss', '/feed.xml', '/rss.xml', '/atom.xml', '/index.xml', '/feed.json']) {
      try {
        const r = await fetchCrossOrigin(origin + path, {}, 8000);
        if (!r.ok) continue;
        const t = await r.text();
        const feed = parseFeed(t, origin + path);
        return [{ url: origin + path, title: feed.title, feed }];
      } catch {
        /* weiter */
      }
    }
    throw new Error('Auf dieser Seite wurde kein RSS-/Atom-Feed gefunden.');
  }
  return found;
}

export async function fetchFeed(url: string): Promise<ParsedFeed> {
  const res = await fetchCrossOrigin(url, { headers: { Accept: 'application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml, */*;q=0.5' } });
  if (!res.ok) throw new Error(`Feed konnte nicht geladen werden (HTTP ${res.status}).`);
  return parseFeed(await res.text(), url);
}

// ---------------------------------------------------------------------------
// Umwandlung in Beiträge
// ---------------------------------------------------------------------------

export function itemToPost(feed: RssFeed, parsed: ParsedFeed, item: ParsedItem, opts: RssPositionOptions = {}): UPost {
  const base = item.link ?? parsed.siteUrl ?? feed.url;
  const html = sanitizeHtml(item.html, { allowMedia: true, baseUrl: base });
  const text = htmlToText(html);
  // Bilder aus dem Inhalt übernehmen, wenn keine Medien angegeben sind
  let media = item.media;
  if (!media.length) {
    const m = html.match(/<img[^>]+src="([^"]+)"/i);
    if (m) media = [{ type: 'image', url: m[1].replace(/&amp;/g, '&') }];
  }
  const ytMedia = media.find((m) => m.mime === 'text/html' && detectEmbed(m.url));
  const key = `${feed.id}|${item.guid}`;
  const claimed = item.published ?? item.updated;
  // Datumsgedächtnis: vordatierte, nachträglich verschobene, undatierte und überarbeitete Einträge
  const pos = rssPosition(key, claimed, fingerprint(item.title, text), Date.now(), opts);
  const sortAt = pos.sortAt;
  const createdAt = pos.shownAt ?? sortAt;
  const editedAt =
    pos.revisedAt ??
    (item.updated && item.published && item.updated !== item.published && !isFutureDated(item.updated) && Date.parse(item.updated) > Date.parse(createdAt) ? item.updated : undefined);
  const categories = item.categories.slice(0, 3).join(' · ');
  return {
    key,
    sourceId: feed.id,
    protocol: 'rss',
    id: item.guid,
    canonical: item.link ?? key,
    url: item.link,
    author: {
      id: feed.id,
      handle: hostOf(parsed.siteUrl ?? feed.url),
      displayName: item.author ? `${feed.title} · ${item.author}` : feed.title,
      avatar: feed.icon,
      url: parsed.siteUrl ?? feed.siteUrl,
    },
    createdAt,
    sortAt,
    editedAt,
    revisedAt: pos.revisedAt,
    title: item.title || undefined,
    content: { html, text },
    media: ytMedia ? [] : media,
    card: ytMedia
      ? { url: ytMedia.url, title: item.title, image: ytMedia.previewUrl, embedUrl: detectEmbed(ytMedia.url)?.embedUrl, providerName: 'YouTube' }
      : undefined,
    isReply: false,
    counts: { replies: 0, reposts: 0, likes: 0 },
    viewer: {},
    reason: pos.revisedAt ? `Artikel überarbeitet${categories ? ` · ${categories}` : ''}` : categories || undefined,
  };
}

/** RSS-Feeds liefern alle Einträge auf einmal → clientseitig blättern */
const cache = new Map<string, { at: number; feed: ParsedFeed }>();
const PAGE = 20;

/**
 * Eine Seite eines RSS-Feeds.
 * @param opts Einstellungen des RSS-Kontos (Sortierung, Überarbeitungen melden)
 */
export async function getRssPage(
  feed: RssFeed,
  cursor?: string,
  maxAgeMs = 5 * 60_000,
  opts: Omit<RssPositionOptions, 'initial'> = {},
): Promise<Page<UPost>> {
  let entry = cache.get(feed.url);
  if (!entry || (!cursor && Date.now() - entry.at > maxAgeMs)) {
    entry = { at: Date.now(), feed: await fetchFeed(feed.url) };
    cache.set(feed.url, entry);
  }
  // Erster Abruf überhaupt: Bestand des Feeds nach seinem Datum einordnen
  const initial = !isFeedKnown(feed.id);
  const posts = entry.feed.items
    .map((it) => itemToPost(feed, entry!.feed, it, { ...opts, initial }))
    .sort((a, b) => Date.parse(b.sortAt) - Date.parse(a.sortAt));
  markFeedFetched(feed.id);
  const offset = Number(cursor ?? 0);
  const slice = posts.slice(offset, offset + PAGE);
  return { items: slice, cursor: offset + PAGE < posts.length ? String(offset + PAGE) : undefined };
}

export function invalidateRss(url?: string) {
  if (url) cache.delete(url);
  else cache.clear();
}

// ---------------------------------------------------------------------------
// OPML
// ---------------------------------------------------------------------------

export function parseOpml(xml: string): { url: string; title: string; siteUrl?: string; folder?: string }[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out: { url: string; title: string; siteUrl?: string; folder?: string }[] = [];
  doc.querySelectorAll('outline[xmlUrl], outline[xmlurl]').forEach((o) => {
    const parent = o.parentElement;
    const folder = parent?.tagName.toLowerCase() === 'outline' ? (parent.getAttribute('title') ?? parent.getAttribute('text') ?? undefined) : undefined;
    out.push({
      url: o.getAttribute('xmlUrl') ?? o.getAttribute('xmlurl')!,
      title: o.getAttribute('title') ?? o.getAttribute('text') ?? '',
      siteUrl: o.getAttribute('htmlUrl') ?? undefined,
      folder,
    });
  });
  return out;
}

export function toOpml(feeds: RssFeed[]): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const byFolder = new Map<string, RssFeed[]>();
  for (const f of feeds) {
    const k = f.folder ?? '';
    byFolder.set(k, [...(byFolder.get(k) ?? []), f]);
  }
  const line = (f: RssFeed, indent: string) =>
    `${indent}<outline type="rss" text="${esc(f.title)}" title="${esc(f.title)}" xmlUrl="${esc(f.url)}"${f.siteUrl ? ` htmlUrl="${esc(f.siteUrl)}"` : ''}/>`;
  const body: string[] = [];
  for (const [folder, list] of byFolder) {
    if (!folder) list.forEach((f) => body.push(line(f, '    ')));
    else {
      body.push(`    <outline text="${esc(folder)}" title="${esc(folder)}">`);
      list.forEach((f) => body.push(line(f, '      ')));
      body.push('    </outline>');
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>FeedSpace – RSS-Abonnements</title>
    <dateCreated>${new Date().toUTCString()}</dateCreated>
  </head>
  <body>
${body.join('\n')}
  </body>
</opml>
`;
}

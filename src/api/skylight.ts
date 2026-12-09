/**
 * Skylight (skylight.social) – Kurzvideo-App im AT Protocol.
 *
 * Skylight hat keine eigene Server-Schnittstelle: Die App (Expo/React Native,
 * auch als Web-App unter skylight.social) spricht direkt mit der Bluesky-AppView
 * und speichert Videos als normale Bluesky-Beiträge (app.bsky.feed.post mit
 * app.bsky.embed.video, Upload über video.bsky.app). Ein Skylight-Konto ist ein
 * Konto im AT Protocol.
 *
 * Eigenheiten, die diese Anbindung aus der Skylight-Web-App übernimmt:
 * - Hauptfeed „Für dich“ ist der Feed-Generator `en-vids` des Skylight-Teams,
 *   „Entdecken“ der Bluesky-Feed „What's Hot“ – jeweils nur Videos.
 * - „Folge ich“ ist die Bluesky-Timeline, gefiltert auf Videos; „Stories“ sind
 *   Videos der letzten 24 Stunden von Personen, denen man folgt (ohne Reposts).
 * - Hashtag- und Suchfeeds nutzen app.bsky.feed.searchPosts, ebenfalls nur Videos.
 * - Als Video gilt ein Beitrag mit app.bsky.embed.video, der kein GIF ist
 *   (presentation „gif“), oder ein Stream.place-Livestream
 *   (Feld `place.stream.livestream` im Beitrag). Livestreams kommen aus dem
 *   Stream.place-Feed `live-streams`.
 * - „Weniger davon“ schickt app.bsky.feed.defs#requestLess an den Feed-Generator.
 * - Eigene Feed-Generatoren können mit der Eigenschaft
 *   `social.skylight.feed.discover` im Generator-Datensatz in Skylight
 *   auffindbar gemacht werden.
 */
import { AtprotoClient } from './atproto';
import type { AuthorFeedFilter, ClientFeatures } from './client';
import type { FeedDescriptor, Page, UPost } from './types';

export const SKYLIGHT_FOR_YOU = 'at://did:plc:uvuzsptk4b22b63xowm62chr/app.bsky.feed.generator/en-vids';
export const BLUESKY_WHATS_HOT = 'at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot';
export const STREAMPLACE_LIVE = 'at://did:plc:rbvrr34edl5ddpuwcubjiost/app.bsky.feed.generator/live-streams';
export const SKYLIGHT_DISCOVER_FLAG = 'social.skylight.feed.discover';

const DAY = 24 * 60 * 60 * 1000;

/** Video im Sinne von Skylight: echtes Video (kein GIF) oder Livestream */
export const isSkylightVideo = (p: UPost) => !!p.live || p.media.some((m) => m.type === 'video');

export class SkylightClient extends AtprotoClient {
  readonly features: ClientFeatures = {
    visibility: false,
    contentWarning: false,
    selfLabels: true,
    polls: false,
    quotes: true,
    edit: false,
    bookmarks: true,
    threadgate: true,
    customFeeds: true,
    hashtagsFollow: false,
    translation: false,
    scheduled: false,
    directMessages: 'chat',
    likesTab: true,
    mediaGrid: true,
    video: true,
    reposts: true,
    votes: false,
    titleRequired: false,
    communityRequired: false,
    mediaRequired: 'video',
    followUsers: true,
    maxChars: 300,
    maxMedia: 1,
  };

  async listFeeds(): Promise<FeedDescriptor[]> {
    const base = await super.listFeeds().catch(() => [] as FeedDescriptor[]);
    const fixed = new Set([SKYLIGHT_FOR_YOU, BLUESKY_WHATS_HOT, STREAMPLACE_LIVE]);
    return [
      { id: 'foryou', uri: SKYLIGHT_FOR_YOU, name: 'Für dich', kind: 'generator', pinned: true, description: 'Der Video-Feed von Skylight' },
      { id: 'videos', name: 'Folge ich', kind: 'home', pinned: true, description: 'Videos von Personen, denen du folgst' },
      { id: 'stories', name: 'Stories', kind: 'home', description: 'Videos der letzten 24 Stunden von Personen, denen du folgst' },
      { id: 'discover', uri: BLUESKY_WHATS_HOT, name: 'Entdecken', kind: 'trending', description: 'Beliebte Videos im AT Protocol' },
      { id: 'live', uri: STREAMPLACE_LIVE, name: 'Live', kind: 'generator', description: 'Laufende Livestreams (Stream.place)' },
      { id: 'videos:likes', name: 'Gelikte Videos', kind: 'likes' },
      // Gespeicherte Custom Feeds und Listen des Kontos – ebenfalls auf Videos gefiltert
      ...base.filter((f) => f.id !== 'home' && f.id !== 'likes' && !fixed.has(f.id)),
    ];
  }

  /** Seiten laden, bis genug passende Beiträge gefunden sind (wie fetchVideosAux in Skylight) */
  private async collect(load: (cursor?: string) => Promise<Page<UPost>>, keep: (p: UPost) => boolean, cursor?: string): Promise<Page<UPost>> {
    const out: UPost[] = [];
    let next = cursor;
    for (let i = 0; i < 6 && out.length < 10; i++) {
      const page = await load(next);
      out.push(...page.items.filter((p) => !p.isReply && keep(p)));
      if (!page.cursor || page.cursor === next) {
        next = undefined;
        break;
      }
      next = page.cursor;
    }
    return { items: out, cursor: next };
  }

  getFeed(feedId: string, cursor?: string): Promise<Page<UPost>> {
    switch (feedId) {
      case 'foryou':
        return this.collect((c) => super.getFeed(SKYLIGHT_FOR_YOU, c), isSkylightVideo, cursor);
      case 'discover':
        return this.collect((c) => super.getFeed(BLUESKY_WHATS_HOT, c), isSkylightVideo, cursor);
      case 'live':
        return this.collect((c) => super.getFeed(STREAMPLACE_LIVE, c), (p) => !!p.live || isSkylightVideo(p), cursor);
      case 'videos':
        return this.collect((c) => super.getFeed('home', c), isSkylightVideo, cursor);
      case 'stories': {
        const since = Date.now() - DAY;
        return this.collect((c) => super.getFeed('home', c), (p) => !p.repostedBy && isSkylightVideo(p) && Date.parse(p.createdAt) >= since, cursor).then((page) => ({
          ...page,
          // Die Timeline ist chronologisch: Sobald Beiträge älter als 24 h sind, ist Schluss
          cursor: page.items.length && Date.parse(page.items[page.items.length - 1].createdAt) < since ? undefined : page.cursor,
        }));
      }
      case 'videos:likes':
        return this.collect((c) => super.getAuthorFeed(this.account.userId, 'likes', c), isSkylightVideo, cursor);
      case 'bookmarks':
        return super.getFeed(feedId, cursor);
      default:
        return this.collect((c) => super.getFeed(feedId, c), isSkylightVideo, cursor);
    }
  }

  getHashtagFeed(tag: string, cursor?: string): Promise<Page<UPost>> {
    return this.collect((c) => super.getHashtagFeed(tag, c), isSkylightVideo, cursor);
  }

  async getAuthorFeed(actor: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<UPost>> {
    if (filter === 'media') {
      // Videoraster im Profil: Bluesky-Filter „posts_with_video“
      const agent = await this.ready();
      const r = await agent.getAuthorFeed({ actor, cursor, limit: 30, filter: 'posts_with_video' });
      const page = this.feedPage(r.data);
      return { items: page.items.filter((p) => !p.repostedBy && isSkylightVideo(p)), cursor: page.cursor };
    }
    return super.getAuthorFeed(actor, filter, cursor);
  }

  // ---------------- Auffindbarkeit eigener Feeds in Skylight ----------------

  /** Eigener Feed-Generator? Dann lässt sich die Skylight-Auffindbarkeit umschalten. */
  isOwnFeed(uri: string): boolean {
    return uri.startsWith(`at://${this.account.userId}/app.bsky.feed.generator/`);
  }

  async getFeedDiscoverable(uri: string): Promise<boolean> {
    const agent = await this.ready();
    const rkey = uri.split('/').pop()!;
    const r = await agent.com.atproto.repo.getRecord({ repo: this.account.userId, collection: 'app.bsky.feed.generator', rkey });
    return !!(r.data.value as Record<string, unknown>)[SKYLIGHT_DISCOVER_FLAG];
  }

  async setFeedDiscoverable(uri: string, on: boolean): Promise<void> {
    const agent = await this.ready();
    const rkey = uri.split('/').pop()!;
    const r = await agent.com.atproto.repo.getRecord({ repo: this.account.userId, collection: 'app.bsky.feed.generator', rkey });
    const record = { ...(r.data.value as Record<string, unknown>) };
    if (on) record[SKYLIGHT_DISCOVER_FLAG] = true;
    else delete record[SKYLIGHT_DISCOVER_FLAG];
    await agent.com.atproto.repo.putRecord({ repo: this.account.userId, collection: 'app.bsky.feed.generator', rkey, record, swapRecord: r.data.cid });
  }
}

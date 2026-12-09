/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Spark (sprk.so) – Foto- und Kurzvideo-Netzwerk im AT Protocol.
 * Anmeldung und Sitzung wie bei Bluesky (gleicher PDS), Inhalte aber mit eigenen
 * Datentypen (so.sprk.*) und eigener AppView, die über den PDS mit dem Header
 * „atproto-proxy: did:web:api.sprk.so#sprk_appview“ angesprochen wird.
 */
import { RichText } from '@atproto/api';
import { AtprotoClient, compressImage, segmentsFrom } from './atproto';
import type { AuthorFeedFilter, ClientFeatures, SearchKind } from './client';
import { NotSupportedError } from './client';
import type {
  ComposeDraft,
  FeedDescriptor,
  Page,
  SearchResults,
  UConversation,
  UFeedGenerator,
  UList,
  UMedia,
  UMessage,
  UNotification,
  UNotificationType,
  UPost,
  UProfile,
  UThread,
  UThreadNode,
  UTrend,
} from './types';
import { HttpError } from '../lib/http';

const SAVED_FEEDS_PREF = 'so.sprk.actor.defs#savedFeedsPref';
const newPrefId = () => (crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/-/g, '').slice(0, 13);

export const SPARK_APPVIEW = 'did:web:api.sprk.so#sprk_appview';
const SPARK_VIDEO_SERVICE = 'https://video.sprk.so';
const SPARK_WEB = 'https://sprk.so';

export class SparkClient extends AtprotoClient {
  readonly features: ClientFeatures = {
    visibility: false,
    contentWarning: false,
    selfLabels: true,
    polls: false,
    quotes: false,
    edit: false,
    bookmarks: false,
    threadgate: false,
    customFeeds: true,
    hashtagsFollow: false,
    translation: false,
    scheduled: false,
    directMessages: 'none',
    likesTab: true,
    mediaGrid: true,
    video: true,
    reposts: true,
    votes: false,
    titleRequired: false,
    communityRequired: false,
    mediaRequired: 'any',
    followUsers: true,
    maxChars: 300,
    maxMedia: 12,
  };

  // ---------------- XRPC über den PDS an die Spark-AppView ----------------

  private async xrpc<T = any>(method: 'GET' | 'POST', nsid: string, params: Record<string, unknown> = {}, body?: unknown, retry = true): Promise<T> {
    const agent = await this.ready();
    const session = agent.session!;
    const u = new URL(`/xrpc/${nsid}`, this.account.atproto!.service);
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) v.forEach((x) => u.searchParams.append(k, String(x)));
      else u.searchParams.set(k, String(v));
    }
    const res = await fetch(u, {
      method,
      headers: {
        Authorization: `Bearer ${session.accessJwt}`,
        'atproto-proxy': SPARK_APPVIEW,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = text;
    }
    if (!res.ok) {
      if (retry && (data?.error === 'ExpiredToken' || res.status === 401)) {
        await agent.sessionManager.refreshSession();
        return this.xrpc(method, nsid, params, body, false);
      }
      throw new HttpError(res.status, data?.message ?? data?.error ?? `HTTP ${res.status}`, data);
    }
    return data;
  }

  // ---------------- Umwandlung ----------------

  private sparkMedia(m: any): UMedia[] {
    if (!m) return [];
    const t: string = m.$type ?? '';
    if (t.startsWith('so.sprk.media.video')) {
      return [
        {
          type: 'video',
          url: m.playlist,
          hls: /\.m3u8(\?|$)/.test(m.playlist ?? ''),
          previewUrl: m.thumbnail,
          alt: m.alt,
          width: m.aspectRatio?.width,
          height: m.aspectRatio?.height,
        },
      ];
    }
    if (t.startsWith('so.sprk.media.images')) {
      return (m.images ?? []).map((i: any) => ({ type: 'image', url: i.fullsize, previewUrl: i.thumb, alt: i.alt, width: i.aspectRatio?.width, height: i.aspectRatio?.height }));
    }
    if (t.startsWith('so.sprk.media.image')) {
      return [{ type: 'image', url: m.fullsize, previewUrl: m.thumb, alt: m.alt, width: m.aspectRatio?.width, height: m.aspectRatio?.height }];
    }
    return [];
  }

  sparkPost(view: any, opts: { sortAt?: string; reason?: any } = {}): UPost {
    const record = view.record ?? {};
    const isReply = (record.$type ?? '').includes('so.sprk.feed.reply') || !!record.reply;
    const text: string = isReply ? (record.text ?? '') : (record.caption?.text ?? record.text ?? '');
    const facets = isReply ? record.facets : (record.caption?.facets ?? record.facets);
    // Spark-Facetten haben dieselbe Struktur wie bei Bluesky
    const rt = new RichText({ text, facets: (facets ?? []).map((f: any) => ({ ...f, features: (f.features ?? []).map((x: any) => ({ ...x, $type: String(x.$type ?? '').replace('so.sprk.richtext.facet', 'app.bsky.richtext.facet') })) })) });
    const labels: string[] = (view.labels ?? []).map((l: any) => l.val);
    const sensitive = labels.some((l) => ['porn', 'sexual', 'nudity', 'graphic-media', 'gore'].includes(l));
    const rkey = view.uri.split('/').pop();
    const repostedBy = opts.reason?.by ? this.author(opts.reason.by) : undefined;
    const sound = view.sound;
    return {
      key: `${this.account.id}|${view.uri}`,
      sourceId: this.account.id,
      protocol: 'atproto',
      id: view.uri,
      cid: view.cid,
      canonical: view.uri,
      url: `${SPARK_WEB}/profile/${view.author.handle}/post/${rkey}`,
      author: this.author(view.author),
      createdAt: record.createdAt ?? view.indexedAt,
      sortAt: opts.sortAt ?? (repostedBy ? opts.reason.indexedAt : undefined) ?? view.indexedAt,
      content: { text, segments: segmentsFrom(rt) },
      contentWarning: sensitive ? 'Sensibler Inhalt' : undefined,
      sensitive,
      labels,
      media: this.sparkMedia(view.media),
      repostedBy,
      isReply,
      replyTo: isReply && record.reply?.parent ? { id: record.reply.parent.uri } : undefined,
      replyRoot: record.reply?.root ? { id: record.reply.root.uri, cid: record.reply.root.cid } : { id: view.uri, cid: view.cid },
      reason: sound ? `♪ ${sound.title ?? 'Sound'}${sound.author?.handle ? ` · @${sound.author.handle}` : ''}` : undefined,
      counts: { replies: view.replyCount ?? 0, reposts: view.repostCount ?? 0, likes: view.likeCount ?? 0 },
      viewer: {
        liked: !!view.viewer?.like,
        likeRef: view.viewer?.like,
        reposted: !!view.viewer?.repost,
        repostRef: view.viewer?.repost,
        threadMuted: !!view.viewer?.threadMuted,
        replyDisabled: !!view.viewer?.replyDisabled,
      },
      isOwn: view.author.did === this.did,
      disabledActions: ['bookmark', 'quote'],
    };
  }

  private feedViewPage(data: { feed?: any[]; cursor?: string }): Page<UPost> {
    const ref = (v: any): UPost['parent'] => {
      if (!v) return undefined;
      if ((v.$type ?? '').endsWith('notFoundPost')) return { unavailable: true, reason: 'Beitrag wurde gelöscht' };
      if ((v.$type ?? '').endsWith('blockedPost')) return { unavailable: true, reason: 'Beitrag ist blockiert' };
      return v.uri && v.author ? this.sparkPost(v) : undefined;
    };
    return {
      items: (data.feed ?? []).map((f) => ({
        ...this.sparkPost(f.post, { reason: f.reason }),
        parent: ref(f.reply?.parent),
        root: f.reply && f.reply.root?.uri !== f.reply.parent?.uri ? ref(f.reply.root) : undefined,
      })),
      cursor: data.cursor,
    };
  }

  sparkProfile(p: any): UProfile {
    const base = this.profile(p);
    return { ...base, url: `${SPARK_WEB}/profile/${p.handle}` };
  }

  generator(g: any): UFeedGenerator {
    return { uri: g.uri, name: g.displayName, description: g.description, avatar: g.avatar, creator: g.creator?.handle, likeCount: g.likeCount };
  }

  // ---------------- Feeds ----------------

  // ---------------- Gespeicherte Feeds (so.sprk.actor.defs#savedFeedsPref) ----------------

  private async preferences(): Promise<any[]> {
    const r = await this.xrpc('GET', 'so.sprk.actor.getPreferences');
    return r?.preferences ?? [];
  }

  private async savedFeedItems(): Promise<{ id: string; type: string; value: string; pinned: boolean }[]> {
    const prefs = await this.preferences();
    return prefs.find((p) => p.$type === SAVED_FEEDS_PREF)?.items ?? [];
  }

  async listFeeds(): Promise<FeedDescriptor[]> {
    const feeds: FeedDescriptor[] = [{ id: 'home', name: 'Folge ich', kind: 'home', pinned: true }];
    const saved = await this.savedFeedItems().catch(() => []);
    const savedUris = saved.filter((s) => s.type === 'feed').map((s) => s.value);
    if (savedUris.length) {
      const r = await this.xrpc('GET', 'so.sprk.feed.getFeedGenerators', { feeds: savedUris }).catch(() => ({ feeds: [] }));
      const gens = new Map<string, any>((r.feeds ?? []).map((g: any) => [g.uri, g]));
      for (const s of saved) {
        const g = gens.get(s.value);
        if (g) feeds.push({ id: g.uri, uri: g.uri, name: g.displayName, kind: 'generator', description: g.description, avatar: g.avatar, pinned: s.pinned });
      }
    }
    // Vorschläge von Spark, solange noch nichts gespeichert ist
    if (!savedUris.length) {
      const suggested = await this.xrpc('GET', 'so.sprk.feed.getSuggestedFeeds', { limit: 10 }).catch(() => ({ feeds: [] }));
      for (const g of suggested.feeds ?? []) feeds.push({ id: g.uri, uri: g.uri, name: g.displayName, kind: 'generator', description: g.description, avatar: g.avatar });
    }
    feeds.push({ id: 'likes', name: 'Meine Likes', kind: 'likes' });
    return feeds;
  }

  async getFeed(feedId: string, cursor?: string): Promise<Page<UPost>> {
    if (feedId === 'home') return this.feedViewPage(await this.xrpc('GET', 'so.sprk.feed.getTimeline', { limit: 30, cursor }));
    if (feedId === 'likes') return this.getAuthorFeed(this.did, 'likes', cursor);
    if (feedId.startsWith('at://')) return this.feedViewPage(await this.xrpc('GET', 'so.sprk.feed.getFeed', { feed: feedId, limit: 30, cursor }));
    throw new Error(`Unbekannter Feed: ${feedId}`);
  }

  async getAuthorFeed(actor: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<UPost>> {
    if (filter === 'likes') return this.feedViewPage(await this.xrpc('GET', 'so.sprk.feed.getActorLikes', { actor, limit: 30, cursor }));
    if (filter === 'replies') return { items: [] };
    return this.feedViewPage(await this.xrpc('GET', 'so.sprk.feed.getAuthorFeed', { actor, limit: 30, cursor, includePins: !cursor }));
  }

  async getHashtagFeed(tag: string, cursor?: string): Promise<Page<UPost>> {
    const r = await this.xrpc('GET', 'so.sprk.feed.searchPosts', { q: `#${tag.replace(/^#/, '')}`, sort: 'latest', limit: 30, cursor });
    return { items: (r.posts ?? []).map((p: any) => this.sparkPost(p)), cursor: r.cursor };
  }

  async getThread(postId: string): Promise<UThread> {
    const uri = await this.toUri(postId);
    const r = await this.xrpc('GET', 'so.sprk.feed.getPostThread', { anchor: uri, depth: 6, parentHeight: 50, sort: 'top', limit: 100 });
    const items: any[] = r.thread ?? [];
    const views = items.filter((i) => i.value?.post).map((i) => ({ depth: i.depth ?? 0, post: this.sparkPost(i.value.post) }));
    const focus = views.find((v) => v.depth === 0)?.post ?? views.find((v) => v.post.id === uri)?.post;
    if (!focus) throw new Error('Beitrag nicht gefunden.');
    const ancestors = views.filter((v) => v.depth < 0).sort((a, b) => a.depth - b.depth).map((v) => v.post);
    // Antworten anhand der Eltern-URI zu einem Baum zusammensetzen
    const nodes = new Map<string, UThreadNode>();
    const roots: UThreadNode[] = [];
    for (const v of views.filter((x) => x.depth > 0)) nodes.set(v.post.id, { post: v.post, replies: [] });
    for (const v of views.filter((x) => x.depth > 0)) {
      const node = nodes.get(v.post.id)!;
      const parent = v.post.replyTo?.id ? nodes.get(v.post.replyTo.id) : undefined;
      if (parent) parent.replies.push(node);
      else roots.push(node);
    }
    return { focus, ancestors, replies: roots };
  }

  async getPost(postId: string): Promise<UPost> {
    const r = await this.xrpc('GET', 'so.sprk.feed.getPosts', { uris: [await this.toUri(postId)] });
    if (!r.posts?.[0]) throw new Error('Beitrag nicht gefunden.');
    return this.sparkPost(r.posts[0]);
  }

  async getLikedBy(postId: string, cursor?: string): Promise<Page<UProfile>> {
    const r = await this.xrpc('GET', 'so.sprk.feed.getLikes', { uri: postId, limit: 50, cursor });
    return { items: (r.likes ?? []).map((l: any) => this.sparkProfile(l.actor)), cursor: r.cursor };
  }

  async getRepostedBy(postId: string, cursor?: string): Promise<Page<UProfile>> {
    const r = await this.xrpc('GET', 'so.sprk.feed.getRepostedBy', { uri: postId, limit: 50, cursor });
    return { items: (r.repostedBy ?? []).map((p: any) => this.sparkProfile(p)), cursor: r.cursor };
  }

  getQuotes(): Promise<Page<UPost>> {
    return Promise.resolve({ items: [] });
  }

  // ---------------- Interaktionen (Datensätze im eigenen Repository) ----------------

  private async createRecord(collection: string, record: Record<string, unknown>) {
    const agent = await this.ready();
    const r = await agent.com.atproto.repo.createRecord({ repo: this.did, collection, record: { $type: collection, createdAt: new Date().toISOString(), ...record } });
    return r.data;
  }

  private async deleteByUri(uri: string) {
    const agent = await this.ready();
    const [, , repo, collection, rkey] = uri.split('/');
    await agent.com.atproto.repo.deleteRecord({ repo, collection, rkey });
  }

  async like(post: UPost) {
    return (await this.createRecord('so.sprk.feed.like', { subject: { uri: post.id, cid: post.cid } })).uri;
  }
  async unlike(post: UPost) {
    const ref = post.viewer.likeRef ?? (await this.getPost(post.id)).viewer.likeRef;
    if (ref) await this.deleteByUri(ref);
  }
  async repost(post: UPost) {
    return (await this.createRecord('so.sprk.feed.repost', { subject: { uri: post.id, cid: post.cid } })).uri;
  }
  async unrepost(post: UPost) {
    const ref = post.viewer.repostRef ?? (await this.getPost(post.id)).viewer.repostRef;
    if (ref) await this.deleteByUri(ref);
  }
  bookmark(): Promise<void> {
    throw new NotSupportedError('Lesezeichen');
  }
  unbookmark(): Promise<void> {
    throw new NotSupportedError('Lesezeichen');
  }
  async deletePost(post: UPost) {
    await this.deleteByUri(post.id);
  }
  async muteThread(post: UPost, mute: boolean) {
    await this.xrpc('POST', mute ? 'so.sprk.graph.muteThread' : 'so.sprk.graph.unmuteThread', {}, { root: post.replyRoot?.id ?? post.id });
  }

  // ---------------- Verfassen ----------------

  private async facetsFor(text: string) {
    const agent = await this.ready();
    const rt = new RichText({ text });
    await rt.detectFacets(agent);
    const facets = (rt.facets ?? []).map((f: any) => ({
      ...f,
      $type: 'so.sprk.richtext.facet',
      features: f.features.map((x: any) => ({ ...x, $type: String(x.$type).replace('app.bsky.richtext.facet', 'so.sprk.richtext.facet') })),
    }));
    return { text: rt.text, facets: facets.length ? facets : undefined };
  }

  /** Video über den Spark-Videodienst hochladen (wie bei Bluesky, mit Service-Auth) */
  private async uploadSparkVideo(file: File): Promise<any> {
    const agent = await this.ready();
    try {
      const pdsHost = new URL(this.account.atproto!.service).host;
      const { data } = await agent.com.atproto.server.getServiceAuth({ aud: `did:web:${pdsHost}`, lxm: 'com.atproto.repo.uploadBlob', exp: Math.floor(Date.now() / 1000) + 60 * 30 });
      const up = await fetch(`${SPARK_VIDEO_SERVICE}/xrpc/so.sprk.video.uploadVideo`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.token}`, 'Content-Type': file.type || 'video/mp4' },
        body: file,
      });
      const body = await up.json();
      let job = body.jobStatus ?? body;
      if (body.blobRef) return body.blobRef;
      if (!up.ok && body.error !== 'already_exists') throw new Error(body.message ?? 'Video-Upload fehlgeschlagen');
      for (let i = 0; i < 240 && !job.blob; i++) {
        if (job.state === 'JOB_STATE_FAILED') throw new Error(job.error ?? 'Videoverarbeitung fehlgeschlagen');
        await new Promise((r) => setTimeout(r, 1500));
        const s = await fetch(`${SPARK_VIDEO_SERVICE}/xrpc/so.sprk.video.getJobStatus?jobId=${encodeURIComponent(job.jobId)}`);
        job = (await s.json()).jobStatus;
      }
      if (!job.blob) throw new Error('Zeitüberschreitung bei der Videoverarbeitung');
      return job.blob;
    } catch (e) {
      console.warn('Spark-Videodienst nicht verfügbar, lade direkt hoch', e);
      return (await agent.uploadBlob(file, { encoding: file.type || 'video/mp4' })).data.blob;
    }
  }

  async publish(draft: ComposeDraft): Promise<UPost | undefined> {
    const agent = await this.ready();
    const { text, facets } = await this.facetsFor(draft.text.slice(0, 3000));
    const labels = draft.selfLabels?.length ? { $type: 'com.atproto.label.defs#selfLabels', values: draft.selfLabels.map((val) => ({ val })) } : undefined;
    const langs = draft.language ? [draft.language] : undefined;
    const images = draft.media.filter((m) => m.type === 'image' || m.type === 'gif');
    const video = draft.media.find((m) => m.type === 'video');

    if (draft.replyTo) {
      if (draft.replyTo.protocol !== 'atproto') throw new Error('Antworten sind nur auf Spark-Beiträge möglich.');
      const parent = draft.replyTo.sourceId === this.account.id ? draft.replyTo : await this.getPost(draft.replyTo.id);
      const root = parent.replyRoot?.cid ? { uri: parent.replyRoot.id, cid: parent.replyRoot.cid } : { uri: parent.id, cid: parent.cid };
      let media: any;
      if (images[0]) {
        const blob = (await agent.uploadBlob(await compressImage(images[0].file, 1_000_000))).data.blob;
        media = { $type: 'so.sprk.media.image', image: blob, alt: images[0].alt || '', aspectRatio: images[0].width ? { width: images[0].width, height: images[0].height } : undefined };
      }
      const r = await this.createRecord('so.sprk.feed.reply', { text, facets, reply: { root, parent: { uri: parent.id, cid: parent.cid } }, media, langs, labels });
      return this.getPost(r.uri).catch(() => undefined);
    }

    let media: any;
    if (video) {
      const blob = await this.uploadSparkVideo(video.file);
      media = { $type: 'so.sprk.media.video', video: blob, alt: video.alt || undefined, aspectRatio: video.width ? { width: video.width, height: video.height } : undefined };
    } else if (images.length) {
      const uploaded = [];
      for (const img of images.slice(0, 12)) {
        const blob = (await agent.uploadBlob(await compressImage(img.file, 1_000_000))).data.blob;
        uploaded.push({ $type: 'so.sprk.media.image', image: blob, alt: img.alt || '', aspectRatio: img.width ? { width: img.width, height: img.height } : undefined });
      }
      media = { $type: 'so.sprk.media.images', images: uploaded };
    } else {
      throw new Error('Spark-Beiträge brauchen ein Foto oder Video.');
    }
    const tags = [...draft.text.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1]).slice(0, 8);
    const r = await this.createRecord('so.sprk.feed.post', { caption: { text, facets }, media, langs, labels, tags: tags.length ? tags : undefined });
    return this.getPost(r.uri).catch(() => undefined);
  }

  // ---------------- Profile ----------------

  async getProfile(actor: string): Promise<UProfile> {
    return this.sparkProfile(await this.xrpc('GET', 'so.sprk.actor.getProfile', { actor }));
  }
  async getFollowers(actor: string, cursor?: string) {
    const r = await this.xrpc('GET', 'so.sprk.graph.getFollowers', { actor, limit: 50, cursor });
    return { items: (r.followers ?? []).map((p: any) => this.sparkProfile(p)), cursor: r.cursor };
  }
  async getFollowing(actor: string, cursor?: string) {
    const r = await this.xrpc('GET', 'so.sprk.graph.getFollows', { actor, limit: 50, cursor });
    return { items: (r.follows ?? []).map((p: any) => this.sparkProfile(p)), cursor: r.cursor };
  }
  async follow(p: UProfile) {
    await this.createRecord('so.sprk.graph.follow', { subject: p.id });
  }
  async unfollow(p: UProfile) {
    const ref = p.relationship?.followRef ?? (await this.getProfile(p.id)).relationship?.followRef;
    if (ref) await this.deleteByUri(ref);
  }
  async mute(p: UProfile, mute: boolean) {
    await this.xrpc('POST', mute ? 'so.sprk.graph.muteActor' : 'so.sprk.graph.unmuteActor', {}, { actor: p.id });
  }
  async block(p: UProfile, block: boolean) {
    if (block) await this.createRecord('so.sprk.graph.block', { subject: p.id });
    else {
      const ref = p.relationship?.blockRef ?? (await this.getProfile(p.id)).relationship?.blockRef;
      if (ref) await this.deleteByUri(ref);
    }
  }
  async updateProfile(input: { displayName?: string; description?: string; avatar?: File; banner?: File }) {
    const agent = await this.ready();
    const existing = await agent.com.atproto.repo.getRecord({ repo: this.did, collection: 'so.sprk.actor.profile', rkey: 'self' }).catch(() => null);
    const prev: any = existing?.data.value ?? {};
    const avatar = input.avatar ? (await agent.uploadBlob(await compressImage(input.avatar, 950_000))).data.blob : prev.avatar;
    const banner = input.banner ? (await agent.uploadBlob(await compressImage(input.banner, 950_000))).data.blob : prev.banner;
    await agent.com.atproto.repo.putRecord({
      repo: this.did,
      collection: 'so.sprk.actor.profile',
      rkey: 'self',
      record: { ...prev, $type: 'so.sprk.actor.profile', displayName: input.displayName ?? prev.displayName, description: input.description ?? prev.description, avatar, banner },
    });
  }
  getMutes(): Promise<Page<UProfile>> {
    return Promise.resolve({ items: [] });
  }

  // ---------------- Benachrichtigungen ----------------

  async getNotifications(cursor?: string, filter: 'all' | 'mentions' = 'all'): Promise<Page<UNotification>> {
    const r = await this.xrpc('GET', 'so.sprk.notification.listNotifications', { limit: 40, cursor, reasons: filter === 'mentions' ? ['mention', 'reply'] : undefined });
    const notifs: any[] = r.notifications ?? [];
    const uris = new Set<string>();
    for (const n of notifs) {
      if (n.reasonSubject?.startsWith('at://')) uris.add(n.reasonSubject);
      if (['reply', 'mention', 'quote'].includes(n.reason)) uris.add(n.uri);
    }
    const posts = new Map<string, UPost>();
    const list = [...uris];
    for (let i = 0; i < list.length; i += 25) {
      const pr = await this.xrpc('GET', 'so.sprk.feed.getPosts', { uris: list.slice(i, i + 25) }).catch(() => ({ posts: [] }));
      for (const p of pr.posts ?? []) posts.set(p.uri, this.sparkPost(p));
    }
    const typeOf = (reason: string): UNotificationType =>
      reason.startsWith('like') ? 'like' : reason.startsWith('repost') ? 'repost' : (['follow', 'reply', 'mention', 'quote'] as const).find((x) => x === reason) ?? 'other';
    const out: UNotification[] = [];
    const groups = new Map<string, UNotification>();
    for (const n of notifs) {
      const type = typeOf(n.reason);
      const gk = `${type}|${n.reasonSubject ?? ''}`;
      if ((type === 'like' || type === 'repost' || type === 'follow') && groups.has(gk)) {
        groups.get(gk)!.actors.push(this.author(n.author));
        continue;
      }
      const item: UNotification = {
        key: `${this.account.id}|${n.uri}|${n.reason}`,
        sourceId: this.account.id,
        id: n.uri,
        type,
        actors: [this.author(n.author)],
        createdAt: n.indexedAt,
        isRead: n.isRead,
        post: ['reply', 'mention', 'quote'].includes(type) ? posts.get(n.uri) : undefined,
        subject: n.reasonSubject ? posts.get(n.reasonSubject) : undefined,
      };
      if (type === 'like' || type === 'repost' || type === 'follow') groups.set(gk, item);
      out.push(item);
    }
    return { items: out, cursor: r.cursor };
  }
  async getUnreadCount() {
    return (await this.xrpc('GET', 'so.sprk.notification.getUnreadCount')).count ?? 0;
  }
  async markNotificationsRead() {
    await this.xrpc('POST', 'so.sprk.notification.updateSeen', {}, { seenAt: new Date().toISOString() });
  }

  // ---------------- Suche & Entdecken ----------------

  async search(query: string, kind: SearchKind, cursor?: string): Promise<SearchResults> {
    const empty: SearchResults = { posts: [], profiles: [], tags: [] };
    if (kind === 'people') {
      const r = await this.xrpc('GET', 'so.sprk.actor.searchActors', { q: query, limit: 30, cursor });
      return { ...empty, profiles: (r.actors ?? []).map((a: any) => this.sparkProfile(a)), cursor: r.cursor };
    }
    if (kind === 'feeds') {
      const r = await this.xrpc('GET', 'so.sprk.feed.getSuggestedFeeds', { limit: 30, cursor });
      return { ...empty, feeds: (r.feeds ?? []).map((g: any) => this.generator(g)).filter((g: UFeedGenerator) => !query || g.name.toLowerCase().includes(query.toLowerCase())), cursor: r.cursor };
    }
    const q = kind === 'tags' && !query.startsWith('#') ? `#${query}` : query;
    const r = await this.xrpc('GET', 'so.sprk.feed.searchPosts', { q, sort: kind === 'top' ? 'top' : 'latest', limit: 30, cursor });
    let profiles: UProfile[] = [];
    if (!cursor && kind === 'top') profiles = (await this.xrpc('GET', 'so.sprk.actor.searchActorsTypeahead', { q: query, limit: 5 }).catch(() => ({ actors: [] }))).actors.map((a: any) => this.sparkProfile(a));
    return { ...empty, posts: (r.posts ?? []).map((p: any) => this.sparkPost(p)), profiles, cursor: r.cursor };
  }

  async getTrends(): Promise<UTrend[]> {
    const r = await this.xrpc('GET', 'so.sprk.sound.getTrendingAudios', { limit: 10 }).catch(() => null);
    return (r?.audios ?? []).map((a: any) => ({ kind: 'topic' as const, name: `♪ ${a.title ?? 'Sound'}`, description: a.author?.handle ? `@${a.author.handle}` : undefined, uses: a.useCount ?? a.postCount }));
  }

  async getSuggestedProfiles(): Promise<UProfile[]> {
    const r = await this.xrpc('GET', 'so.sprk.actor.getSuggestions', { limit: 20 }).catch(() => ({ actors: [] }));
    return (r.actors ?? []).map((a: any) => this.sparkProfile(a));
  }

  async searchFeedGenerators(query: string): Promise<UFeedGenerator[]> {
    const [feeds, saved] = await Promise.all([this.search(query, 'feeds').then((r) => r.feeds ?? []), this.savedFeedItems().catch(() => [])]);
    const uris = new Set(saved.map((x) => x.value));
    return feeds.map((g) => ({ ...g, saved: uris.has(g.uri) }));
  }

  async getFeedGenerator(uri: string): Promise<UFeedGenerator> {
    const [r, saved] = await Promise.all([this.xrpc('GET', 'so.sprk.feed.getFeedGenerator', { feed: uri }), this.savedFeedItems().catch(() => [])]);
    const s = saved.find((x) => x.value === uri);
    return { ...this.generator(r.view), saved: !!s, pinned: s?.pinned };
  }

  async saveFeedGenerator(uri: string, save: boolean, pinned = true): Promise<void> {
    const prefs = await this.preferences();
    const idx = prefs.findIndex((p) => p.$type === SAVED_FEEDS_PREF);
    const items: { id: string; type: string; value: string; pinned: boolean }[] =
      idx >= 0 ? [...(prefs[idx].items ?? [])] : [{ id: newPrefId(), type: 'timeline', value: 'following', pinned: true }];
    const at = items.findIndex((x) => x.value === uri);
    if (save) {
      if (at >= 0) items[at] = { ...items[at], pinned };
      else items.push({ id: newPrefId(), type: 'feed', value: uri, pinned });
    } else if (at >= 0) {
      items.splice(at, 1);
    }
    const pref = { $type: SAVED_FEEDS_PREF, items };
    const next = idx >= 0 ? prefs.map((p, i) => (i === idx ? pref : p)) : [...prefs, pref];
    await this.xrpc('POST', 'so.sprk.actor.putPreferences', {}, { preferences: next });
  }

  // ---------------- Nicht vorhanden ----------------

  getLists(): Promise<UList[]> {
    return Promise.resolve([]);
  }
  getListFeed(): Promise<Page<UPost>> {
    return Promise.resolve({ items: [] });
  }
  getListMembers(): Promise<Page<UProfile>> {
    return Promise.resolve({ items: [] });
  }
  createList(): Promise<UList> {
    throw new NotSupportedError('Listen');
  }
  deleteList(): Promise<void> {
    throw new NotSupportedError('Listen');
  }
  addToList(): Promise<void> {
    throw new NotSupportedError('Listen');
  }
  removeFromList(): Promise<void> {
    throw new NotSupportedError('Listen');
  }
  listConversations(): Promise<Page<UConversation>> {
    return Promise.resolve({ items: [] });
  }
  getMessages(): Promise<Page<UMessage>> {
    return Promise.resolve({ items: [] });
  }
  sendMessage(): Promise<UMessage | undefined> {
    throw new NotSupportedError('Direktnachrichten');
  }
  async getMessageUnreadCount() {
    return 0;
  }

  async typeahead(query: string): Promise<UProfile[]> {
    const r = await this.xrpc('GET', 'so.sprk.actor.searchActorsTypeahead', { q: query, limit: 8 });
    return (r.actors ?? []).map((a: any) => this.sparkProfile(a));
  }

  async resolveUrl(url: string) {
    const m = url.match(/sprk\.so\/profile\/([^/]+)(?:\/post\/([^/?#]+))?/);
    if (!m) return undefined;
    if (m[2]) {
      const agent = await this.ready();
      const did = m[1].startsWith('did:') ? m[1] : (await agent.resolveHandle({ handle: m[1] })).data.did;
      return { type: 'post' as const, id: `at://${did}/so.sprk.feed.post/${m[2]}` };
    }
    return { type: 'profile' as const, id: m[1] };
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PeerTube – Videoplattform im Fediverse (REST-API /api/v1, OAuth mit Passwort).
 * Videos erscheinen als Beiträge mit Titel und eingebautem Player, Kommentare als Antworten.
 */
import type { AuthorFeedFilter, ClientFeatures, NetworkClient, SearchKind } from './client';
import { NotSupportedError } from './client';
import type {
  Account,
  ComposeDraft,
  FeedDescriptor,
  Page,
  ReportReason,
  SearchResults,
  UAuthor,
  UConversation,
  UList,
  UMessage,
  UNotification,
  UNotificationType,
  UPost,
  UProfile,
  UThread,
  UThreadNode,
  UTrend,
} from './types';
import { HttpError, hostOf } from '../lib/http';
import { markdownToHtml } from '../lib/markup';
import { htmlToText, sanitizeHtml } from '../lib/html';
import { formatDuration, compactNumber } from '../lib/time';
import { useAccounts } from '../state/accounts';

async function tokenRequest(instance: string, params: Record<string, string>) {
  const res = await fetch(`${instance}/api/v1/users/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.code === 'invalid_grant' ? 'Benutzername oder Passwort ist falsch.' : (data?.detail ?? data?.error ?? `HTTP ${res.status}`);
    throw new HttpError(res.status, msg, data);
  }
  return data as { access_token: string; refresh_token: string; expires_in: number };
}

export interface PeerTubeLiveConfig {
  enabled: boolean;
  allowReplay: boolean;
  /** maximale Dauer in Millisekunden */
  maxDuration?: number;
  maxUserLives?: number;
}

export interface PeerTubeLive {
  id: string;
  name: string;
  /** z. B. „Waiting for livestream“, „Published“, „Livestream ended“ */
  state: string;
  stateId?: number;
  watchUrl: string;
  rtmpUrl?: string;
  rtmpsUrl?: string;
  streamKey?: string;
  permanentLive: boolean;
  saveReplay: boolean;
  thumbnail?: string;
  postId: string;
}

export async function loginPeerTube(instance: string, username: string, password: string, otp?: string): Promise<Omit<Account, 'id' | 'color' | 'addedAt'>> {
  const client = await fetch(`${instance}/api/v1/oauth-clients/local`).then((r) => {
    if (!r.ok) throw new Error('Dieser Server erlaubt keine Anmeldung von Apps.');
    return r.json();
  });
  const headers: Record<string, string> = {};
  if (otp) headers['x-peertube-otp'] = otp;
  const res = await fetch(`${instance}/api/v1/users/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret, grant_type: 'password', username, password }),
  });
  const tok = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && /otp/i.test(JSON.stringify(tok))) throw new Error('Bitte den Zwei-Faktor-Code eingeben.');
    throw new Error(tok?.code === 'invalid_grant' ? 'Benutzername oder Passwort ist falsch.' : (tok?.detail ?? tok?.error ?? `HTTP ${res.status}`));
  }
  const me = await fetch(`${instance}/api/v1/users/me`, { headers: { Authorization: `Bearer ${tok.access_token}` } }).then((r) => r.json());
  const host = new URL(instance).host;
  const avatar = me.account?.avatars?.[0]?.path ?? me.account?.avatar?.path;
  return {
    protocol: 'activitypub',
    software: 'peertube',
    server: host,
    userId: String(me.account?.id ?? me.id),
    handle: `${me.username}@${host}`,
    displayName: me.account?.displayName || me.username,
    avatar: avatar ? `${instance}${avatar}` : undefined,
    activitypub: {
      instance,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token,
      clientId: client.client_id,
      clientSecret: client.client_secret,
      expiresAt: Date.now() + tok.expires_in * 1000,
    },
    limits: { maxChars: 10000, maxMedia: 1 },
  };
}

const NOTIF_TYPES: Record<number, UNotificationType> = {
  1: 'status', // neues Video eines Abos
  2: 'reply', // neuer Kommentar unter eigenem Video
  10: 'follow', // neuer Follower
  11: 'mention', // Erwähnung in Kommentar
};

export class PeerTubeClient implements NetworkClient {
  readonly features: ClientFeatures = {
    visibility: true,
    contentWarning: false,
    selfLabels: false,
    polls: false,
    quotes: false,
    edit: false,
    bookmarks: true,
    threadgate: false,
    customFeeds: false,
    hashtagsFollow: false,
    translation: false,
    scheduled: false,
    directMessages: 'none',
    likesTab: false,
    mediaGrid: true,
    video: true,
    reposts: false,
    votes: true,
    titleRequired: true,
    communityRequired: false,
    mediaRequired: 'video',
    followUsers: true,
    maxChars: 10000,
    maxMedia: 1,
  };
  private instance: string;
  private host: string;
  private refreshing: Promise<void> | null = null;

  constructor(public readonly account: Account) {
    this.instance = account.activitypub!.instance;
    this.host = new URL(this.instance).host;
  }

  private get creds() {
    return useAccounts.getState().accounts.find((a) => a.id === this.account.id)?.activitypub ?? this.account.activitypub!;
  }

  /** Zugriffstoken bei Bedarf erneuern (PeerTube-Tokens gelten nur kurz) */
  private async refresh() {
    if (!this.refreshing) {
      this.refreshing = (async () => {
        const c = this.creds;
        if (!c.refreshToken || !c.clientId || !c.clientSecret) throw new Error('Zugang abgelaufen – bitte erneut anmelden.');
        const tok = await tokenRequest(this.instance, { client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token', refresh_token: c.refreshToken });
        useAccounts.getState().update(this.account.id, {
          activitypub: { ...c, accessToken: tok.access_token, refreshToken: tok.refresh_token, expiresAt: Date.now() + tok.expires_in * 1000 },
        });
      })().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async req<T = any>(method: string, path: string, opts: { query?: Record<string, unknown>; json?: unknown; form?: FormData; retry?: boolean } = {}): Promise<T> {
    if (this.creds.expiresAt && this.creds.expiresAt < Date.now() + 30_000) await this.refresh().catch(() => undefined);
    const u = new URL(`${this.instance}/api/v1${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) v.forEach((x) => u.searchParams.append(k, String(x)));
      else u.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${this.creds.accessToken}`, Accept: 'application/json' };
    let body: BodyInit | undefined;
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.json);
    } else if (opts.form) body = opts.form;
    const res = await fetch(u, { method, headers, body });
    if (res.status === 401 && opts.retry !== false) {
      await this.refresh();
      return this.req(method, path, { ...opts, retry: false });
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let data: any;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = text;
    }
    if (!res.ok) throw new HttpError(res.status, data?.detail ?? data?.error ?? `HTTP ${res.status}`, data);
    return data;
  }

  private abs(path?: string | null): string | undefined {
    if (!path) return undefined;
    return /^https?:\/\//.test(path) ? path : `${this.instance}${path}`;
  }

  // ---------------- Umwandlung ----------------

  private actor(a: any): UAuthor {
    const host = a.host ?? this.host;
    const avatar = a.avatars?.[a.avatars.length - 1]?.path ?? a.avatars?.[0]?.path ?? a.avatar?.path;
    return {
      id: `${a.name}@${host}`,
      handle: `${a.name}@${host}`,
      displayName: a.displayName || a.name,
      avatar: this.abs(avatar),
      url: a.url,
    };
  }

  video(v: any, detail = false): UPost {
    const channel = v.channel ?? v.account;
    const author = this.actor(channel);
    const id = `v:${v.uuid ?? v.shortUUID ?? v.id}`;
    const html = markdownToHtml(v.description ?? v.truncatedDescription ?? '', v.url);
    const hls = v.streamingPlaylists?.[0]?.playlistUrl as string | undefined;
    const file = [...(v.files ?? []), ...(v.streamingPlaylists?.[0]?.files ?? [])].sort((a: any, b: any) => (b.resolution?.id ?? 0) - (a.resolution?.id ?? 0))[0];
    const watchUrl = v.url ?? `${this.instance}/w/${v.shortUUID ?? v.uuid}`;
    const thumb = this.abs(v.previewPath ?? v.thumbnailPath);
    const playable = detail && (hls || file?.fileUrl);
    const views = `${compactNumber(v.views)} Aufrufe${v.duration ? ` · ${formatDuration(v.duration)}` : ''}${v.isLive ? ' · LIVE' : ''}`;
    return {
      key: `${this.account.id}|${id}`,
      sourceId: this.account.id,
      protocol: 'activitypub',
      id,
      canonical: watchUrl,
      url: watchUrl,
      author,
      createdAt: v.publishedAt ?? v.createdAt,
      sortAt: v.publishedAt ?? v.createdAt,
      title: v.name,
      content: { html, text: htmlToText(html) },
      sensitive: !!v.nsfw,
      contentWarning: v.nsfw ? 'Sensibler Inhalt' : undefined,
      media: playable
        ? [{ type: 'video', url: hls ?? file.fileUrl, hls: !!hls, previewUrl: thumb, width: 16, height: 9, durationSec: v.duration, alt: v.name }]
        : [],
      card: playable
        ? undefined
        : { url: watchUrl, image: thumb, providerName: `PeerTube · ${views}`, embedUrl: `${this.instance}/videos/embed/${v.uuid}?autoplay=1` },
      isReply: false,
      reason: v.isLive ? (v.state?.id === 1 ? 'Live-Übertragung' : 'Livestream') : undefined,
      live: !!v.isLive && v.state?.id === 1,
      counts: { replies: v.comments ?? 0, reposts: 0, likes: v.likes ?? 0, dislikes: v.dislikes ?? 0, views: v.views },
      viewer: {},
      visibility: v.privacy?.id === 2 ? 'unlisted' : v.privacy?.id === 3 ? 'private' : v.privacy?.id === 4 ? 'private' : 'public',
      isOwn: !!v.account?.name && `${v.account.name}@${v.account.host ?? this.host}` === this.account.handle,
      disabledActions: ['repost', 'quote'],
    };
  }

  comment(c: any, videoId: string): UPost {
    const id = `c:${videoId}:${c.id}`;
    const html = c.isDeleted ? '<p><em>gelöscht</em></p>' : sanitizeHtml(c.text ?? '');
    return {
      key: `${this.account.id}|${id}`,
      sourceId: this.account.id,
      protocol: 'activitypub',
      id,
      canonical: c.url ?? id,
      url: c.url,
      author: c.account ? this.actor(c.account) : { id: '?', handle: '?', displayName: 'Gelöscht' },
      createdAt: c.createdAt,
      sortAt: c.createdAt,
      content: { html, text: htmlToText(html) },
      media: [],
      isReply: true,
      replyTo: { id: c.inReplyToCommentId ? `c:${videoId}:${c.inReplyToCommentId}` : `v:${videoId}` },
      replyRoot: { id: `v:${videoId}` },
      counts: { replies: c.totalReplies ?? 0, reposts: 0, likes: 0 },
      viewer: {},
      isOwn: !!c.account && `${c.account.name}@${c.account.host ?? this.host}` === this.account.handle,
      disabledActions: ['like', 'repost', 'quote', 'bookmark'],
    };
  }

  private async videoPage(path: string, query: Record<string, unknown>, cursor?: string): Promise<Page<UPost>> {
    const start = Number(cursor ?? 0);
    const r = await this.req('GET', path, { query: { start, count: 20, sort: '-publishedAt', ...query } });
    const data: any[] = r.data ?? [];
    return { items: data.map((v) => this.video(v)), cursor: start + data.length < (r.total ?? 0) && data.length ? String(start + data.length) : undefined };
  }

  private parse(id: string) {
    const [kind, a, b] = id.split(':');
    return { kind, videoId: a, commentId: b };
  }

  // ---------------- Feeds ----------------

  async listFeeds(): Promise<FeedDescriptor[]> {
    return [
      { id: 'home', name: 'Abonnements', kind: 'home', pinned: true },
      { id: 'local', name: 'Lokal', kind: 'local', pinned: true },
      { id: 'federated', name: 'Alle Videos', kind: 'federated', pinned: true },
      { id: 'trending', name: 'Im Trend', kind: 'trending' },
      { id: 'live', name: 'Live', kind: 'trending', description: 'Laufende Livestreams' },
      { id: 'popular', name: 'Beliebt', kind: 'discover' },
      { id: 'bookmarks', name: 'Später ansehen', kind: 'bookmarks' },
      { id: 'history', name: 'Verlauf', kind: 'author' },
    ];
  }

  async getFeed(feedId: string, cursor?: string): Promise<Page<UPost>> {
    switch (feedId) {
      case 'home':
        return this.videoPage('/users/me/subscriptions/videos', {}, cursor);
      case 'local':
        return this.videoPage('/videos', { isLocal: true }, cursor);
      case 'federated':
        return this.videoPage('/videos', {}, cursor);
      case 'trending':
        return this.videoPage('/videos', { sort: '-trending' }, cursor);
      case 'popular':
        return this.videoPage('/videos', { sort: '-likes' }, cursor);
      case 'live':
        return this.videoPage('/videos', { isLive: true }, cursor);
      case 'history': {
        const start = Number(cursor ?? 0);
        const r = await this.req('GET', '/users/me/history/videos', { query: { start, count: 20 } });
        const data: any[] = r.data ?? [];
        return { items: data.map((v) => this.video(v)), cursor: data.length === 20 ? String(start + 20) : undefined };
      }
      case 'bookmarks': {
        const pl = await this.watchLater();
        const start = Number(cursor ?? 0);
        const r = await this.req('GET', `/video-playlists/${pl}/videos`, { query: { start, count: 20 } });
        const data: any[] = (r.data ?? []).filter((e: any) => e.video);
        return { items: data.map((e) => this.video(e.video)), cursor: data.length === 20 ? String(start + 20) : undefined };
      }
      default:
        if (feedId.startsWith('tag:')) return this.getHashtagFeed(feedId.slice(4), cursor);
        throw new Error(`Unbekannter Feed: ${feedId}`);
    }
  }

  private watchLaterId: number | undefined;
  private async watchLater(): Promise<number> {
    if (this.watchLaterId) return this.watchLaterId;
    const name = this.account.handle.split('@')[0];
    const r = await this.req('GET', `/accounts/${name}/video-playlists`, { query: { playlistType: 2, count: 5 } });
    const pl = (r.data ?? [])[0];
    if (!pl) throw new Error('Die Liste „Später ansehen“ wurde nicht gefunden.');
    this.watchLaterId = pl.id;
    return pl.id;
  }

  async getAuthorFeed(actor: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<UPost>> {
    if (filter === 'replies' || filter === 'likes' || filter === 'pinned') return { items: [] };
    const handle = actor.replace(/^@/, '');
    try {
      return await this.videoPage(`/video-channels/${encodeURIComponent(handle)}/videos`, {}, cursor);
    } catch {
      return this.videoPage(`/accounts/${encodeURIComponent(handle)}/videos`, {}, cursor);
    }
  }

  getHashtagFeed(tag: string, cursor?: string): Promise<Page<UPost>> {
    return this.videoPage('/search/videos', { tagsOneOf: tag.replace(/^#/, ''), sort: '-publishedAt' }, cursor);
  }

  private async localVideoId(post: UPost | string): Promise<string> {
    const id = typeof post === 'string' ? post : post.sourceId === this.account.id ? post.id : post.url ?? post.canonical;
    if (/^https?:\/\//.test(id)) {
      const r = await this.resolveUrl(id);
      if (r?.type === 'post') return r.id;
      throw new Error('Video konnte auf diesem Server nicht gefunden werden.');
    }
    return id;
  }

  async getThread(postId: string): Promise<UThread> {
    const id = await this.localVideoId(postId);
    const { kind, videoId } = this.parse(id);
    if (kind !== 'v' && kind !== 'c') throw new Error('Unbekannter Beitrag.');
    const [video, threads] = await Promise.all([
      this.req('GET', `/videos/${videoId}`),
      this.req('GET', `/videos/${videoId}/comment-threads`, { query: { count: 50, sort: '-createdAt' } }).catch(() => ({ data: [] })),
    ]);
    const focus = this.video(video, true);
    await this.applyRating(focus, video.id);
    const nodes: UThreadNode[] = await Promise.all(
      (threads.data ?? []).map(async (t: any) => {
        if (!t.totalReplies) return { post: this.comment(t, videoId), replies: [] };
        const tree = await this.req('GET', `/videos/${videoId}/comment-threads/${t.id}`).catch(() => null);
        const build = (n: any): UThreadNode => ({ post: this.comment(n.comment, videoId), replies: (n.children ?? []).map(build) });
        return tree ? build(tree) : { post: this.comment(t, videoId), replies: [] };
      }),
    );
    return { focus, ancestors: [], replies: nodes };
  }

  private async applyRating(post: UPost, numericId: number) {
    const r = await this.req('GET', `/users/me/videos/${numericId}/rating`).catch(() => null);
    post.viewer.liked = r?.rating === 'like';
    post.viewer.disliked = r?.rating === 'dislike';
    const exist = await this.req('GET', '/users/me/video-playlists/videos-exist', { query: { videoIds: numericId } }).catch(() => null);
    const wl = this.watchLaterId ?? (await this.watchLater().catch(() => undefined));
    post.viewer.bookmarked = !!exist?.[numericId]?.some((e: any) => e.playlistId === wl);
  }

  async getPost(postId: string): Promise<UPost> {
    const { kind, videoId } = this.parse(await this.localVideoId(postId));
    const video = await this.req('GET', `/videos/${videoId}`);
    if (kind === 'c') throw new NotSupportedError('Einzelne Kommentare abrufen');
    const p = this.video(video, true);
    await this.applyRating(p, video.id);
    return p;
  }

  getLikedBy(): Promise<Page<UProfile>> {
    return Promise.resolve({ items: [] });
  }
  getRepostedBy(): Promise<Page<UProfile>> {
    return Promise.resolve({ items: [] });
  }

  // ---------------- Interaktionen ----------------

  private async rate(post: UPost, rating: 'like' | 'dislike' | 'none') {
    const { kind, videoId } = this.parse(await this.localVideoId(post));
    if (kind !== 'v') throw new NotSupportedError('Kommentare bewerten');
    await this.req('PUT', `/videos/${videoId}/rate`, { json: { rating } });
  }
  async like(post: UPost) {
    await this.rate(post, 'like');
    return undefined;
  }
  async unlike(post: UPost) {
    await this.rate(post, 'none');
  }
  async dislike(post: UPost, on: boolean) {
    await this.rate(post, on ? 'dislike' : 'none');
  }
  repost(): Promise<string | undefined> {
    throw new NotSupportedError('Teilen');
  }
  unrepost(): Promise<void> {
    throw new NotSupportedError('Teilen');
  }
  async bookmark(post: UPost) {
    const { videoId } = this.parse(await this.localVideoId(post));
    const video = await this.req('GET', `/videos/${videoId}`);
    await this.req('POST', `/video-playlists/${await this.watchLater()}/videos`, { json: { videoId: video.id } });
  }
  async unbookmark(post: UPost) {
    const { videoId } = this.parse(await this.localVideoId(post));
    const video = await this.req('GET', `/videos/${videoId}`);
    const wl = await this.watchLater();
    const exist = await this.req('GET', '/users/me/video-playlists/videos-exist', { query: { videoIds: video.id } });
    const el = exist?.[video.id]?.find((e: any) => e.playlistId === wl);
    if (el) await this.req('DELETE', `/video-playlists/${wl}/videos/${el.playlistElementId}`);
  }
  async deletePost(post: UPost) {
    const { kind, videoId, commentId } = this.parse(post.id);
    if (kind === 'c') await this.req('DELETE', `/videos/${videoId}/comments/${commentId}`);
    else await this.req('DELETE', `/videos/${videoId}`);
  }
  async report(target: { post?: UPost; profile?: UProfile }, reason: ReportReason, comment: string) {
    const text = [reason, comment].filter(Boolean).join(': ') || 'Gemeldet über FeedSpace';
    if (target.post) {
      const { kind, videoId, commentId } = this.parse(await this.localVideoId(target.post));
      const video = await this.req('GET', `/videos/${videoId}`);
      await this.req('POST', '/abuses', { json: kind === 'c' ? { reason: text, comment: { id: Number(commentId) } } : { reason: text, video: { id: video.id } } });
    } else {
      const acc = await this.req('GET', `/accounts/${encodeURIComponent(target.profile!.handle)}`);
      await this.req('POST', '/abuses', { json: { reason: text, account: { id: acc.id } } });
    }
  }

  // ---------------- Verfassen ----------------

  async publish(draft: ComposeDraft): Promise<UPost | undefined> {
    if (draft.replyTo) {
      const { kind, videoId, commentId } = this.parse(await this.localVideoId(draft.replyTo));
      const r =
        kind === 'c'
          ? await this.req('POST', `/videos/${videoId}/comments/${commentId}`, { json: { text: draft.text } })
          : await this.req('POST', `/videos/${videoId}/comment-threads`, { json: { text: draft.text } });
      return this.comment(r.comment, videoId);
    }
    const video = draft.media.find((m) => m.type === 'video');
    if (!video) throw new Error('Für PeerTube wird ein Video benötigt.');
    const me = await this.req('GET', '/users/me');
    const channelId = me.videoChannels?.[0]?.id;
    if (!channelId) throw new Error('Kein Kanal zum Hochladen gefunden.');
    const form = new FormData();
    form.append('videofile', video.file);
    form.append('channelId', String(channelId));
    form.append('name', (draft.title || draft.text.split('\n')[0] || video.file.name).slice(0, 120));
    if (draft.text) form.append('description', draft.text);
    form.append('privacy', draft.visibility === 'unlisted' ? '2' : draft.visibility === 'private' || draft.visibility === 'direct' ? '3' : '1');
    if (draft.language) form.append('language', draft.language);
    if (draft.sensitive) form.append('nsfw', 'true');
    form.append('waitTranscoding', 'true');
    const r = await this.req('POST', '/videos/upload', { form });
    return this.getPost(`v:${r.video.uuid}`).catch(() => undefined);
  }

  // ---------------- Livestreams ----------------

  /** Live-Einstellungen des Servers (GET /config) */
  async getLiveConfig(): Promise<PeerTubeLiveConfig> {
    const c = await this.req('GET', '/config');
    const l = c?.live ?? {};
    return {
      enabled: !!l.enabled,
      allowReplay: !!l.allowReplay,
      maxDuration: typeof l.maxDuration === 'number' && l.maxDuration > 0 ? l.maxDuration : undefined,
      maxUserLives: typeof l.maxUserLives === 'number' && l.maxUserLives >= 0 ? l.maxUserLives : undefined,
    };
  }

  /** Eigene Kanäle (für Upload und Livestream) */
  async getMyChannels(): Promise<{ id: number; name: string; displayName: string }[]> {
    const me = await this.req('GET', '/users/me');
    return (me.videoChannels ?? []).map((c: any) => ({ id: c.id, name: c.name, displayName: c.displayName || c.name }));
  }

  /** Livestream anlegen (POST /videos/live) und Zugangsdaten für die Streaming-Software holen */
  async createLive(input: {
    channelId: number;
    name: string;
    description?: string;
    privacy: 'public' | 'unlisted' | 'private';
    permanentLive: boolean;
    saveReplay: boolean;
  }): Promise<PeerTubeLive> {
    const form = new FormData();
    form.append('channelId', String(input.channelId));
    form.append('name', input.name.slice(0, 120));
    if (input.description) form.append('description', input.description);
    form.append('privacy', input.privacy === 'unlisted' ? '2' : input.privacy === 'private' ? '3' : '1');
    form.append('permanentLive', String(input.permanentLive));
    // PeerTube lehnt „dauerhaft“ zusammen mit „Aufzeichnung speichern“ auf manchen Servern ab
    form.append('saveReplay', String(input.saveReplay));
    const r = await this.req('POST', '/videos/live', { form });
    return this.getLive(r.video.uuid ?? String(r.video.id));
  }

  /** Zugangsdaten und Zustand eines Livestreams */
  async getLive(id: string): Promise<PeerTubeLive> {
    const [live, video] = await Promise.all([this.req('GET', `/videos/live/${id}`), this.req('GET', `/videos/${id}`)]);
    return {
      id: String(video.uuid ?? id),
      name: video.name,
      state: video.state?.label ?? '',
      stateId: video.state?.id,
      watchUrl: video.url ?? `${this.instance}/w/${video.shortUUID ?? video.uuid}`,
      rtmpUrl: live.rtmpUrl,
      rtmpsUrl: live.rtmpsUrl,
      streamKey: live.streamKey,
      permanentLive: !!live.permanentLive,
      saveReplay: !!live.saveReplay,
      thumbnail: this.abs(video.thumbnailPath ?? video.previewPath),
      postId: `v:${video.uuid}`,
    };
  }

  /** Eigene Livestreams (GET /users/me/videos?isLive=true) */
  async listMyLives(): Promise<PeerTubeLive[]> {
    const r = await this.req('GET', '/users/me/videos', { query: { isLive: true, count: 20, sort: '-createdAt' } });
    const vids: any[] = r.data ?? [];
    return Promise.all(vids.map((v) => this.getLive(v.uuid).catch(() => null))).then((l) => l.filter(Boolean) as PeerTubeLive[]);
  }

  async deleteLive(id: string): Promise<void> {
    await this.req('DELETE', `/videos/${id}`);
  }

  // ---------------- Profile (Kanäle und Konten) ----------------

  async getProfile(actor: string): Promise<UProfile> {
    const handle = actor.replace(/^@/, '');
    let data: any;
    let isChannel = true;
    try {
      data = await this.req('GET', `/video-channels/${encodeURIComponent(handle)}`);
    } catch {
      data = await this.req('GET', `/accounts/${encodeURIComponent(handle)}`);
      isChannel = false;
    }
    const a = this.actor(data);
    const html = markdownToHtml(data.description ?? '', data.url);
    const sub = await this.req('GET', '/users/me/subscriptions/exist', { query: { uris: a.handle } }).catch(() => ({}));
    const banner = data.banners?.[data.banners.length - 1]?.path;
    return {
      id: a.handle,
      sourceId: this.account.id,
      handle: a.handle,
      displayName: a.displayName,
      avatar: a.avatar,
      banner: this.abs(banner),
      description: { html, text: htmlToText(html) },
      url: data.url,
      followersCount: data.followersCount,
      followingCount: data.followingCount,
      createdAt: data.createdAt,
      isSelf: !isChannel && a.handle === this.account.handle,
      relationship: { following: !!sub?.[a.handle], followedBy: false, muting: false, blocking: false },
    };
  }
  async getFollowers(): Promise<Page<UProfile>> {
    return { items: [] };
  }
  async getFollowing(actor: string, cursor?: string): Promise<Page<UProfile>> {
    if (actor.replace(/^@/, '') !== this.account.handle) return { items: [] };
    const start = Number(cursor ?? 0);
    const r = await this.req('GET', '/users/me/subscriptions', { query: { start, count: 30 } });
    const items = (r.data ?? []).map((c: any) => {
      const a = this.actor(c);
      return { id: a.handle, sourceId: this.account.id, handle: a.handle, displayName: a.displayName, avatar: a.avatar, description: { text: c.description ?? '' }, isSelf: false };
    });
    return { items, cursor: items.length === 30 ? String(start + 30) : undefined };
  }
  async follow(p: UProfile) {
    await this.req('POST', '/users/me/subscriptions', { json: { uri: p.handle } });
  }
  async unfollow(p: UProfile) {
    await this.req('DELETE', `/users/me/subscriptions/${encodeURIComponent(p.handle)}`);
  }
  async mute(p: UProfile, mute: boolean) {
    if (mute) await this.req('POST', '/users/me/blocklist/accounts', { json: { accountName: p.handle } });
    else await this.req('DELETE', `/users/me/blocklist/accounts/${encodeURIComponent(p.handle)}`);
  }
  block(p: UProfile, block: boolean) {
    return this.mute(p, block);
  }
  async updateProfile(input: { displayName?: string; description?: string; avatar?: File }) {
    const body: Record<string, unknown> = {};
    if (input.displayName !== undefined) body.displayName = input.displayName;
    if (input.description !== undefined) body.description = input.description;
    await this.req('PUT', '/users/me', { json: body });
    if (input.avatar) {
      const form = new FormData();
      form.append('avatarfile', input.avatar);
      await this.req('POST', '/users/me/avatar/pick', { form });
    }
    if (input.displayName) useAccounts.getState().update(this.account.id, { displayName: input.displayName });
  }

  // ---------------- Benachrichtigungen ----------------

  async getNotifications(cursor?: string): Promise<Page<UNotification>> {
    const start = Number(cursor ?? 0);
    const r = await this.req('GET', '/users/me/notifications', { query: { start, count: 30, sort: '-createdAt' } });
    const data: any[] = r.data ?? [];
    return {
      items: data.map((n) => {
        const type = NOTIF_TYPES[n.type] ?? 'other';
        const v = n.video ?? n.comment?.video;
        const actor = n.comment?.account ?? n.actorFollow?.follower ?? n.video?.channel;
        const vid = v?.uuid;
        return {
          key: `${this.account.id}|${n.id}`,
          sourceId: this.account.id,
          id: String(n.id),
          type,
          actors: actor ? [this.actor(actor)] : [],
          createdAt: n.createdAt,
          isRead: !!n.read,
          post:
            type === 'status' && v
              ? this.video({ ...v, channel: v.channel ?? n.video?.channel ?? {} })
              : n.comment && vid
                ? this.comment({ ...n.comment, text: n.comment.text ?? '', createdAt: n.createdAt }, vid)
                : undefined,
          subject: v && type !== 'status' ? this.video({ ...v, channel: v.channel ?? {} }) : undefined,
        } satisfies UNotification;
      }),
      cursor: start + data.length < (r.total ?? 0) ? String(start + data.length) : undefined,
    };
  }
  async getUnreadCount() {
    const r = await this.req('GET', '/users/me/notifications', { query: { unread: true, count: 0 } });
    return r.total ?? 0;
  }
  async markNotificationsRead() {
    await this.req('POST', '/users/me/notifications/read-all');
  }

  // ---------------- Suche & Entdecken ----------------

  async search(query: string, kind: SearchKind, cursor?: string): Promise<SearchResults> {
    const empty: SearchResults = { posts: [], profiles: [], tags: [] };
    const start = Number(cursor ?? 0);
    if (kind === 'people' || kind === 'feeds') {
      const r = await this.req('GET', '/search/video-channels', { query: { search: query, start, count: 20 } });
      const profiles = (r.data ?? []).map((c: any) => {
        const a = this.actor(c);
        return { id: a.handle, sourceId: this.account.id, handle: a.handle, displayName: a.displayName, avatar: a.avatar, description: { text: c.description ?? '' }, followersCount: c.followersCount, isSelf: false } as UProfile;
      });
      return { ...empty, profiles, cursor: profiles.length === 20 ? String(start + 20) : undefined };
    }
    if (kind === 'tags') {
      const p = await this.getHashtagFeed(query, cursor);
      return { ...empty, posts: p.items, cursor: p.cursor };
    }
    const p = await this.videoPage('/search/videos', { search: query, sort: kind === 'latest' ? '-publishedAt' : '-match' }, cursor);
    return { ...empty, posts: p.items, cursor: p.cursor };
  }

  async getTrends(): Promise<UTrend[]> {
    const r = await this.req('GET', '/videos', { query: { sort: '-trending', count: 8 } }).catch(() => ({ data: [] }));
    return (r.data ?? []).map((v: any) => ({ kind: 'link' as const, name: v.name, url: v.url, description: `${compactNumber(v.views)} Aufrufe`, image: this.abs(v.thumbnailPath) }));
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

  async typeahead(): Promise<UProfile[]> {
    return [];
  }

  async resolveUrl(url: string) {
    const r = await this.req('GET', '/search/videos', { query: { search: url, searchTarget: 'local', count: 1 } }).catch(() => null);
    const v = r?.data?.[0];
    if (v) return { type: 'post' as const, id: `v:${v.uuid}` };
    const c = await this.req('GET', '/search/video-channels', { query: { search: url, count: 1 } }).catch(() => null);
    const ch = c?.data?.[0];
    if (ch) return { type: 'profile' as const, id: `${ch.name}@${ch.host ?? hostOf(this.instance)}` };
    return undefined;
  }
}

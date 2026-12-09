/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Lemmy (API v3, auch unter Lemmy 1.0 verfügbar) und PieFed (Lemmy-ähnliche API unter /api/alpha).
 * Forenartige Netzwerke im Fediverse: Communities, Beiträge mit Titel, Kommentarbäume, Abstimmungen.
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
  UFeedGenerator,
  UList,
  UMessage,
  UNotification,
  UPost,
  UProfile,
  UReport,
  UThread,
  UThreadNode,
  UTrend,
} from './types';
import { HttpError, hostOf } from '../lib/http';
import { markdownToHtml } from '../lib/markup';
import { htmlToText } from '../lib/html';
import { detectEmbed, directMediaType } from '../lib/embeds';
import { useAccounts } from '../state/accounts';

function apiBase(instance: string, software: string) {
  return `${instance}${software === 'piefed' ? '/api/alpha' : '/api/v3'}`;
}

async function call(base: string, method: string, path: string, opts: { jwt?: string; query?: Record<string, unknown>; json?: unknown } = {}): Promise<any> {
  const u = new URL(base + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.jwt) headers.Authorization = `Bearer ${opts.jwt}`;
  if (opts.json !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(u, { method, headers, body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined });
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const code = data?.error ?? data?.message ?? `HTTP ${res.status}`;
    const known: Record<string, string> = {
      incorrect_login: 'Benutzername oder Passwort ist falsch.',
      missing_totp_token: 'Bitte den Zwei-Faktor-Code eingeben.',
      incorrect_totp_token: 'Der Zwei-Faktor-Code ist falsch.',
      not_logged_in: 'Zugang abgelaufen – bitte erneut anmelden.',
      email_not_verified: 'Die E-Mail-Adresse ist noch nicht bestätigt.',
      registration_application_is_pending: 'Die Registrierung wurde noch nicht freigegeben.',
    };
    throw new HttpError(res.status, known[code] ?? String(code), data);
  }
  return data;
}

export async function loginLemmy(instance: string, software: 'lemmy' | 'piefed', username: string, password: string, totp?: string): Promise<Omit<Account, 'id' | 'color' | 'addedAt'>> {
  const base = apiBase(instance, software);
  const body = software === 'piefed' ? { username, password } : { username_or_email: username, password, totp_2fa_token: totp || undefined };
  const r = await call(base, 'POST', '/user/login', { json: body });
  if (!r?.jwt) throw new Error('Anmeldung fehlgeschlagen.');
  const site = await call(base, 'GET', '/site', { jwt: r.jwt });
  const person = site.my_user?.local_user_view?.person;
  if (!person) throw new Error('Benutzerdaten konnten nicht geladen werden.');
  const host = new URL(instance).host;
  return {
    protocol: 'activitypub',
    software,
    server: host,
    userId: String(person.id),
    handle: `${person.name}@${host}`,
    displayName: person.display_name || person.name,
    avatar: person.avatar ?? undefined,
    activitypub: { instance, accessToken: r.jwt },
    limits: { maxChars: 10000, maxMedia: 1 },
  };
}

type Kind = 'p' | 'c';
function makeId(kind: Kind, id: number | string) {
  return `${kind}:${id}`;
}
function parseId(id: string): { kind: Kind; id: number } {
  const [k, n] = id.split(':');
  if ((k === 'p' || k === 'c') && n) return { kind: k, id: Number(n) };
  return { kind: 'p', id: Number(id) };
}

export class LemmyClient implements NetworkClient {
  readonly features: ClientFeatures;
  private instance: string;
  private base: string;
  private jwt: string;
  private host: string;

  constructor(public readonly account: Account) {
    this.instance = account.activitypub!.instance;
    this.jwt = account.activitypub!.accessToken;
    this.base = apiBase(this.instance, account.software);
    this.host = new URL(this.instance).host;
    this.features = {
      visibility: false,
      contentWarning: false,
      selfLabels: false,
      polls: false,
      quotes: false,
      edit: false,
      bookmarks: true,
      threadgate: false,
      customFeeds: true,
      hashtagsFollow: false,
      translation: false,
      scheduled: false,
      directMessages: 'chat',
      likesTab: false,
      mediaGrid: false,
      video: false,
      reposts: false,
      votes: true,
      titleRequired: true,
      communityRequired: true,
      mediaRequired: false,
      followUsers: false,
      maxChars: 10000,
      maxMedia: 1,
    };
  }

  private req<T = any>(method: string, path: string, opts: { query?: Record<string, unknown>; json?: unknown } = {}): Promise<T> {
    return call(this.base, method, path, { ...opts, jwt: this.jwt });
  }

  // ---------------- Umwandlung ----------------

  private actorHandle(p: any): string {
    return `${p.name}@${p.actor_id ? hostOf(p.actor_id) : this.host}`;
  }

  author(p: any): UAuthor {
    return {
      id: String(p.id),
      handle: this.actorHandle(p),
      displayName: p.display_name || p.name,
      avatar: p.avatar ?? undefined,
      url: p.actor_id,
      bot: !!p.bot_account,
    };
  }

  private communityOf(c: any) {
    return c ? { id: String(c.id), name: `${c.name}@${hostOf(c.actor_id ?? this.instance)}`, title: c.title || c.name, icon: c.icon ?? undefined } : undefined;
  }

  postView(v: any): UPost {
    const p = v.post;
    const counts = v.counts ?? {};
    const url: string | undefined = p.url ?? undefined;
    const isImage = !!url && ((p.url_content_type ?? '').startsWith('image/') || directMediaType(url) === 'image');
    const isVideo = !!url && ((p.url_content_type ?? '').startsWith('video/') || directMediaType(url) === 'video');
    const html = markdownToHtml(p.body, p.ap_id);
    const community = this.communityOf(v.community);
    const id = makeId('p', p.id);
    return {
      key: `${this.account.id}|${id}`,
      sourceId: this.account.id,
      protocol: 'activitypub',
      id,
      canonical: p.ap_id,
      url: p.ap_id,
      author: this.author(v.creator),
      createdAt: p.published,
      sortAt: p.published,
      editedAt: p.updated ?? undefined,
      title: p.name,
      content: { html, text: htmlToText(html) },
      sensitive: !!p.nsfw,
      contentWarning: p.nsfw ? 'NSFW' : undefined,
      media: isImage ? [{ type: 'image', url: url!, alt: p.alt_text ?? p.name }] : isVideo ? [{ type: 'video', url: url!, previewUrl: p.thumbnail_url ?? undefined }] : [],
      card:
        url && !isImage && !isVideo
          ? { url, title: p.embed_title ?? undefined, description: p.embed_description ?? undefined, image: p.thumbnail_url ?? undefined, embedUrl: detectEmbed(url)?.embedUrl }
          : undefined,
      isReply: false,
      community,
      reason: community ? `in ${community.title}` : undefined,
      pinned: !!(p.featured_community || p.featured_local),
      moderation: { removed: !!p.removed, locked: !!p.locked, featured: !!p.featured_community },
      counts: { replies: counts.comments ?? 0, reposts: 0, likes: counts.upvotes ?? counts.score ?? 0, dislikes: counts.downvotes ?? 0 },
      viewer: { liked: v.my_vote === 1, disliked: v.my_vote === -1, bookmarked: !!v.saved },
      isOwn: String(v.creator?.id) === this.account.userId,
      disabledActions: ['repost', 'quote'],
    };
  }

  commentView(v: any): UPost {
    const c = v.comment;
    const counts = v.counts ?? {};
    const path: string[] = String(c.path ?? '0').split('.');
    const parentId = path.length > 2 ? path[path.length - 2] : undefined;
    const html = c.deleted ? '<p><em>gelöscht</em></p>' : c.removed ? '<p><em>entfernt</em></p>' : markdownToHtml(c.content, c.ap_id);
    const id = makeId('c', c.id);
    return {
      key: `${this.account.id}|${id}`,
      sourceId: this.account.id,
      protocol: 'activitypub',
      id,
      canonical: c.ap_id,
      url: c.ap_id,
      author: this.author(v.creator),
      createdAt: c.published,
      sortAt: c.published,
      editedAt: c.updated ?? undefined,
      content: { html, text: htmlToText(html) },
      media: [],
      isReply: true,
      replyTo: { id: parentId ? makeId('c', parentId) : makeId('p', c.post_id) },
      replyRoot: { id: makeId('p', c.post_id) },
      community: this.communityOf(v.community),
      moderation: { removed: !!c.removed, locked: !!c.locked },
      counts: { replies: counts.child_count ?? 0, reposts: 0, likes: counts.upvotes ?? counts.score ?? 0, dislikes: counts.downvotes ?? 0 },
      viewer: { liked: v.my_vote === 1, disliked: v.my_vote === -1, bookmarked: !!v.saved },
      isOwn: String(v.creator?.id) === this.account.userId,
      disabledActions: ['repost', 'quote'],
    };
  }

  personProfile(pv: any): UProfile {
    const p = pv.person ?? pv;
    const html = markdownToHtml(p.bio, p.actor_id);
    return {
      id: String(p.id),
      sourceId: this.account.id,
      handle: this.actorHandle(p),
      displayName: p.display_name || p.name,
      avatar: p.avatar ?? undefined,
      banner: p.banner ?? undefined,
      description: { html, text: htmlToText(html) },
      url: p.actor_id,
      postsCount: (pv.counts?.post_count ?? 0) + (pv.counts?.comment_count ?? 0),
      createdAt: p.published,
      bot: !!p.bot_account,
      isSelf: String(p.id) === this.account.userId,
    };
  }

  // ---------------- Feeds ----------------

  async listFeeds(): Promise<FeedDescriptor[]> {
    const feeds: FeedDescriptor[] = [
      { id: 'home', name: 'Abonniert', kind: 'home', pinned: true, description: 'Neueste Beiträge abonnierter Communities' },
      { id: 'home:hot', name: 'Abonniert – angesagt', kind: 'home' },
      { id: 'local', name: 'Lokal', kind: 'local', pinned: true },
      { id: 'all', name: 'Alle', kind: 'federated', pinned: true },
      { id: 'all:hot', name: 'Alle – angesagt', kind: 'trending' },
    ];
    const site = await this.req('GET', '/site').catch(() => null);
    const follows: any[] = site?.my_user?.follows ?? [];
    for (const f of follows) {
      const c = f.community;
      feeds.push({ id: `community:${c.id}`, name: c.title || c.name, kind: 'generator', description: `!${c.name}@${hostOf(c.actor_id)}`, avatar: c.icon ?? undefined });
    }
    feeds.push({ id: 'bookmarks', name: 'Gespeichert', kind: 'bookmarks' });
    return feeds;
  }

  private async postList(query: Record<string, unknown>, cursor?: string): Promise<Page<UPost>> {
    // Moderationsrechte vorab laden, damit das Beitragsmenü sie sofort kennt
    void this.loadModeration();
    const page = Number(cursor ?? 1);
    const r = await this.req('GET', '/post/list', { query: { limit: 20, page, sort: 'New', ...query } });
    const posts: any[] = r.posts ?? [];
    return { items: posts.map((p) => this.postView(p)), cursor: posts.length >= 20 ? String(page + 1) : undefined };
  }

  getFeed(feedId: string, cursor?: string): Promise<Page<UPost>> {
    switch (true) {
      case feedId === 'home':
        return this.postList({ type_: 'Subscribed' }, cursor);
      case feedId === 'home:hot':
        return this.postList({ type_: 'Subscribed', sort: 'Hot' }, cursor);
      case feedId === 'local':
        return this.postList({ type_: 'Local' }, cursor);
      case feedId === 'all':
        return this.postList({ type_: 'All' }, cursor);
      case feedId === 'all:hot':
        return this.postList({ type_: 'All', sort: 'Hot' }, cursor);
      case feedId === 'bookmarks':
        return this.postList({ saved_only: true }, cursor);
      case feedId.startsWith('community:'):
        return this.postList({ community_id: feedId.slice(10) }, cursor);
      default:
        throw new Error(`Unbekannter Feed: ${feedId}`);
    }
  }

  async getFeedInfo(feedId: string) {
    if (!feedId.startsWith('community:')) return undefined;
    const r = await this.req('GET', '/community', { query: { id: feedId.slice(10) } });
    const c = r.community_view.community;
    return {
      name: c.title || c.name,
      description: htmlToText(markdownToHtml(c.description)).slice(0, 400),
      avatar: c.icon ?? undefined,
      subscribed: r.community_view.subscribed === 'Subscribed' || r.community_view.subscribed === 'Pending',
    };
  }

  async subscribeFeed(feedId: string, subscribe: boolean) {
    if (!feedId.startsWith('community:')) throw new NotSupportedError('Abonnieren');
    await this.req('POST', '/community/follow', { json: { community_id: Number(feedId.slice(10)), follow: subscribe } });
  }

  async getAuthorFeed(actor: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<UPost>> {
    if (filter === 'likes' || filter === 'pinned') return { items: [] };
    const page = Number(cursor ?? 1);
    const r = await this.req('GET', '/user', { query: { ...this.actorQuery(actor), sort: 'New', page, limit: 20 } });
    const posts = (r.posts ?? []).map((p: any) => this.postView(p));
    const comments = filter === 'replies' ? (r.comments ?? []).map((c: any) => this.commentView(c)) : [];
    let items: UPost[] = [...posts, ...comments].sort((a, b) => Date.parse(b.sortAt) - Date.parse(a.sortAt));
    if (filter === 'media') items = items.filter((p) => p.media.length || p.card?.embedUrl);
    const more = (r.posts?.length ?? 0) >= 20 || (r.comments?.length ?? 0) >= 20;
    return { items, cursor: more ? String(page + 1) : undefined };
  }

  private actorQuery(actor: string): Record<string, unknown> {
    if (/^\d+$/.test(actor)) return { person_id: actor };
    return { username: actor.replace(/^@/, '') };
  }

  async getHashtagFeed(tag: string, cursor?: string): Promise<Page<UPost>> {
    const r = await this.search(tag.replace(/^#/, ''), 'latest', cursor);
    return { items: r.posts, cursor: r.cursor };
  }

  async getThread(postId: string): Promise<UThread> {
    let { kind, id } = parseId(await this.localId(postId));
    let focusComment: UPost | undefined;
    if (kind === 'c') {
      const r = await this.req('GET', '/comment', { query: { id } });
      focusComment = this.commentView(r.comment_view);
      id = r.comment_view.comment.post_id;
      kind = 'p';
    }
    const [postR, commentsR] = await Promise.all([
      this.req('GET', '/post', { query: { id } }),
      this.req('GET', '/comment/list', { query: { post_id: id, max_depth: 8, sort: 'Hot', type_: 'All', limit: 300 } }),
    ]);
    const post = this.postView(postR.post_view);
    const comments: any[] = commentsR.comments ?? [];
    const nodes = new Map<string, UThreadNode>();
    const order: { node: UThreadNode; path: string[] }[] = [];
    for (const c of comments) {
      const node = { post: this.commentView(c), replies: [] as UThreadNode[] };
      nodes.set(String(c.comment.id), node);
      order.push({ node, path: String(c.comment.path).split('.') });
    }
    const roots: UThreadNode[] = [];
    for (const { node, path } of order) {
      const parent = path.length > 2 ? nodes.get(path[path.length - 2]) : undefined;
      if (parent) parent.replies.push(node);
      else roots.push(node);
    }
    if (focusComment) {
      // Kommentar im Fokus: Beitrag und Elternkommentare als Vorfahren
      const path = order.find((o) => o.node.post.id === focusComment!.id)?.path ?? [];
      const ancestors = [post, ...path.slice(1, -1).map((pid) => nodes.get(pid)?.post).filter(Boolean)] as UPost[];
      const self = nodes.get(focusComment.id.slice(2));
      return { focus: focusComment, ancestors, replies: self?.replies ?? [] };
    }
    return { focus: post, ancestors: [], replies: roots };
  }

  async getPost(postId: string): Promise<UPost> {
    const { kind, id } = parseId(await this.localId(postId));
    if (kind === 'c') return this.commentView((await this.req('GET', '/comment', { query: { id } })).comment_view);
    return this.postView((await this.req('GET', '/post', { query: { id } })).post_view);
  }

  getLikedBy(): Promise<Page<UProfile>> {
    return Promise.resolve({ items: [] });
  }
  getRepostedBy(): Promise<Page<UProfile>> {
    return Promise.resolve({ items: [] });
  }

  /** Beiträge anderer Konten auf diesem Server auflösen */
  private async localId(postOrId: string | UPost): Promise<string> {
    if (typeof postOrId !== 'string') {
      if (postOrId.sourceId === this.account.id) return postOrId.id;
      return this.localId(postOrId.canonical);
    }
    if (/^https?:\/\//.test(postOrId)) {
      const r = await this.resolveUrl(postOrId);
      if (r?.type === 'post') return r.id;
      throw new Error('Beitrag konnte auf diesem Server nicht gefunden werden.');
    }
    return postOrId;
  }

  // ---------------- Interaktionen ----------------

  private async vote(post: UPost, score: -1 | 0 | 1) {
    const { kind, id } = parseId(await this.localId(post));
    if (kind === 'c') await this.req('POST', '/comment/like', { json: { comment_id: id, score } });
    else await this.req('POST', '/post/like', { json: { post_id: id, score } });
  }
  async like(post: UPost) {
    await this.vote(post, 1);
    return undefined;
  }
  async unlike(post: UPost) {
    await this.vote(post, 0);
  }
  async dislike(post: UPost, on: boolean) {
    await this.vote(post, on ? -1 : 0);
  }
  repost(): Promise<string | undefined> {
    throw new NotSupportedError('Teilen');
  }
  unrepost(): Promise<void> {
    throw new NotSupportedError('Teilen');
  }
  private async save(post: UPost, save: boolean) {
    const { kind, id } = parseId(await this.localId(post));
    if (kind === 'c') await this.req('PUT', '/comment/save', { json: { comment_id: id, save } });
    else await this.req('PUT', '/post/save', { json: { post_id: id, save } });
  }
  bookmark(post: UPost) {
    return this.save(post, true);
  }
  unbookmark(post: UPost) {
    return this.save(post, false);
  }
  async deletePost(post: UPost) {
    const { kind, id } = parseId(post.id);
    if (kind === 'c') await this.req('POST', '/comment/delete', { json: { comment_id: id, deleted: true } });
    else await this.req('POST', '/post/delete', { json: { post_id: id, deleted: true } });
  }
  // ---------------- Moderation (eigene Communities) ----------------

  private moderated?: Set<string>;
  private moderatedLoading?: Promise<void>;

  /** Communities, die das Konto moderiert (aus /site → my_user.moderates) */
  loadModeration(): Promise<void> {
    this.moderatedLoading ??= this.req('GET', '/site')
      .then((site) => {
        this.moderated = new Set((site?.my_user?.moderates ?? []).map((m: any) => String(m.community.id)));
        this.isAdmin = !!site?.my_user?.local_user_view?.local_user?.admin || !!site?.my_user?.local_user_view?.person?.admin;
      })
      .catch(() => {
        this.moderatedLoading = undefined;
      });
    return this.moderatedLoading;
  }
  private isAdmin = false;

  moderatedCommunities(): string[] {
    return [...(this.moderated ?? [])];
  }

  canModerate(post: UPost): boolean {
    if (post.sourceId !== this.account.id || !post.community) return false;
    if (!this.moderated) {
      void this.loadModeration();
      return false;
    }
    return this.isAdmin || this.moderated.has(post.community.id);
  }

  async modRemove(post: UPost, removed: boolean, reason?: string) {
    const { kind, id } = parseId(post.id);
    if (kind === 'c') await this.req('POST', '/comment/remove', { json: { comment_id: id, removed, reason: reason || undefined } });
    else await this.req('POST', '/post/remove', { json: { post_id: id, removed, reason: reason || undefined } });
  }

  async modLock(post: UPost, locked: boolean) {
    const { kind, id } = parseId(post.id);
    if (kind === 'c') {
      if (this.account.software !== 'piefed') throw new NotSupportedError('Kommentare sperren');
      await this.req('POST', '/comment/lock', { json: { comment_id: id, locked } });
    } else await this.req('POST', '/post/lock', { json: { post_id: id, locked } });
  }

  async modFeature(post: UPost, featured: boolean) {
    const { kind, id } = parseId(post.id);
    if (kind === 'c') throw new NotSupportedError('Kommentare anheften');
    await this.req('POST', '/post/feature', { json: { post_id: id, featured, feature_type: 'Community' } });
  }

  async modBanAuthor(post: UPost, ban: boolean, reason: string, days?: number) {
    const community_id = Number(post.community!.id);
    const person = Number(post.author.id);
    if (this.account.software === 'piefed') {
      if (!ban) await this.req('PUT', '/community/moderate/unban', { json: { community_id, user_id: person } });
      else
        await this.req('POST', '/community/moderate/ban', {
          json: { community_id, user_id: person, reason: reason || 'Verstoß gegen die Regeln', ...(days ? { expires_at: new Date(Date.now() + days * 86_400_000).toISOString() } : { permanent: true }) },
        });
      return;
    }
    await this.req('POST', '/community/ban_user', {
      json: { community_id, person_id: person, ban, reason: reason || undefined, expires: ban && days ? Math.floor(Date.now() / 1000) + days * 86_400 : undefined },
    });
  }

  async getReports(unresolvedOnly: boolean, cursor?: string): Promise<Page<UReport>> {
    const page = Number(cursor ?? 1);
    const query = { page, limit: 20, unresolved_only: unresolvedOnly };
    const [posts, comments] = await Promise.all([
      this.req('GET', '/post/report/list', { query }).catch(() => ({ post_reports: [] })),
      this.req('GET', '/comment/report/list', { query }).catch(() => ({ comment_reports: [] })),
    ]);
    const items: UReport[] = [
      ...(posts.post_reports ?? []).map((r: any) => ({
        id: `p:${r.post_report.id}`,
        kind: 'post' as const,
        reason: r.post_report.reason,
        createdAt: r.post_report.published,
        resolved: !!r.post_report.resolved,
        reporter: this.author(r.creator),
        post: this.postView({ ...r, creator: r.post_creator }),
        community: r.community?.title ?? r.community?.name,
      })),
      ...(comments.comment_reports ?? []).map((r: any) => ({
        id: `c:${r.comment_report.id}`,
        kind: 'comment' as const,
        reason: r.comment_report.reason,
        createdAt: r.comment_report.published,
        resolved: !!r.comment_report.resolved,
        reporter: this.author(r.creator),
        post: this.commentView({ ...r, creator: r.comment_creator }),
        community: r.community?.title ?? r.community?.name,
      })),
    ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const more = (posts.post_reports?.length ?? 0) >= 20 || (comments.comment_reports?.length ?? 0) >= 20;
    return { items, cursor: more ? String(page + 1) : undefined };
  }

  async resolveReport(report: UReport, resolved: boolean) {
    const [kind, id] = report.id.split(':');
    await this.req('PUT', kind === 'c' ? '/comment/report/resolve' : '/post/report/resolve', { json: { report_id: Number(id), resolved } });
  }

  async report(target: { post?: UPost; profile?: UProfile }, reason: ReportReason, comment: string) {
    if (!target.post) throw new NotSupportedError('Konten melden');
    const { kind, id } = parseId(await this.localId(target.post));
    const text = [reason, comment].filter(Boolean).join(': ');
    if (kind === 'c') await this.req('POST', '/comment/report', { json: { comment_id: id, reason: text } });
    else await this.req('POST', '/post/report', { json: { post_id: id, reason: text } });
  }

  // ---------------- Verfassen ----------------

  private async uploadImage(file: File): Promise<string> {
    const form = new FormData();
    if (this.account.software === 'piefed') {
      form.append('file', file);
      const res = await fetch(`${this.base}/upload/image`, { method: 'POST', headers: { Authorization: `Bearer ${this.jwt}` }, body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error('Bild-Upload fehlgeschlagen.');
      return data.url;
    }
    form.append('images[]', file);
    const res = await fetch(`${this.instance}/pictrs/image`, { method: 'POST', headers: { Authorization: `Bearer ${this.jwt}` }, body: form });
    const data = await res.json().catch(() => ({}));
    const f = data.files?.[0]?.file;
    if (!res.ok || !f) throw new Error('Bild-Upload fehlgeschlagen.');
    return `${this.instance}/pictrs/image/${f}`;
  }

  async publish(draft: ComposeDraft): Promise<UPost | undefined> {
    if (draft.replyTo) {
      const target = parseId(await this.localId(draft.replyTo));
      let postId = target.id;
      let parentId: number | undefined;
      if (target.kind === 'c') {
        const r = await this.req('GET', '/comment', { query: { id: target.id } });
        postId = r.comment_view.comment.post_id;
        parentId = target.id;
      }
      const r = await this.req('POST', '/comment', { json: { content: draft.text, post_id: postId, parent_id: parentId } });
      return this.commentView(r.comment_view);
    }
    const communityId = draft.communities?.[this.account.id];
    if (!communityId) throw new Error('Bitte eine Community auswählen.');
    const title = (draft.title ?? '').trim() || draft.text.split('\n')[0].slice(0, 200);
    if (!title) throw new Error('Bitte einen Titel eingeben.');
    let url = draft.linkCard?.url;
    let body = draft.text;
    const images = draft.media.filter((m) => m.type === 'image' || m.type === 'gif');
    if (images.length) {
      const urls: string[] = [];
      for (const m of images) urls.push(await this.uploadImage(m.file));
      url = urls[0];
      if (urls.length > 1) body = `${body}\n\n${urls.slice(1).map((u) => `![](${u})`).join('\n')}`;
    }
    if (!url) url = body.match(/https?:\/\/\S+/)?.[0];
    const r = await this.req('POST', '/post', {
      json: { name: title, community_id: Number(communityId), body: body || undefined, url, nsfw: !!draft.sensitive, language_id: undefined },
    });
    return this.postView(r.post_view);
  }

  async getCommunities(query?: string) {
    if (query) {
      const r = await this.req('GET', '/search', { query: { q: query, type_: 'Communities', limit: 20, sort: 'TopAll' } });
      return (r.communities ?? []).map((cv: any) => this.communityOf(cv.community)!);
    }
    const site = await this.req('GET', '/site');
    return (site.my_user?.follows ?? []).map((f: any) => this.communityOf(f.community)!);
  }

  // ---------------- Profile ----------------

  async getProfile(actor: string): Promise<UProfile> {
    const r = await this.req('GET', '/user', { query: { ...this.actorQuery(actor), limit: 1 } });
    const p = this.personProfile(r.person_view);
    if (!p.isSelf) {
      const site = await this.req('GET', '/site').catch(() => null);
      const blocked = (site?.my_user?.person_blocks ?? []).some((b: any) => String(b.target?.id ?? b.person?.id) === p.id);
      p.relationship = { following: false, followedBy: false, muting: false, blocking: blocked };
    }
    return p;
  }
  getFollowers(): Promise<Page<UProfile>> {
    return Promise.resolve({ items: [] });
  }
  getFollowing(): Promise<Page<UProfile>> {
    return Promise.resolve({ items: [] });
  }
  follow(): Promise<void> {
    throw new NotSupportedError('Personen folgen (bei Lemmy abonnierst du Communities)');
  }
  unfollow(): Promise<void> {
    throw new NotSupportedError('Personen entfolgen');
  }
  mute(): Promise<void> {
    throw new NotSupportedError('Stummschalten (nutze Blockieren)');
  }
  async block(p: UProfile, block: boolean) {
    await this.req('POST', '/user/block', { json: { person_id: Number(p.sourceId === this.account.id ? p.id : (await this.getProfile(p.handle)).id), block } });
  }
  async updateProfile(input: { displayName?: string; description?: string; avatar?: File; banner?: File }) {
    const body: Record<string, unknown> = {};
    if (input.displayName !== undefined) body.display_name = input.displayName;
    if (input.description !== undefined) body.bio = input.description;
    if (input.avatar) body.avatar = await this.uploadImage(input.avatar);
    if (input.banner) body.banner = await this.uploadImage(input.banner);
    await this.req('PUT', '/user/save_user_settings', { json: body });
    if (input.displayName) useAccounts.getState().update(this.account.id, { displayName: input.displayName });
  }

  // ---------------- Benachrichtigungen ----------------

  async getNotifications(cursor?: string): Promise<Page<UNotification>> {
    const page = Number(cursor ?? 1);
    const [replies, mentions] = await Promise.all([
      this.req('GET', '/user/replies', { query: { sort: 'New', page, limit: 20, unread_only: false } }).catch(() => ({ replies: [] })),
      this.req('GET', '/user/mention', { query: { sort: 'New', page, limit: 20, unread_only: false } }).catch(() => ({ mentions: [] })),
    ]);
    const items: UNotification[] = [
      ...(replies.replies ?? []).map((r: any) => ({
        key: `${this.account.id}|r${r.comment_reply?.id ?? r.comment.id}`,
        sourceId: this.account.id,
        id: String(r.comment_reply?.id ?? r.comment.id),
        type: 'reply' as const,
        actors: [this.author(r.creator)],
        createdAt: r.comment.published,
        post: this.commentView(r),
        isRead: r.comment_reply?.read,
      })),
      ...(mentions.mentions ?? []).map((m: any) => ({
        key: `${this.account.id}|m${m.person_mention?.id ?? m.comment.id}`,
        sourceId: this.account.id,
        id: String(m.person_mention?.id ?? m.comment.id),
        type: 'mention' as const,
        actors: [this.author(m.creator)],
        createdAt: m.comment.published,
        post: this.commentView(m),
        isRead: m.person_mention?.read,
      })),
    ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const more = (replies.replies?.length ?? 0) >= 20 || (mentions.mentions?.length ?? 0) >= 20;
    return { items, cursor: more ? String(page + 1) : undefined };
  }
  async getUnreadCount() {
    const r = await this.req('GET', '/user/unread_count');
    return (r.replies ?? 0) + (r.mentions ?? 0);
  }
  async markNotificationsRead() {
    await this.req('POST', '/user/mark_all_as_read');
  }

  // ---------------- Suche & Entdecken ----------------

  async search(query: string, kind: SearchKind, cursor?: string): Promise<SearchResults> {
    const page = Number(cursor ?? 1);
    const type_ = kind === 'people' ? 'Users' : kind === 'feeds' ? 'Communities' : kind === 'tags' ? 'Posts' : 'Posts';
    const r = await this.req('GET', '/search', { query: { q: query.replace(/^#/, ''), type_, sort: kind === 'latest' || kind === 'tags' ? 'New' : 'TopAll', page, limit: 20, listing_type: 'All' } });
    const posts = (r.posts ?? []).map((p: any) => this.postView(p));
    const profiles = (r.users ?? []).map((u: any) => this.personProfile(u));
    const feeds: UFeedGenerator[] = (r.communities ?? []).map((cv: any) => this.communityFeed(cv));
    const n = Math.max(posts.length, profiles.length, feeds.length);
    return { posts, profiles, tags: [], feeds, cursor: n >= 20 ? String(page + 1) : undefined };
  }

  private communityFeed(cv: any): UFeedGenerator {
    const c = cv.community;
    return {
      uri: `community:${c.id}`,
      name: c.title || c.name,
      description: htmlToText(markdownToHtml(c.description)).slice(0, 200),
      avatar: c.icon ?? undefined,
      creator: `!${c.name}@${hostOf(c.actor_id)}`,
      likeCount: cv.counts?.subscribers,
      saved: cv.subscribed === 'Subscribed',
    };
  }

  async searchFeedGenerators(query: string): Promise<UFeedGenerator[]> {
    if (!query) {
      const r = await this.req('GET', '/community/list', { query: { type_: 'All', sort: 'TopMonth', limit: 30 } });
      return (r.communities ?? []).map((cv: any) => this.communityFeed(cv));
    }
    return (await this.search(query, 'feeds')).feeds ?? [];
  }

  async saveFeedGenerator(uri: string, save: boolean) {
    await this.subscribeFeed(uri, save);
  }

  async getFeedGenerator(uri: string): Promise<UFeedGenerator> {
    const r = await this.req('GET', '/community', { query: { id: uri.replace('community:', '') } });
    return this.communityFeed(r.community_view);
  }

  async getTrends(): Promise<UTrend[]> {
    const r = await this.req('GET', '/community/list', { query: { type_: 'All', sort: 'Hot', limit: 10 } }).catch(() => ({ communities: [] }));
    return (r.communities ?? []).map((cv: any) => ({
      kind: 'topic' as const,
      name: cv.community.title || cv.community.name,
      description: `!${cv.community.name}@${hostOf(cv.community.actor_id)}`,
      accounts: cv.counts?.users_active_week,
      feedUri: `community:${cv.community.id}`,
    }));
  }

  // ---------------- Listen (nicht vorhanden) ----------------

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

  // ---------------- Private Nachrichten ----------------

  private async allMessages(): Promise<any[]> {
    const r = await this.req('GET', '/private_message/list', { query: { unread_only: false, page: 1, limit: 50 } });
    return r.private_messages ?? [];
  }

  async listConversations(): Promise<Page<UConversation>> {
    const msgs = await this.allMessages();
    const byPerson = new Map<string, UConversation>();
    for (const m of msgs) {
      const fromSelf = String(m.creator.id) === this.account.userId;
      const other = fromSelf ? m.recipient : m.creator;
      const key = String(other.id);
      if (byPerson.has(key)) {
        if (!fromSelf && !m.private_message.read) byPerson.get(key)!.unread++;
        continue;
      }
      byPerson.set(key, {
        id: key,
        sourceId: this.account.id,
        members: [this.author(other)],
        lastMessage: { text: htmlToText(markdownToHtml(m.private_message.content)), createdAt: m.private_message.published, fromSelf },
        unread: !fromSelf && !m.private_message.read ? 1 : 0,
      });
    }
    return { items: [...byPerson.values()] };
  }

  async getMessages(convoId: string): Promise<Page<UMessage>> {
    const msgs = await this.allMessages();
    return {
      items: msgs
        .filter((m) => String(m.creator.id) === convoId || String(m.recipient.id) === convoId)
        .map((m) => {
          const html = markdownToHtml(m.private_message.content);
          return {
            id: String(m.private_message.id),
            convoId,
            sender: this.author(m.creator),
            fromSelf: String(m.creator.id) === this.account.userId,
            text: htmlToText(html),
            html,
            createdAt: m.private_message.published,
          };
        }),
    };
  }

  async sendMessage(convoId: string, text: string): Promise<UMessage | undefined> {
    const r = await this.req('POST', '/private_message', { json: { content: text, recipient_id: Number(convoId) } });
    const m = r.private_message_view;
    const html = markdownToHtml(m.private_message.content);
    return { id: String(m.private_message.id), convoId, sender: this.author(m.creator), fromSelf: true, text, html, createdAt: m.private_message.published };
  }

  async startConversation(p: UProfile) {
    return p.sourceId === this.account.id ? p.id : (await this.getProfile(p.handle)).id;
  }

  async markConversationRead(convoId: string) {
    const msgs = await this.allMessages();
    await Promise.all(
      msgs
        .filter((m) => String(m.creator.id) === convoId && !m.private_message.read)
        .map((m) => this.req('POST', '/private_message/mark_as_read', { json: { private_message_id: m.private_message.id, read: true } }).catch(() => undefined)),
    );
  }

  async getMessageUnreadCount() {
    const r = await this.req('GET', '/user/unread_count').catch(() => ({}));
    return r.private_messages ?? 0;
  }

  async typeahead(query: string): Promise<UProfile[]> {
    const r = await this.req('GET', '/search', { query: { q: query.replace(/^@/, ''), type_: 'Users', limit: 8, sort: 'TopAll' } });
    return (r.users ?? []).map((u: any) => this.personProfile(u));
  }

  async resolveUrl(url: string) {
    const r = await this.req('GET', '/resolve_object', { query: { q: url } }).catch(() => null);
    if (r?.post) return { type: 'post' as const, id: makeId('p', r.post.post.id) };
    if (r?.comment) return { type: 'post' as const, id: makeId('c', r.comment.comment.id) };
    if (r?.person) return { type: 'profile' as const, id: String(r.person.person.id) };
    return undefined;
  }
}

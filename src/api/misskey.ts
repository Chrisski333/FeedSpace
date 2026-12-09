/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Misskey und verwandte Server ohne Mastodon-Schnittstelle (CherryPick u. a.).
 * Schnittstelle: POST /api/<endpunkt> mit JSON und dem Zugriffstoken im Feld „i“.
 * Anmeldung über MiAuth.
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
  UEmoji,
  UList,
  UMedia,
  UMessage,
  UNotification,
  UNotificationType,
  UPoll,
  UPost,
  UProfile,
  UThread,
  UThreadNode,
  UTrend,
  Visibility,
} from './types';
import { HttpError } from '../lib/http';
import { mfmToHtml } from '../lib/markup';
import { detectEmbed } from '../lib/embeds';
import { useAccounts } from '../state/accounts';
import { desktop, isDesktop } from '../lib/desktop';

const APP_NAME = 'FeedSpace';
const PERMISSIONS = [
  'read:account',
  'write:account',
  'read:blocks',
  'write:blocks',
  'read:drive',
  'write:drive',
  'read:favorites',
  'write:favorites',
  'read:following',
  'write:following',
  'read:messaging',
  'write:messaging',
  'read:mutes',
  'write:mutes',
  'write:notes',
  'read:notifications',
  'write:notifications',
  'read:reactions',
  'write:reactions',
  'write:votes',
  'read:chat',
  'write:chat',
  'write:report-abuse',
].join(',');

/** Standard-Reaktion für „Gefällt mir“ */
const LIKE_REACTION = '❤️';

const VIS_TO_MK: Record<Visibility, string> = { public: 'public', unlisted: 'home', private: 'followers', direct: 'specified' };
const VIS_FROM_MK: Record<string, Visibility> = { public: 'public', home: 'unlisted', followers: 'private', specified: 'direct' };

function miauthCallback(): string {
  return isDesktop ? 'http://localhost/feedspace/miauth/callback' : `${location.origin}/miauth/callback`;
}

async function mkFetch(instance: string, endpoint: string, body: Record<string, unknown> = {}): Promise<any> {
  const res = await fetch(`${instance}/api/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 204) return undefined;
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const msg = data?.error?.message ?? `HTTP ${res.status}`;
    throw new HttpError(res.status, res.status === 401 ? 'Zugang ungültig – bitte erneut anmelden.' : msg, data);
  }
  return data;
}

/** Anmeldung per MiAuth: öffnet die Anmeldeseite des Servers und liefert das Konto */
export async function loginMisskey(instance: string): Promise<Omit<Account, 'id' | 'color' | 'addedAt'> | null> {
  const session = crypto.randomUUID();
  const callback = miauthCallback();
  const url = `${instance}/miauth/${session}?name=${encodeURIComponent(APP_NAME)}&callback=${encodeURIComponent(callback)}&permission=${PERMISSIONS}`;
  if (!desktop) {
    localStorage.setItem('fs.miauthPending', JSON.stringify({ instance, session }));
    location.href = url;
    return null;
  }
  await desktop.authorize(url, callback);
  return finishMisskeyLogin(instance, session);
}

export async function finishMisskeyLogin(instance: string, session: string) {
  const r = await mkFetch(instance, `miauth/${session}/check`);
  if (!r?.ok || !r.token) throw new Error('Die Anmeldung wurde nicht bestätigt.');
  return misskeyAccountFromToken(instance, r.token);
}

export async function misskeyAccountFromToken(instance: string, token: string): Promise<Omit<Account, 'id' | 'color' | 'addedAt'>> {
  const me = await mkFetch(instance, 'i', { i: token });
  const meta = await mkFetch(instance, 'meta', { detail: false }).catch(() => ({}));
  const host = new URL(instance).host;
  return {
    protocol: 'activitypub',
    software: 'misskey',
    server: host,
    userId: me.id,
    handle: `${me.username}@${host}`,
    displayName: me.name || me.username,
    avatar: me.avatarUrl ?? undefined,
    activitypub: { instance, accessToken: token },
    limits: {
      maxChars: meta.maxNoteTextLength ?? 3000,
      maxMedia: 16,
      maxPollOptions: 10,
      supportsQuotes: true,
      supportsTranslation: !!meta.translatorAvailable,
      supportsEdit: false,
    },
  };
}

export class MisskeyClient implements NetworkClient {
  readonly features: ClientFeatures;
  private instance: string;
  private host: string;
  private token: string;

  constructor(public readonly account: Account) {
    this.instance = account.activitypub!.instance;
    this.token = account.activitypub!.accessToken;
    this.host = new URL(this.instance).host;
    this.features = {
      visibility: true,
      contentWarning: true,
      selfLabels: false,
      polls: true,
      quotes: true,
      edit: false,
      bookmarks: true,
      threadgate: false,
      customFeeds: false,
      hashtagsFollow: false,
      translation: !!account.limits?.supportsTranslation,
      scheduled: false,
      directMessages: 'chat',
      likesTab: false,
      mediaGrid: false,
      video: true,
      reposts: true,
      votes: false,
      titleRequired: false,
      communityRequired: false,
      mediaRequired: false,
      followUsers: true,
      maxChars: account.limits?.maxChars ?? 3000,
      maxMedia: 16,
    };
  }

  private api<T = any>(endpoint: string, body: Record<string, unknown> = {}): Promise<T> {
    return mkFetch(this.instance, endpoint, { ...body, i: this.token });
  }

  // ---------------- Umwandlung ----------------

  emojis(e: any): UEmoji[] {
    if (!e) return [];
    if (Array.isArray(e)) return e.map((x) => ({ shortcode: x.name, url: x.url }));
    return Object.entries(e).map(([shortcode, url]) => ({ shortcode, url: String(url) }));
  }

  author(u: any): UAuthor {
    const host = u.host ?? this.host;
    return {
      id: u.id,
      handle: `${u.username}@${host}`,
      displayName: u.name || u.username,
      avatar: u.avatarUrl ?? undefined,
      url: `https://${host}/@${u.username}`,
      bot: !!u.isBot,
      emojis: this.emojis(u.emojis),
    };
  }

  private media(f: any): UMedia {
    const mime: string = f.type ?? '';
    const type: UMedia['type'] = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'unknown';
    return {
      id: f.id,
      type,
      url: f.url,
      previewUrl: f.thumbnailUrl ?? undefined,
      alt: f.comment ?? undefined,
      width: f.properties?.width,
      height: f.properties?.height,
      blurhash: f.blurhash ?? undefined,
      mime,
    };
  }

  private poll(note: any): UPoll | undefined {
    const p = note.poll;
    if (!p) return undefined;
    const expired = !!p.expiresAt && Date.parse(p.expiresAt) < Date.now();
    const own = p.choices.map((c: any, i: number) => (c.isVoted ? i : -1)).filter((i: number) => i >= 0);
    const total = p.choices.reduce((n: number, c: any) => n + (c.votes ?? 0), 0);
    return {
      id: note.id,
      options: p.choices.map((c: any) => ({ title: c.text, votes: c.votes ?? null })),
      multiple: !!p.multiple,
      expiresAt: p.expiresAt ?? undefined,
      expired,
      votesCount: total,
      voted: own.length > 0,
      ownVotes: own,
    };
  }

  note(n: any, depth = 0): UPost | null {
    if (!n) return null;
    // Reiner Renote (ohne eigenen Text/Dateien/Umfrage) → als „geteilt“ anzeigen
    const pureRenote = n.renote && !n.text && !n.cw && !(n.files?.length) && !n.poll;
    const inner = pureRenote ? n.renote : n;
    const author = this.author(inner.user);
    const authorHost = inner.user?.host ?? this.host;
    const rendered = mfmToHtml(inner.text, { host: authorHost, emojis: [...this.emojis(inner.emojis), ...author.emojis!] });
    const reactions: Record<string, number> = inner.reactions ?? {};
    const likes = Object.values(reactions).reduce((a, b) => a + Number(b), 0);
    const media: UMedia[] = (inner.files ?? []).map((f: any) => this.media(f));
    const firstUrl = !media.length ? rendered.html.match(/href="(https?:\/\/[^"]+)"/)?.[1] : undefined;
    const embed = firstUrl ? detectEmbed(firstUrl) : undefined;
    const quote = !pureRenote && n.renote ? (this.note(n.renote, depth + 1) ?? undefined) : undefined;
    // Misskey liefert den Beitrag, auf den geantwortet wurde, gleich mit
    const parent = depth === 0 && inner.reply ? (this.note(inner.reply, depth + 1) ?? undefined) : undefined;
    const canonical = inner.uri ?? `${this.instance}/notes/${inner.id}`;
    return {
      key: `${this.account.id}|${inner.id}`,
      sourceId: this.account.id,
      protocol: 'activitypub',
      id: inner.id,
      canonical,
      url: inner.url ?? inner.uri ?? `${this.instance}/notes/${inner.id}`,
      author,
      createdAt: inner.createdAt,
      sortAt: n.createdAt,
      content: { html: rendered.html, text: rendered.text, mentions: rendered.mentions, tags: rendered.tags },
      contentWarning: inner.cw || undefined,
      sensitive: (inner.files ?? []).some((f: any) => f.isSensitive),
      media,
      card: embed && firstUrl ? { url: firstUrl, embedUrl: embed.embedUrl, providerName: embed.provider } : undefined,
      quote,
      poll: this.poll(inner),
      repostedBy: pureRenote ? this.author(n.user) : undefined,
      isReply: !!inner.replyId,
      parent,
      replyTo: inner.replyId ? { id: inner.replyId, handle: inner.reply ? this.author(inner.reply.user).handle : undefined, authorId: inner.reply?.userId } : undefined,
      visibility: VIS_FROM_MK[inner.visibility] ?? 'public',
      counts: { replies: inner.repliesCount ?? 0, reposts: inner.renoteCount ?? 0, likes },
      viewer: { liked: !!inner.myReaction, likeRef: inner.myReaction ?? undefined },
      isOwn: inner.userId === this.account.userId,
      reason: inner.channel ? `Kanal: ${inner.channel.name}` : undefined,
    };
  }

  private notes(list: any[]): UPost[] {
    return (list ?? []).map((n) => this.note(n)).filter(Boolean) as UPost[];
  }

  private async notePage(endpoint: string, body: Record<string, unknown>, cursor?: string): Promise<Page<UPost>> {
    const list = await this.api<any[]>(endpoint, { limit: 30, ...body, ...(cursor ? { untilId: cursor } : {}) });
    const last = list[list.length - 1];
    return { items: this.notes(list), cursor: list.length ? last.id : undefined };
  }

  profile(u: any, rel?: any): UProfile {
    const emojis = this.emojis(u.emojis);
    const host = u.host ?? this.host;
    const desc = mfmToHtml(u.description, { host, emojis });
    return {
      id: u.id,
      sourceId: this.account.id,
      handle: `${u.username}@${host}`,
      displayName: u.name || u.username,
      avatar: u.avatarUrl ?? undefined,
      banner: u.bannerUrl ?? undefined,
      description: { html: desc.html, text: desc.text, mentions: desc.mentions, tags: desc.tags, emojis },
      url: `https://${host}/@${u.username}`,
      fields: (u.fields ?? []).map((f: any) => ({ name: f.name, value: mfmToHtml(f.value, { host, emojis }).html })),
      followersCount: u.followersCount,
      followingCount: u.followingCount,
      postsCount: u.notesCount,
      createdAt: u.createdAt,
      bot: !!u.isBot,
      locked: !!u.isLocked,
      emojis,
      isSelf: u.id === this.account.userId,
      pinnedPostId: u.pinnedNoteIds?.[0],
      relationship: rel
        ? {
            following: !!rel.isFollowing,
            followedBy: !!rel.isFollowed,
            requested: !!rel.hasPendingFollowRequestFromYou,
            muting: !!rel.isMuted,
            blocking: !!rel.isBlocking,
            blockedBy: !!rel.isBlocked,
          }
        : undefined,
    };
  }

  // ---------------- Feeds ----------------

  async listFeeds(): Promise<FeedDescriptor[]> {
    const feeds: FeedDescriptor[] = [
      { id: 'home', name: 'Startseite', kind: 'home', pinned: true },
      { id: 'local', name: 'Lokal', kind: 'local', pinned: true },
      { id: 'social', name: 'Sozial', kind: 'local', description: 'Startseite + Lokal' },
      { id: 'global', name: 'Global', kind: 'federated', pinned: true },
    ];
    const [lists, antennas, channels] = await Promise.all([
      this.api<any[]>('users/lists/list').catch(() => []),
      this.api<any[]>('antennas/list').catch(() => []),
      this.api<any[]>('channels/followed', { limit: 50 }).catch(() => []),
    ]);
    lists.forEach((l) => feeds.push({ id: `list:${l.id}`, name: l.name, kind: 'list' }));
    antennas.forEach((a) => feeds.push({ id: `antenna:${a.id}`, name: a.name, kind: 'list', description: 'Antenne' }));
    channels.forEach((c) => feeds.push({ id: `channel:${c.id}`, name: c.name, kind: 'generator', description: c.description ?? 'Kanal', avatar: c.bannerUrl ?? undefined }));
    feeds.push({ id: 'bookmarks', name: 'Favoriten', kind: 'bookmarks' });
    return feeds;
  }

  async getFeed(feedId: string, cursor?: string): Promise<Page<UPost>> {
    if (feedId === 'home') return this.notePage('notes/timeline', {}, cursor);
    if (feedId === 'local') return this.notePage('notes/local-timeline', {}, cursor);
    if (feedId === 'social') return this.notePage('notes/hybrid-timeline', {}, cursor);
    if (feedId === 'global') return this.notePage('notes/global-timeline', {}, cursor);
    if (feedId.startsWith('list:')) return this.getListFeed(feedId.slice(5), cursor);
    if (feedId.startsWith('antenna:')) return this.notePage('antennas/notes', { antennaId: feedId.slice(8) }, cursor);
    if (feedId.startsWith('channel:')) return this.notePage('channels/timeline', { channelId: feedId.slice(8) }, cursor);
    if (feedId.startsWith('tag:')) return this.getHashtagFeed(feedId.slice(4), cursor);
    if (feedId === 'bookmarks') {
      const list = await this.api<any[]>('i/favorites', { limit: 30, ...(cursor ? { untilId: cursor } : {}) });
      return { items: this.notes(list.map((f) => f.note)), cursor: list.length ? list[list.length - 1].id : undefined };
    }
    throw new Error(`Unbekannter Feed: ${feedId}`);
  }

  async getAuthorFeed(actor: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<UPost>> {
    const userId = await this.userId(actor);
    if (filter === 'likes') return { items: [] };
    if (filter === 'pinned') {
      const u = await this.api('users/show', { userId });
      return { items: this.notes(u.pinnedNotes ?? []) };
    }
    const page = await this.notePage('users/notes', { userId, withReplies: filter === 'replies', withFiles: filter === 'media', withRenotes: filter !== 'media' }, cursor);
    if (cursor || filter !== 'posts') return page;
    const u = await this.api('users/show', { userId }).catch(() => null);
    const pins = this.notes(u?.pinnedNotes ?? []).map((p) => ({ ...p, pinned: true, reason: 'Angepinnt' }));
    const ids = new Set(pins.map((p) => p.id));
    return { items: [...pins, ...page.items.filter((p) => !ids.has(p.id))], cursor: page.cursor };
  }

  getHashtagFeed(tag: string, cursor?: string): Promise<Page<UPost>> {
    return this.notePage('notes/search-by-tag', { tag: tag.replace(/^#/, '') }, cursor);
  }

  private async noteId(postOrId: string | UPost): Promise<string> {
    if (typeof postOrId !== 'string') {
      if (postOrId.sourceId === this.account.id) return postOrId.id;
      return this.noteId(postOrId.canonical.startsWith('http') ? postOrId.canonical : (postOrId.url ?? postOrId.id));
    }
    if (/^https?:\/\//.test(postOrId)) {
      const r = await this.resolveUrl(postOrId);
      if (r?.type === 'post') return r.id;
      throw new Error('Beitrag konnte auf diesem Server nicht gefunden werden.');
    }
    return postOrId;
  }

  private async userId(actor: string): Promise<string> {
    if (/^[a-z0-9]{10,}$/.test(actor) && !actor.includes('@')) return actor;
    const [username, host] = actor.replace(/^@/, '').split('@');
    const u = await this.api('users/show', { username, host: host && host !== this.host ? host : null });
    return u.id;
  }

  async getThread(postId: string): Promise<UThread> {
    const noteId = await this.noteId(postId);
    const [note, conversation, children] = await Promise.all([
      this.api('notes/show', { noteId }),
      this.api<any[]>('notes/conversation', { noteId, limit: 50 }).catch(() => []),
      this.api<any[]>('notes/children', { noteId, limit: 100 }).catch(() => []),
    ]);
    const focus = this.note(note)!;
    const ancestors = this.notes([...conversation].reverse());
    // Antworten zweiter Ebene nachladen
    const direct = children.filter((c) => c.replyId === noteId);
    const nodes: UThreadNode[] = await Promise.all(
      direct.slice(0, 30).map(async (c) => {
        const sub = c.repliesCount ? await this.api<any[]>('notes/children', { noteId: c.id, limit: 30 }).catch(() => []) : [];
        return { post: this.note(c)!, replies: this.notes(sub.filter((x) => x.replyId === c.id)).map((p) => ({ post: p, replies: [] })) };
      }),
    );
    return { focus, ancestors, replies: nodes };
  }

  async getPost(postId: string): Promise<UPost> {
    const p = this.note(await this.api('notes/show', { noteId: await this.noteId(postId) }));
    if (!p) throw new Error('Beitrag nicht gefunden.');
    return p;
  }

  async getLikedBy(postId: string, cursor?: string): Promise<Page<UProfile>> {
    const list = await this.api<any[]>('notes/reactions', { noteId: postId, limit: 50, ...(cursor ? { untilId: cursor } : {}) });
    return { items: list.map((r) => this.profile(r.user)), cursor: list.length ? list[list.length - 1].id : undefined };
  }

  async getRepostedBy(postId: string, cursor?: string): Promise<Page<UProfile>> {
    const list = await this.api<any[]>('notes/renotes', { noteId: postId, limit: 50, ...(cursor ? { untilId: cursor } : {}) });
    return { items: list.filter((n) => !n.text).map((n) => this.profile(n.user)), cursor: list.length ? list[list.length - 1].id : undefined };
  }

  async getQuotes(postId: string, cursor?: string): Promise<Page<UPost>> {
    const list = await this.api<any[]>('notes/renotes', { noteId: postId, limit: 50, ...(cursor ? { untilId: cursor } : {}) });
    return { items: this.notes(list.filter((n) => n.text)), cursor: list.length ? list[list.length - 1].id : undefined };
  }

  // ---------------- Interaktionen ----------------

  async like(post: UPost) {
    await this.api('notes/reactions/create', { noteId: await this.noteId(post), reaction: LIKE_REACTION });
    return LIKE_REACTION;
  }
  async unlike(post: UPost) {
    await this.api('notes/reactions/delete', { noteId: await this.noteId(post) });
  }
  async repost(post: UPost) {
    const r = await this.api('notes/create', { renoteId: await this.noteId(post) });
    return r?.createdNote?.id;
  }
  async unrepost(post: UPost) {
    await this.api('notes/unrenote', { noteId: await this.noteId(post) });
  }
  async bookmark(post: UPost) {
    await this.api('notes/favorites/create', { noteId: await this.noteId(post) });
  }
  async unbookmark(post: UPost) {
    await this.api('notes/favorites/delete', { noteId: await this.noteId(post) });
  }
  async deletePost(post: UPost) {
    await this.api('notes/delete', { noteId: post.id });
  }
  async pinPost(post: UPost, pin: boolean) {
    await this.api(pin ? 'i/pin' : 'i/unpin', { noteId: post.id });
  }
  async muteThread(post: UPost, mute: boolean) {
    await this.api(mute ? 'notes/thread-muting/create' : 'notes/thread-muting/delete', { noteId: await this.noteId(post) });
  }
  async translate(post: UPost, lang: string) {
    const r = await this.api('notes/translate', { noteId: await this.noteId(post), targetLang: lang });
    return { html: mfmToHtml(r.text, { host: this.host }).html, detected: r.sourceLang };
  }
  async votePoll(post: UPost, choices: number[]) {
    const noteId = await this.noteId(post);
    for (const choice of choices) await this.api('notes/polls/vote', { noteId, choice });
    return (await this.getPost(noteId)).poll;
  }
  async report(target: { post?: UPost; profile?: UProfile }, _reason: ReportReason, comment: string) {
    const userId = target.post ? target.post.author.id : target.profile!.id;
    const text = [comment, target.post ? `Beitrag: ${target.post.url}` : ''].filter(Boolean).join('\n');
    await this.api('users/report-abuse', { userId, comment: text || 'Gemeldet über FeedSpace' });
  }

  // ---------------- Verfassen ----------------

  private async upload(m: ComposeDraft['media'][number], sensitive: boolean): Promise<string> {
    const form = new FormData();
    form.append('i', this.token);
    form.append('file', m.file);
    if (m.alt) form.append('comment', m.alt);
    form.append('isSensitive', String(sensitive));
    const res = await fetch(`${this.instance}/api/drive/files/create`, { method: 'POST', body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new HttpError(res.status, data?.error?.message ?? 'Upload fehlgeschlagen', data);
    return data.id;
  }

  async publish(draft: ComposeDraft): Promise<UPost | undefined> {
    const fileIds: string[] = [];
    for (const m of draft.media) fileIds.push(await this.upload(m, !!draft.sensitive));
    const body: Record<string, unknown> = {
      text: draft.text || null,
      cw: draft.contentWarning || null,
      visibility: VIS_TO_MK[draft.visibility ?? 'public'],
      fileIds: fileIds.length ? fileIds : undefined,
    };
    if (draft.replyTo) body.replyId = await this.noteId(draft.replyTo);
    if (draft.quote) {
      try {
        body.renoteId = await this.noteId(draft.quote);
      } catch {
        if (draft.quote.url) body.text = `${draft.text}\n\n${draft.quote.url}`.trim();
      }
    }
    if (draft.visibility === 'direct') {
      // Erwähnte Personen als Empfänger
      const handles = [...draft.text.matchAll(/@([\w.-]+)(?:@([\w.-]+))?/g)];
      const ids = await Promise.all(handles.map((h) => this.userId(h[2] ? `${h[1]}@${h[2]}` : h[1]).catch(() => null)));
      body.visibleUserIds = ids.filter(Boolean);
    }
    if (draft.poll && draft.poll.options.filter(Boolean).length >= 2) {
      body.poll = { choices: draft.poll.options.filter(Boolean), multiple: draft.poll.multiple, expiredAfter: draft.poll.expiresIn * 1000 };
    }
    const r = await this.api('notes/create', body);
    return this.note(r.createdNote) ?? undefined;
  }

  // ---------------- Profile ----------------

  async getProfile(actor: string): Promise<UProfile> {
    const userId = await this.userId(actor);
    const [u, rel] = await Promise.all([
      this.api('users/show', { userId }),
      userId === this.account.userId ? Promise.resolve(undefined) : this.api('users/relation', { userId }).catch(() => undefined),
    ]);
    return this.profile(u, Array.isArray(rel) ? rel[0] : rel);
  }
  async getFollowers(actor: string, cursor?: string) {
    const list = await this.api<any[]>('users/followers', { userId: await this.userId(actor), limit: 40, ...(cursor ? { untilId: cursor } : {}) });
    return { items: list.map((f) => this.profile(f.follower)), cursor: list.length ? list[list.length - 1].id : undefined };
  }
  async getFollowing(actor: string, cursor?: string) {
    const list = await this.api<any[]>('users/following', { userId: await this.userId(actor), limit: 40, ...(cursor ? { untilId: cursor } : {}) });
    return { items: list.map((f) => this.profile(f.followee)), cursor: list.length ? list[list.length - 1].id : undefined };
  }
  private pid(p: UProfile) {
    return p.sourceId === this.account.id ? Promise.resolve(p.id) : this.userId(p.handle);
  }
  async follow(p: UProfile) {
    await this.api('following/create', { userId: await this.pid(p) });
  }
  async unfollow(p: UProfile) {
    await this.api(p.relationship?.requested ? 'following/requests/cancel' : 'following/delete', { userId: await this.pid(p) });
  }
  async mute(p: UProfile, mute: boolean) {
    await this.api(mute ? 'mute/create' : 'mute/delete', { userId: await this.pid(p) });
  }
  async block(p: UProfile, block: boolean) {
    await this.api(block ? 'blocking/create' : 'blocking/delete', { userId: await this.pid(p) });
  }
  async updateProfile(input: { displayName?: string; description?: string; avatar?: File; banner?: File }) {
    const body: Record<string, unknown> = {};
    if (input.displayName !== undefined) body.name = input.displayName;
    if (input.description !== undefined) body.description = input.description;
    if (input.avatar) body.avatarId = await this.upload({ file: input.avatar, alt: '', previewUrl: '', type: 'image' }, false);
    if (input.banner) body.bannerId = await this.upload({ file: input.banner, alt: '', previewUrl: '', type: 'image' }, false);
    const me = await this.api('i/update', body);
    useAccounts.getState().update(this.account.id, { displayName: me.name || me.username, avatar: me.avatarUrl });
  }
  async getFollowRequests() {
    const list = await this.api<any[]>('following/requests/list', { limit: 100 });
    return list.map((r) => this.profile(r.follower));
  }
  async answerFollowRequest(id: string, accept: boolean) {
    await this.api(accept ? 'following/requests/accept' : 'following/requests/reject', { userId: id });
  }
  async getMutes(cursor?: string) {
    const list = await this.api<any[]>('mute/list', { limit: 40, ...(cursor ? { untilId: cursor } : {}) });
    return { items: list.map((m) => this.profile(m.mutee)), cursor: list.length ? list[list.length - 1].id : undefined };
  }
  async getBlocks(cursor?: string) {
    const list = await this.api<any[]>('blocking/list', { limit: 40, ...(cursor ? { untilId: cursor } : {}) });
    return { items: list.map((b) => this.profile(b.blockee)), cursor: list.length ? list[list.length - 1].id : undefined };
  }

  // ---------------- Benachrichtigungen ----------------

  async getNotifications(cursor?: string, filter: 'all' | 'mentions' = 'all'): Promise<Page<UNotification>> {
    const body: Record<string, unknown> = { limit: 40, markAsRead: false, ...(cursor ? { untilId: cursor } : {}) };
    if (filter === 'mentions') body.includeTypes = ['mention', 'reply', 'quote'];
    const list = await this.api<any[]>('i/notifications', body);
    const map: Record<string, UNotificationType> = {
      reaction: 'like',
      renote: 'repost',
      quote: 'quote',
      reply: 'reply',
      mention: 'mention',
      follow: 'follow',
      receiveFollowRequest: 'follow_request',
      followRequestAccepted: 'follow',
      pollEnded: 'poll',
      note: 'status',
    };
    const out: UNotification[] = [];
    const groups = new Map<string, UNotification>();
    for (const n of list) {
      const type = map[n.type] ?? 'other';
      const post = n.note ? (this.note(n.note) ?? undefined) : undefined;
      const groupable = type === 'like' || type === 'repost';
      const gk = `${type}|${n.note?.id}`;
      if (groupable && groups.has(gk)) {
        if (n.user) groups.get(gk)!.actors.push(this.author(n.user));
        continue;
      }
      // Bei Renote-Benachrichtigungen ist „note“ der Renote, Betreff ist der eigene Beitrag
      const subject = type === 'repost' && n.note?.renote ? (this.note(n.note.renote) ?? undefined) : post;
      const item: UNotification = {
        key: `${this.account.id}|${n.id}`,
        sourceId: this.account.id,
        id: n.id,
        type,
        actors: n.user ? [this.author(n.user)] : [],
        createdAt: n.createdAt,
        post: ['reply', 'mention', 'quote', 'status'].includes(type) ? post : undefined,
        subject: ['like', 'repost', 'poll'].includes(type) ? subject : undefined,
        isRead: n.isRead,
        requestAccountId: type === 'follow_request' ? n.user?.id : undefined,
      };
      if (groupable) groups.set(gk, item);
      out.push(item);
    }
    return { items: out, cursor: list.length ? list[list.length - 1].id : undefined };
  }

  async getUnreadCount() {
    const me = await this.api('i');
    if (typeof me.unreadNotificationsCount === 'number') return me.unreadNotificationsCount;
    return me.hasUnreadNotification ? 1 : 0;
  }
  async markNotificationsRead() {
    await this.api('notifications/mark-all-as-read');
  }

  // ---------------- Suche & Entdecken ----------------

  async search(query: string, kind: SearchKind, cursor?: string): Promise<SearchResults> {
    const empty: SearchResults = { posts: [], profiles: [], tags: [] };
    if (kind === 'people') {
      const offset = Number(cursor ?? 0);
      const users = await this.api<any[]>('users/search', { query, limit: 20, offset });
      return { ...empty, profiles: users.map((u) => this.profile(u)), cursor: users.length === 20 ? String(offset + 20) : undefined };
    }
    if (kind === 'tags') {
      if (query.startsWith('#')) {
        const p = await this.getHashtagFeed(query.slice(1), cursor);
        return { ...empty, posts: p.items, cursor: p.cursor };
      }
      const tags = await this.api<string[]>('hashtags/search', { query, limit: 20 });
      return { ...empty, tags: tags.map((t) => ({ kind: 'tag' as const, name: t })) };
    }
    const notes = await this.api<any[]>('notes/search', { query, limit: 20, ...(cursor ? { untilId: cursor } : {}) });
    let profiles: UProfile[] = [];
    if (!cursor && kind === 'top') profiles = (await this.api<any[]>('users/search', { query, limit: 5 }).catch(() => [])).map((u) => this.profile(u));
    return { ...empty, posts: this.notes(notes), profiles, cursor: notes.length ? notes[notes.length - 1].id : undefined };
  }

  async getTrends(): Promise<UTrend[]> {
    const tags = await this.api<any[]>('hashtags/trend').catch(() => []);
    return tags.map((t) => ({ kind: 'tag' as const, name: t.tag, accounts: t.usersCount, history: [...(t.chart ?? [])].reverse() }));
  }

  async getSuggestedProfiles() {
    const users = await this.api<any[]>('pinned-users').catch(() => []);
    return users.map((u) => this.profile(u));
  }

  async getCustomEmojis(): Promise<(UEmoji & { category?: string })[]> {
    const r = await fetch(`${this.instance}/api/emojis`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then((x) => x.json())
      .catch(() => ({ emojis: [] }));
    return (r.emojis ?? []).map((e: any) => ({ shortcode: e.name, url: e.url, category: e.category }));
  }

  async searchHashtags(query: string): Promise<string[]> {
    return this.api<string[]>('hashtags/search', { query, limit: 8 }).catch(() => []);
  }

  // ---------------- Listen ----------------

  async getLists(): Promise<UList[]> {
    const lists = await this.api<any[]>('users/lists/list');
    return lists.map((l) => ({ id: l.id, name: l.name, memberCount: l.userIds?.length, purpose: 'curate' as const }));
  }
  getListFeed(listId: string, cursor?: string) {
    return this.notePage('notes/user-list-timeline', { listId }, cursor);
  }
  async getListMembers(listId: string): Promise<Page<UProfile>> {
    const list = await this.api('users/lists/show', { listId });
    const ids: string[] = list.userIds ?? [];
    if (!ids.length) return { items: [] };
    const users = await this.api<any[]>('users/show', { userIds: ids.slice(0, 100) });
    return { items: users.map((u) => this.profile(u)) };
  }
  async createList(input: { name: string }) {
    const l = await this.api('users/lists/create', { name: input.name });
    return { id: l.id, name: l.name, purpose: 'curate' as const };
  }
  async deleteList(listId: string) {
    await this.api('users/lists/delete', { listId });
  }
  async addToList(listId: string, p: UProfile) {
    await this.api('users/lists/push', { listId, userId: await this.pid(p) });
  }
  async removeFromList(listId: string, p: UProfile) {
    await this.api('users/lists/pull', { listId, userId: await this.pid(p) });
  }

  // ---------------- Chat (Misskey 2025.4+) ----------------

  async listConversations(): Promise<Page<UConversation>> {
    let history: any[];
    try {
      history = await this.api<any[]>('chat/history', { limit: 30, room: false });
    } catch (e) {
      if (e instanceof HttpError && (e.status === 404 || e.status === 400)) throw new NotSupportedError('Chat');
      throw e;
    }
    return {
      items: history.map((m) => {
        const other = m.fromUserId === this.account.userId ? m.toUser : m.fromUser;
        return {
          id: other.id,
          sourceId: this.account.id,
          members: [this.author(other)],
          lastMessage: { text: m.text ?? '', createdAt: m.createdAt, fromSelf: m.fromUserId === this.account.userId },
          unread: m.fromUserId !== this.account.userId && !m.isRead ? 1 : 0,
        } satisfies UConversation;
      }),
    };
  }

  async getMessages(convoId: string, cursor?: string): Promise<Page<UMessage>> {
    const list = await this.api<any[]>('chat/messages/user-timeline', { userId: convoId, limit: 50, ...(cursor ? { untilId: cursor } : {}) });
    return {
      items: list.map((m) => {
        const r = mfmToHtml(m.text, { host: this.host });
        return {
          id: m.id,
          convoId,
          sender: this.author(m.fromUser ?? { id: m.fromUserId, username: '?' }),
          fromSelf: m.fromUserId === this.account.userId,
          text: r.text,
          html: r.html,
          createdAt: m.createdAt,
          media: m.file ? [this.media(m.file)] : undefined,
          reactions: (m.reactions ?? []).map((x: any) => ({ value: x.reaction, fromSelf: x.user?.id === this.account.userId })),
        };
      }),
      cursor: list.length ? list[list.length - 1].id : undefined,
    };
  }

  async sendMessage(convoId: string, text: string): Promise<UMessage | undefined> {
    const m = await this.api('chat/messages/create-to-user', { toUserId: convoId, text });
    const r = mfmToHtml(m.text, { host: this.host });
    return {
      id: m.id,
      convoId,
      sender: { id: this.account.userId, handle: this.account.handle, displayName: this.account.displayName, avatar: this.account.avatar },
      fromSelf: true,
      text: r.text,
      html: r.html,
      createdAt: m.createdAt,
    };
  }

  async startConversation(p: UProfile) {
    return this.pid(p);
  }

  async markConversationRead(convoId: string) {
    await this.api('chat/messages/user-timeline', { userId: convoId, limit: 1 }).catch(() => undefined);
  }

  async getMessageUnreadCount() {
    const p = await this.listConversations().catch(() => ({ items: [] as UConversation[] }));
    return p.items.reduce((n, c) => n + c.unread, 0);
  }

  async typeahead(query: string): Promise<UProfile[]> {
    const [username, host] = query.replace(/^@/, '').split('@');
    const users = await this.api<any[]>('users/search-by-username-and-host', { username, host: host || null, limit: 8, detail: false });
    return users.map((u) => this.profile(u));
  }

  async resolveUrl(url: string) {
    const r = await this.api('ap/show', { uri: url }).catch(() => null);
    if (r?.type === 'Note') return { type: 'post' as const, id: r.object.id };
    if (r?.type === 'User') return { type: 'profile' as const, id: r.object.id };
    return undefined;
  }
}

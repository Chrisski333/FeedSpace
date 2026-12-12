/* eslint-disable @typescript-eslint/no-explicit-any */
import { NotSupportedError, type AuthorFeedFilter, type ClientFeatures, type NetworkClient, type SearchKind, type ServerFeedFilter } from './client';
import type {
  Account,
  ComposeDraft,
  ComposeLimits,
  FediSoftware,
  FeedDescriptor,
  Page,
  ReportReason,
  SearchResults,
  UAuthor,
  UConversation,
  UEmoji,
  UFilter,
  UCollection,
  UScheduledPost,
  UNotificationRequest,
  UNotificationPolicy,
  UProfileDetails,
  UList,
  UMedia,
  UMessage,
  UNotification,
  UNotificationType,
  UPoll,
  UPost,
  UProfile,
  URelationship,
  UThread,
  UThreadNode,
  UTrend, UStoryGroup, UPixelfedCollection } from './types';
import { emojify, htmlToText, sanitizeHtml } from '../lib/html';
import { detectEmbed, directMediaType } from '../lib/embeds';
import { HttpError, hostOf } from '../lib/http';
import { useAccounts } from '../state/accounts';
import { desktop, isDesktop } from '../lib/desktop';

export const OAUTH_SCOPES = 'read write follow push';
const APP_NAME = 'FeedSpace';

/** Desktop: Rückruf-URL wird im Anmeldefenster abgefangen und nie wirklich geladen */
const DESKTOP_REDIRECT = 'http://localhost/feedspace/oauth/callback';

export function redirectUri(): string {
  return isDesktop ? DESKTOP_REDIRECT : `${location.origin}/oauth/callback`;
}

export function normalizeInstance(input: string): string {
  let s = input.trim().replace(/\/+$/, '');
  // "@user@instanz" oder "user@instanz" → Instanz
  const at = s.match(/^@?[^@\s]+@([^@\s/]+)$/);
  if (at) s = at[1];
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return new URL(s).origin;
}

async function jsonFetch(url: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: any = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!res.ok) throw new HttpError(res.status, body?.error_description ?? body?.error ?? `HTTP ${res.status}`, body);
  return body;
}

/** Erkennt die Server-Software über NodeInfo. */
export async function detectSoftware(instance: string): Promise<{ software: FediSoftware; version?: string }> {
  try {
    const wk = await jsonFetch(`${instance}/.well-known/nodeinfo`);
    const link = (wk.links ?? []).sort((a: any, b: any) => (b.rel > a.rel ? 1 : -1))[0]?.href;
    if (!link) return { software: 'other' };
    const ni = await jsonFetch(link);
    const name = String(ni.software?.name ?? '').toLowerCase();
    const known: FediSoftware[] = ['mastodon', 'pixelfed', 'pleroma', 'akkoma', 'gotosocial', 'friendica', 'sharkey', 'iceshrimp', 'hometown', 'glitch', 'misskey', 'lemmy', 'piefed', 'peertube'];
    const aliases: Record<string, FediSoftware> = { cherrypick: 'misskey', meisskey: 'misskey' };
    const sw = known.find((k) => name.includes(k)) ?? aliases[name] ?? 'other';
    return { software: sw, version: ni.software?.version };
  } catch {
    return { software: 'other' };
  }
}

export async function fetchInstanceLimits(instance: string): Promise<ComposeLimits & { title?: string }> {
  let v2: any;
  try {
    v2 = await jsonFetch(`${instance}/api/v2/instance`);
  } catch {
    /* ältere Server */
  }
  let v1: any;
  if (!v2) v1 = await jsonFetch(`${instance}/api/v1/instance`).catch(() => ({}));
  const cfg = (v2 ?? v1)?.configuration ?? {};
  return {
    title: v2?.title ?? v1?.title,
    maxChars: cfg.statuses?.max_characters ?? v1?.max_toot_chars ?? 500,
    maxMedia: cfg.statuses?.max_media_attachments ?? 4,
    charsPerUrl: cfg.statuses?.characters_reserved_per_url ?? 23,
    maxPollOptions: cfg.polls?.max_options ?? 4,
    maxPollOptionChars: cfg.polls?.max_characters_per_option ?? 50,
    supportedMimeTypes: cfg.media_attachments?.supported_mime_types,
    supportsTranslation: !!v2?.configuration?.translation?.enabled,
    supportsQuotes: !!v2?.api_versions?.mastodon && v2.api_versions.mastodon >= 7,
    supportsEdit: true,
    apiVersion: typeof v2?.api_versions?.mastodon === 'number' ? v2.api_versions.mastodon : undefined,
    profileLimits: cfg.accounts
      ? {
          maxDisplayName: cfg.accounts.max_display_name_length ?? cfg.accounts.max_display_name_lenth,
          maxNote: cfg.accounts.max_note_length,
          maxFields: cfg.accounts.max_profile_fields,
          fieldName: cfg.accounts.profile_field_name_limit,
          fieldValue: cfg.accounts.profile_field_value_limit,
          maxImageDescription: cfg.accounts.max_avatar_description_length,
        }
      : undefined,
    collectionLimits: cfg.collections
      ? { maxItems: cfg.collections.max_items, maxName: cfg.collections.max_name_length, maxDescription: cfg.collections.max_description_length }
      : undefined,
    oauthSignup: !!v2?.registrations?.oauth,
  };
}

// ---------------------------------------------------------------------------
// OAuth
// ---------------------------------------------------------------------------

interface PendingLogin {
  instance: string;
  clientId: string;
  clientSecret: string;
  state: string;
  verifier: string;
}

export async function startOAuth(instanceInput: string, opts: { signup?: boolean; inviteCode?: string } = {}): Promise<string> {
  const instance = normalizeInstance(instanceInput);
  const appsKey = 'fs.oauthApps';
  const apps: Record<string, { clientId: string; clientSecret: string; redirect: string }> = JSON.parse(localStorage.getItem(appsKey) ?? '{}');
  let app = apps[instance];
  if (!app || app.redirect !== redirectUri()) {
    const body = await jsonFetch(`${instance}/api/v1/apps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: APP_NAME, redirect_uris: redirectUri(), scopes: OAUTH_SCOPES, website: isDesktop ? undefined : location.origin }),
    });
    app = { clientId: body.client_id, clientSecret: body.client_secret, redirect: redirectUri() };
    apps[instance] = app;
    localStorage.setItem(appsKey, JSON.stringify(apps));
  }
  const state = crypto.randomUUID();
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const pending: PendingLogin = { instance, clientId: app.clientId, clientSecret: app.clientSecret, state, verifier };
  localStorage.setItem('fs.oauthPending', JSON.stringify(pending));
  const u = new URL(`${instance}/oauth/authorize`);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', app.clientId);
  u.searchParams.set('redirect_uri', redirectUri());
  u.searchParams.set('scope', OAUTH_SCOPES);
  u.searchParams.set('state', state);
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('force_login', 'true');
  // Mastodon 5.0: OpenID-„prompt“ – neues Konto anlegen oder Anmeldung erzwingen
  u.searchParams.set('prompt', opts.signup ? 'create' : 'login');
  if (opts.signup && opts.inviteCode) u.searchParams.set('invite_code', opts.inviteCode);
  return u.toString();
}

/**
 * Komplette Anmeldung: im Browser per Weiterleitung, in der Desktop-App
 * in einem eigenen Anmeldefenster.
 */
export async function oauthLogin(instanceInput: string, opts: { signup?: boolean; inviteCode?: string } = {}): Promise<Omit<Account, 'id' | 'color' | 'addedAt'> | null> {
  const authUrl = await startOAuth(instanceInput, opts);
  if (!desktop) {
    location.href = authUrl;
    return null;
  }
  const callback = new URL(await desktop.authorize(authUrl, DESKTOP_REDIRECT));
  const code = callback.searchParams.get('code');
  if (!code) throw new Error(callback.searchParams.get('error_description') ?? 'Anmeldung abgebrochen.');
  return finishOAuth(code, callback.searchParams.get('state'));
}

export async function finishOAuth(code: string, state: string | null) {
  const pending: PendingLogin | null = JSON.parse(localStorage.getItem('fs.oauthPending') ?? 'null');
  if (!pending) throw new Error('Keine laufende Anmeldung gefunden.');
  if (state && pending.state !== state) throw new Error('Ungültiger OAuth-Status.');
  const tok = await jsonFetch(`${pending.instance}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      client_id: pending.clientId,
      client_secret: pending.clientSecret,
      redirect_uri: redirectUri(),
      scope: OAUTH_SCOPES,
      code_verifier: pending.verifier,
    }),
  });
  localStorage.removeItem('fs.oauthPending');
  return loginWithToken(pending.instance, tok.access_token, pending.clientId, pending.clientSecret);
}

export async function loginWithToken(instanceInput: string, accessToken: string, clientId?: string, clientSecret?: string): Promise<Omit<Account, 'id' | 'color' | 'addedAt'>> {
  const instance = normalizeInstance(instanceInput);
  const me = await jsonFetch(`${instance}/api/v1/accounts/verify_credentials?allow_nonfunctional=true`, { headers: { Authorization: `Bearer ${accessToken}` } });
  // Mastodon 5.0: Konto existiert, ist aber (noch) nicht nutzbar – z. B. E-Mail unbestätigt oder Freischaltung ausstehend
  if (me.state && me.state.functional === false) {
    throw new Error(
      me.state.confirmed === false
        ? 'Dein Konto ist angelegt, aber die E-Mail-Adresse ist noch nicht bestätigt. Bestätige sie über den Link in der E-Mail und melde dich dann erneut an.'
        : 'Dein Konto ist angelegt, wartet aber noch auf die Freischaltung durch die Server-Moderation. Melde dich an, sobald du die Bestätigung erhalten hast.',
    );
  }
  const [{ software }, limits] = await Promise.all([detectSoftware(instance), fetchInstanceLimits(instance).catch(() => undefined)]);
  const host = new URL(instance).host;
  return {
    protocol: 'activitypub',
    software,
    server: host,
    userId: String(me.id),
    handle: me.acct.includes('@') ? me.acct : `${me.acct}@${host}`,
    displayName: me.display_name || me.username,
    avatar: me.avatar,
    activitypub: { instance, accessToken, clientId, clientSecret },
    limits: limits ?? { maxChars: 500, maxMedia: 4 },
  };
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

type Query = Record<string, string | number | boolean | undefined | (string | number)[]>;

/** Mitteilungsarten, die die App selbst darstellen kann (für Mastodons Ersatztexte, „supported_types“) */
const SUPPORTED_NOTIFICATION_TYPES = [
  'mention',
  'status',
  'reblog',
  'follow',
  'follow_request',
  'favourite',
  'poll',
  'update',
  'quote',
  'quoted_update',
  'added_to_collection',
  'collection_update',
];

export class MastodonClient implements NetworkClient {
  readonly features: ClientFeatures;
  private instance: string;
  private token: string;
  private host: string;
  private convoCache = new Map<string, { lastStatusId: string; accounts: any[] }>();

  constructor(public readonly account: Account) {
    this.instance = account.activitypub!.instance;
    this.token = account.activitypub!.accessToken;
    this.host = new URL(this.instance).host;
    const sw = account.software;
    const limits = account.limits ?? { maxChars: 500, maxMedia: 4 };
    this.features = {
      visibility: true,
      contentWarning: true,
      selfLabels: false,
      polls: sw !== 'pixelfed',
      collections: (limits.apiVersion ?? 0) >= 10,
      quotes: !!limits.supportsQuotes || sw === 'akkoma' || sw === 'pleroma' || sw === 'sharkey' || sw === 'iceshrimp',
      edit: true,
      bookmarks: true,
      threadgate: false,
      customFeeds: false,
      hashtagsFollow: sw === 'mastodon' || sw === 'glitch' || sw === 'hometown',
      translation: !!limits.supportsTranslation,
      scheduled: sw === 'mastodon' || sw === 'glitch' || sw === 'hometown',
      directMessages: 'statuses',
      likesTab: false,
      mediaGrid: sw === 'pixelfed',
      video: true,
      maxChars: limits.maxChars,
      reposts: true,
      votes: false,
      titleRequired: false,
      communityRequired: false,
      mediaRequired: false,
      followUsers: true,
      maxMedia: limits.maxMedia,
    };
  }

  private async req<T = any>(
    method: string,
    path: string,
    opts: { query?: Query; json?: any; form?: FormData; url?: string; idempotency?: string } = {},
  ): Promise<{ data: T; next?: string }> {
    const u = new URL(opts.url ?? `${this.instance}${path}`);
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) v.forEach((x) => u.searchParams.append(`${k}[]`, String(x)));
        else u.searchParams.set(k, String(v));
      }
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}`, Accept: 'application/json' };
    let body: BodyInit | undefined;
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.json);
    } else if (opts.form) {
      body = opts.form;
    }
    if (opts.idempotency) headers['Idempotency-Key'] = opts.idempotency;
    const res = await fetch(u, { method, headers, body });
    const text = await res.text();
    let data: any;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = text;
    }
    if (!res.ok) {
      // Mastodon 5.0 meldet Anmeldefehler mit 422 statt 200/401
      if (res.status === 401 || (res.status === 422 && /authenticated user|access token/i.test(String(data?.error ?? ''))))
        throw new HttpError(res.status, `Zugang für @${this.account.handle} ungültig – bitte erneut anmelden.`, data);
      throw new HttpError(res.status, data?.error ?? `HTTP ${res.status}`, data);
    }
    return { data, next: parseLinkNext(res.headers.get('Link')) };
  }

  private get<T = any>(path: string, query?: Query) {
    return this.req<T>('GET', path, { query }).then((r) => r.data);
  }
  private post<T = any>(path: string, json?: any) {
    return this.req<T>('POST', path, { json: json ?? {} }).then((r) => r.data);
  }

  private async page(path: string, query: Query, cursor: string | undefined, map: (x: any) => UPost | null): Promise<Page<UPost>> {
    const r = cursor?.startsWith('http')
      ? await this.req<any[]>('GET', '', { url: cursor })
      : await this.req<any[]>('GET', path, { query: { limit: 30, ...query, max_id: cursor } });
    const items = (r.data ?? []).map(map).filter(Boolean) as UPost[];
    const last = r.data?.[r.data.length - 1];
    return { items, cursor: r.data?.length ? (r.next ?? last?.id) : undefined };
  }

  // ---------------- Konvertierung ----------------

  emojis(list: any[] | undefined): UEmoji[] {
    return (list ?? []).map((e) => ({ shortcode: e.shortcode, url: e.url ?? e.static_url }));
  }

  author(a: any): UAuthor {
    const acct: string = a.acct?.includes('@') ? a.acct : `${a.acct ?? a.username}@${this.host}`;
    return {
      id: String(a.id),
      handle: acct,
      displayName: a.display_name || a.username || acct,
      avatar: a.avatar,
      url: a.url,
      bot: a.bot,
      emojis: this.emojis(a.emojis),
    };
  }

  profile(a: any, rel?: any): UProfile {
    const emojis = this.emojis(a.emojis);
    const html = emojify(sanitizeHtml(a.note ?? ''), emojis);
    return {
      id: String(a.id),
      sourceId: this.account.id,
      handle: this.author(a).handle,
      displayName: a.display_name || a.username,
      avatar: a.avatar,
      banner: a.header && !a.header.endsWith('/headers/original/missing.png') ? a.header : undefined,
      description: { html, text: htmlToText(a.note ?? ''), emojis },
      url: a.url,
      fields: (a.fields ?? []).map((f: any) => ({
        name: f.name,
        value: emojify(sanitizeHtml(f.value ?? ''), emojis),
        verifiedAt: f.verified_at ?? undefined,
      })),
      followersCount: a.followers_count,
      followingCount: a.following_count,
      postsCount: a.statuses_count,
      createdAt: a.created_at,
      bot: a.bot,
      locked: a.locked,
      emojis,
      isSelf: String(a.id) === this.account.userId,
      relationship: rel ? this.relationship(rel) : undefined,
      avatarAlt: a.avatar_description || undefined,
      bannerAlt: a.header_description || undefined,
      invalidHandle: !!a.invalid_handle,
      featureApproval: a.feature_approval ? (['automatic', 'manual'].includes(a.feature_approval.current_user) ? a.feature_approval.current_user : 'denied') : undefined,
    };
  }

  relationship(r: any): URelationship {
    return {
      following: !!r.following,
      followedBy: !!r.followed_by,
      requested: !!r.requested,
      muting: !!r.muting,
      blocking: !!r.blocking,
      blockedBy: !!r.blocked_by,
      notifying: !!r.notifying,
      showingReposts: r.showing_reblogs,
      note: r.note,
    };
  }

  media(m: any): UMedia {
    const meta = m.meta ?? {};
    const orig = meta.original ?? meta.small ?? {};
    return {
      type: (['image', 'video', 'gifv', 'audio'].includes(m.type) ? m.type : 'unknown') as UMedia['type'],
      url: m.url ?? m.remote_url,
      previewUrl: m.preview_url ?? undefined,
      alt: m.description ?? undefined,
      width: orig.width ?? meta.width,
      height: orig.height ?? meta.height,
      blurhash: m.blurhash ?? undefined,
      durationSec: orig.duration ?? meta.duration,
      mime: m.mime_type,
      id: m.id ? String(m.id) : undefined,
    };
  }

  poll(p: any): UPoll | undefined {
    if (!p) return undefined;
    return {
      id: String(p.id),
      options: p.options.map((o: any) => ({ title: o.title, votes: o.votes_count ?? null })),
      multiple: !!p.multiple,
      expiresAt: p.expires_at ?? undefined,
      expired: !!p.expired,
      votesCount: p.votes_count ?? 0,
      votersCount: p.voters_count ?? undefined,
      voted: !!p.voted,
      ownVotes: p.own_votes ?? [],
    };
  }

  status(s: any): UPost | null {
    if (!s) return null;
    const outer = s;
    const inner = s.reblog ?? s;
    // Filter (Mastodon 4+)
    const filtered: any[] = inner.filtered ?? [];
    if (filtered.some((f) => f.filter?.filter_action === 'hide')) return null;
    const filterWarn = filtered.find((f) => f.filter?.filter_action === 'warn');

    const emojis = this.emojis(inner.emojis);
    const html = emojify(sanitizeHtml(inner.content ?? ''), emojis);
    const mentions = (inner.mentions ?? []).map((m: any) => ({ url: m.url, id: String(m.id), acct: m.acct }));
    const replyMention = mentions.find((m: any) => m.id === String(inner.in_reply_to_account_id));
    const card = inner.card
      ? {
          url: inner.card.url,
          title: inner.card.title,
          description: inner.card.description,
          image: inner.card.image ?? undefined,
          providerName: inner.card.provider_name,
          embedUrl: detectEmbed(inner.card.url)?.embedUrl,
        }
      : undefined;
    // Zitate: Mastodon 4.4+ (quote.quoted_status), Pleroma/Akkoma (quote), Fedibird (quote)
    let quote: UPost['quote'];
    const q = inner.quote;
    if (q?.quoted_status) quote = this.status(q.quoted_status) ?? undefined;
    else if (q && q.state && q.state !== 'accepted') quote = { unavailable: true, reason: quoteState(q.state) };
    else if (q?.id && q?.account) quote = this.status(q) ?? undefined;
    else if (inner.pleroma?.quote) quote = this.status(inner.pleroma.quote) ?? undefined;

    const media: UMedia[] = (inner.media_attachments ?? []).map((m: any) => this.media(m));
    // Bild-Links ohne Karte (z. B. Pixelfed) direkt anzeigen
    if (card && !media.length && directMediaType(card.url) === 'image') (card as any).directMedia = { type: 'image', url: card.url };

    const id = String(inner.id);
    return {
      key: `${this.account.id}|${id}`,
      sourceId: this.account.id,
      protocol: 'activitypub',
      id,
      canonical: inner.uri ?? inner.url ?? id,
      url: inner.url ?? inner.uri,
      author: this.author(inner.account),
      createdAt: inner.created_at,
      sortAt: outer.created_at,
      editedAt: inner.edited_at ?? undefined,
      content: { html, text: htmlToText(inner.content ?? ''), emojis, mentions, tags: inner.tags },
      contentWarning: filterWarn ? `Gefiltert: ${filterWarn.filter.title}` : inner.spoiler_text || undefined,
      sensitive: !!inner.sensitive,
      media,
      card: media.length ? undefined : card,
      quote,
      collections: (inner.tagged_collections ?? []).length ? inner.tagged_collections.map((c: any) => this.collection(c)) : undefined,
      poll: this.poll(inner.poll),
      repostedBy: s.reblog ? this.author(outer.account) : undefined,
      isReply: !!inner.in_reply_to_id,
      replyTo: inner.in_reply_to_id
        ? { id: String(inner.in_reply_to_id), handle: replyMention?.acct ?? (String(inner.in_reply_to_account_id) === String(inner.account.id) ? inner.account.acct : undefined), authorId: inner.in_reply_to_account_id ? String(inner.in_reply_to_account_id) : undefined }
        : undefined,
      pinned: !!inner.pinned,
      visibility: inner.visibility === 'local' ? 'unlisted' : inner.visibility,
      language: inner.language ?? undefined,
      counts: {
        replies: inner.replies_count ?? 0,
        reposts: inner.reblogs_count ?? 0,
        likes: inner.favourites_count ?? 0,
        quotes: inner.quotes_count ?? undefined,
      },
      viewer: {
        liked: !!inner.favourited,
        reposted: !!inner.reblogged,
        bookmarked: !!inner.bookmarked,
        muted: !!inner.muted,
        pinned: !!inner.pinned,
        threadMuted: !!inner.muted,
      },
      application: inner.application?.name,
      isOwn: String(inner.account.id) === this.account.userId,
    };
  }

  // ---------------- Feeds ----------------

  async listFeeds(): Promise<FeedDescriptor[]> {
    const sw = this.account.software;
    const feeds: FeedDescriptor[] = [
      { id: 'home', name: 'Startseite', kind: 'home', pinned: true },
      { id: 'local', name: sw === 'pixelfed' ? 'Lokal' : 'Lokal', kind: 'local', pinned: true },
      { id: 'federated', name: sw === 'pixelfed' ? 'Netzwerk' : 'Föderiert', kind: 'federated', pinned: true },
    ];
    if (sw === 'pixelfed') feeds.push({ id: 'discover', name: 'Entdecken', kind: 'discover' });
    else feeds.push({ id: 'trending', name: 'Im Trend', kind: 'trending' });
    const [lists, tags] = await Promise.all([this.getLists().catch(() => []), this.getFollowedHashtags().catch(() => [])]);
    for (const l of lists) feeds.push({ id: `list:${l.id}`, name: l.name, kind: 'list' });
    for (const t of tags) feeds.push({ id: `tag:${t}`, name: `#${t}`, kind: 'hashtag' });
    feeds.push({ id: 'bookmarks', name: 'Lesezeichen', kind: 'bookmarks' });
    feeds.push({ id: 'likes', name: 'Favoriten', kind: 'likes' });
    return feeds;
  }

  getFeed(feedId: string, cursor?: string, filter?: ServerFeedFilter): Promise<Page<UPost>> {
    const map = (x: any) => this.status(x);
    switch (true) {
      case feedId === 'home':
        return this.page('/api/v1/timelines/home', this.homeFilter(filter), cursor, map);
      case feedId === 'local':
        return this.page('/api/v1/timelines/public', { local: true }, cursor, map);
      case feedId === 'federated':
        return this.page('/api/v1/timelines/public', this.account.software === 'pixelfed' ? { remote: true } : {}, cursor, map);
      case feedId === 'bookmarks':
        return this.page('/api/v1/bookmarks', {}, cursor, map);
      case feedId === 'likes':
        return this.page('/api/v1/favourites', {}, cursor, map);
      case feedId === 'trending':
        return this.offsetPage('/api/v1/trends/statuses', cursor);
      case feedId === 'discover':
        return this.discover(cursor);
      case feedId.startsWith('list:'):
        return this.getListFeed(feedId.slice(5), cursor);
      case feedId.startsWith('tag:'):
        return this.getHashtagFeed(feedId.slice(4), cursor);
      default:
        throw new Error(`Unbekannter Feed: ${feedId}`);
    }
  }

  /** Mastodon 5.0: Antworten, Boosts und Zitate schon auf dem Server aus der Startseite filtern */
  private homeFilter(filter?: ServerFeedFilter): Query {
    if (!filter || (this.account.limits?.apiVersion ?? 0) < 12) return {};
    const q: Query = { exclude_direct: true };
    if (filter.excludeReplies) q.exclude_replies = true;
    if (filter.excludeReposts) q.exclude_reblogs = true;
    return q;
  }

  private async offsetPage(path: string, cursor?: string): Promise<Page<UPost>> {
    const offset = Number(cursor ?? 0);
    const data = await this.get<any[]>(path, { limit: 20, offset });
    return { items: data.map((x) => this.status(x)).filter(Boolean) as UPost[], cursor: data.length ? String(offset + data.length) : undefined };
  }

  private async discover(cursor?: string): Promise<Page<UPost>> {
    if (cursor) return { items: [] };
    const data = await this.get<any[]>('/api/v1.1/discover/posts/trending', { range: 'daily' }).catch(() => this.get<any[]>('/api/v1/trends/statuses'));
    return { items: (data ?? []).map((x) => this.status(x)).filter(Boolean) as UPost[] };
  }

  async getAuthorFeed(actor: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<UPost>> {
    const id = await this.accountId(actor);
    const map = (x: any) => this.status(x);
    if (filter === 'likes') return { items: [] };
    if (filter === 'media') return this.page(`/api/v1/accounts/${id}/statuses`, { only_media: true }, cursor, map);
    if (filter === 'replies') return this.page(`/api/v1/accounts/${id}/statuses`, { exclude_replies: false }, cursor, map);
    if (filter === 'pinned') return this.page(`/api/v1/accounts/${id}/statuses`, { pinned: true }, cursor, map);
    const pageP = this.page(`/api/v1/accounts/${id}/statuses`, { exclude_replies: true }, cursor, map);
    if (cursor) return pageP;
    const [pinned, page] = await Promise.all([
      this.get<any[]>(`/api/v1/accounts/${id}/statuses`, { pinned: true }).catch(() => []),
      pageP,
    ]);
    const pins = (pinned ?? []).map((x) => this.status(x)).filter(Boolean).map((p) => ({ ...p!, pinned: true, reason: 'Angepinnt' }));
    const pinIds = new Set(pins.map((p) => p.id));
    return { items: [...pins, ...page.items.filter((p) => !pinIds.has(p.id))], cursor: page.cursor };
  }

  getHashtagFeed(tag: string, cursor?: string): Promise<Page<UPost>> {
    return this.page(`/api/v1/timelines/tag/${encodeURIComponent(tag.replace(/^#/, ''))}`, {}, cursor, (x) => this.status(x));
  }

  async getThread(postId: string): Promise<UThread> {
    const id = await this.statusId(postId);
    const [status, ctx] = await Promise.all([this.get(`/api/v1/statuses/${id}`), this.get(`/api/v1/statuses/${id}/context`)]);
    const focus = this.status(status)!;
    const ancestors = (ctx.ancestors as any[]).map((x) => this.status(x)).filter(Boolean) as UPost[];
    const desc = (ctx.descendants as any[]).map((x) => this.status(x)).filter(Boolean) as UPost[];
    const nodes = new Map<string, UThreadNode>();
    desc.forEach((p) => nodes.set(p.id, { post: p, replies: [] }));
    const roots: UThreadNode[] = [];
    for (const p of desc) {
      const parent = p.replyTo?.id ? nodes.get(p.replyTo.id) : undefined;
      if (parent) parent.replies.push(nodes.get(p.id)!);
      else roots.push(nodes.get(p.id)!);
    }
    return { focus, ancestors, replies: roots };
  }

  async getPost(postId: string): Promise<UPost> {
    const id = await this.statusId(postId);
    const p = this.status(await this.get(`/api/v1/statuses/${id}`));
    if (!p) throw new Error('Beitrag ist gefiltert.');
    return p;
  }

  async getLikedBy(postId: string, cursor?: string): Promise<Page<UProfile>> {
    return this.accountPage(`/api/v1/statuses/${postId}/favourited_by`, cursor);
  }
  async getRepostedBy(postId: string, cursor?: string): Promise<Page<UProfile>> {
    return this.accountPage(`/api/v1/statuses/${postId}/reblogged_by`, cursor);
  }
  async getQuotes(postId: string, cursor?: string): Promise<Page<UPost>> {
    return this.page(`/api/v1/statuses/${postId}/quotes`, {}, cursor, (x) => this.status(x));
  }

  private async accountPage(path: string, cursor?: string, query: Query = {}): Promise<Page<UProfile>> {
    const r = cursor?.startsWith('http') ? await this.req<any[]>('GET', '', { url: cursor }) : await this.req<any[]>('GET', path, { query: { limit: 40, ...query } });
    return { items: (r.data ?? []).map((a) => this.profile(a)), cursor: r.next };
  }

  /** Beiträge anderer Konten/Instanzen auf dieser Instanz auflösen */
  private async statusId(postOrId: string | UPost): Promise<string> {
    if (typeof postOrId === 'string') {
      if (/^https?:\/\//.test(postOrId)) {
        const r = await this.resolveUrl(postOrId);
        if (r?.type === 'post') return r.id;
        throw new Error('Beitrag konnte auf dieser Instanz nicht gefunden werden.');
      }
      return postOrId;
    }
    if (postOrId.sourceId === this.account.id) return postOrId.id;
    const r = await this.resolveUrl(postOrId.canonical.startsWith('http') ? postOrId.canonical : postOrId.url!);
    if (r?.type !== 'post') throw new Error('Beitrag konnte auf dieser Instanz nicht gefunden werden.');
    return r.id;
  }

  private async accountId(actor: string): Promise<string> {
    if (/^[\w-]+$/.test(actor) && !actor.includes('@') && /\d/.test(actor)) return actor;
    const acct = actor.replace(/^@/, '');
    try {
      const a = await this.get('/api/v1/accounts/lookup', { acct });
      return String(a.id);
    } catch {
      const r = await this.get('/api/v2/search', { q: `@${acct}`, type: 'accounts', resolve: true, limit: 1 });
      if (!r.accounts?.[0]) throw new Error(`Konto @${acct} nicht gefunden.`);
      return String(r.accounts[0].id);
    }
  }

  // ---------------- Interaktionen ----------------

  private async act(post: UPost, action: string): Promise<any> {
    const id = await this.statusId(post);
    return this.post(`/api/v1/statuses/${id}/${action}`);
  }
  async like(post: UPost) {
    await this.act(post, 'favourite');
    return undefined;
  }
  async unlike(post: UPost) {
    await this.act(post, 'unfavourite');
  }
  async repost(post: UPost) {
    await this.act(post, 'reblog');
    return undefined;
  }
  async unrepost(post: UPost) {
    await this.act(post, 'unreblog');
  }
  async bookmark(post: UPost) {
    await this.act(post, 'bookmark');
  }
  async unbookmark(post: UPost) {
    await this.act(post, 'unbookmark');
  }
  async pinPost(post: UPost, pin: boolean) {
    await this.act(post, pin ? 'pin' : 'unpin');
  }
  async muteThread(post: UPost, mute: boolean) {
    await this.act(post, mute ? 'mute' : 'unmute');
  }
  async deletePost(post: UPost) {
    await this.req('DELETE', `/api/v1/statuses/${post.id}`);
  }
  async translate(post: UPost, lang: string) {
    const r = await this.post(`/api/v1/statuses/${await this.statusId(post)}/translate`, { lang });
    return { html: sanitizeHtml(r.content ?? ''), detected: r.detected_source_language };
  }
  async votePoll(post: UPost, choices: number[]) {
    const r = await this.post(`/api/v1/polls/${post.poll!.id}/votes`, { choices });
    return this.poll(r);
  }
  async report(target: { post?: UPost; profile?: UProfile }, reason: ReportReason, comment: string) {
    const accountId = target.post ? target.post.author.id : target.profile!.id;
    await this.post('/api/v1/reports', {
      account_id: accountId,
      status_ids: target.post ? [target.post.id] : undefined,
      comment,
      category: reason === 'spam' ? 'spam' : reason === 'violation' ? 'violation' : 'other',
      forward: true,
    });
  }

  /** Quelltext eines eigenen Beitrags zum Bearbeiten */
  async getSource(post: UPost): Promise<{ text: string; spoiler: string }> {
    const r = await this.get(`/api/v1/statuses/${post.id}/source`);
    return { text: r.text ?? '', spoiler: r.spoiler_text ?? '' };
  }

  async getCustomEmojis(): Promise<(UEmoji & { category?: string })[]> {
    const r = await this.get<any[]>('/api/v1/custom_emojis');
    return (r ?? []).filter((e) => e.visible_in_picker !== false).map((e) => ({ shortcode: e.shortcode, url: e.static_url ?? e.url, category: e.category }));
  }

  // ---------------- Verfassen ----------------

  private async uploadMedia(m: ComposeDraft['media'][number]): Promise<string> {
    const form = new FormData();
    form.append('file', m.file);
    if (m.alt) form.append('description', m.alt);
    let r: any;
    try {
      r = (await this.req('POST', '/api/v2/media', { form })).data;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) r = (await this.req('POST', '/api/v1/media', { form })).data;
      else throw e;
    }
    // Videos werden asynchron verarbeitet
    for (let i = 0; i < 120 && !r.url; i++) {
      await new Promise((res) => setTimeout(res, 1500));
      try {
        r = await this.get(`/api/v1/media/${r.id}`);
      } catch (e) {
        if (!(e instanceof HttpError && e.status === 206)) throw e;
      }
    }
    return String(r.id);
  }

  async publish(draft: ComposeDraft): Promise<UPost | undefined> {
    const mediaIds: string[] = [];
    for (const m of draft.media) mediaIds.push(await this.uploadMedia(m));
    let text = draft.text;
    let inReplyTo: string | undefined;
    if (draft.replyTo) {
      inReplyTo = await this.statusId(draft.replyTo);
    }
    let quotedId: string | undefined;
    if (draft.quote) {
      if (draft.quote.protocol === 'activitypub' && this.features.quotes) {
        try {
          quotedId = await this.statusId(draft.quote);
        } catch {
          quotedId = undefined;
        }
      }
      // Netzwerkübergreifend oder ohne Zitat-Unterstützung: Link anhängen
      if (!quotedId && draft.quote.url && !text.includes(draft.quote.url)) text = `${text}\n\n${draft.quote.url}`.trim();
    }
    const body: any = {
      status: text,
      media_ids: mediaIds.length ? mediaIds : undefined,
      in_reply_to_id: inReplyTo,
      sensitive: draft.sensitive || !!draft.contentWarning || undefined,
      spoiler_text: draft.contentWarning || undefined,
      visibility: draft.visibility ?? 'public',
      language: draft.language || undefined,
      scheduled_at: draft.scheduledAt || undefined,
    };
    if (quotedId) {
      body.quoted_status_id = quotedId;
      body.quote_id = quotedId; // Pleroma/Akkoma/Fedibird
    }
    if (draft.quotePolicy && this.features.quotes) body.quote_approval_policy = draft.quotePolicy;
    if (draft.poll && draft.poll.options.filter(Boolean).length >= 2) {
      body.poll = {
        options: draft.poll.options.filter(Boolean),
        expires_in: draft.poll.expiresIn,
        multiple: draft.poll.multiple,
        hide_totals: draft.poll.hideTotals,
      };
    }
    if (draft.editOf) {
      const keep = draft.editOf.media.map((m) => m.id).filter(Boolean) as string[];
      body.media_ids = [...keep, ...mediaIds];
      const r = await this.req('PUT', `/api/v1/statuses/${draft.editOf.id}`, { json: body });
      return this.status(r.data) ?? undefined;
    }
    const r = await this.req('POST', '/api/v1/statuses', { json: body, idempotency: crypto.randomUUID() });
    if (draft.scheduledAt) return undefined;
    return this.status(r.data) ?? undefined;
  }

  // ---------------- Profile ----------------

  async getProfile(actor: string): Promise<UProfile> {
    const id = await this.accountId(actor);
    const [a, rels] = await Promise.all([
      this.get(`/api/v1/accounts/${id}`),
      id === this.account.userId ? Promise.resolve([]) : this.get<any[]>('/api/v1/accounts/relationships', { id: [id] }).catch(() => []),
    ]);
    return this.profile(a, rels?.[0]);
  }
  async getFollowers(actor: string, cursor?: string) {
    return this.accountPage(`/api/v1/accounts/${await this.accountId(actor)}/followers`, cursor);
  }
  async getFollowing(actor: string, cursor?: string) {
    return this.accountPage(`/api/v1/accounts/${await this.accountId(actor)}/following`, cursor);
  }
  private async profileId(p: UProfile): Promise<string> {
    return p.sourceId === this.account.id ? p.id : this.accountId(p.handle);
  }
  async follow(p: UProfile) {
    await this.post(`/api/v1/accounts/${await this.profileId(p)}/follow`, { reblogs: true });
  }
  async unfollow(p: UProfile) {
    await this.post(`/api/v1/accounts/${await this.profileId(p)}/unfollow`);
  }
  async mute(p: UProfile, mute: boolean) {
    await this.post(`/api/v1/accounts/${await this.profileId(p)}/${mute ? 'mute' : 'unmute'}`);
  }
  async block(p: UProfile, block: boolean) {
    await this.post(`/api/v1/accounts/${await this.profileId(p)}/${block ? 'block' : 'unblock'}`);
  }
  async setNotify(p: UProfile, notify: boolean) {
    await this.post(`/api/v1/accounts/${await this.profileId(p)}/follow`, { notify });
  }
  async updateProfile(input: { displayName?: string; description?: string; avatar?: File; banner?: File }) {
    const form = new FormData();
    if (input.displayName !== undefined) form.append('display_name', input.displayName);
    if (input.description !== undefined) form.append('note', input.description);
    if (input.avatar) form.append('avatar', input.avatar);
    if (input.banner) form.append('header', input.banner);
    const r = await this.req('PATCH', '/api/v1/accounts/update_credentials', { form });
    useAccounts.getState().update(this.account.id, { displayName: r.data.display_name || r.data.username, avatar: r.data.avatar });
  }
  async getOwnSource(): Promise<{ note: string }> {
    const me = await this.get('/api/v1/accounts/verify_credentials');
    return { note: me.source?.note ?? htmlToText(me.note ?? '') };
  }
  private postingDefaults?: Promise<{ cwField?: boolean; visibility?: string; sensitive?: boolean; language?: string }>;

  /** Voreinstellungen zum Verfassen aus dem Konto (Mastodon 5.0: source[spoiler_field]) */
  getPostingDefaults() {
    this.postingDefaults ??= this.get('/api/v1/accounts/verify_credentials').then((me) => ({
      cwField: !!me.source?.spoiler_field,
      visibility: me.source?.privacy,
      sensitive: !!me.source?.sensitive,
      language: me.source?.language || undefined,
    }));
    return this.postingDefaults;
  }

  // ---------------- Geplante Beiträge ----------------

  async getScheduledPosts(): Promise<UScheduledPost[]> {
    const r = await this.get<any[]>('/api/v1/scheduled_statuses', { limit: 40 });
    return (r ?? [])
      .map((x) => ({
        id: String(x.id),
        sourceId: this.account.id,
        scheduledAt: x.scheduled_at,
        text: x.params?.text ?? '',
        spoiler: x.params?.spoiler_text || undefined,
        visibility: x.params?.visibility ?? undefined,
        mediaCount: (x.media_attachments ?? x.params?.media_ids ?? []).length,
        pollOptions: x.params?.poll?.options,
      }))
      .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt));
  }

  async reschedulePost(id: string, scheduledAt: string) {
    await this.req('PUT', `/api/v1/scheduled_statuses/${id}`, { json: { scheduled_at: scheduledAt } });
  }

  async cancelScheduledPost(id: string) {
    await this.req('DELETE', `/api/v1/scheduled_statuses/${id}`);
  }

  // ---------------- Mitteilungsanfragen (Mastodon 4.3+) ----------------

  async getNotificationRequests(): Promise<UNotificationRequest[]> {
    const r = await this.get<any[]>('/api/v1/notifications/requests', { limit: 40 });
    return (r ?? []).map((x) => ({
      id: String(x.id),
      sourceId: this.account.id,
      account: this.profile(x.account),
      count: Number(x.notifications_count ?? 0),
      lastPost: x.last_status ? (this.status(x.last_status) ?? undefined) : undefined,
      updatedAt: x.updated_at ?? x.created_at,
    }));
  }

  async answerNotificationRequest(id: string, accept: boolean) {
    await this.post(`/api/v1/notifications/requests/${id}/${accept ? 'accept' : 'dismiss'}`);
  }

  /** Gefilterte Mitteilungen einer Person (zu einer Anfrage) */
  async getNotificationRequestItems(accountId: string): Promise<UNotification[]> {
    const r = await this.req<any[]>('GET', '/api/v1/notifications', { query: { account_id: accountId, include_filtered: true, limit: 40 } });
    return (r.data ?? []).map((n: any) => ({
      key: `${this.account.id}|${n.id}`,
      sourceId: this.account.id,
      id: String(n.id),
      type: n.type === 'mention' ? 'mention' : n.type === 'favourite' ? 'like' : n.type === 'reblog' ? 'repost' : n.type === 'follow' ? 'follow' : 'other',
      actors: n.account ? [this.author(n.account)] : [],
      createdAt: n.created_at,
      post: n.status && n.type === 'mention' ? (this.status(n.status) ?? undefined) : undefined,
      subject: n.status && n.type !== 'mention' ? (this.status(n.status) ?? undefined) : undefined,
    }));
  }

  async getNotificationPolicy(): Promise<UNotificationPolicy> {
    const p = await this.get('/api/v2/notifications/policy').catch(async () => {
      // Mastodon 4.3: v1 mit Ja/Nein-Werten
      const v1 = await this.get('/api/v1/notifications/policy');
      const f = (b: boolean) => (b ? 'filter' : 'accept');
      return {
        for_not_following: f(v1.filter_not_following),
        for_not_followers: f(v1.filter_not_followers),
        for_new_accounts: f(v1.filter_new_accounts),
        for_private_mentions: f(v1.filter_private_mentions),
        for_limited_accounts: 'filter',
        summary: v1.summary,
      };
    });
    return {
      notFollowing: p.for_not_following ?? 'accept',
      notFollowers: p.for_not_followers ?? 'accept',
      newAccounts: p.for_new_accounts ?? 'accept',
      privateMentions: p.for_private_mentions ?? 'filter',
      limitedAccounts: p.for_limited_accounts ?? 'filter',
      pendingRequests: p.summary?.pending_requests_count,
    };
  }

  async setNotificationPolicy(policy: Partial<UNotificationPolicy>) {
    const body: Record<string, string> = {};
    if (policy.notFollowing) body.for_not_following = policy.notFollowing;
    if (policy.notFollowers) body.for_not_followers = policy.notFollowers;
    if (policy.newAccounts) body.for_new_accounts = policy.newAccounts;
    if (policy.privateMentions) body.for_private_mentions = policy.privateMentions;
    if (policy.limitedAccounts) body.for_limited_accounts = policy.limitedAccounts;
    await this.req('PATCH', '/api/v2/notifications/policy', { json: body });
  }

  // ---------------- Ganze Server blockieren ----------------

  async getBlockedDomains(): Promise<string[]> {
    const out: string[] = [];
    let url: string | undefined;
    for (let i = 0; i < 10; i++) {
      const r: { data: string[]; next?: string } = await this.req('GET', '/api/v1/domain_blocks', url ? { url } : { query: { limit: 200 } });
      out.push(...(r.data ?? []));
      url = r.next;
      if (!url) break;
    }
    return out.sort();
  }

  async blockDomain(domain: string, block: boolean) {
    const d = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^@/, '').split('/')[0];
    if (block) await this.req('POST', '/api/v1/domain_blocks', { json: { domain: d } });
    else await this.req('DELETE', '/api/v1/domain_blocks', { query: { domain: d } });
  }

  // ---------------- Pixelfed: Stories ----------------

  private storyGroup(g: any, isSelf = false): UStoryGroup {
    const user = g.user ?? {};
    const handle = String(user.username_acct ?? user.username ?? '');
    return {
      id: String(user.id ?? ''),
      sourceId: this.account.id,
      handle: handle.includes('@') ? handle : `${handle}@${this.host}`,
      avatar: user.avatar,
      isSelf: isSelf || !!user.is_author,
      seen: isSelf || !!g.seen,
      url: g.url,
      items: (g.nodes ?? []).map((n: any) => ({
        id: String(n.id),
        type: n.type === 'video' ? 'video' : 'photo',
        src: n.src,
        duration: Math.max(3, Number(n.duration) || 5),
        seen: isSelf || !!n.seen,
        createdAt: n.created_at,
      })),
    };
  }

  async getStories(): Promise<{ self?: UStoryGroup; groups: UStoryGroup[] }> {
    const r = await this.get('/api/v1.1/stories/carousel');
    const self = r?.self?.nodes?.length ? this.storyGroup(r.self, true) : undefined;
    const groups = (r?.nodes ?? []).map((g: any) => this.storyGroup(g)).filter((g: UStoryGroup) => g.items.length && !g.isSelf);
    return { self, groups };
  }

  async markStorySeen(id: string) {
    await this.post('/api/v1.1/stories/seen', { id });
  }

  async replyToStory(id: string, text: string) {
    await this.post('/api/v1.1/stories/comment', { sid: id, caption: text });
  }

  async postStory(file: File, duration: number, opts: { canReply?: boolean; canReact?: boolean } = {}) {
    const form = new FormData();
    form.append('file', file);
    form.append('duration', String(duration));
    const added = (await this.req('POST', '/api/v1.1/stories/add', { form })).data;
    if (!added?.media_id) throw new Error(added?.msg ?? 'Story konnte nicht hochgeladen werden.');
    await this.post('/api/v1.1/stories/publish', { media_id: added.media_id, duration, can_reply: opts.canReply ?? true, can_react: opts.canReact ?? true });
  }

  async deleteStory(id: string) {
    await this.post(`/api/v1.1/stories/self-expire/${id}`);
  }

  // ---------------- Pixelfed: Sammlungen ----------------

  private pfCollection(c: any): UPixelfedCollection {
    return {
      id: String(c.id),
      sourceId: this.account.id,
      ownerId: String(c.pid ?? c.account?.id ?? ''),
      title: c.title || 'Ohne Titel',
      description: c.description || undefined,
      visibility: c.visibility === 'private' || c.visibility === 'draft' ? c.visibility : 'public',
      thumb: c.thumb && !/no-preview/.test(c.thumb) ? c.thumb : (c.thumbnail ?? undefined),
      url: c.url,
      updatedAt: c.updated_at ?? undefined,
      published: !!c.published_at,
      postCount: c.post_count ?? c.items?.length ?? undefined,
    };
  }

  async getPixelfedCollections(accountId: string): Promise<UPixelfedCollection[]> {
    const r = accountId === this.account.userId ? await this.get('/api/v1.1/collections/self') : await this.get(`/api/v1.1/collections/accounts/${accountId}`);
    return (Array.isArray(r) ? r : Object.values(r ?? {})).filter(Boolean).map((c: any) => this.pfCollection(c));
  }

  async getPixelfedCollection(id: string): Promise<UPixelfedCollection> {
    return this.pfCollection(await this.get(`/api/v1.1/collections/view/${id}`));
  }

  async getPixelfedCollectionItems(id: string, cursor?: string): Promise<Page<UPost>> {
    const page = Number(cursor ?? 1);
    const r = await this.get<any[]>(`/api/v1.1/collections/items/${id}`, { page });
    const items = (r ?? []).map((x) => this.status(x)).filter(Boolean) as UPost[];
    // Pixelfed liefert je Seite 10 Beiträge
    return { items, cursor: (r ?? []).length >= 10 ? String(page + 1) : undefined };
  }

  async createPixelfedCollection(input: { title: string; description?: string; visibility: UPixelfedCollection['visibility'] }): Promise<UPixelfedCollection> {
    try {
      // Neuere Pixelfed-Versionen: eigene Schnittstelle zum Anlegen
      const r = await this.post('/api/v1.2/collections', { title: input.title, description: input.description ?? '', visibility: input.visibility });
      return this.pfCollection(r?.data ?? r);
    } catch (e) {
      if (e instanceof HttpError && (e.status === 404 || e.status === 405))
        throw new Error('Dieser Pixelfed-Server erlaubt das Anlegen neuer Sammlungen nur auf seiner Website. Bestehende Sammlungen kannst du hier ansehen, bearbeiten und füllen.');
      throw e;
    }
  }

  async updatePixelfedCollection(id: string, input: { title: string; description?: string; visibility: UPixelfedCollection['visibility'] }) {
    await this.post(`/api/v1.1/collections/update/${id}`, { title: input.title, description: input.description ?? '', visibility: input.visibility });
  }

  async deletePixelfedCollection(id: string) {
    await this.req('DELETE', `/api/v1.1/collections/delete/${id}`);
  }

  async addToPixelfedCollection(collectionId: string, postId: string) {
    await this.post('/api/v1.1/collections/add', { collection_id: Number(collectionId), post_id: Number(postId) });
  }

  async removeFromPixelfedCollection(collectionId: string, postId: string) {
    await this.post('/api/v1.1/collections/remove', { collection_id: Number(collectionId), post_id: Number(postId) });
  }

  // ---------------- Collections (Mastodon 4.6+) ----------------

  collection(c: any): UCollection {
    return {
      id: String(c.id),
      sourceId: this.account.id,
      accountId: String(c.account_id),
      name: c.name,
      description: c.description ? htmlToText(c.description) : undefined,
      language: c.language ?? undefined,
      sensitive: !!c.sensitive,
      discoverable: c.discoverable !== false,
      tag: c.tag?.name ?? undefined,
      url: c.url ?? undefined,
      uri: c.uri ?? c.url ?? String(c.id),
      local: !!c.local,
      itemCount: c.item_count ?? (c.items ?? []).length,
      items: (c.items ?? []).map((i: any) => ({ id: String(i.id), accountId: i.account_id ? String(i.account_id) : undefined, state: i.state })),
      createdAt: c.created_at,
      updatedAt: c.updated_at ?? undefined,
    };
  }

  private requireCollections() {
    if (!this.features.collections) throw new NotSupportedError('Collections (ab Mastodon 4.6)');
  }

  async getCollections(actorId: string): Promise<UCollection[]> {
    this.requireCollections();
    const r = await this.get(`/api/v1/accounts/${actorId}/collections`, { limit: 80 });
    return (r.collections ?? r['collections:'] ?? []).map((c: any) => this.collection(c));
  }

  async getCollection(id: string): Promise<{ collection: UCollection; accounts: UProfile[] }> {
    this.requireCollections();
    const r = await this.get(`/api/v1/collections/${id}`);
    return { collection: this.collection(r.collection), accounts: (r.accounts ?? []).map((a: any) => this.profile(a)) };
  }

  async saveCollection(input: { id?: string; name: string; description?: string; sensitive?: boolean; discoverable?: boolean; tag?: string; accountIds?: string[] }): Promise<UCollection> {
    this.requireCollections();
    const body: Record<string, unknown> = {
      name: input.name,
      description: input.description ?? '',
      sensitive: !!input.sensitive,
      discoverable: input.discoverable !== false,
      tag_name: input.tag ? `#${input.tag.replace(/^#/, '')}` : '',
    };
    if (!input.id && input.accountIds?.length) body.account_ids = input.accountIds;
    const r = input.id ? await this.req('PATCH', `/api/v1/collections/${input.id}`, { json: body }) : await this.req('POST', '/api/v1/collections', { json: body });
    return this.collection(r.data.collection ?? r.data);
  }

  async deleteCollection(id: string) {
    await this.req('DELETE', `/api/v1/collections/${id}`);
  }

  async addToCollection(collectionId: string, profile: UProfile) {
    if (profile.featureApproval === 'denied') throw new Error(`@${profile.handle} möchte nicht in Collections aufgenommen werden.`);
    await this.post(`/api/v1/collections/${collectionId}/items`, { account_id: await this.profileId(profile) });
  }

  async removeFromCollection(collectionId: string, itemId: string) {
    await this.req('DELETE', `/api/v1/collections/${collectionId}/items/${itemId}`);
  }

  async revokeCollectionItem(collectionId: string, itemId: string) {
    await this.post(`/api/v1/collections/${collectionId}/items/${itemId}/revoke`);
  }

  // ---------------- Profil bearbeiten (Mastodon 4.6+: /api/v1/profile) ----------------

  async getProfileDetails(): Promise<UProfileDetails> {
    const useProfileApi = (this.account.limits?.apiVersion ?? 0) >= 8;
    const p = useProfileApi ? await this.get('/api/v1/profile').catch(() => null) : null;
    if (p) {
      return {
        displayName: p.display_name ?? '',
        note: p.note ?? '',
        fields: (p.fields ?? []).map((f: any) => ({ name: f.name, value: f.value })),
        avatar: p.avatar ?? undefined,
        avatarAlt: p.avatar_description ?? '',
        banner: p.header && !String(p.header).endsWith('missing.png') ? p.header : undefined,
        bannerAlt: p.header_description ?? '',
        locked: !!p.locked,
        bot: !!p.bot,
        discoverable: !!p.discoverable,
        indexable: !!p.indexable,
        hideCollections: !!p.hide_collections,
      };
    }
    // Ältere Server: verify_credentials
    const me = await this.get('/api/v1/accounts/verify_credentials');
    return {
      displayName: me.display_name ?? '',
      note: me.source?.note ?? htmlToText(me.note ?? ''),
      fields: (me.source?.fields ?? []).map((f: any) => ({ name: f.name, value: f.value })),
      avatar: me.avatar,
      avatarAlt: me.avatar_description ?? '',
      banner: me.header && !String(me.header).endsWith('missing.png') ? me.header : undefined,
      bannerAlt: me.header_description ?? '',
      locked: !!me.locked,
      bot: !!me.bot,
      discoverable: !!(me.source?.discoverable ?? me.discoverable),
      indexable: !!(me.source?.indexable ?? me.indexable),
      hideCollections: !!(me.source?.hide_collections ?? me.hide_collections),
    };
  }

  async updateProfileDetails(input: Partial<UProfileDetails> & { avatarFile?: File; bannerFile?: File }) {
    const form = new FormData();
    if (input.displayName !== undefined) form.append('display_name', input.displayName);
    if (input.note !== undefined) form.append('note', input.note);
    if (input.avatarFile) form.append('avatar', input.avatarFile);
    if (input.bannerFile) form.append('header', input.bannerFile);
    if (input.avatarAlt !== undefined) form.append('avatar_description', input.avatarAlt);
    if (input.bannerAlt !== undefined) form.append('header_description', input.bannerAlt);
    for (const k of ['locked', 'bot', 'discoverable', 'indexable'] as const) if (input[k] !== undefined) form.append(k, String(input[k]));
    if (input.hideCollections !== undefined) form.append('hide_collections', String(input.hideCollections));
    if (input.fields) {
      input.fields.forEach((f, i) => {
        form.append(`fields_attributes[${i}][name]`, f.name);
        form.append(`fields_attributes[${i}][value]`, f.value);
      });
    }
    const useProfileApi = (this.account.limits?.apiVersion ?? 0) >= 8;
    const r = useProfileApi
      ? await this.req('PATCH', '/api/v1/profile', { form }).catch((e) => (e instanceof HttpError && e.status === 404 ? this.req('PATCH', '/api/v1/accounts/update_credentials', { form }) : Promise.reject(e)))
      : await this.req('PATCH', '/api/v1/accounts/update_credentials', { form });
    useAccounts.getState().update(this.account.id, { displayName: r.data.display_name || r.data.username || this.account.displayName, avatar: r.data.avatar ?? this.account.avatar });
  }

  async getFollowRequests() {
    const r = await this.get<any[]>('/api/v1/follow_requests', { limit: 80 });
    return r.map((a) => this.profile(a));
  }
  async answerFollowRequest(id: string, accept: boolean) {
    await this.post(`/api/v1/follow_requests/${id}/${accept ? 'authorize' : 'reject'}`);
  }
  getMutes(cursor?: string) {
    return this.accountPage('/api/v1/mutes', cursor);
  }

  // ---------------- Filter (API v2, Mastodon 4+) ----------------

  async getFilters(): Promise<UFilter[]> {
    const r = await this.get<any[]>('/api/v2/filters');
    return (r ?? []).map((f) => ({
      id: f.id,
      title: f.title,
      keywords: (f.keywords ?? []).map((k: any) => ({ id: k.id, keyword: k.keyword, wholeWord: !!k.whole_word })),
      context: f.context ?? [],
      action: f.filter_action === 'hide' ? 'hide' : f.filter_action === 'blur' ? 'blur' : 'warn',
      expiresAt: f.expires_at ?? undefined,
    }));
  }

  async saveFilter(f: UFilter) {
    const body: Record<string, unknown> = {
      title: f.title,
      context: f.context,
      filter_action: f.action,
      keywords_attributes: f.keywords.map((k) => (k.id ? { id: k.id, keyword: k.keyword, whole_word: k.wholeWord, ...(k.destroy ? { _destroy: true } : {}) } : { keyword: k.keyword, whole_word: k.wholeWord })),
    };
    // expires_in: Sekunden; leer = unbegrenzt
    if (f.expiresIn !== undefined) body.expires_in = f.expiresIn ?? '';
    if (f.id) await this.req('PUT', `/api/v2/filters/${f.id}`, { json: body });
    else await this.req('POST', '/api/v2/filters', { json: body });
  }

  async deleteFilter(id: string) {
    await this.req('DELETE', `/api/v2/filters/${id}`);
  }
  getBlocks(cursor?: string) {
    return this.accountPage('/api/v1/blocks', cursor);
  }

  // ---------------- Benachrichtigungen ----------------

  async getNotifications(cursor?: string, filter: 'all' | 'mentions' = 'all'): Promise<Page<UNotification>> {
    const query: Query = { limit: 40, max_id: cursor };
    if (filter === 'mentions') query.types = ['mention'];
    // Mastodon 4.6+: Für Arten, die die App nicht kennt, liefert der Server einen Ersatztext
    if ((this.account.limits?.apiVersion ?? 0) >= 10) query.supported_types = SUPPORTED_NOTIFICATION_TYPES;
    const r = await this.req<any[]>('GET', '/api/v1/notifications', { query });
    const marker = await this.get('/api/v1/markers', { timeline: ['notifications'] }).catch(() => null);
    const lastRead = marker?.notifications?.last_read_id;
    const typeMap: Record<string, UNotificationType> = {
      mention: 'mention',
      favourite: 'like',
      reblog: 'repost',
      follow: 'follow',
      follow_request: 'follow_request',
      poll: 'poll',
      update: 'update',
      status: 'status',
      quote: 'quote',
      quoted_update: 'update',
      added_to_collection: 'collection',
      collection_update: 'collection',
    };
    const out: UNotification[] = [];
    const groups = new Map<string, UNotification>();
    for (const n of r.data) {
      let type = typeMap[n.type] ?? 'other';
      const status = n.status ? this.status(n.status) ?? undefined : undefined;
      if (type === 'mention' && status?.isReply) type = 'reply';
      const groupable = type === 'like' || type === 'repost';
      const gk = `${type}|${status?.id}`;
      if (groupable && groups.has(gk)) {
        groups.get(gk)!.actors.push(this.author(n.account));
        continue;
      }
      const isPostType = ['mention', 'reply', 'status', 'update', 'quote', 'poll'].includes(type);
      const item: UNotification = {
        key: `${this.account.id}|${n.id}`,
        sourceId: this.account.id,
        id: String(n.id),
        type,
        actors: n.account ? [this.author(n.account)] : [],
        createdAt: n.created_at,
        post: isPostType ? status : undefined,
        subject: !isPostType ? status : undefined,
        isRead: lastRead ? compareIds(String(n.id), String(lastRead)) <= 0 : undefined,
        requestAccountId: n.type === 'follow_request' ? String(n.account.id) : undefined,
        collection: n.collection ? this.collection(n.collection) : undefined,
        collectionEvent: n.type === 'added_to_collection' ? 'added' : n.type === 'collection_update' ? 'updated' : undefined,
        fallback: n.fallback ? { title: n.fallback.title, summary: n.fallback.summary ?? undefined, details: n.fallback.details ?? undefined } : undefined,
      };
      if (groupable) groups.set(gk, item);
      out.push(item);
    }
    const last = r.data[r.data.length - 1];
    return { items: out, cursor: last ? String(last.id) : undefined };
  }

  async getUnreadCount(): Promise<number> {
    try {
      const r = await this.get('/api/v1/notifications/unread_count', { limit: 100 });
      return r.count ?? 0;
    } catch {
      const marker = await this.get('/api/v1/markers', { timeline: ['notifications'] }).catch(() => null);
      const since = marker?.notifications?.last_read_id;
      if (!since) return 0;
      const list = await this.get<any[]>('/api/v1/notifications', { since_id: since, limit: 40 });
      return list.length;
    }
  }

  async getReadMarker(feedId: string): Promise<string | undefined> {
    if (feedId !== 'home') return undefined;
    const m = await this.get('/api/v1/markers', { timeline: ['home'] }).catch(() => null);
    return m?.home?.last_read_id ?? undefined;
  }

  async setReadMarker(feedId: string, postId: string) {
    if (feedId !== 'home') return;
    await this.post('/api/v1/markers', { home: { last_read_id: postId } }).catch(() => undefined);
  }

  async markNotificationsRead() {
    const latest = await this.get<any[]>('/api/v1/notifications', { limit: 1 });
    if (latest[0]) await this.post('/api/v1/markers', { notifications: { last_read_id: String(latest[0].id) } }).catch(() => undefined);
  }

  // ---------------- Suche & Entdecken ----------------

  async search(query: string, kind: SearchKind, cursor?: string): Promise<SearchResults> {
    const offset = Number(cursor ?? 0);
    const type = kind === 'people' ? 'accounts' : kind === 'tags' ? 'hashtags' : kind === 'feeds' ? 'accounts' : 'statuses';
    if (kind === 'tags' && query.startsWith('#')) {
      const page = await this.getHashtagFeed(query.slice(1), cursor && !/^\d+$/.test(cursor) ? cursor : undefined);
      return { posts: page.items, profiles: [], tags: [], cursor: page.cursor };
    }
    const r = await this.get('/api/v2/search', { q: query, type: kind === 'top' ? undefined : type, resolve: true, limit: 20, offset: offset || undefined });
    const posts = (r.statuses ?? []).map((x: any) => this.status(x)).filter(Boolean) as UPost[];
    const profiles = (r.accounts ?? []).map((a: any) => this.profile(a));
    const tags: UTrend[] = (r.hashtags ?? []).map((t: any) => this.tag(t));
    const n = kind === 'people' ? profiles.length : kind === 'tags' ? tags.length : posts.length;
    return { posts, profiles, tags, cursor: n >= 20 ? String(offset + n) : undefined };
  }

  private tag(t: any): UTrend {
    const history: any[] = t.history ?? [];
    return {
      kind: 'tag',
      name: t.name,
      url: t.url,
      uses: history.slice(0, 2).reduce((n, h) => n + Number(h.uses ?? 0), 0) || undefined,
      accounts: history.slice(0, 2).reduce((n, h) => n + Number(h.accounts ?? 0), 0) || undefined,
      history: history.map((h) => Number(h.uses)).reverse(),
    };
  }

  async getTrends(): Promise<UTrend[]> {
    const [tags, links] = await Promise.all([
      this.get<any[]>('/api/v1/trends/tags', { limit: 10 }).catch(() => []),
      this.get<any[]>('/api/v1/trends/links', { limit: 5 }).catch(() => []),
    ]);
    return [
      ...(tags ?? []).map((t) => this.tag(t)),
      ...(links ?? []).map((l) => ({
        kind: 'link' as const,
        name: l.title,
        url: l.url,
        description: l.provider_name || hostOf(l.url),
        image: l.image ?? undefined,
        history: (l.history ?? []).map((h: any) => Number(h.uses)).reverse(),
      })),
    ];
  }

  async getSuggestedProfiles(): Promise<UProfile[]> {
    const r = await this.get<any[]>('/api/v2/suggestions', { limit: 20 }).catch(() => this.get<any[]>('/api/v1/suggestions'));
    return (r ?? []).map((x) => this.profile(x.account ?? x));
  }

  async followHashtag(tag: string, follow: boolean) {
    await this.post(`/api/v1/tags/${encodeURIComponent(tag)}/${follow ? 'follow' : 'unfollow'}`);
  }
  async getFollowedHashtags(): Promise<string[]> {
    if (!this.features.hashtagsFollow) return [];
    const r = await this.get<any[]>('/api/v1/followed_tags', { limit: 100 });
    return r.map((t) => t.name);
  }
  async getHashtagInfo(tag: string): Promise<{ following: boolean; uses?: number }> {
    const r = await this.get(`/api/v1/tags/${encodeURIComponent(tag)}`);
    return { following: !!r.following, uses: this.tag(r).uses };
  }

  // ---------------- Listen ----------------

  async getLists(): Promise<UList[]> {
    const r = await this.get<any[]>('/api/v1/lists');
    return r.map((l) => ({ id: String(l.id), name: l.title, repliesPolicy: l.replies_policy, exclusive: l.exclusive, purpose: 'curate' as const }));
  }
  getListFeed(listId: string, cursor?: string) {
    return this.page(`/api/v1/timelines/list/${listId}`, {}, cursor, (x) => this.status(x));
  }
  getListMembers(listId: string, cursor?: string) {
    return this.accountPage(`/api/v1/lists/${listId}/accounts`, cursor, { limit: 80 });
  }
  async createList(input: { name: string }) {
    const l = await this.post('/api/v1/lists', { title: input.name });
    return { id: String(l.id), name: l.title, purpose: 'curate' as const };
  }
  async deleteList(listId: string) {
    await this.req('DELETE', `/api/v1/lists/${listId}`);
  }
  async addToList(listId: string, p: UProfile) {
    await this.post(`/api/v1/lists/${listId}/accounts`, { account_ids: [await this.profileId(p)] });
  }
  async removeFromList(listId: string, p: UProfile) {
    await this.req('DELETE', `/api/v1/lists/${listId}/accounts`, { query: { account_ids: [await this.profileId(p)] } });
  }

  // ---------------- Direktnachrichten (Konversationen) ----------------

  async listConversations(cursor?: string): Promise<Page<UConversation>> {
    const r = await this.req<any[]>('GET', '/api/v1/conversations', { query: { limit: 30, max_id: cursor } });
    const items = r.data.map((c) => {
      if (c.last_status) this.convoCache.set(String(c.id), { lastStatusId: String(c.last_status.id), accounts: c.accounts });
      const last = c.last_status ? this.status(c.last_status) : null;
      return {
        id: String(c.id),
        sourceId: this.account.id,
        members: c.accounts.map((a: any) => this.author(a)),
        lastMessage: last ? { text: last.content.text, createdAt: last.createdAt, fromSelf: !!last.isOwn } : undefined,
        unread: c.unread ? 1 : 0,
      } satisfies UConversation;
    });
    return { items, cursor: r.next ? (new URL(r.next).searchParams.get('max_id') ?? undefined) : undefined };
  }

  private async convo(convoId: string) {
    if (!this.convoCache.has(convoId)) await this.listConversations();
    const c = this.convoCache.get(convoId);
    if (!c) throw new Error('Unterhaltung nicht gefunden.');
    return c;
  }

  async getMessages(convoId: string): Promise<Page<UMessage>> {
    const c = await this.convo(convoId);
    const [status, ctx] = await Promise.all([this.get(`/api/v1/statuses/${c.lastStatusId}`), this.get(`/api/v1/statuses/${c.lastStatusId}/context`)]);
    const all = [...ctx.ancestors, status, ...ctx.descendants]
      .map((x: any) => this.status(x))
      .filter(Boolean) as UPost[];
    const items: UMessage[] = all
      .map((p) => ({
        id: p.id,
        convoId,
        sender: p.author,
        fromSelf: !!p.isOwn,
        text: p.content.text,
        html: p.content.html,
        createdAt: p.createdAt,
        media: p.media,
      }))
      .reverse(); // neueste zuerst wie bei Bluesky
    return { items };
  }

  async sendMessage(convoId: string, text: string): Promise<UMessage | undefined> {
    const c = await this.convo(convoId);
    const mentions = c.accounts.map((a: any) => `@${a.acct}`).filter((m: string) => !text.includes(m));
    const body = `${mentions.join(' ')} ${text}`.trim();
    const r = await this.post('/api/v1/statuses', { status: body, visibility: 'direct', in_reply_to_id: c.lastStatusId });
    const p = this.status(r)!;
    c.lastStatusId = p.id;
    return { id: p.id, convoId, sender: p.author, fromSelf: true, text: p.content.text, html: p.content.html, createdAt: p.createdAt };
  }

  async markConversationRead(convoId: string) {
    await this.post(`/api/v1/conversations/${convoId}/read`).catch(() => undefined);
  }

  async getMessageUnreadCount() {
    const p = await this.listConversations();
    return p.items.reduce((n, c) => n + c.unread, 0);
  }

  async typeahead(query: string): Promise<UProfile[]> {
    const r = await this.get<any[]>('/api/v1/accounts/search', { q: query, limit: 8, resolve: false });
    return r.map((a) => this.profile(a));
  }

  async searchHashtags(query: string): Promise<string[]> {
    const r = await this.get('/api/v2/search', { q: query, type: 'hashtags', limit: 8 });
    return (r.hashtags ?? []).map((t: any) => t.name);
  }

  async resolveUrl(url: string) {
    const r = await this.get('/api/v2/search', { q: url, resolve: true, limit: 1 });
    if (r.statuses?.[0]) return { type: 'post' as const, id: String(r.statuses[0].id) };
    if (r.accounts?.[0]) return { type: 'profile' as const, id: String(r.accounts[0].id) };
    return undefined;
  }
}

function parseLinkNext(link: string | null): string | undefined {
  if (!link) return undefined;
  const m = link.split(',').map((p) => p.match(/<([^>]+)>;\s*rel="?next"?/)).find(Boolean);
  return m?.[1];
}

function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

function quoteState(state: string): string {
  switch (state) {
    case 'pending':
      return 'Zitat wartet auf Freigabe.';
    case 'rejected':
    case 'revoked':
      return 'Der Verfasser hat das Zitieren nicht erlaubt.';
    case 'deleted':
      return 'Zitierter Beitrag wurde gelöscht.';
    case 'unauthorized':
      return 'Zitierter Beitrag ist nicht sichtbar.';
    case 'blocked_account':
    case 'blocked_domain':
    case 'muted_account':
      return 'Zitierter Beitrag ist ausgeblendet.';
    default:
      return 'Zitat nicht verfügbar.';
  }
}

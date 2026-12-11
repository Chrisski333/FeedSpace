/* eslint-disable @typescript-eslint/no-explicit-any */
import { AtpAgent, RichText, type AtpSessionData } from '@atproto/api';
import { NotSupportedError, type AuthorFeedFilter, type ClientFeatures, type NetworkClient, type SearchKind } from './client';
import type {
  Account,
  AtprotoSoftware,
  ComposeDraft,
  FeedDescriptor,
  Page,
  ReportReason,
  RichSegment,
  SearchResults,
  UAuthor,
  UConversation,
  UFeedGenerator,
  ULabeler,
  UList,
  UMedia,
  UMutedWord,
  UStarterPack,
  UInteractionSettings,
  UMessage,
  UNotification,
  UNotificationType,
  UPost,
  UProfile,
  UThread,
  UThreadNode,
  UTrend,
} from './types';
import { useAccounts } from '../state/accounts';
import { detectEmbed, directMediaType } from '../lib/embeds';
import { fetchCrossOrigin } from '../lib/http';
import { splitIntoThread } from '../lib/text';
import { matchMutedWord, type MutedWordRule } from '../lib/mutedWords';

const PUBLIC_API = 'https://public.api.bsky.app';
const CHAT_PROXY = 'did:web:api.bsky.chat';
const VIDEO_SERVICE = 'https://video.bsky.app';
const BSKY_WEB = 'https://bsky.app';

const SENSITIVE_LABELS: Record<string, string> = {
  porn: 'Nicht jugendfrei (Pornografie)',
  sexual: 'Sexuell anzüglich',
  nudity: 'Nacktheit',
  'graphic-media': 'Drastische Inhalte',
  gore: 'Drastische Inhalte',
  '!warn': 'Inhaltswarnung',
};

const REPORT_REASONS: Record<ReportReason, string> = {
  spam: 'com.atproto.moderation.defs#reasonSpam',
  violation: 'com.atproto.moderation.defs#reasonViolation',
  misleading: 'com.atproto.moderation.defs#reasonMisleading',
  sexual: 'com.atproto.moderation.defs#reasonSexual',
  rude: 'com.atproto.moderation.defs#reasonRude',
  other: 'com.atproto.moderation.defs#reasonOther',
};

// ---------------------------------------------------------------------------
// Anmeldung
// ---------------------------------------------------------------------------

/** Ermittelt den PDS eines Handles/einer DID über das öffentliche Verzeichnis. */
export async function resolvePds(identifier: string): Promise<string | undefined> {
  try {
    let did = identifier.startsWith('did:') ? identifier : undefined;
    if (!did) {
      const r = await fetch(`${PUBLIC_API}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(identifier)}`);
      if (!r.ok) return undefined;
      did = (await r.json()).did as string;
    }
    let doc: any;
    if (did.startsWith('did:plc:')) {
      const r = await fetch(`https://plc.directory/${did}`);
      if (!r.ok) return undefined;
      doc = await r.json();
    } else if (did.startsWith('did:web:')) {
      const host = did.slice('did:web:'.length).replace(/%3A/gi, ':');
      const r = await fetch(`https://${host}/.well-known/did.json`);
      if (!r.ok) return undefined;
      doc = await r.json();
    }
    const svc = (doc?.service ?? []).find((s: any) => s.id === '#atproto_pds' || s.type === 'AtprotoPersonalDataServer');
    return svc?.serviceEndpoint;
  } catch {
    return undefined;
  }
}

export async function loginAtproto(input: {
  identifier: string;
  password: string;
  service?: string;
  authFactorToken?: string;
  /** Bluesky, Spark oder Skylight – gleiche Anmeldung, andere App */
  software?: AtprotoSoftware;
}): Promise<Omit<Account, 'id' | 'color' | 'addedAt'>> {
  const identifier = input.identifier.trim().replace(/^@/, '');
  let service = input.service?.trim();
  if (!service) {
    service = identifier.includes('@') ? 'https://bsky.social' : ((await resolvePds(identifier)) ?? 'https://bsky.social');
  }
  if (!/^https?:\/\//.test(service)) service = 'https://' + service;
  const agent = new AtpAgent({ service });
  const res = await agent.login({ identifier, password: input.password, authFactorToken: input.authFactorToken || undefined });
  const profile = await agent.getProfile({ actor: res.data.did }).catch(() => null);
  const session = agent.session!;
  return {
    protocol: 'atproto',
    software: input.software ?? 'bluesky',
    server: new URL(service).host,
    userId: session.did,
    handle: session.handle,
    displayName: profile?.data.displayName || session.handle,
    avatar: profile?.data.avatar,
    atproto: { service, session: { ...session } },
    limits: { maxChars: 300, maxMedia: 4, supportsQuotes: true, supportsEdit: false },
  };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export class AtprotoClient implements NetworkClient {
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
    mediaGrid: false,
    video: true,
    maxChars: 300,
    reposts: true,
    votes: false,
    titleRequired: false,
    communityRequired: false,
    mediaRequired: false,
    followUsers: true,
    maxMedia: 4,
  };

  protected agent: AtpAgent;
  private resumed: Promise<void> | null = null;

  constructor(public readonly account: Account) {
    const creds = account.atproto!;
    this.agent = new AtpAgent({
      service: creds.service,
      persistSession: (evt, session) => this.onSession(evt, session),
    });
  }

  private onSession(evt: string, session?: AtpSessionData) {
    if ((evt === 'update' || evt === 'create') && session) {
      const acc = useAccounts.getState().accounts.find((a) => a.id === this.account.id);
      if (acc?.atproto) {
        useAccounts.getState().update(this.account.id, {
          atproto: { ...acc.atproto, session: { ...session } },
          handle: session.handle,
        });
      }
    }
  }

  /** Stellt sicher, dass die gespeicherte Sitzung geladen ist (Token werden automatisch erneuert). */
  protected async ready(): Promise<AtpAgent> {
    if (!this.resumed) {
      const s = this.account.atproto!.session;
      this.resumed = this.agent
        .resumeSession({ ...s, active: s.active ?? true } as AtpSessionData)
        .then(() => undefined)
        .catch((e) => {
          this.resumed = null;
          throw new Error(`Bluesky-Sitzung für @${this.account.handle} ist abgelaufen. Bitte erneut anmelden. (${e?.message ?? e})`);
        });
    }
    await this.resumed;
    return this.agent;
  }

  protected get did() {
    return this.account.userId;
  }

  private chat() {
    return this.agent.withProxy('bsky_chat', CHAT_PROXY);
  }

  // ---------------- Konvertierung ----------------

  author(p: any): UAuthor {
    return {
      id: p.did,
      handle: p.handle,
      displayName: p.displayName || p.handle,
      avatar: p.avatar,
      url: `${BSKY_WEB}/profile/${p.handle}`,
      bot: (p.labels ?? []).some((l: any) => l.val === 'bot'),
      verified: verificationOf(p),
    };
  }

  profile(p: any): UProfile {
    const desc = p.description ?? '';
    const rt = new RichText({ text: desc });
    rt.detectFacetsWithoutResolution();
    const verified = verificationOf(p);
    return {
      verified,
      id: p.did,
      sourceId: this.account.id,
      handle: p.handle,
      displayName: p.displayName || p.handle,
      avatar: p.avatar,
      banner: p.banner,
      description: { text: desc, segments: segmentsFrom(rt) },
      url: `${BSKY_WEB}/profile/${p.handle}`,
      followersCount: p.followersCount,
      followingCount: p.followsCount,
      postsCount: p.postsCount,
      createdAt: p.createdAt,
      labels: (p.labels ?? []).map((l: any) => l.val),
      isSelf: p.did === this.did,
      pinnedPostId: p.pinnedPost?.uri,
      relationship: p.viewer
        ? {
            following: !!p.viewer.following,
            followRef: p.viewer.following,
            followedBy: !!p.viewer.followedBy,
            muting: !!p.viewer.muted,
            blocking: !!p.viewer.blocking,
            blockRef: p.viewer.blocking,
            blockedBy: !!p.viewer.blockedBy,
          }
        : undefined,
    };
  }

  post(view: any, opts: { reason?: any; reply?: any; sortAt?: string; feedFeedback?: UPost['feedFeedback'] } = {}): UPost {
    const record = view.record ?? {};
    const text: string = record.text ?? '';
    const rt = new RichText({ text, facets: record.facets });
    const labels: string[] = (view.labels ?? []).map((l: any) => l.val);
    const warn = labels.find((l) => SENSITIVE_LABELS[l]);
    const { media, card, quote } = this.embed(view.embed);
    const mod = this.moderate(view, record, text);
    const rkey = view.uri.split('/').pop();
    const repostedBy = opts.reason?.$type === 'app.bsky.feed.defs#reasonRepost' ? this.author(opts.reason.by) : undefined;
    const parentAuthor = opts.reply?.parent?.author;
    const sortAt = opts.sortAt ?? (repostedBy ? opts.reason.indexedAt : undefined) ?? view.indexedAt ?? record.createdAt;
    return {
      key: `${this.account.id}|${view.uri}`,
      sourceId: this.account.id,
      protocol: 'atproto',
      id: view.uri,
      cid: view.cid,
      canonical: view.uri,
      url: `${BSKY_WEB}/profile/${view.author.handle}/post/${rkey}`,
      author: this.author(view.author),
      createdAt: record.createdAt ?? view.indexedAt,
      sortAt,
      content: { text, segments: segmentsFrom(rt) },
      contentWarning: mod.hide ?? mod.warn ?? (warn ? SENSITIVE_LABELS[warn] : undefined),
      sensitive: !!warn || !!mod.warn || !!mod.hide,
      hideReason: mod.hide,
      labels,
      media,
      card,
      quote,
      repostedBy,
      isReply: !!record.reply,
      replyTo: record.reply
        ? { id: record.reply.parent?.uri, handle: parentAuthor?.handle, authorId: parentAuthor?.did }
        : undefined,
      replyRoot: record.reply?.root ? { id: record.reply.root.uri, cid: record.reply.root.cid } : { id: view.uri, cid: view.cid },
      pinned: opts.reason?.$type === 'app.bsky.feed.defs#reasonPin',
      reason: opts.reason?.$type === 'app.bsky.feed.defs#reasonPin' ? 'Angepinnt' : record['place.stream.livestream'] ? 'Live auf Stream.place' : undefined,
      live: !!record['place.stream.livestream'],
      feedFeedback: opts.feedFeedback,
      parent: opts.reply ? this.replyRef(opts.reply.parent) : undefined,
      root: opts.reply && opts.reply.root?.uri !== opts.reply.parent?.uri ? this.replyRef(opts.reply.root) : undefined,
      language: record.langs?.[0],
      counts: {
        replies: view.replyCount ?? 0,
        reposts: view.repostCount ?? 0,
        likes: view.likeCount ?? 0,
        quotes: view.quoteCount ?? 0,
      },
      viewer: {
        liked: !!view.viewer?.like,
        likeRef: view.viewer?.like,
        reposted: !!view.viewer?.repost,
        repostRef: view.viewer?.repost,
        bookmarked: !!view.viewer?.bookmarked,
        threadMuted: !!view.viewer?.threadMuted,
        replyDisabled: !!view.viewer?.replyDisabled,
        pinned: !!view.viewer?.pinned,
      },
      isOwn: view.author.did === this.did,
      threadgate: view.threadgate ? describeThreadgate(view.threadgate.record) : undefined,
    };
  }

  private embed(embed: any): { media: UMedia[]; card?: UPost['card']; quote?: UPost['quote'] } {
    const out: { media: UMedia[]; card?: UPost['card']; quote?: UPost['quote'] } = { media: [] };
    if (!embed) return out;
    const t: string = embed.$type ?? '';
    if (t.startsWith('app.bsky.embed.images')) {
      out.media = embed.images.map((i: any) => ({
        type: 'image',
        url: i.fullsize,
        previewUrl: i.thumb,
        alt: i.alt,
        width: i.aspectRatio?.width,
        height: i.aspectRatio?.height,
      }));
    } else if (t.startsWith('app.bsky.embed.video')) {
      out.media = [
        {
          type: embed.presentation === 'gif' ? 'gifv' : 'video',
          url: embed.playlist,
          previewUrl: embed.thumbnail,
          alt: embed.alt,
          hls: true,
          width: embed.aspectRatio?.width,
          height: embed.aspectRatio?.height,
        },
      ];
    } else if (t.startsWith('app.bsky.embed.external')) {
      const e = embed.external;
      const direct = directMediaType(e.uri);
      out.card = {
        url: e.uri,
        title: e.title,
        description: e.description,
        image: e.thumb,
        embedUrl: detectEmbed(e.uri)?.embedUrl,
        directMedia: direct === 'image' ? { type: 'image', url: e.uri, alt: e.title || e.description } : undefined,
      };
    } else if (t.startsWith('app.bsky.embed.recordWithMedia')) {
      const m = this.embed(embed.media);
      out.media = m.media;
      out.card = m.card;
      out.quote = this.embedRecord(embed.record?.record);
    } else if (t.startsWith('app.bsky.embed.record')) {
      out.quote = this.embedRecord(embed.record);
    }
    return out;
  }

  private embedRecord(rec: any): UPost['quote'] {
    if (!rec) return undefined;
    const t: string = rec.$type ?? '';
    if (t === 'app.bsky.embed.record#viewRecord') {
      const embeds = rec.embeds?.[0];
      const p = this.post({
        uri: rec.uri,
        cid: rec.cid,
        author: rec.author,
        record: rec.value,
        embed: embeds,
        labels: rec.labels,
        indexedAt: rec.indexedAt,
        likeCount: rec.likeCount,
        repostCount: rec.repostCount,
        replyCount: rec.replyCount,
        quoteCount: rec.quoteCount,
      });
      return p;
    }
    if (t === 'app.bsky.embed.record#viewNotFound') return { unavailable: true, reason: 'Beitrag wurde gelöscht.' };
    if (t === 'app.bsky.embed.record#viewBlocked') return { unavailable: true, reason: 'Beitrag ist blockiert.' };
    if (t === 'app.bsky.embed.record#viewDetached') return { unavailable: true, reason: 'Vom Verfasser entfernt.' };
    if (t === 'app.bsky.feed.defs#generatorView')
      return { unavailable: true, reason: `Feed: ${rec.displayName} von @${rec.creator?.handle}` };
    if (t === 'app.bsky.graph.defs#listView') return { unavailable: true, reason: `Liste: ${rec.name} von @${rec.creator?.handle}` };
    if (t === 'app.bsky.graph.defs#starterPackViewBasic')
      return { unavailable: true, reason: `Starterpaket: ${rec.record?.name ?? ''} von @${rec.creator?.handle}` };
    return undefined;
  }

  /** Eltern-/Wurzelbeitrag aus einem Feed-Eintrag (app.bsky.feed.defs#replyRef) */
  protected replyRef(v: any): UPost['parent'] {
    if (!v) return undefined;
    if (v.$type === 'app.bsky.feed.defs#notFoundPost') return { unavailable: true, reason: 'Beitrag wurde gelöscht' };
    if (v.$type === 'app.bsky.feed.defs#blockedPost') return { unavailable: true, reason: 'Beitrag ist blockiert' };
    if (!v.uri || !v.author) return undefined;
    return this.post(v);
  }

  protected feedPage(data: { feed: any[]; cursor?: string; reqId?: string }, feedUri?: string): Page<UPost> {
    return {
      items: data.feed
        .map((f) => this.post(f.post, { reason: f.reason, reply: f.reply, feedFeedback: feedUri ? { feed: feedUri, context: f.feedContext, reqId: data.reqId } : undefined }))
        // Beiträge mit stummgeschalteten Wörtern oder „ausblenden“-Labels erscheinen nicht in Feeds
        .filter((p) => !p.hideReason),
      cursor: data.cursor,
    };
  }

  // ---------------- Moderation: stummgeschaltete Wörter & Labeler ----------------

  private modState: {
    mutedWords: MutedWordRule[];
    labelers: Set<string>;
    /** labelerDid|label → Einstellung */
    labelPrefs: Map<string, 'ignore' | 'warn' | 'hide' | 'show'>;
    /** labelerDid|label → Name und Standardverhalten */
    labelDefs: Map<string, { name: string; defaultSetting: string }>;
  } = { mutedWords: [], labelers: new Set(), labelPrefs: new Map(), labelDefs: new Map() };
  private modLoading: Promise<void> | null = null;

  /** Einstellungen laden (einmalig; nach Änderungen erneut) */
  protected ensureModeration(): Promise<void> {
    this.modLoading ??= this.loadModeration().catch(() => {
      this.modLoading = null;
    });
    return this.modLoading;
  }

  private async loadModeration() {
    const agent = await this.ready();
    const prefs = await agent.getPreferences();
    const mp = prefs.moderationPrefs;
    const labelers = mp.labelers.map((l) => l.did);
    // Labels der abonnierten Labeler mitliefern lassen
    agent.configureLabelers(labelers);
    const labelPrefs = new Map<string, 'ignore' | 'warn' | 'hide' | 'show'>();
    for (const l of mp.labelers) for (const [k, v] of Object.entries(l.labels)) labelPrefs.set(`${l.did}|${k}`, v as 'ignore' | 'warn' | 'hide');
    const labelDefs = new Map<string, { name: string; defaultSetting: string }>();
    if (labelers.length) {
      const r = await agent.app.bsky.labeler.getServices({ dids: labelers, detailed: true }).catch(() => null);
      for (const v of (r?.data.views ?? []) as any[]) {
        for (const d of v.policies?.labelValueDefinitions ?? []) {
          const loc = d.locales?.find((x: any) => x.lang?.startsWith('de')) ?? d.locales?.[0];
          labelDefs.set(`${v.creator.did}|${d.identifier}`, { name: loc?.name ?? d.identifier, defaultSetting: d.defaultSetting ?? 'warn' });
        }
      }
    }
    this.modState = { mutedWords: mp.mutedWords as MutedWordRule[], labelers: new Set(labelers), labelPrefs, labelDefs };
  }

  /** Stummgeschaltete Wörter und Labels abonnierter Labeler auf einen Beitrag anwenden */
  private moderate(view: any, record: any, text: string): { hide?: string; warn?: string } {
    if (view.author?.did === this.did) return {};
    const tags = [
      ...((record.tags as string[]) ?? []),
      ...((record.facets ?? []) as any[]).flatMap((f) => (f.features ?? []).filter((x: any) => x.tag).map((x: any) => x.tag as string)),
    ];
    const word = matchMutedWord(this.modState.mutedWords, { text, tags, authorFollowed: !!view.author?.viewer?.following });
    if (word) return { hide: `Stummgeschaltetes Wort: „${word}“` };
    let warn: string | undefined;
    for (const l of [...(view.labels ?? []), ...(view.author?.labels ?? [])] as any[]) {
      if (!this.modState.labelers.has(l.src)) continue;
      const key = `${l.src}|${l.val}`;
      const def = this.modState.labelDefs.get(key);
      const setting = this.modState.labelPrefs.get(key) ?? def?.defaultSetting ?? 'warn';
      if (setting === 'hide') return { hide: `Ausgeblendet: ${def?.name ?? l.val}` };
      if (setting === 'warn') warn ??= def?.name ?? l.val;
    }
    return { warn };
  }

  async getMutedWords(): Promise<UMutedWord[]> {
    const agent = await this.ready();
    const prefs = await agent.getPreferences();
    return prefs.moderationPrefs.mutedWords.map((w) => ({
      id: w.id,
      value: w.value,
      targets: w.targets as UMutedWord['targets'],
      excludeFollowing: w.actorTarget === 'exclude-following',
      expiresAt: w.expiresAt,
    }));
  }

  async addMutedWord(word: UMutedWord) {
    const agent = await this.ready();
    await agent.addMutedWord({ value: word.value.replace(/^#/, ''), targets: word.targets, actorTarget: word.excludeFollowing ? 'exclude-following' : 'all', expiresAt: word.expiresAt });
    this.modLoading = null;
  }

  async removeMutedWord(word: UMutedWord) {
    const agent = await this.ready();
    await agent.removeMutedWord({ id: word.id, value: word.value, targets: word.targets, actorTarget: word.excludeFollowing ? 'exclude-following' : 'all', expiresAt: word.expiresAt });
    this.modLoading = null;
  }

  private labelerView(v: any, subscribed: boolean, prefs?: Record<string, string>): ULabeler {
    return {
      did: v.creator.did,
      handle: v.creator.handle,
      name: v.creator.displayName || v.creator.handle,
      description: v.creator.description,
      avatar: v.creator.avatar,
      likeCount: v.likeCount,
      subscribed,
      labels: ((v.policies?.labelValueDefinitions ?? []) as any[]).map((d) => {
        const loc = d.locales?.find((x: any) => x.lang?.startsWith('de')) ?? d.locales?.[0];
        return {
          identifier: d.identifier,
          name: loc?.name ?? d.identifier,
          description: loc?.description,
          setting: ((prefs?.[d.identifier] as ULabeler['labels'][number]['setting']) ?? d.defaultSetting ?? 'warn') as 'ignore' | 'warn' | 'hide',
          adult: !!d.adultOnly,
        };
      }),
    };
  }

  async getLabelers(): Promise<ULabeler[]> {
    const agent = await this.ready();
    const prefs = await agent.getPreferences();
    const subs = prefs.moderationPrefs.labelers;
    if (!subs.length) return [];
    const r = await agent.app.bsky.labeler.getServices({ dids: subs.map((l) => l.did), detailed: true });
    return (r.data.views as any[]).map((v) => this.labelerView(v, true, subs.find((s) => s.did === v.creator.did)?.labels));
  }

  async findLabeler(handleOrDid: string): Promise<ULabeler> {
    const agent = await this.ready();
    let did = handleOrDid.trim().replace(/^@/, '');
    if (!did.startsWith('did:')) did = (await agent.resolveHandle({ handle: did })).data.did;
    const r = await agent.app.bsky.labeler.getServices({ dids: [did], detailed: true });
    const v = r.data.views[0];
    if (!v) throw new Error('Dieses Konto ist kein Labeler (Moderationsdienst).');
    const prefs = await agent.getPreferences();
    const sub = prefs.moderationPrefs.labelers.find((l) => l.did === did);
    return this.labelerView(v, !!sub, sub?.labels);
  }

  async subscribeLabeler(did: string, subscribe: boolean) {
    const agent = await this.ready();
    if (subscribe) await agent.addLabeler(did);
    else await agent.removeLabeler(did);
    this.modLoading = null;
  }

  async setLabelPreference(labelerDid: string, label: string, setting: 'ignore' | 'warn' | 'hide') {
    const agent = await this.ready();
    await agent.setContentLabelPref(label, setting, labelerDid);
    this.modLoading = null;
  }

  private feedGenDids = new Map<string, { did: string; accepts: boolean }>();

  /** „Mehr/Weniger davon“ an den Feed-Generator senden (app.bsky.feed.sendInteractions) */
  async sendFeedFeedback(post: UPost, more: boolean) {
    const fb = post.feedFeedback;
    if (!fb) throw new NotSupportedError('Rückmeldung an diesen Feed');
    const agent = await this.ready();
    let gen = this.feedGenDids.get(fb.feed);
    if (!gen) {
      const r = await agent.app.bsky.feed.getFeedGenerator({ feed: fb.feed });
      gen = { did: r.data.view.did, accepts: !!r.data.view.acceptsInteractions };
      this.feedGenDids.set(fb.feed, gen);
    }
    if (!gen.accepts) throw new Error('Dieser Feed nimmt keine Rückmeldungen entgegen.');
    await agent.app.bsky.feed.sendInteractions(
      {
        interactions: [
          { item: post.id, event: more ? 'app.bsky.feed.defs#requestMore' : 'app.bsky.feed.defs#requestLess', feedContext: fb.context, reqId: fb.reqId },
        ],
      },
      { encoding: 'application/json', headers: { 'atproto-proxy': `${gen.did}#bsky_fg` } },
    );
  }

  // ---------------- Feeds ----------------

  async listFeeds(): Promise<FeedDescriptor[]> {
    const agent = await this.ready();
    const prefs = await agent.getPreferences();
    const saved = prefs.savedFeeds ?? [];
    const feedUris = saved.filter((s) => s.type === 'feed').map((s) => s.value);
    const listUris = saved.filter((s) => s.type === 'list').map((s) => s.value);
    const gens = new Map<string, any>();
    for (let i = 0; i < feedUris.length; i += 25) {
      const r = await agent.app.bsky.feed.getFeedGenerators({ feeds: feedUris.slice(i, i + 25) }).catch(() => null);
      r?.data.feeds.forEach((g) => gens.set(g.uri, g));
    }
    const lists = new Map<string, any>();
    await Promise.all(
      listUris.map(async (uri) => {
        const r = await agent.app.bsky.graph.getList({ list: uri, limit: 1 }).catch(() => null);
        if (r) lists.set(uri, r.data.list);
      }),
    );
    const out: FeedDescriptor[] = [];
    let hasTimeline = false;
    for (const s of saved) {
      if (s.type === 'timeline') {
        hasTimeline = true;
        out.push({ id: 'home', name: 'Folge ich', kind: 'home', pinned: s.pinned });
      } else if (s.type === 'feed' && gens.has(s.value)) {
        const g = gens.get(s.value);
        out.push({ id: s.value, uri: s.value, name: g.displayName, kind: 'generator', description: g.description, avatar: g.avatar, pinned: s.pinned });
      } else if (s.type === 'list' && lists.has(s.value)) {
        const l = lists.get(s.value);
        out.push({ id: `list:${s.value}`, uri: s.value, name: l.name, kind: 'list', description: l.description, avatar: l.avatar, pinned: s.pinned });
      }
    }
    if (!hasTimeline) out.unshift({ id: 'home', name: 'Folge ich', kind: 'home', pinned: true });
    out.push({ id: 'bookmarks', name: 'Gespeichert', kind: 'bookmarks' });
    out.push({ id: 'likes', name: 'Meine Likes', kind: 'likes' });
    return out;
  }

  async getFeed(feedId: string, cursor?: string): Promise<Page<UPost>> {
    const agent = await this.ready();
    await this.ensureModeration();
    if (feedId === 'home') {
      const r = await agent.getTimeline({ cursor, limit: 30 });
      return this.feedPage(r.data);
    }
    if (feedId === 'bookmarks') {
      const r = await agent.app.bsky.bookmark.getBookmarks({ cursor, limit: 30 });
      return {
        items: r.data.bookmarks
          .filter((b: any) => b.item?.$type === 'app.bsky.feed.defs#postView')
          .map((b: any) => this.post(b.item, { sortAt: b.createdAt })),
        cursor: r.data.cursor,
      };
    }
    if (feedId === 'likes') return this.getAuthorFeed(this.did, 'likes', cursor);
    if (feedId.startsWith('list:')) return this.getListFeed(feedId.slice(5), cursor);
    if (feedId.startsWith('at://')) {
      const r = await agent.app.bsky.feed.getFeed({ feed: feedId, cursor, limit: 30 });
      return this.feedPage(r.data, feedId);
    }
    throw new Error(`Unbekannter Feed: ${feedId}`);
  }

  async getAuthorFeed(actor: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<UPost>> {
    const agent = await this.ready();
    if (filter === 'likes') {
      const r = await agent.getActorLikes({ actor, cursor, limit: 30 });
      return this.feedPage(r.data);
    }
    const map: Record<string, string> = {
      posts: 'posts_and_author_threads',
      replies: 'posts_with_replies',
      media: 'posts_with_media',
      pinned: 'posts_and_author_threads',
    };
    const r = await agent.getAuthorFeed({ actor, cursor, limit: 30, filter: map[filter] as any, includePins: filter === 'posts' && !cursor });
    return this.feedPage(r.data);
  }

  async getHashtagFeed(tag: string, cursor?: string): Promise<Page<UPost>> {
    const agent = await this.ready();
    await this.ensureModeration();
    const r = await agent.app.bsky.feed.searchPosts({ q: `#${tag.replace(/^#/, '')}`, sort: 'latest', cursor, limit: 30 });
    return { items: r.data.posts.map((p) => this.post(p)), cursor: r.data.cursor };
  }

  async getThread(postId: string): Promise<UThread> {
    const agent = await this.ready();
    await this.ensureModeration();
    const r = await agent.getPostThread({ uri: await this.toUri(postId), depth: 10, parentHeight: 80 });
    const t: any = r.data.thread;
    if (t.$type !== 'app.bsky.feed.defs#threadViewPost') {
      throw new Error(t.$type?.endsWith('notFoundPost') ? 'Beitrag nicht gefunden.' : 'Beitrag ist blockiert.');
    }
    // Vom Thread-Verfasser ausgeblendete Antworten (Threadgate des Anfangsbeitrags)
    const hidden = new Set<string>();
    const collectHidden = (v: any) => (v?.threadgate?.record?.hiddenReplies ?? []).forEach((u: string) => hidden.add(u));
    collectHidden(t.post);
    for (let q = t.parent; q && q.$type === 'app.bsky.feed.defs#threadViewPost'; q = q.parent) collectHidden(q.post);
    const mark = (post: UPost) => (hidden.has(post.id) ? { ...post, hiddenByAuthor: true } : post);
    const ancestors: UPost[] = [];
    let p = t.parent;
    while (p && p.$type === 'app.bsky.feed.defs#threadViewPost') {
      ancestors.unshift(this.post(p.post));
      p = p.parent;
    }
    const build = (node: any): UThreadNode | null =>
      node?.$type === 'app.bsky.feed.defs#threadViewPost'
        ? { post: mark(this.post(node.post)), replies: (node.replies ?? []).map(build).filter(Boolean) as UThreadNode[] }
        : null;
    const focusAuthor = t.post.author.did;
    const replies = ((t.replies ?? []).map(build).filter(Boolean) as UThreadNode[]).sort((a, b) => {
      // Antworten des Verfassers zuerst (wie in der Bluesky-App)
      // Ausgeblendete Antworten ans Ende
      if (!!a.post.hiddenByAuthor !== !!b.post.hiddenByAuthor) return a.post.hiddenByAuthor ? 1 : -1;
      const aa = a.post.author.id === focusAuthor ? 1 : 0;
      const bb = b.post.author.id === focusAuthor ? 1 : 0;
      if (aa !== bb) return bb - aa;
      return b.post.counts.likes - a.post.counts.likes;
    });
    return { focus: this.post(t.post), ancestors, replies };
  }

  /** Akzeptiert AT-URIs und bsky.app-Links */
  protected async toUri(id: string): Promise<string> {
    if (id.startsWith('at://')) return id;
    const m = id.match(/profile\/([^/]+)\/post\/([^/?#]+)/);
    if (m) {
      let did = m[1];
      if (!did.startsWith('did:')) did = (await this.agent.resolveHandle({ handle: did })).data.did;
      return `at://${did}/app.bsky.feed.post/${m[2]}`;
    }
    return id;
  }

  async getPost(postId: string): Promise<UPost> {
    const agent = await this.ready();
    const r = await agent.getPosts({ uris: [await this.toUri(postId)] });
    if (!r.data.posts[0]) throw new Error('Beitrag nicht gefunden.');
    return this.post(r.data.posts[0]);
  }

  async getLikedBy(postId: string, cursor?: string): Promise<Page<UProfile>> {
    const agent = await this.ready();
    const r = await agent.getLikes({ uri: postId, cursor, limit: 50 });
    return { items: r.data.likes.map((l) => this.profile(l.actor)), cursor: r.data.cursor };
  }

  async getRepostedBy(postId: string, cursor?: string): Promise<Page<UProfile>> {
    const agent = await this.ready();
    const r = await agent.getRepostedBy({ uri: postId, cursor, limit: 50 });
    return { items: r.data.repostedBy.map((p) => this.profile(p)), cursor: r.data.cursor };
  }

  async getQuotes(postId: string, cursor?: string): Promise<Page<UPost>> {
    const agent = await this.ready();
    const r = await agent.app.bsky.feed.getQuotes({ uri: postId, cursor, limit: 30 });
    return { items: r.data.posts.map((p) => this.post(p)), cursor: r.data.cursor };
  }

  // ---------------- Interaktionen ----------------

  async like(post: UPost) {
    const agent = await this.ready();
    return (await agent.like(post.id, post.cid!)).uri;
  }
  async unlike(post: UPost) {
    const agent = await this.ready();
    let ref = post.viewer.likeRef;
    if (!ref) ref = (await this.getPost(post.id)).viewer.likeRef;
    if (ref) await agent.deleteLike(ref);
  }
  async repost(post: UPost) {
    const agent = await this.ready();
    return (await agent.repost(post.id, post.cid!)).uri;
  }
  async unrepost(post: UPost) {
    const agent = await this.ready();
    let ref = post.viewer.repostRef;
    if (!ref) ref = (await this.getPost(post.id)).viewer.repostRef;
    if (ref) await agent.deleteRepost(ref);
  }
  async bookmark(post: UPost) {
    const agent = await this.ready();
    await agent.app.bsky.bookmark.createBookmark({ uri: post.id, cid: post.cid! });
  }
  async unbookmark(post: UPost) {
    const agent = await this.ready();
    await agent.app.bsky.bookmark.deleteBookmark({ uri: post.id });
  }
  async deletePost(post: UPost) {
    const agent = await this.ready();
    await agent.deletePost(post.id);
  }
  async pinPost(post: UPost, pin: boolean) {
    const agent = await this.ready();
    await agent.upsertProfile((existing) => ({
      ...(existing ?? {}),
      pinnedPost: pin ? { uri: post.id, cid: post.cid! } : undefined,
    }));
  }
  async muteThread(post: UPost, mute: boolean) {
    const agent = await this.ready();
    const root = post.replyRoot?.id ?? post.id;
    if (mute) await agent.app.bsky.graph.muteThread({ root });
    else await agent.app.bsky.graph.unmuteThread({ root });
  }

  async report(target: { post?: UPost; profile?: UProfile }, reason: ReportReason, comment: string) {
    const agent = await this.ready();
    const subject = target.post
      ? { $type: 'com.atproto.repo.strongRef', uri: target.post.id, cid: target.post.cid! }
      : { $type: 'com.atproto.admin.defs#repoRef', did: target.profile!.id };
    await agent.createModerationReport({ reasonType: REPORT_REASONS[reason], subject: subject as any, reason: comment || undefined });
  }

  // ---------------- Verfassen ----------------

  async publish(draft: ComposeDraft): Promise<UPost | undefined> {
    const agent = await this.ready();
    const parts = splitIntoThread(draft.text, this.features.maxChars);
    let parent: { uri: string; cid: string } | undefined = draft.replyTo
      ? { uri: draft.replyTo.id, cid: draft.replyTo.cid! }
      : undefined;
    let root: { uri: string; cid: string } | undefined = draft.replyTo
      ? draft.replyTo.replyRoot?.cid
        ? { uri: draft.replyTo.replyRoot.id, cid: draft.replyTo.replyRoot.cid }
        : parent
      : undefined;
    // Wenn der Antwort-Kontext von einem anderen Konto stammt, die Referenzen neu auflösen
    if (draft.replyTo && draft.replyTo.protocol === 'atproto' && draft.replyTo.sourceId !== this.account.id) {
      const fresh = await this.getPost(draft.replyTo.id);
      parent = { uri: fresh.id, cid: fresh.cid! };
      root = fresh.replyRoot?.cid ? { uri: fresh.replyRoot.id, cid: fresh.replyRoot.cid } : parent;
    }
    let first: { uri: string; cid: string } | undefined;
    for (let i = 0; i < parts.length; i++) {
      const rt = new RichText({ text: parts[i] });
      await rt.detectFacets(agent);
      let embed: any;
      if (i === 0) embed = await this.buildEmbed(draft);
      const record: any = {
        $type: 'app.bsky.feed.post',
        text: rt.text,
        facets: rt.facets,
        createdAt: new Date().toISOString(),
        langs: draft.language ? [draft.language] : undefined,
      };
      if (embed) record.embed = embed;
      if (parent && root) record.reply = { root, parent };
      if (draft.selfLabels?.length) {
        record.labels = { $type: 'com.atproto.label.defs#selfLabels', values: draft.selfLabels.map((val) => ({ val })) };
      }
      const res = await agent.post(record);
      if (!first) first = res;
      if (!root) root = res;
      parent = res;
      if (i === 0 && !draft.replyTo) {
        await this.applyGates(res.uri, draft).catch((e) => console.warn('Threadgate fehlgeschlagen', e));
      }
    }
    if (!first) return undefined;
    return this.getPost(first.uri).catch(() => undefined);
  }

  private async applyGates(uri: string, draft: ComposeDraft) {
    const agent = await this.ready();
    const rkey = uri.split('/').pop()!;
    const gate = draft.threadgate;
    if (gate && !(gate.length === 1 && gate[0] === 'everybody')) {
      const allow: any[] = [];
      for (const g of gate) {
        if (g === 'mention') allow.push({ $type: 'app.bsky.feed.threadgate#mentionRule' });
        if (g === 'following') allow.push({ $type: 'app.bsky.feed.threadgate#followingRule' });
        if (g === 'followers') allow.push({ $type: 'app.bsky.feed.threadgate#followerRule' });
        if (g.startsWith('list:')) allow.push({ $type: 'app.bsky.feed.threadgate#listRule', list: g.slice(5) });
      }
      await agent.com.atproto.repo.createRecord({
        repo: this.did,
        collection: 'app.bsky.feed.threadgate',
        rkey,
        record: { $type: 'app.bsky.feed.threadgate', post: uri, allow, createdAt: new Date().toISOString() },
      });
    }
    if (draft.disableQuotes) {
      await agent.com.atproto.repo.createRecord({
        repo: this.did,
        collection: 'app.bsky.feed.postgate',
        rkey,
        record: {
          $type: 'app.bsky.feed.postgate',
          post: uri,
          embeddingRules: [{ $type: 'app.bsky.feed.postgate#disableRule' }],
          createdAt: new Date().toISOString(),
        },
      });
    }
  }

  private async buildEmbed(draft: ComposeDraft): Promise<any | undefined> {
    const agent = await this.ready();
    let media: any;
    const images = draft.media.filter((m) => m.type === 'image' || m.type === 'gif');
    const video = draft.media.find((m) => m.type === 'video');
    if (video) {
      const blob = await this.uploadVideo(video.file);
      media = {
        $type: 'app.bsky.embed.video',
        video: blob,
        alt: video.alt || undefined,
        aspectRatio: video.width && video.height ? { width: video.width, height: video.height } : undefined,
      };
    } else if (images.length) {
      const uploaded = [];
      for (const img of images.slice(0, 4)) {
        const data = await compressImage(img.file, 1_000_000);
        const r = await agent.uploadBlob(data, { encoding: data.type });
        uploaded.push({
          image: r.data.blob,
          alt: img.alt || '',
          aspectRatio: img.width && img.height ? { width: img.width, height: img.height } : undefined,
        });
      }
      media = { $type: 'app.bsky.embed.images', images: uploaded };
    } else if (draft.linkCard && !draft.quote) {
      let thumb: any;
      if (draft.linkCard.image) {
        try {
          const res = await fetchCrossOrigin(draft.linkCard.image);
          const blob = await res.blob();
          if (blob.type.startsWith('image/')) {
            const data = await compressImage(new File([blob], 'thumb', { type: blob.type }), 950_000);
            thumb = (await agent.uploadBlob(data, { encoding: data.type })).data.blob;
          }
        } catch {
          /* Vorschaubild ist optional */
        }
      }
      media = {
        $type: 'app.bsky.embed.external',
        external: {
          uri: draft.linkCard.url,
          title: draft.linkCard.title ?? '',
          description: draft.linkCard.description ?? '',
          thumb,
        },
      };
    }
    let quoteRef: { uri: string; cid: string } | undefined;
    if (draft.quote) {
      if (draft.quote.protocol === 'atproto') {
        const q = draft.quote.sourceId === this.account.id ? draft.quote : await this.getPost(draft.quote.id);
        quoteRef = { uri: q.id, cid: q.cid! };
      }
    }
    if (quoteRef && media && media.$type !== 'app.bsky.embed.external') {
      return { $type: 'app.bsky.embed.recordWithMedia', record: { $type: 'app.bsky.embed.record', record: quoteRef }, media };
    }
    if (quoteRef) return { $type: 'app.bsky.embed.record', record: quoteRef };
    return media;
  }

  /** Lädt ein Video über den Bluesky-Videodienst hoch (mit Fallback auf uploadBlob). */
  protected async uploadVideo(file: File): Promise<any> {
    const agent = await this.ready();
    try {
      const pdsHost = new URL(this.account.atproto!.service).host;
      const { data } = await agent.com.atproto.server.getServiceAuth({
        aud: `did:web:${pdsHost}`,
        lxm: 'com.atproto.repo.uploadBlob',
        exp: Math.floor(Date.now() / 1000) + 60 * 30,
      });
      const url = new URL(`${VIDEO_SERVICE}/xrpc/app.bsky.video.uploadVideo`);
      url.searchParams.set('did', this.did);
      url.searchParams.set('name', `${Date.now()}.${file.name.split('.').pop() || 'mp4'}`);
      const up = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.token}`, 'Content-Type': file.type || 'video/mp4' },
        body: file,
      });
      const body = await up.json();
      let job = body.jobStatus ?? body;
      if (!up.ok && body.error !== 'already_exists') throw new Error(body.message ?? 'Video-Upload fehlgeschlagen');
      for (let i = 0; i < 180 && !job.blob; i++) {
        if (job.state === 'JOB_STATE_FAILED') throw new Error(job.error ?? 'Videoverarbeitung fehlgeschlagen');
        await new Promise((r) => setTimeout(r, 1500));
        const s = await fetch(`${VIDEO_SERVICE}/xrpc/app.bsky.video.getJobStatus?jobId=${encodeURIComponent(job.jobId)}`);
        job = (await s.json()).jobStatus;
      }
      if (!job.blob) throw new Error('Zeitüberschreitung bei der Videoverarbeitung');
      return job.blob;
    } catch (e) {
      console.warn('Videodienst nicht verfügbar, lade direkt hoch', e);
      const r = await agent.uploadBlob(file, { encoding: file.type || 'video/mp4' });
      return r.data.blob;
    }
  }

  // ---------------- Profile ----------------

  async getProfile(actor: string): Promise<UProfile> {
    const agent = await this.ready();
    const r = await agent.getProfile({ actor });
    return this.profile(r.data);
  }
  async getFollowers(actor: string, cursor?: string): Promise<Page<UProfile>> {
    const agent = await this.ready();
    const r = await agent.getFollowers({ actor, cursor, limit: 50 });
    return { items: r.data.followers.map((p) => this.profile(p)), cursor: r.data.cursor };
  }
  async getFollowing(actor: string, cursor?: string): Promise<Page<UProfile>> {
    const agent = await this.ready();
    const r = await agent.getFollows({ actor, cursor, limit: 50 });
    return { items: r.data.follows.map((p) => this.profile(p)), cursor: r.data.cursor };
  }
  async follow(profile: UProfile) {
    const agent = await this.ready();
    await agent.follow(profile.id);
  }
  async unfollow(profile: UProfile) {
    const agent = await this.ready();
    let ref = profile.relationship?.followRef;
    if (!ref) ref = (await this.getProfile(profile.id)).relationship?.followRef;
    if (ref) await agent.deleteFollow(ref);
  }
  async mute(profile: UProfile, mute: boolean) {
    const agent = await this.ready();
    if (mute) await agent.mute(profile.id);
    else await agent.unmute(profile.id);
  }
  async block(profile: UProfile, block: boolean) {
    const agent = await this.ready();
    if (block) {
      await agent.app.bsky.graph.block.create({ repo: this.did }, { subject: profile.id, createdAt: new Date().toISOString() });
    } else {
      let ref = profile.relationship?.blockRef;
      if (!ref) ref = (await this.getProfile(profile.id)).relationship?.blockRef;
      if (ref) {
        const rkey = ref.split('/').pop()!;
        await agent.app.bsky.graph.block.delete({ repo: this.did, rkey });
      }
    }
  }
  async updateProfile(input: { displayName?: string; description?: string; avatar?: File; banner?: File }) {
    const agent = await this.ready();
    const avatar = input.avatar ? (await agent.uploadBlob(await compressImage(input.avatar, 950_000))).data.blob : undefined;
    const banner = input.banner ? (await agent.uploadBlob(await compressImage(input.banner, 950_000))).data.blob : undefined;
    await agent.upsertProfile((existing) => ({
      ...(existing ?? {}),
      displayName: input.displayName ?? existing?.displayName,
      description: input.description ?? existing?.description,
      avatar: avatar ?? existing?.avatar,
      banner: banner ?? existing?.banner,
    }));
    const me = await this.getProfile(this.did);
    useAccounts.getState().update(this.account.id, { displayName: me.displayName, avatar: me.avatar });
  }
  async getMutes(cursor?: string): Promise<Page<UProfile>> {
    const agent = await this.ready();
    const r = await agent.app.bsky.graph.getMutes({ cursor, limit: 50 });
    return { items: r.data.mutes.map((p) => this.profile(p)), cursor: r.data.cursor };
  }
  async getBlocks(cursor?: string): Promise<Page<UProfile>> {
    const agent = await this.ready();
    const r = await agent.app.bsky.graph.getBlocks({ cursor, limit: 50 });
    return { items: r.data.blocks.map((p) => this.profile(p)), cursor: r.data.cursor };
  }

  // ---------------- Benachrichtigungen ----------------

  async getNotifications(cursor?: string, filter: 'all' | 'mentions' = 'all'): Promise<Page<UNotification>> {
    const agent = await this.ready();
    const reasons = filter === 'mentions' ? ['mention', 'reply', 'quote'] : undefined;
    const r = await agent.app.bsky.notification.listNotifications({ cursor, limit: 50, reasons });
    const notifs = r.data.notifications;
    // Beiträge nachladen: eigene Beiträge (Likes/Reposts) und die Antwort-/Erwähnungs-Beiträge
    const uris = new Set<string>();
    for (const n of notifs) {
      if (n.reasonSubject?.includes('app.bsky.feed.post')) uris.add(n.reasonSubject);
      if (['reply', 'mention', 'quote', 'subscribed-post'].includes(n.reason)) uris.add(n.uri);
    }
    const posts = new Map<string, UPost>();
    const list = [...uris];
    await Promise.all(
      chunks(list, 25).map(async (c) => {
        const pr = await agent.getPosts({ uris: c }).catch(() => null);
        pr?.data.posts.forEach((p) => posts.set(p.uri, this.post(p)));
      }),
    );
    const mapType = (reason: string): UNotificationType => {
      switch (reason) {
        case 'like':
        case 'like-via-repost':
          return 'like';
        case 'repost':
        case 'repost-via-repost':
          return 'repost';
        case 'follow':
          return 'follow';
        case 'mention':
          return 'mention';
        case 'reply':
          return 'reply';
        case 'quote':
          return 'quote';
        case 'starterpack-joined':
          return 'starterpack';
        case 'verified':
        case 'unverified':
          return 'verified';
        case 'subscribed-post':
          return 'status';
        default:
          return 'other';
      }
    };
    // Gruppieren: gleiche Art + gleicher Beitrag (wie in der Bluesky-App)
    const out: UNotification[] = [];
    const groups = new Map<string, UNotification>();
    for (const n of notifs) {
      const type = mapType(n.reason);
      const groupable = type === 'like' || type === 'repost' || type === 'follow';
      const gk = `${type}|${n.reasonSubject ?? ''}|${n.isRead}`;
      if (groupable && groups.has(gk)) {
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
        post: ['reply', 'mention', 'quote', 'status'].includes(type) ? posts.get(n.uri) : undefined,
        subject: n.reasonSubject ? posts.get(n.reasonSubject) : undefined,
        starterPackUri: type === 'starterpack' ? n.reasonSubject : undefined,
      };
      if (groupable) groups.set(gk, item);
      out.push(item);
    }
    return { items: out, cursor: r.data.cursor };
  }
  async getUnreadCount() {
    const agent = await this.ready();
    const r = await agent.app.bsky.notification.getUnreadCount();
    return r.data.count;
  }
  async markNotificationsRead() {
    const agent = await this.ready();
    await agent.updateSeenNotifications(new Date().toISOString() as any);
  }

  // ---------------- Suche & Entdecken ----------------

  async search(query: string, kind: SearchKind, cursor?: string): Promise<SearchResults> {
    const agent = await this.ready();
    const empty: SearchResults = { posts: [], profiles: [], tags: [] };
    if (kind === 'people') {
      const r = await agent.searchActors({ q: query, cursor, limit: 30 });
      return { ...empty, profiles: r.data.actors.map((a) => this.profile(a)), cursor: r.data.cursor };
    }
    if (kind === 'feeds') {
      const r = await agent.app.bsky.unspecced.getPopularFeedGenerators({ query, cursor, limit: 30 });
      return { ...empty, feeds: r.data.feeds.map((g) => this.generator(g)), cursor: r.data.cursor };
    }
    if (kind === 'tags') {
      const r = await agent.app.bsky.feed.searchPosts({ q: query.startsWith('#') ? query : `#${query}`, sort: 'latest', cursor, limit: 30 });
      return { ...empty, posts: r.data.posts.map((p) => this.post(p)), cursor: r.data.cursor };
    }
    const r = await agent.app.bsky.feed.searchPosts({ q: query, sort: kind === 'latest' ? 'latest' : 'top', cursor, limit: 30 });
    let profiles: UProfile[] = [];
    if (!cursor && kind === 'top') {
      const a = await agent.searchActorsTypeahead({ q: query, limit: 5 }).catch(() => null);
      profiles = a?.data.actors.map((x) => this.profile(x)) ?? [];
    }
    return { ...empty, posts: r.data.posts.map((p) => this.post(p)), profiles, cursor: r.data.cursor };
  }

  generator(g: any): UFeedGenerator {
    return {
      uri: g.uri,
      name: g.displayName,
      description: g.description,
      avatar: g.avatar,
      creator: g.creator?.handle,
      likeCount: g.likeCount,
    };
  }

  async getTrends(): Promise<UTrend[]> {
    const agent = await this.ready();
    try {
      const r = await agent.app.bsky.unspecced.getTrends({ limit: 15 });
      return r.data.trends.map((t: any) => ({
        kind: 'topic' as const,
        name: t.displayName ?? t.topic,
        url: t.link,
        uses: t.postCount,
        feedUri: feedUriFromLink(t.link),
        description: t.category,
      }));
    } catch {
      const r = await agent.app.bsky.unspecced.getTrendingTopics({ limit: 15 });
      return r.data.topics.map((t: any) => ({ kind: 'topic' as const, name: t.displayName ?? t.topic, url: t.link, feedUri: feedUriFromLink(t.link) }));
    }
  }

  async getSuggestedProfiles(): Promise<UProfile[]> {
    const agent = await this.ready();
    const r = await agent.getSuggestions({ limit: 20 });
    return r.data.actors.map((a) => this.profile(a));
  }

  async searchFeedGenerators(query: string): Promise<UFeedGenerator[]> {
    return (await this.search(query, 'feeds')).feeds ?? [];
  }

  async getFeedGenerator(uri: string): Promise<UFeedGenerator> {
    const agent = await this.ready();
    const r = await agent.app.bsky.feed.getFeedGenerator({ feed: uri });
    const prefs = await agent.getPreferences();
    const saved = prefs.savedFeeds.find((s) => s.value === uri);
    return { ...this.generator(r.data.view), saved: !!saved, pinned: saved?.pinned };
  }

  async saveFeedGenerator(uri: string, save: boolean, pinned = true) {
    const agent = await this.ready();
    const prefs = await agent.getPreferences();
    const existing = prefs.savedFeeds.filter((s) => s.value === uri);
    if (save) {
      if (existing.length) await agent.updateSavedFeeds(existing.map((e) => ({ ...e, pinned })));
      else await agent.addSavedFeeds([{ type: uri.includes('app.bsky.graph.list') ? 'list' : 'feed', value: uri, pinned }]);
    } else if (existing.length) {
      await agent.removeSavedFeeds(existing.map((e) => e.id));
    }
  }

  // ---------------- Listen ----------------

  async getLists(actor?: string): Promise<UList[]> {
    const agent = await this.ready();
    const r = await agent.app.bsky.graph.getLists({ actor: actor ?? this.did, limit: 100 });
    return r.data.lists.map((l: any) => ({
      id: l.uri,
      name: l.name,
      description: l.description,
      avatar: l.avatar,
      memberCount: l.listItemCount,
      purpose: l.purpose?.endsWith('modlist') ? 'moderation' : l.purpose?.endsWith('referencelist') ? 'reference' : 'curate',
    }));
  }
  async getListFeed(listId: string, cursor?: string): Promise<Page<UPost>> {
    const agent = await this.ready();
    const r = await agent.app.bsky.feed.getListFeed({ list: listId, cursor, limit: 30 });
    return this.feedPage(r.data);
  }
  async getListMembers(listId: string, cursor?: string): Promise<Page<UProfile>> {
    const agent = await this.ready();
    const r = await agent.app.bsky.graph.getList({ list: listId, cursor, limit: 50 });
    return { items: r.data.items.map((i) => this.profile(i.subject)), cursor: r.data.cursor };
  }
  async createList(input: { name: string; description?: string; purpose?: 'curate' | 'moderation' }): Promise<UList> {
    const agent = await this.ready();
    const mod = input.purpose === 'moderation';
    const r = await agent.app.bsky.graph.list.create(
      { repo: this.did },
      { purpose: mod ? 'app.bsky.graph.defs#modlist' : 'app.bsky.graph.defs#curatelist', name: input.name, description: input.description, createdAt: new Date().toISOString() },
    );
    return { id: r.uri, name: input.name, description: input.description, memberCount: 0, purpose: mod ? 'moderation' : 'curate' };
  }

  // ---------------- Moderationslisten ----------------

  private listView(l: any): UList {
    return {
      id: l.uri,
      name: l.name,
      description: l.description,
      avatar: l.avatar,
      memberCount: l.listItemCount,
      purpose: l.purpose?.endsWith('modlist') ? 'moderation' : l.purpose?.endsWith('referencelist') ? 'reference' : 'curate',
    };
  }

  async getListInfo(listId: string) {
    const agent = await this.ready();
    const r = await agent.app.bsky.graph.getList({ list: await this.toListUri(listId), limit: 1 });
    const l: any = r.data.list;
    return {
      ...this.listView(l),
      creator: l.creator ? this.author(l.creator) : undefined,
      subscription: l.viewer?.blocked ? ('block' as const) : l.viewer?.muted ? ('mute' as const) : undefined,
      isOwn: l.creator?.did === this.did,
    };
  }

  async getModListSubscriptions() {
    const agent = await this.ready();
    const [mutes, blocks] = await Promise.all([agent.app.bsky.graph.getListMutes({ limit: 100 }), agent.app.bsky.graph.getListBlocks({ limit: 100 })]);
    return [
      ...blocks.data.lists.map((l: any) => ({ ...this.listView(l), subscription: 'block' as const, creator: l.creator ? this.author(l.creator) : undefined })),
      ...mutes.data.lists.map((l: any) => ({ ...this.listView(l), subscription: 'mute' as const, creator: l.creator ? this.author(l.creator) : undefined })),
    ];
  }

  async subscribeModList(listId: string, mode: 'mute' | 'block' | 'none') {
    const agent = await this.ready();
    const info = await this.getListInfo(listId);
    const uri = info.id;
    if (info.subscription === 'block' && mode !== 'block') await agent.unblockModList(uri);
    if (info.subscription === 'mute' && mode !== 'mute') await agent.unmuteModList(uri);
    if (mode === 'block' && info.subscription !== 'block') await agent.blockModList(uri);
    if (mode === 'mute' && info.subscription !== 'mute') await agent.muteModList(uri);
  }

  // ---------------- Starterpacks ----------------

  private starterPack(sp: any, members?: UProfile[]): UStarterPack {
    const rec = sp.record ?? {};
    const rkey = String(sp.uri).split('/').pop();
    return {
      uri: sp.uri,
      sourceId: this.account.id,
      name: rec.name ?? 'Starterpack',
      description: rec.description,
      creator: this.author(sp.creator),
      listUri: sp.list?.uri ?? rec.list,
      memberCount: sp.list?.listItemCount ?? sp.listItemCount ?? members?.length ?? 0,
      joinedAllTime: sp.joinedAllTimeCount,
      feeds: (sp.feeds ?? []).map((g: any) => this.generator(g)),
      members: members ?? (sp.listItemsSample ?? []).map((i: any) => this.profile(i.subject)),
      createdAt: rec.createdAt,
      url: `${BSKY_WEB}/starter-pack/${sp.creator?.handle}/${rkey}`,
    };
  }

  async getStarterPacks(actor: string): Promise<UStarterPack[]> {
    const agent = await this.ready();
    const r = await agent.app.bsky.graph.getActorStarterPacks({ actor, limit: 50 });
    return r.data.starterPacks.map((sp: any) => this.starterPack(sp));
  }

  /** Alle Mitglieder einer Liste (bis 300) */
  private async allListMembers(listUri: string): Promise<{ profile: UProfile; itemUri: string }[]> {
    const agent = await this.ready();
    const out: { profile: UProfile; itemUri: string }[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 3; i++) {
      const r = await agent.app.bsky.graph.getList({ list: listUri, cursor, limit: 100 });
      out.push(...r.data.items.map((it: any) => ({ profile: this.profile(it.subject), itemUri: it.uri })));
      cursor = r.data.cursor;
      if (!cursor) break;
    }
    return out;
  }

  async getStarterPack(uri: string): Promise<UStarterPack> {
    const agent = await this.ready();
    const r = await agent.app.bsky.graph.getStarterPack({ starterPack: await this.toStarterPackUri(uri) });
    const sp: any = r.data.starterPack;
    const members = sp.list?.uri ? (await this.allListMembers(sp.list.uri)).map((m) => m.profile) : undefined;
    return this.starterPack(sp, members);
  }

  /** Akzeptiert AT-URIs und bsky.app-Links (/profile/<handle>/lists/<rkey>) */
  private async toListUri(id: string): Promise<string> {
    const m = id.trim().match(/\/profile\/([^/]+)\/lists\/([^/?#]+)/);
    if (!m) return id.trim();
    const agent = await this.ready();
    const did = m[1].startsWith('did:') ? m[1] : (await agent.resolveHandle({ handle: m[1] })).data.did;
    return `at://${did}/app.bsky.graph.list/${m[2]}`;
  }

  /** Akzeptiert AT-URIs und bsky.app-Links (/starter-pack/<handle>/<rkey>) */
  private async toStarterPackUri(id: string): Promise<string> {
    if (id.startsWith('at://')) return id;
    const m = id.match(/\/starter-pack(?:-short)?\/([^/]+)\/([^/?#]+)/);
    if (!m) return id;
    const agent = await this.ready();
    const did = m[1].startsWith('did:') ? m[1] : (await agent.resolveHandle({ handle: m[1] })).data.did;
    return `at://${did}/app.bsky.graph.starterpack/${m[2]}`;
  }

  async saveStarterPack(input: { uri?: string; name: string; description?: string; memberIds?: string[]; feedUris?: string[] }): Promise<string> {
    const agent = await this.ready();
    const now = new Date().toISOString();
    const feeds = (input.feedUris ?? []).slice(0, 3).map((uri) => ({ uri }));
    let uri = input.uri;
    let listUri: string;
    if (!uri) {
      // Starterpack = Referenzliste mit den Mitgliedern + Starterpack-Eintrag
      const list = await agent.app.bsky.graph.list.create({ repo: this.did }, { purpose: 'app.bsky.graph.defs#referencelist', name: input.name, createdAt: now });
      listUri = list.uri;
      const sp = await agent.com.atproto.repo.createRecord({
        repo: this.did,
        collection: 'app.bsky.graph.starterpack',
        record: { $type: 'app.bsky.graph.starterpack', name: input.name, description: input.description || undefined, list: listUri, feeds, createdAt: now },
      });
      uri = sp.data.uri;
    } else {
      const rkey = uri.split('/').pop()!;
      const cur = await agent.com.atproto.repo.getRecord({ repo: this.did, collection: 'app.bsky.graph.starterpack', rkey });
      const rec: any = cur.data.value;
      listUri = rec.list;
      await agent.com.atproto.repo.putRecord({
        repo: this.did,
        collection: 'app.bsky.graph.starterpack',
        rkey,
        record: { ...rec, name: input.name, description: input.description || undefined, feeds: input.feedUris ? feeds : rec.feeds, updatedAt: now },
        swapRecord: cur.data.cid,
      });
    }
    if (input.memberIds) {
      const current = await this.allListMembers(listUri);
      const want = new Set(input.memberIds);
      const have = new Set(current.map((m) => m.profile.id));
      const writes: any[] = [
        ...input.memberIds.filter((d) => !have.has(d)).map((d) => ({ $type: 'com.atproto.repo.applyWrites#create', collection: 'app.bsky.graph.listitem', value: { $type: 'app.bsky.graph.listitem', subject: d, list: listUri, createdAt: now } })),
        ...current.filter((m) => !want.has(m.profile.id)).map((m) => ({ $type: 'com.atproto.repo.applyWrites#delete', collection: 'app.bsky.graph.listitem', rkey: m.itemUri.split('/').pop() })),
      ];
      for (const part of chunks(writes, 100)) await agent.com.atproto.repo.applyWrites({ repo: this.did, writes: part });
    }
    return uri;
  }

  async deleteStarterPack(uri: string) {
    const agent = await this.ready();
    const rkey = uri.split('/').pop()!;
    const cur = await agent.com.atproto.repo.getRecord({ repo: this.did, collection: 'app.bsky.graph.starterpack', rkey });
    await agent.com.atproto.repo.deleteRecord({ repo: this.did, collection: 'app.bsky.graph.starterpack', rkey });
    const listUri: string | undefined = (cur.data.value as any)?.list;
    if (listUri?.startsWith(`at://${this.did}/`)) await agent.app.bsky.graph.list.delete({ repo: this.did, rkey: listUri.split('/').pop()! }).catch(() => undefined);
  }

  async followAll(profiles: UProfile[]): Promise<number> {
    const agent = await this.ready();
    const now = new Date().toISOString();
    const todo = profiles.filter((p) => p.id !== this.did && !p.relationship?.following && !p.relationship?.blocking);
    for (const part of chunks(todo, 100)) {
      await agent.com.atproto.repo.applyWrites({
        repo: this.did,
        writes: part.map((p) => ({ $type: 'com.atproto.repo.applyWrites#create', collection: 'app.bsky.graph.follow', value: { $type: 'app.bsky.graph.follow', subject: p.id, createdAt: now } })),
      });
    }
    return todo.length;
  }

  // ---------------- Antwort-/Zitier-Einstellungen nachträglich ----------------

  private async gateRecord(collection: 'app.bsky.feed.threadgate' | 'app.bsky.feed.postgate', postUri: string) {
    const agent = await this.ready();
    const rkey = postUri.split('/').pop()!;
    const r = await agent.com.atproto.repo.getRecord({ repo: this.did, collection, rkey }).catch(() => null);
    return { rkey, value: (r?.data.value as any) ?? null, cid: r?.data.cid };
  }

  async getInteractionSettings(post: UPost): Promise<UInteractionSettings> {
    const [tg, pg] = await Promise.all([this.gateRecord('app.bsky.feed.threadgate', post.id), this.gateRecord('app.bsky.feed.postgate', post.id)]);
    return {
      replies: tg.value ? rulesToAllow(tg.value.allow) : null,
      quotesDisabled: !!pg.value?.embeddingRules?.some((r: any) => r.$type?.endsWith('disableRule')),
    };
  }

  /** Threadgate schreiben oder – wenn nichts mehr einzuschränken ist – löschen */
  private async writeThreadgate(postUri: string, allow: any[] | undefined, hiddenReplies: string[]) {
    const agent = await this.ready();
    const { rkey, value } = await this.gateRecord('app.bsky.feed.threadgate', postUri);
    if (allow === undefined && !hiddenReplies.length) {
      if (value) await agent.com.atproto.repo.deleteRecord({ repo: this.did, collection: 'app.bsky.feed.threadgate', rkey });
      return;
    }
    await agent.com.atproto.repo.putRecord({
      repo: this.did,
      collection: 'app.bsky.feed.threadgate',
      rkey,
      record: { $type: 'app.bsky.feed.threadgate', post: postUri, allow, hiddenReplies: hiddenReplies.length ? hiddenReplies : undefined, createdAt: value?.createdAt ?? new Date().toISOString() },
    });
  }

  async setInteractionSettings(post: UPost, settings: UInteractionSettings) {
    if (!post.isOwn) throw new Error('Nur bei eigenen Beiträgen möglich.');
    const agent = await this.ready();
    const tg = await this.gateRecord('app.bsky.feed.threadgate', post.id);
    await this.writeThreadgate(post.id, settings.replies === null ? undefined : allowToRules(settings.replies), tg.value?.hiddenReplies ?? []);
    const pg = await this.gateRecord('app.bsky.feed.postgate', post.id);
    const detached: string[] = pg.value?.detachedEmbeddingUris ?? [];
    if (!settings.quotesDisabled && !detached.length) {
      if (pg.value) await agent.com.atproto.repo.deleteRecord({ repo: this.did, collection: 'app.bsky.feed.postgate', rkey: pg.rkey });
    } else {
      await agent.com.atproto.repo.putRecord({
        repo: this.did,
        collection: 'app.bsky.feed.postgate',
        rkey: pg.rkey,
        record: {
          $type: 'app.bsky.feed.postgate',
          post: post.id,
          embeddingRules: settings.quotesDisabled ? [{ $type: 'app.bsky.feed.postgate#disableRule' }] : [],
          detachedEmbeddingUris: detached.length ? detached : undefined,
          createdAt: pg.value?.createdAt ?? new Date().toISOString(),
        },
      });
    }
  }

  async hideReply(reply: UPost, hide: boolean) {
    const root = reply.replyRoot?.id;
    if (!root || !root.startsWith(`at://${this.did}/`)) throw new Error('Antworten lassen sich nur in eigenen Threads ausblenden.');
    const tg = await this.gateRecord('app.bsky.feed.threadgate', root);
    const hidden = new Set<string>(tg.value?.hiddenReplies ?? []);
    if (hide) hidden.add(reply.id);
    else hidden.delete(reply.id);
    await this.writeThreadgate(root, tg.value ? tg.value.allow : undefined, [...hidden]);
  }
  async deleteList(listId: string) {
    const agent = await this.ready();
    await agent.app.bsky.graph.list.delete({ repo: this.did, rkey: listId.split('/').pop()! });
  }
  async addToList(listId: string, profile: UProfile) {
    const agent = await this.ready();
    await agent.app.bsky.graph.listitem.create({ repo: this.did }, { subject: profile.id, list: listId, createdAt: new Date().toISOString() });
  }
  async removeFromList(listId: string, profile: UProfile) {
    const agent = await this.ready();
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const r = await agent.app.bsky.graph.getList({ list: listId, cursor, limit: 100 });
      const item = r.data.items.find((it) => it.subject.did === profile.id);
      if (item) {
        await agent.app.bsky.graph.listitem.delete({ repo: this.did, rkey: item.uri.split('/').pop()! });
        return;
      }
      cursor = r.data.cursor;
      if (!cursor) break;
    }
  }

  // ---------------- Direktnachrichten ----------------

  async listConversations(cursor?: string): Promise<Page<UConversation>> {
    await this.ready();
    const r = await this.chat().chat.bsky.convo.listConvos({ cursor, limit: 30 });
    return {
      items: r.data.convos.map((c: any) => ({
        id: c.id,
        sourceId: this.account.id,
        members: c.members.filter((m: any) => m.did !== this.did).map((m: any) => this.author(m)),
        lastMessage: c.lastMessage?.text !== undefined
          ? { text: c.lastMessage.text, createdAt: c.lastMessage.sentAt, fromSelf: c.lastMessage.sender?.did === this.did }
          : c.lastMessage
            ? { text: 'Nachricht gelöscht', createdAt: c.lastMessage.sentAt, fromSelf: false }
            : undefined,
        unread: c.unreadCount,
        muted: c.muted,
        status: c.status === 'request' ? 'request' : 'accepted',
      })),
      cursor: r.data.cursor,
    };
  }
  async getMessages(convoId: string, cursor?: string): Promise<Page<UMessage>> {
    await this.ready();
    const chat = this.chat();
    const [r, convo] = await Promise.all([
      chat.chat.bsky.convo.getMessages({ convoId, cursor, limit: 50 }),
      chat.chat.bsky.convo.getConvo({ convoId }),
    ]);
    const members = new Map(convo.data.convo.members.map((m: any) => [m.did, this.author(m)]));
    return {
      items: r.data.messages.map((m: any) => {
        const rt = new RichText({ text: m.text ?? '', facets: m.facets });
        const embedPost = m.embed?.record ? this.embedRecord(m.embed.record) : undefined;
        return {
          id: m.id,
          convoId,
          sender: members.get(m.sender?.did) ?? { id: m.sender?.did, handle: '', displayName: '' },
          fromSelf: m.sender?.did === this.did,
          text: m.text ?? '',
          segments: m.text !== undefined ? segmentsFrom(rt) : undefined,
          createdAt: m.sentAt,
          embed: embedPost && !('unavailable' in embedPost) ? embedPost : undefined,
          reactions: (m.reactions ?? []).map((x: any) => ({ value: x.value, fromSelf: x.sender?.did === this.did })),
          deleted: m.text === undefined,
        } satisfies UMessage;
      }),
      cursor: r.data.cursor,
    };
  }
  async sendMessage(convoId: string, text: string): Promise<UMessage | undefined> {
    const agent = await this.ready();
    const rt = new RichText({ text });
    await rt.detectFacets(agent);
    const r = await this.chat().chat.bsky.convo.sendMessage({ convoId, message: { text: rt.text, facets: rt.facets } });
    return {
      id: r.data.id,
      convoId,
      sender: { id: this.did, handle: this.account.handle, displayName: this.account.displayName, avatar: this.account.avatar },
      fromSelf: true,
      text: r.data.text,
      segments: segmentsFrom(rt),
      createdAt: r.data.sentAt,
    };
  }
  async startConversation(profile: UProfile): Promise<string> {
    await this.ready();
    const r = await this.chat().chat.bsky.convo.getConvoForMembers({ members: [profile.id] });
    return r.data.convo.id;
  }
  async markConversationRead(convoId: string) {
    await this.ready();
    await this.chat().chat.bsky.convo.updateRead({ convoId });
  }
  async getMessageUnreadCount() {
    const page = await this.listConversations();
    return page.items.reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
  }

  async typeahead(query: string): Promise<UProfile[]> {
    const agent = await this.ready();
    const r = await agent.searchActorsTypeahead({ q: query, limit: 8 });
    return r.data.actors.map((a) => this.profile(a));
  }

  async resolveUrl(url: string) {
    const m = url.match(/bsky\.app\/profile\/([^/]+)(?:\/post\/([^/?#]+))?/);
    if (!m) return undefined;
    if (m[2]) return { type: 'post' as const, id: await this.toUri(url) };
    return { type: 'profile' as const, id: m[1] };
  }
}

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

export function segmentsFrom(rt: RichText): RichSegment[] {
  const out: RichSegment[] = [];
  for (const seg of rt.segments()) {
    if (seg.isLink() && seg.link) out.push({ kind: 'link', text: seg.text, href: seg.link.uri });
    else if (seg.isMention() && seg.mention) out.push({ kind: 'mention', text: seg.text, actor: seg.mention.did });
    else if (seg.isTag() && seg.tag) out.push({ kind: 'tag', text: seg.text, tag: seg.tag.tag });
    else out.push({ kind: 'text', text: seg.text });
  }
  return out;
}

/** Bluesky-Verifizierung: blaues Häkchen bzw. vertrauenswürdige Prüfstelle */
export function verificationOf(p: any): 'verified' | 'verifier' | undefined {
  const v = p?.verification;
  if (!v) return undefined;
  if (v.trustedVerifierStatus === 'valid') return 'verifier';
  if (v.verifiedStatus === 'valid') return 'verified';
  return undefined;
}

const REPLY_RULE: Record<string, string> = {
  mention: 'app.bsky.feed.threadgate#mentionRule',
  following: 'app.bsky.feed.threadgate#followingRule',
  followers: 'app.bsky.feed.threadgate#followerRule',
};

export function allowToRules(replies: string[]): any[] {
  return replies.map((g) => (g.startsWith('list:') ? { $type: 'app.bsky.feed.threadgate#listRule', list: g.slice(5) } : { $type: REPLY_RULE[g] })).filter((r) => r.$type);
}

export function rulesToAllow(allow: any[] | undefined): string[] | null {
  if (!allow) return null;
  return allow
    .map((a) => {
      if (a.$type?.endsWith('mentionRule')) return 'mention';
      if (a.$type?.endsWith('followingRule')) return 'following';
      if (a.$type?.endsWith('followerRule')) return 'followers';
      if (a.$type?.endsWith('listRule')) return `list:${a.list}`;
      return '';
    })
    .filter(Boolean);
}

function describeThreadgate(record: any): string | undefined {
  if (!record) return undefined;
  const allow: any[] | undefined = record.allow;
  if (!allow) return undefined;
  if (allow.length === 0) return 'Antworten sind deaktiviert';
  const parts = allow.map((a) => {
    if (a.$type?.endsWith('mentionRule')) return 'Erwähnte';
    if (a.$type?.endsWith('followingRule')) return 'Gefolgte';
    if (a.$type?.endsWith('followerRule')) return 'Follower';
    if (a.$type?.endsWith('listRule')) return 'Listenmitglieder';
    return '?';
  });
  return `Antworten nur für: ${parts.join(', ')}`;
}

function feedUriFromLink(link?: string): string | undefined {
  const m = link?.match(/\/profile\/([^/]+)\/feed\/([^/?#]+)/);
  return m ? `at://${m[1]}/app.bsky.feed.generator/${m[2]}` : undefined;
}

function chunks<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** Verkleinert Bilder, bis sie unter das Bluesky-Blob-Limit passen. */
export async function compressImage(file: File, maxBytes: number): Promise<Blob> {
  if (file.size <= maxBytes || file.type === 'image/gif') return file;
  const bmp = await createImageBitmap(file);
  let scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  let quality = 0.9;
  for (let i = 0; i < 8; i++) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob: Blob = await new Promise((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', quality));
    if (blob.size <= maxBytes) return blob;
    quality -= 0.1;
    scale *= 0.85;
  }
  throw new Error('Bild ist zu groß.');
}

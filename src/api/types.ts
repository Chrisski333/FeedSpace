/**
 * Gemeinsames, netzwerkunabhängiges Datenmodell von FeedSpace.
 * Jeder Adapter (AT Protocol, Mastodon-API, RSS) übersetzt seine Daten in diese Typen.
 */

export type Protocol = 'atproto' | 'activitypub' | 'rss';

/** Server-Software einer ActivityPub-Instanz (per NodeInfo erkannt). */
export type FediSoftware =
  | 'mastodon'
  | 'pixelfed'
  | 'pleroma'
  | 'akkoma'
  | 'gotosocial'
  | 'friendica'
  | 'sharkey'
  | 'iceshrimp'
  | 'hometown'
  | 'glitch'
  // eigene Schnittstellen (nicht Mastodon-kompatibel)
  | 'misskey'
  | 'lemmy'
  | 'piefed'
  | 'peertube'
  | 'other';

/** AT-Protocol-Dienste */
export type AtprotoSoftware = 'bluesky' | 'spark' | 'skylight';

export interface AtprotoCredentials {
  service: string; // PDS-URL
  session: {
    did: string;
    handle: string;
    accessJwt: string;
    refreshJwt: string;
    email?: string;
    emailConfirmed?: boolean;
    active: boolean;
    status?: string;
  };
}

export interface ActivityPubCredentials {
  instance: string; // https://example.social
  accessToken: string;
  clientId?: string;
  clientSecret?: string;
  /** PeerTube: Token-Erneuerung */
  refreshToken?: string;
  expiresAt?: number;
}

export interface Account {
  id: string; // lokale ID
  protocol: 'atproto' | 'activitypub';
  software: AtprotoSoftware | FediSoftware;
  /** Kurzname des Servers für die Anzeige (z. B. bsky.social, mastodon.social) */
  server: string;
  userId: string; // DID oder Mastodon-Account-ID
  handle: string; // ohne führendes @, Fediverse inkl. @instanz
  displayName: string;
  avatar?: string;
  /** Akzentfarbe zur Kennzeichnung des Kontos im gemeinsamen Feed */
  color: string;
  addedAt: string;
  atproto?: AtprotoCredentials;
  activitypub?: ActivityPubCredentials;
  /** Instanz-Limits (Zeichen, Medien) */
  limits?: ComposeLimits;
}

export interface ComposeLimits {
  maxChars: number;
  maxMedia: number;
  maxPollOptions?: number;
  maxPollOptionChars?: number;
  charsPerUrl?: number;
  supportsQuotes?: boolean;
  supportsTranslation?: boolean;
  supportsEdit?: boolean;
  supportedMimeTypes?: string[];
  /** Mastodon: Schnittstellenversion (api_versions.mastodon) – 10 = Collections, 12 = Mastodon 5.0 */
  apiVersion?: number;
  /** Mastodon 4.6+: Grenzen für das Profil */
  profileLimits?: { maxDisplayName?: number; maxNote?: number; maxFields?: number; fieldName?: number; fieldValue?: number; maxImageDescription?: number };
  /** Mastodon 4.6+: Grenzen für Collections */
  collectionLimits?: { maxItems?: number; maxName?: number; maxDescription?: number };
  /** Mastodon 5.0: Konto anlegen über OAuth (prompt=create) möglich */
  oauthSignup?: boolean;
}

export interface RssFeed {
  id: string;
  url: string;
  title: string;
  siteUrl?: string;
  description?: string;
  icon?: string;
  color: string;
  addedAt: string;
  /** veraltet: frühere Ordner, werden beim Update in RSS-Konten umgewandelt */
  folder?: string;
  /** RSS-Konto, zu dem der Feed gehört */
  accountId?: string;
}

/** Selbst benanntes „Konto“, in dem RSS-Feeds gesammelt werden (z. B. Nachrichten, Sport) */
export interface RssAccount {
  id: string;
  name: string;
  color: string;
  addedAt: string;
  /** Reihenfolge: nach Datum der Einträge (Standard) oder nach Empfangszeit */
  sortBy?: 'date' | 'received';
  /** Deutlich überarbeitete Artikel wieder nach oben holen (Standard: ja) */
  reportRevisions?: boolean;
}

export interface UAuthor {
  id: string; // DID / Account-ID / Feed-ID
  handle: string;
  displayName: string;
  avatar?: string;
  url?: string;
  bot?: boolean;
  /** Emojis für Mastodon-Anzeigenamen */
  emojis?: UEmoji[];
  /** Bluesky: verifiziertes Konto bzw. vertrauenswürdige Prüfstelle (blaues Häkchen) */
  verified?: 'verified' | 'verifier';
}

export interface UEmoji {
  shortcode: string;
  url: string;
}

export type UMediaType = 'image' | 'video' | 'gifv' | 'audio' | 'unknown';

export interface UMedia {
  /** Server-ID (Mastodon: zum Beibehalten beim Bearbeiten) */
  id?: string;
  type: UMediaType;
  url: string;
  previewUrl?: string;
  alt?: string;
  width?: number;
  height?: number;
  /** HLS-Playlist (Bluesky-Videos) */
  hls?: boolean;
  blurhash?: string;
  durationSec?: number;
  mime?: string;
}

export interface ULinkCard {
  url: string;
  title?: string;
  description?: string;
  image?: string;
  providerName?: string;
  /** Eingebetteter Player (YouTube, Vimeo, PeerTube …) */
  embedUrl?: string;
  /** GIF/Bild-Link, das direkt angezeigt werden kann (z. B. Tenor) */
  directMedia?: UMedia;
}

export interface UPollOption {
  title: string;
  votes: number | null;
}

export interface UPoll {
  id: string;
  options: UPollOption[];
  multiple: boolean;
  expiresAt?: string;
  expired: boolean;
  votesCount: number;
  votersCount?: number;
  voted?: boolean;
  ownVotes?: number[];
}

/** Rich-Text-Segmente: einheitliche Darstellung von Facetten (Bluesky) und HTML (Mastodon/RSS) */
export type RichSegment =
  | { kind: 'text'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'mention'; text: string; actor: string }
  | { kind: 'tag'; text: string; tag: string };

export interface UContent {
  /** Für Bluesky: Segmente aus Facetten */
  segments?: RichSegment[];
  /** Für Mastodon/RSS: bereinigtes HTML */
  html?: string;
  /** Reiner Text (Suche, Übersetzung, Barrierefreiheit) */
  text: string;
  emojis?: UEmoji[];
  /** Mentions, um HTML-Links auf Profile aufzulösen (Mastodon) */
  mentions?: { url: string; id: string; acct: string }[];
  /** Hashtags (Mastodon) */
  tags?: { name: string; url: string }[];
}

export type Visibility = 'public' | 'unlisted' | 'private' | 'direct';

export interface UPost {
  /** eindeutiger Schlüssel innerhalb der App: `${sourceId}|${id}` */
  key: string;
  sourceId: string; // Konto-ID oder RSS-Feed-ID
  protocol: Protocol;
  id: string; // AT-URI, Status-ID oder Item-GUID
  cid?: string; // AT-Protocol CID
  /** Kanonische URI zum Deduplizieren über Konten hinweg */
  canonical: string;
  url?: string; // Web-Link
  author: UAuthor;
  createdAt: string;
  /** Sortierzeitpunkt (bei Reposts: Zeitpunkt des Reposts) */
  sortAt: string;
  editedAt?: string;
  /** RSS: Zeitpunkt der zuletzt erkannten deutlichen Überarbeitung */
  revisedAt?: string;
  title?: string; // RSS-Artikel
  content: UContent;
  contentWarning?: string;
  sensitive?: boolean;
  labels?: string[];
  media: UMedia[];
  card?: ULinkCard;
  quote?: UPost | { unavailable: true; reason: string };
  poll?: UPoll;
  repostedBy?: UAuthor;
  replyTo?: { id?: string; handle?: string; authorId?: string };
  /** Beitrag, auf den geantwortet wurde – sofern das Netzwerk ihn gleich mitliefert (Bluesky, Spark, Misskey) */
  parent?: UPost | { unavailable: true; reason: string };
  /** Anfang des Threads, falls er nicht zugleich der direkte Vorgänger ist (Bluesky, Spark) */
  root?: UPost | { unavailable: true; reason: string };
  replyRoot?: { id: string; cid?: string };
  isReply: boolean;
  pinned?: boolean;
  visibility?: Visibility;
  language?: string;
  counts: { replies: number; reposts: number; likes: number; quotes?: number; dislikes?: number; views?: number };
  /** Lemmy/PieFed: Community, in der der Beitrag erschienen ist */
  community?: { id: string; name: string; title: string; icon?: string };
  /** Aktionen, die für diesen Beitrag nicht möglich sind (z. B. PeerTube-Kommentare liken) */
  disabledActions?: ('like' | 'repost' | 'bookmark' | 'reply' | 'quote')[];
  viewer: {
    liked?: boolean;
    /** Lemmy/PeerTube: negative Bewertung */
    disliked?: boolean;
    likeRef?: string;
    reposted?: boolean;
    repostRef?: string;
    bookmarked?: boolean;
    muted?: boolean;
    pinned?: boolean;
    threadMuted?: boolean;
    replyDisabled?: boolean;
  };
  /** Bluesky: Wer darf antworten */
  threadgate?: string;
  /** Mastodon: Anwendung */
  application?: string;
  /** Eigene Beiträge (Bearbeiten/Löschen erlaubt) */
  isOwn?: boolean;
  /** Zusätzliche Feed-Kontexte, z. B. „Angepinnt“ */
  reason?: string;
  /** Durch stummgeschaltetes Wort oder Label eines Labelers ausgeblendet (Grund) */
  hideReason?: string;
  /** Bluesky: vom Verfasser des Threads ausgeblendete Antwort */
  hiddenByAuthor?: boolean;
  /** Mastodon 4.6+: im Text verlinkte Collections */
  collections?: UCollection[];
  /** Lemmy/PieFed: Moderationszustand */
  moderation?: { removed?: boolean; locked?: boolean; featured?: boolean };
  /** Laufender Livestream (z. B. Stream.place) */
  live?: boolean;
  /** Bluesky/Skylight: Herkunft aus einem Custom Feed – für „Mehr/Weniger davon“ */
  feedFeedback?: { feed: string; context?: string; reqId?: string };
}

export interface UProfile {
  id: string;
  sourceId: string;
  handle: string;
  displayName: string;
  avatar?: string;
  banner?: string;
  description: UContent;
  url?: string;
  fields?: { name: string; value: string; verifiedAt?: string }[];
  followersCount?: number;
  followingCount?: number;
  postsCount?: number;
  createdAt?: string;
  bot?: boolean;
  locked?: boolean;
  emojis?: UEmoji[];
  labels?: string[];
  isSelf: boolean;
  relationship?: URelationship;
  pinnedPostId?: string;
  /** Bluesky: verifiziertes Konto bzw. vertrauenswürdige Prüfstelle */
  verified?: 'verified' | 'verifier';
  /** Mastodon 4.6+: Beschreibung (Alt-Text) von Profilbild und Banner */
  avatarAlt?: string;
  bannerAlt?: string;
  /** Mastodon 4.7+: Handle konnte nicht bestätigt werden (nur auf diesem Server eindeutig) */
  invalidHandle?: boolean;
  /** Mastodon 4.6+: Darf das eigene Konto diese Person in eine Collection aufnehmen? */
  featureApproval?: 'automatic' | 'manual' | 'denied';
}

/** Mastodon 4.6+: Collection – eine Sammlung empfohlener Konten */
export interface UCollection {
  id: string;
  sourceId: string;
  accountId: string;
  name: string;
  description?: string;
  language?: string;
  sensitive: boolean;
  /** im Profil sichtbar (sonst nur über den Link) */
  discoverable: boolean;
  tag?: string;
  url?: string;
  uri: string;
  local: boolean;
  itemCount: number;
  items: { id: string; accountId?: string; state: 'pending' | 'accepted' | 'rejected' | 'revoked' }[];
  createdAt: string;
  updatedAt?: string;
}

/** Bearbeitbare Profilangaben (Mastodon /api/v1/profile) */
export interface UProfileDetails {
  displayName: string;
  note: string;
  fields: { name: string; value: string }[];
  avatar?: string;
  avatarAlt?: string;
  banner?: string;
  bannerAlt?: string;
  locked: boolean;
  bot: boolean;
  discoverable: boolean;
  indexable: boolean;
  hideCollections: boolean;
}

export interface URelationship {
  following: boolean;
  followRef?: string; // Bluesky Follow-URI
  followedBy: boolean;
  requested?: boolean;
  muting: boolean;
  blocking: boolean;
  blockRef?: string;
  blockedBy?: boolean;
  notifying?: boolean;
  showingReposts?: boolean;
  note?: string;
}

export type UNotificationType =
  | 'like'
  | 'repost'
  | 'reply'
  | 'mention'
  | 'quote'
  | 'follow'
  | 'follow_request'
  | 'poll'
  | 'update'
  | 'status'
  | 'starterpack'
  | 'verified'
  | 'collection'
  | 'other';

export interface UNotification {
  key: string;
  sourceId: string;
  id: string;
  type: UNotificationType;
  actors: UAuthor[];
  createdAt: string;
  post?: UPost; // Antwort/Erwähnung/Zitat selbst
  subject?: UPost; // gelikter/geteilter eigener Beitrag
  isRead?: boolean;
  /** Mastodon follow_request: Konto-ID */
  requestAccountId?: string;
  /** Mastodon 4.6+: Collection, um die es geht (added_to_collection, collection_update) */
  collection?: UCollection;
  collectionEvent?: 'added' | 'updated';
  /** Bluesky: Starterpack, über das jemand beigetreten ist */
  starterPackUri?: string;
  /** Mastodon 4.6+: Ersatztext für Mitteilungsarten, die die App (noch) nicht kennt */
  fallback?: { title: string; summary?: string; details?: string };
}

export interface Page<T> {
  items: T[];
  cursor?: string;
}

export interface UThread {
  focus: UPost;
  ancestors: UPost[];
  replies: UThreadNode[];
}

export interface UThreadNode {
  post: UPost;
  replies: UThreadNode[];
}

/** Ein abonnierbarer Feed innerhalb eines Kontos */
export interface FeedDescriptor {
  id: string; // z. B. "home", "local", "list:123", "at://…/app.bsky.feed.generator/…"
  name: string;
  kind:
    | 'home'
    | 'local'
    | 'federated'
    | 'list'
    | 'generator'
    | 'hashtag'
    | 'bookmarks'
    | 'likes'
    | 'trending'
    | 'discover'
    | 'author'
    | 'rss';
  description?: string;
  avatar?: string;
  pinned?: boolean;
  uri?: string;
}

export interface UList {
  id: string;
  name: string;
  description?: string;
  avatar?: string;
  memberCount?: number;
  purpose?: 'curate' | 'moderation' | 'reference';
  repliesPolicy?: string;
  exclusive?: boolean;
}

export interface UFeedGenerator {
  uri: string;
  name: string;
  description?: string;
  avatar?: string;
  creator: string;
  likeCount?: number;
  saved?: boolean;
  pinned?: boolean;
}

export interface UTrend {
  kind: 'tag' | 'link' | 'topic';
  name: string;
  url?: string;
  description?: string;
  image?: string;
  uses?: number;
  accounts?: number;
  history?: number[];
  feedUri?: string;
}

export interface UConversation {
  id: string;
  sourceId: string;
  members: UAuthor[];
  lastMessage?: { text: string; createdAt: string; fromSelf: boolean };
  unread: number;
  muted?: boolean;
  status?: 'accepted' | 'request';
}

export interface UMessage {
  id: string;
  convoId: string;
  sender: UAuthor;
  fromSelf: boolean;
  text: string;
  segments?: RichSegment[];
  html?: string;
  createdAt: string;
  embed?: UPost;
  media?: UMedia[];
  reactions?: { value: string; fromSelf: boolean }[];
  deleted?: boolean;
}

export interface ComposeMedia {
  file: File;
  alt: string;
  previewUrl: string;
  type: 'image' | 'video' | 'audio' | 'gif';
  width?: number;
  height?: number;
}

export interface ComposeDraft {
  text: string;
  media: ComposeMedia[];
  contentWarning?: string;
  sensitive?: boolean;
  /** Bluesky-Selbst-Labels */
  selfLabels?: string[];
  visibility?: Visibility;
  language?: string;
  poll?: { options: string[]; expiresIn: number; multiple: boolean; hideTotals?: boolean };
  replyTo?: UPost;
  quote?: UPost;
  /** Bluesky Threadgate: 'everybody' | 'nobody' | Liste aus 'mention','following','followers', 'list:<uri>' */
  threadgate?: string[];
  /** Bluesky: Zitieren deaktivieren */
  disableQuotes?: boolean;
  /** Mastodon: wer darf zitieren */
  quotePolicy?: 'public' | 'followers' | 'nobody';
  linkCard?: ULinkCard;
  scheduledAt?: string;
  /** Titel (Lemmy-Beitrag, PeerTube-Video) */
  title?: string;
  /** Lemmy/PieFed: Community-ID je Konto */
  communities?: Record<string, string>;
  /** Beitrag bearbeiten (Mastodon) */
  editOf?: UPost;
}

export interface SearchResults {
  posts: UPost[];
  profiles: UProfile[];
  tags: UTrend[];
  feeds?: UFeedGenerator[];
  cursor?: string;
}

export type ReportReason = 'spam' | 'violation' | 'misleading' | 'sexual' | 'rude' | 'other';

/** Meldung zur Bearbeitung durch Moderatoren (Lemmy, PieFed) */
export interface UReport {
  id: string;
  kind: 'post' | 'comment';
  reason: string;
  createdAt: string;
  resolved: boolean;
  reporter: UAuthor;
  post: UPost;
  community?: string;
}

/** Bluesky: stummgeschaltetes Wort */
export interface UMutedWord {
  id?: string;
  value: string;
  /** „content“ = Text und Hashtags, „tag“ = nur Hashtags */
  targets: ('content' | 'tag')[];
  /** Beiträge von Personen, denen man folgt, nicht ausblenden */
  excludeFollowing?: boolean;
  expiresAt?: string;
}

/** Mastodon: Filter (API v2) */
export interface UFilter {
  id?: string;
  title: string;
  keywords: { id?: string; keyword: string; wholeWord: boolean; destroy?: boolean }[];
  context: ('home' | 'notifications' | 'public' | 'thread' | 'account')[];
  action: 'warn' | 'hide' | 'blur';
  expiresAt?: string;
  /** Sekunden ab jetzt; nur beim Speichern */
  expiresIn?: number | null;
}

/** Bluesky: Labeler (Moderationsdienst) */
export interface ULabeler {
  did: string;
  handle: string;
  name: string;
  description?: string;
  avatar?: string;
  likeCount?: number;
  subscribed: boolean;
  labels: { identifier: string; name: string; description?: string; setting: 'ignore' | 'warn' | 'hide'; adult?: boolean }[];
}

/** Bluesky: Starterpack – empfohlene Konten (und Feeds) zum gemeinsamen Folgen */
export interface UStarterPack {
  uri: string;
  sourceId: string;
  name: string;
  description?: string;
  creator: UAuthor;
  listUri: string;
  memberCount: number;
  joinedAllTime?: number;
  feeds: UFeedGenerator[];
  /** Beispiel-Mitglieder (Übersicht) bzw. alle Mitglieder (Detailansicht) */
  members: UProfile[];
  createdAt?: string;
  url?: string;
}

/** Bluesky: Wer darf antworten und zitieren – nachträglich änderbar */
export interface UInteractionSettings {
  /** null = alle; [] = niemand; sonst erlaubte Gruppen: mention, following, followers, list:<uri> */
  replies: string[] | null;
  quotesDisabled: boolean;
}

/** Mastodon: geplanter Beitrag */
export interface UScheduledPost {
  id: string;
  sourceId: string;
  scheduledAt: string;
  text: string;
  spoiler?: string;
  visibility?: string;
  mediaCount: number;
  pollOptions?: string[];
}

/** Mastodon 4.3+: Mitteilungsanfrage (gefilterte Mitteilungen einer Person) */
export interface UNotificationRequest {
  id: string;
  sourceId: string;
  account: UProfile;
  count: number;
  lastPost?: UPost;
  updatedAt: string;
}

/** Mastodon 4.3+: Umgang mit Mitteilungen bestimmter Personengruppen */
export type NotificationPolicyValue = 'accept' | 'filter' | 'drop';
export interface UNotificationPolicy {
  notFollowing: NotificationPolicyValue;
  notFollowers: NotificationPolicyValue;
  newAccounts: NotificationPolicyValue;
  privateMentions: NotificationPolicyValue;
  limitedAccounts: NotificationPolicyValue;
  pendingRequests?: number;
}

// ---------------- Pixelfed: Stories und Sammlungen ----------------

export interface UStoryItem {
  id: string;
  type: 'photo' | 'video';
  src: string;
  /** Anzeigedauer in Sekunden */
  duration: number;
  seen: boolean;
  createdAt: string;
}

export interface UStoryGroup {
  /** Konto-ID der Person auf dem Server */
  id: string;
  sourceId: string;
  handle: string;
  avatar?: string;
  isSelf: boolean;
  seen: boolean;
  url?: string;
  items: UStoryItem[];
}

export interface UPixelfedCollection {
  id: string;
  sourceId: string;
  /** Konto-ID der Besitzerin */
  ownerId: string;
  title: string;
  description?: string;
  visibility: 'public' | 'private' | 'draft';
  thumb?: string;
  url?: string;
  updatedAt?: string;
  published: boolean;
  postCount?: number;
}

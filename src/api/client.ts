import type {
  Account,
  ComposeDraft,
  FeedDescriptor,
  Page,
  ReportReason,
  SearchResults,
  UConversation,
  UFeedGenerator,
  UList,
  UMessage,
  UNotification,
  UPost,
  UProfile,
  UProfileDetails,
  UStarterPack,
  UInteractionSettings,
  UScheduledPost,
  UNotificationRequest,
  UNotificationPolicy,
  UAuthor,
  UCollection,
  UReport,
  UMutedWord,
  UFilter,
  ULabeler,
  UThread,
  UTrend, UStoryGroup, UPixelfedCollection } from './types';

export type AuthorFeedFilter = 'posts' | 'replies' | 'media' | 'likes' | 'pinned';

/** Filter, die ein Server schon beim Abruf anwenden kann (Mastodon 5.0: Startseite) */
export interface ServerFeedFilter {
  excludeReplies?: boolean;
  excludeReposts?: boolean;
}

export type SearchKind = 'top' | 'latest' | 'people' | 'tags' | 'feeds';

/**
 * Gemeinsame Schnittstelle für alle sozialen Netzwerke.
 * Funktionen, die ein Netzwerk nicht kennt, werfen `NotSupportedError`
 * bzw. werden über `features` ausgeblendet.
 */
export interface NetworkClient {
  readonly account: Account;
  readonly features: ClientFeatures;

  // Feeds
  listFeeds(): Promise<FeedDescriptor[]>;
  getFeed(feedId: string, cursor?: string, filter?: ServerFeedFilter): Promise<Page<UPost>>;
  getAuthorFeed(actor: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<UPost>>;
  getHashtagFeed(tag: string, cursor?: string): Promise<Page<UPost>>;
  getThread(postId: string): Promise<UThread>;
  getPost(postId: string): Promise<UPost>;
  getLikedBy(postId: string, cursor?: string): Promise<Page<UProfile>>;
  getRepostedBy(postId: string, cursor?: string): Promise<Page<UProfile>>;
  getQuotes?(postId: string, cursor?: string): Promise<Page<UPost>>;

  // Interaktionen
  like(post: UPost): Promise<string | undefined>;
  /** Negative Bewertung (Lemmy, PeerTube) */
  dislike?(post: UPost, on: boolean): Promise<void>;
  /** Communities (Lemmy) für den Editor */
  getCommunities?(query?: string): Promise<{ id: string; name: string; title: string; icon?: string }[]>;
  /** Abonnierbare Feed-Quellen (Lemmy-Community) */
  getFeedInfo?(feedId: string): Promise<{ name: string; description?: string; avatar?: string; subscribed?: boolean } | undefined>;
  subscribeFeed?(feedId: string, subscribe: boolean): Promise<void>;
  unlike(post: UPost): Promise<void>;
  repost(post: UPost): Promise<string | undefined>;
  unrepost(post: UPost): Promise<void>;
  bookmark(post: UPost): Promise<void>;
  unbookmark(post: UPost): Promise<void>;
  deletePost(post: UPost): Promise<void>;
  pinPost?(post: UPost, pin: boolean): Promise<void>;
  muteThread?(post: UPost, mute: boolean): Promise<void>;
  translate?(post: UPost, lang: string): Promise<{ html: string; detected?: string }>;
  votePoll?(post: UPost, choices: number[]): Promise<UPost['poll']>;
  report(target: { post?: UPost; profile?: UProfile }, reason: ReportReason, comment: string): Promise<void>;

  // Verfassen
  publish(draft: ComposeDraft): Promise<UPost | undefined>;

  // Profile & Beziehungen
  getProfile(actor: string): Promise<UProfile>;
  getFollowers(actor: string, cursor?: string): Promise<Page<UProfile>>;
  getFollowing(actor: string, cursor?: string): Promise<Page<UProfile>>;
  follow(profile: UProfile): Promise<void>;
  unfollow(profile: UProfile): Promise<void>;
  mute(profile: UProfile, mute: boolean): Promise<void>;
  block(profile: UProfile, block: boolean): Promise<void>;
  updateProfile(input: { displayName?: string; description?: string; avatar?: File; banner?: File }): Promise<void>;
  getFollowRequests?(): Promise<UProfile[]>;
  answerFollowRequest?(profileId: string, accept: boolean): Promise<void>;
  getMutes?(cursor?: string): Promise<Page<UProfile>>;
  getBlocks?(cursor?: string): Promise<Page<UProfile>>;

  // Benachrichtigungen
  getNotifications(cursor?: string, filter?: 'all' | 'mentions'): Promise<Page<UNotification>>;
  getUnreadCount(): Promise<number>;
  markNotificationsRead(): Promise<void>;

  // Suche & Entdecken
  search(query: string, kind: SearchKind, cursor?: string): Promise<SearchResults>;
  getTrends(): Promise<UTrend[]>;
  getSuggestedProfiles?(): Promise<UProfile[]>;
  searchFeedGenerators?(query: string): Promise<UFeedGenerator[]>;
  saveFeedGenerator?(uri: string, save: boolean, pinned?: boolean): Promise<void>;
  getFeedGenerator?(uri: string): Promise<UFeedGenerator>;
  /** Lesestand auf dem Server (Mastodon-Marker): ID des zuletzt gelesenen Beitrags */
  getReadMarker?(feedId: string): Promise<string | undefined>;
  setReadMarker?(feedId: string, postId: string): Promise<void>;

  // Bluesky: Starterpacks
  getStarterPacks?(actor: string): Promise<UStarterPack[]>;
  getStarterPack?(uri: string): Promise<UStarterPack>;
  saveStarterPack?(input: { uri?: string; name: string; description?: string; memberIds?: string[]; feedUris?: string[] }): Promise<string>;
  deleteStarterPack?(uri: string): Promise<void>;
  /** Allen Personen auf einmal folgen; liefert die Zahl neuer Follows */
  followAll?(profiles: UProfile[]): Promise<number>;

  // Bluesky: Moderationslisten
  getListInfo?(listId: string): Promise<UList & { creator?: UAuthor; subscription?: 'mute' | 'block'; isOwn?: boolean }>;
  getModListSubscriptions?(): Promise<(UList & { subscription: 'mute' | 'block'; creator?: UAuthor })[]>;
  subscribeModList?(listId: string, mode: 'mute' | 'block' | 'none'): Promise<void>;

  // Bluesky: Antwort-/Zitier-Einstellungen und ausgeblendete Antworten
  getInteractionSettings?(post: UPost): Promise<UInteractionSettings>;
  setInteractionSettings?(post: UPost, settings: UInteractionSettings): Promise<void>;
  /** Antwort unter einem eigenen Thread aus- bzw. wieder einblenden */
  hideReply?(reply: UPost, hide: boolean): Promise<void>;

  // Mastodon: geplante Beiträge, Mitteilungsanfragen, Server-Blockaden
  getScheduledPosts?(): Promise<UScheduledPost[]>;
  reschedulePost?(id: string, scheduledAt: string): Promise<void>;
  cancelScheduledPost?(id: string): Promise<void>;
  getNotificationRequests?(): Promise<UNotificationRequest[]>;
  answerNotificationRequest?(id: string, accept: boolean): Promise<void>;
  getNotificationRequestItems?(accountId: string): Promise<UNotification[]>;
  getNotificationPolicy?(): Promise<UNotificationPolicy>;
  setNotificationPolicy?(policy: Partial<UNotificationPolicy>): Promise<void>;
  // Pixelfed: Stories (24 Stunden sichtbar)
  getStories?(): Promise<{ self?: UStoryGroup; groups: UStoryGroup[] }>;
  markStorySeen?(id: string): Promise<void>;
  replyToStory?(id: string, text: string): Promise<void>;
  postStory?(file: File, duration: number, opts?: { canReply?: boolean; canReact?: boolean }): Promise<void>;
  deleteStory?(id: string): Promise<void>;

  // Pixelfed: eigene Sammlungen (Collections) von Fotobeiträgen
  getPixelfedCollections?(accountId: string): Promise<UPixelfedCollection[]>;
  getPixelfedCollection?(id: string): Promise<UPixelfedCollection>;
  getPixelfedCollectionItems?(id: string, cursor?: string): Promise<Page<UPost>>;
  createPixelfedCollection?(input: { title: string; description?: string; visibility: UPixelfedCollection['visibility'] }): Promise<UPixelfedCollection>;
  updatePixelfedCollection?(id: string, input: { title: string; description?: string; visibility: UPixelfedCollection['visibility'] }): Promise<void>;
  deletePixelfedCollection?(id: string): Promise<void>;
  addToPixelfedCollection?(collectionId: string, postId: string): Promise<void>;
  removeFromPixelfedCollection?(collectionId: string, postId: string): Promise<void>;
  getBlockedDomains?(): Promise<string[]>;
  blockDomain?(domain: string, block: boolean): Promise<void>;

  // Mastodon 4.6+: Collections (empfohlene Konten)
  getCollections?(actorId: string): Promise<UCollection[]>;
  getCollection?(id: string): Promise<{ collection: UCollection; accounts: UProfile[] }>;
  saveCollection?(input: { id?: string; name: string; description?: string; sensitive?: boolean; discoverable?: boolean; tag?: string; accountIds?: string[] }): Promise<UCollection>;
  deleteCollection?(id: string): Promise<void>;
  addToCollection?(collectionId: string, profile: UProfile): Promise<void>;
  removeFromCollection?(collectionId: string, itemId: string): Promise<void>;
  /** Eigene Aufnahme in eine fremde Collection zurückziehen */
  revokeCollectionItem?(collectionId: string, itemId: string): Promise<void>;

  /** Ausführliche Profilbearbeitung (Mastodon /api/v1/profile) */
  getProfileDetails?(): Promise<UProfileDetails>;
  updateProfileDetails?(input: Partial<UProfileDetails> & { avatarFile?: File; bannerFile?: File }): Promise<void>;

  // Eigene Filter
  getMutedWords?(): Promise<UMutedWord[]>;
  addMutedWord?(word: UMutedWord): Promise<void>;
  removeMutedWord?(word: UMutedWord): Promise<void>;
  getFilters?(): Promise<UFilter[]>;
  saveFilter?(filter: UFilter): Promise<void>;
  deleteFilter?(id: string): Promise<void>;
  getLabelers?(): Promise<ULabeler[]>;
  findLabeler?(handleOrDid: string): Promise<ULabeler>;
  subscribeLabeler?(did: string, subscribe: boolean): Promise<void>;
  setLabelPreference?(labelerDid: string, label: string, setting: 'ignore' | 'warn' | 'hide'): Promise<void>;

  // Moderation von Communities (Lemmy, PieFed)
  /** Darf das Konto diesen Beitrag moderieren? (synchron, aus zwischengespeicherten Rechten) */
  canModerate?(post: UPost): boolean;
  modRemove?(post: UPost, removed: boolean, reason?: string): Promise<void>;
  modLock?(post: UPost, locked: boolean): Promise<void>;
  modFeature?(post: UPost, featured: boolean): Promise<void>;
  modBanAuthor?(post: UPost, ban: boolean, reason: string, days?: number): Promise<void>;
  getReports?(unresolvedOnly: boolean, cursor?: string): Promise<Page<UReport>>;
  resolveReport?(report: UReport, resolved: boolean): Promise<void>;
  /** Rückmeldung an einen Custom Feed: mehr bzw. weniger Beiträge wie diesen */
  sendFeedFeedback?(post: UPost, more: boolean): Promise<void>;
  followHashtag?(tag: string, follow: boolean): Promise<void>;
  getFollowedHashtags?(): Promise<string[]>;

  // Listen
  getLists(actor?: string): Promise<UList[]>;
  getListFeed(listId: string, cursor?: string): Promise<Page<UPost>>;
  getListMembers(listId: string, cursor?: string): Promise<Page<UProfile>>;
  createList(input: { name: string; description?: string; purpose?: 'curate' | 'moderation' }): Promise<UList>;
  deleteList(listId: string): Promise<void>;
  addToList(listId: string, profile: UProfile): Promise<void>;
  removeFromList(listId: string, profile: UProfile): Promise<void>;

  // Direktnachrichten
  listConversations(cursor?: string): Promise<Page<UConversation>>;
  getMessages(convoId: string, cursor?: string): Promise<Page<UMessage>>;
  sendMessage(convoId: string, text: string): Promise<UMessage | undefined>;
  startConversation?(profile: UProfile): Promise<string>;
  markConversationRead?(convoId: string): Promise<void>;
  getMessageUnreadCount?(): Promise<number>;

  // Suche nach Erwähnungen für die Autovervollständigung
  typeahead(query: string): Promise<UProfile[]>;

  /** Externe/fremde URL (Profil oder Beitrag) über diese Instanz auflösen */
  resolveUrl?(url: string): Promise<{ type: 'post' | 'profile'; id: string } | undefined>;
}

export interface ClientFeatures {
  visibility: boolean;
  contentWarning: boolean;
  selfLabels: boolean;
  polls: boolean;
  quotes: boolean;
  edit: boolean;
  bookmarks: boolean;
  threadgate: boolean;
  customFeeds: boolean;
  hashtagsFollow: boolean;
  translation: boolean;
  scheduled: boolean;
  directMessages: 'chat' | 'statuses' | 'none';
  /** Mastodon 4.6+: Collections */
  collections?: boolean;
  /** Reposts/Boosts möglich */
  reposts: boolean;
  /** Hoch-/Runterstimmen statt Like (Lemmy, PeerTube) */
  votes: boolean;
  /** Neue Beiträge brauchen einen Titel (Lemmy, PeerTube) */
  titleRequired: boolean;
  /** Neue Beiträge brauchen eine Community (Lemmy) */
  communityRequired: boolean;
  /** Neue Beiträge brauchen ein Video (PeerTube) bzw. Medien (Spark) */
  mediaRequired: 'video' | 'any' | false;
  /** Personen folgen möglich (Lemmy: nein, nur Communities) */
  followUsers: boolean;
  likesTab: boolean;
  mediaGrid: boolean; // Pixelfed: Profile als Fotoraster
  video: boolean;
  maxChars: number;
  maxMedia: number;
}

export class NotSupportedError extends Error {
  constructor(what: string) {
    super(`${what} wird von diesem Netzwerk nicht unterstützt.`);
  }
}

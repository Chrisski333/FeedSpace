import { useDismissedErrors } from '../state/ui';
import { isPostFromMutedDomain } from '../lib/domains';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Page, UPost } from '../api/types';
import { MergedFeed, type MergeSource } from '../api/merge';
import { getClient } from '../api/registry';
import { getRssPage, invalidateRss } from '../api/rss';
import { useAccounts } from '../state/accounts';
import { feedsOf, isRssRead, rssOptionsFor, useRss } from '../state/rss';
import { useSettings } from '../state/settings';
import type { Mix, SourceRef } from '../state/mixes';
import { sourceKey } from '../state/mixes';
import { Icon } from '../icons/Icon';
import { PostCard } from './PostCard';
import type { ServerFeedFilter } from '../api/client';
import { onFeedRefresh, scrollToTop } from '../lib/feedEvents';
import { getReadPos, setReadPos } from '../lib/readPosition';
import { useQuery } from '@tanstack/react-query';
import { Empty, LoadMore, Loading } from './ui';

export interface FeedFilter {
  showReposts?: boolean;
  showReplies?: boolean;
  mediaOnly?: boolean;
  hideReadRss?: boolean;
}

/** Quellen eines Mixes auflösen (inkl. „alle Konten“ / „alle RSS-Feeds“) */
export function resolveMixSources(mix: Mix, accountIds: string[], rssIds: string[]): SourceRef[] {
  const out: SourceRef[] = [];
  const seen = new Set<string>();
  const add = (s: SourceRef) => {
    const k = sourceKey(s);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(s);
    }
  };
  if (mix.includeAllAccounts) accountIds.forEach((id) => add({ type: 'account', accountId: id, feedId: 'home' }));
  if (mix.includeAllRss) rssIds.forEach((id) => add({ type: 'rss', feedId: id }));
  mix.sources.forEach((s) => {
    if (s.type === 'account' && !accountIds.includes(s.accountId)) return;
    if (s.type === 'rss' && !rssIds.includes(s.feedId)) return;
    if (s.type === 'rssAccount') {
      const { feeds, accounts } = useRss.getState();
      feedsOf(feeds, accounts, s.rssAccountId).forEach((f) => rssIds.includes(f.id) && add({ type: 'rss', feedId: f.id }));
      return;
    }
    add(s);
  });
  return out;
}

/** server: Filter, die der Server schon beim Abruf anwenden kann (Mastodon 5.0, Startseite) */
export function toMergeSource(ref: SourceRef, server?: ServerFeedFilter): MergeSource {
  if (ref.type === 'rssAccount') throw new Error('RSS-Konten werden vorher in einzelne Feeds aufgelöst.');
  if (ref.type === 'rss') {
    return {
      key: sourceKey(ref),
      fetch: async (cursor) => {
        const feed = useRss.getState().feeds.find((f) => f.id === ref.feedId);
        if (!feed) return { items: [] };
        return getRssPage(feed, cursor, undefined, rssOptionsFor(feed));
      },
    };
  }
  return {
    key: sourceKey(ref),
    fetch: (cursor) => getClient(ref.accountId).getFeed(ref.feedId, cursor, server),
    account: { accountId: ref.accountId, feedId: ref.feedId },
  };
}

export function useFeedEngine(sourceList: MergeSource[], signature: string, filter: FeedFilter = {}) {
  const dedupe = useSettings((s) => s.dedupeMixes);
  const [posts, setPosts] = useState<UPost[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const [errors, setErrors] = useState<{ key: string; error: string }[]>([]);
  const [version, setVersion] = useState(0);
  const engineRef = useRef<MergedFeed | null>(null);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const sourcesRef = useRef(sourceList);
  sourcesRef.current = sourceList;

  const filterFn = useCallback((p: UPost) => {
    const f = filterRef.current;
    if (f.showReposts === false && p.repostedBy) return false;
    if (f.showReplies === false && p.isReply) return false;
    if (f.mediaOnly && !p.media.length && !p.card?.embedUrl) return false;
    if (f.hideReadRss && p.protocol === 'rss' && isRssRead(useRss.getState().read, p)) return false;
    if (isPostFromMutedDomain(p)) return false;
    return true;
  }, []);

  // Nur ein Ladevorgang gleichzeitig je Engine – sonst würden parallele Aufrufer
  // (Erstladen + Scroll-Sensor) denselben Stapel doppelt anhängen.
  const inFlight = useRef<MergedFeed | null>(null);
  const loadMore = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine || engine.exhausted || inFlight.current === engine) return;
    inFlight.current = engine;
    setLoading(true);
    setError(null);
    try {
      const batch = await engine.next(25);
      if (engineRef.current !== engine) return;
      setPosts((prev) => [...prev, ...batch]);
      setErrors(engine.errors);
      setDone(engine.exhausted);
    } catch (e) {
      if (engineRef.current === engine) setError(e);
    } finally {
      if (inFlight.current === engine) inFlight.current = null;
      if (engineRef.current === engine) setLoading(false);
    }
  }, []);

  useEffect(() => {
    engineRef.current = new MergedFeed(sourcesRef.current, { dedupe: sourcesRef.current.length > 1 && dedupe, filter: filterFn });
    setPosts([]);
    setDone(sourcesRef.current.length === 0);
    setErrors([]);
    setError(null);
    if (sourcesRef.current.length) loadMore();
  }, [signature, version, dedupe, filterFn, loadMore, filter.showReplies, filter.showReposts, filter.mediaOnly, filter.hideReadRss]);

  const refresh = useCallback(() => {
    invalidateRss();
    setVersion((v) => v + 1);
  }, []);

  return { posts, loading, error, done, errors, loadMore, refresh };
}

/**
 * Wie bei Bluesky: Ein Beitrag, der schon als Vorgänger oder Thread-Anfang über einer
 * Antwort erscheint, wird nicht noch einmal einzeln gezeigt (Reposts bleiben sichtbar).
 */
export function hideShownAsContext(posts: UPost[]): UPost[] {
  const context = new Set<string>();
  for (const p of posts) {
    if (p.parent && 'id' in p.parent) context.add(p.parent.canonical);
    if (p.root && 'id' in p.root) context.add(p.root.canonical);
  }
  if (!context.size) return posts;
  return posts.filter((p) => p.repostedBy || !context.has(p.canonical));
}

/**
 * Lesestand eines Feeds: merkt sich den neuesten gesehenen Beitrag (lokal und bei
 * Mastodon als Server-Marker) und zeigt beim nächsten Besuch, was seitdem neu ist.
 */
function useReadPosition(signature: string | null, sources: MergeSource[], posts: UPost[], rootRef: React.RefObject<HTMLDivElement | null>) {
  const [prevSeen, setPrevSeen] = useState<string | undefined>(() => (signature ? getReadPos(signature) : undefined));
  const dividerRef = useRef<HTMLDivElement | null>(null);
  const newest = useRef<{ sortAt: string; id: string } | null>(null);
  const single = sources.length === 1 ? sources[0].account : undefined;

  useEffect(() => {
    setPrevSeen(signature ? getReadPos(signature) : undefined);
    newest.current = null;
  }, [signature]);

  // Lesestand vom Server (Mastodon-Marker) übernehmen, wenn er weiter ist
  const marker = useQuery({
    queryKey: ['readMarker', single?.accountId, single?.feedId],
    queryFn: async () => (await getClient(single!.accountId).getReadMarker!(single!.feedId)) ?? null,
    enabled: !!signature && !!single && !!getClient(single.accountId).getReadMarker,
    staleTime: Infinity,
  });
  useEffect(() => {
    if (!signature || !marker.data) return;
    const p = posts.find((x) => x.id === marker.data);
    if (p && (!prevSeen || Date.parse(p.sortAt) > Date.parse(prevSeen))) setPrevSeen(p.sortAt);
  }, [marker.data, posts, prevSeen, signature]);

  // Sichtbare Beiträge beobachten und den Lesestand fortschreiben
  useEffect(() => {
    const root = rootRef.current;
    if (!signature || !root) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      const n = newest.current;
      if (!n) return;
      setReadPos(signature, n.sortAt);
      if (single) getClient(single.accountId).setReadMarker?.(single.feedId, n.id);
    };
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const el = e.target as HTMLElement;
          const sortAt = el.dataset.sort!;
          if (!newest.current || Date.parse(sortAt) > Date.parse(newest.current.sortAt)) {
            newest.current = { sortAt, id: el.dataset.id! };
            clearTimeout(timer);
            timer = setTimeout(save, 1500);
          }
        }
      },
      { threshold: 0.6 },
    );
    root.querySelectorAll<HTMLElement>('.feed-item').forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      clearTimeout(timer);
      save();
    };
  }, [signature, posts, rootRef, single]);

  const { newCount, dividerIndex } = useMemo(() => {
    if (!signature || !prevSeen) return { newCount: 0, dividerIndex: -1 };
    const t = Date.parse(prevSeen);
    const idx = posts.findIndex((p) => Date.parse(p.sortAt) <= t);
    return { newCount: idx < 0 ? posts.length : idx, dividerIndex: idx };
  }, [posts, prevSeen, signature]);

  // Nach „Neu laden“ gilt das zuletzt Gesehene als neuer Ausgangspunkt
  const restart = useCallback(() => {
    if (signature) setPrevSeen(getReadPos(signature));
  }, [signature]);

  return useMemo(() => ({ newCount, dividerIndex: newCount > 0 ? dividerIndex : -1, dividerRef, restart }), [newCount, dividerIndex, restart]);
}

/** Prüft regelmäßig, ob es neue Beiträge gibt (wie „Neue Beiträge“ bei Bluesky) */
function useNewPostsCheck(sources: MergeSource[], newest: string | undefined, enabled: boolean) {
  const [hasNew, setHasNew] = useState(false);
  useEffect(() => {
    setHasNew(false);
    if (!enabled || !newest || !sources.length) return;
    const t = Date.parse(newest);
    const check = async () => {
      if (document.hidden) return;
      for (const s of sources.filter((x) => !x.key.startsWith('r:')).slice(0, 6)) {
        try {
          const page: Page<UPost> = await s.fetch(undefined);
          if (page.items.some((p) => Date.parse(p.sortAt) > t)) {
            setHasNew(true);
            return;
          }
        } catch {
          /* ignorieren */
        }
      }
    };
    const id = setInterval(check, 90_000);
    return () => clearInterval(id);
  }, [sources, newest, enabled]);
  return hasNew;
}

export function FeedView({
  sources,
  signature,
  filter,
  showSource,
  emptyTitle = 'Noch keine Beiträge',
  emptyText,
  header,
  rememberPosition,
}: {
  /** Lesestand merken: „X neue Beiträge seit deinem letzten Besuch“ und Markierung */
  rememberPosition?: boolean;
  sources: MergeSource[];
  signature: string;
  filter?: FeedFilter;
  showSource?: boolean;
  emptyTitle?: string;
  emptyText?: React.ReactNode;
  header?: React.ReactNode;
}) {
  const { posts, loading, error, done, errors, loadMore, refresh } = useFeedEngine(sources, signature, filter);
  const accounts = useAccounts((s) => s.accounts);
  const feeds = useRss((s) => s.feeds);
  const hasNew = useNewPostsCheck(sources, posts[0]?.sortAt, !loading && posts.length > 0);

  const sourceName = useMemo(() => {
    const m = new Map<string, string>();
    accounts.forEach((a) => m.set(a.id, `@${a.handle}`));
    feeds.forEach((f) => m.set(f.id, f.title));
    return (key: string) => {
      const parts = key.split(':');
      return m.get(parts[1]) ?? key;
    };
  }, [accounts, feeds]);

  const rootRef = useRef<HTMLDivElement>(null);
  const showParents = useSettings((s) => s.showReplyParents);
  const mutedDomains = useSettings((s) => s.mutedDomains);
  const dismissedErrors = useDismissedErrors((s) => s.keys);
  const dismissError = useDismissedErrors((s) => s.dismiss);
  const visible = useMemo(() => {
    const shown = mutedDomains.length ? posts.filter((p) => !isPostFromMutedDomain(p, mutedDomains)) : posts;
    return showParents ? hideShownAsContext(shown) : shown;
  }, [posts, showParents, mutedDomains]);
  const read = useReadPosition(rememberPosition ? signature : null, sources, visible, rootRef);
  // Tastenkürzel „.“ (wie bei Mastodon), Menü „Aktualisieren“ und erneuter Klick auf „Startseite“
  useEffect(() => {
    const reload = () => {
      scrollToTop(rootRef.current);
      read.restart();
      refresh();
    };
    return onFeedRefresh(reload);
  }, [refresh, read]);

  // „Zum Lesestand springen“: notfalls weitere Seiten laden, bis die Stelle da ist
  const [jumping, setJumping] = useState(false);
  const jump = async () => {
    setJumping(true);
    for (let i = 0; i < 10 && !read.dividerRef.current && !done; i++) {
      await loadMore();
      await new Promise((r) => setTimeout(r, 50));
    }
    setJumping(false);
    read.dividerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div ref={rootRef}>
      {header}
      {hasNew && (
        <div className="new-posts">
          <button
            onClick={() => {
              scrollToTop(rootRef.current, true);
              refresh();
            }}
          >
            <Icon name="arrow-up" size={16} /> Neue Beiträge
          </button>
        </div>
      )}
      {read.newCount > 0 && (
        <div className="read-banner">
          <Icon name="sparkle" size={16} />
          <span className="grow">
            {read.dividerIndex < 0 ? 'Mehr als ' : ''}
            {read.newCount} {read.newCount === 1 ? 'neuer Beitrag' : 'neue Beiträge'} seit deinem letzten Besuch
          </span>
          <button className="btn sm ghost" onClick={jump} disabled={jumping}>
            <Icon name="chevron-down" size={16} /> Zum Lesestand
          </button>
        </div>
      )}
      {errors
        .filter((e) => !dismissedErrors[e.key])
        .map((e) => (
          <div key={e.key} className="error-box source-error">
            <Icon name="warning" size={20} />
            <div className="grow">
              <strong>{sourceName(e.key)}:</strong> {e.error}
              <div className="source-error-actions">
                <button className="btn sm ghost" onClick={() => dismissError(e.key)} title="Bis zum nächsten Start von FeedSpace nicht mehr anzeigen">
                  <Icon name="eye-off" size={14} /> Ausblenden
                </button>
              </div>
            </div>
          </div>
        ))}
      {visible.map((p, i) => (
        <div key={`${p.key}|${p.repostedBy?.id ?? ''}|${i}`} data-sort={p.sortAt} data-id={p.id} className="feed-item">
          {i === read.dividerIndex && (
            <div className="read-divider" ref={read.dividerRef}>
              <span>Bis hierhin gelesen</span>
            </div>
          )}
          <PostCard post={p} showSource={showSource} />
        </div>
      ))}
      {!loading && !error && done && posts.length === 0 && (
        <Empty title={emptyTitle} icon="all-feeds">
          {emptyText && <p>{emptyText}</p>}
        </Empty>
      )}
      {posts.length === 0 && loading ? <Loading /> : <LoadMore onLoad={loadMore} loading={loading} done={done && posts.length > 0} error={error} />}
    </div>
  );
}

import { ScrollChips } from '../lib/hscroll';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { SearchKind } from '../api/client';
import type { SearchResults } from '../api/types';
import { searchAll, type CombinedResults } from '../lib/searchAll';
import { feedTerms, getClient, hasFeedSearch } from '../api/registry';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { networkOf } from '../lib/sources';
import { compactNumber } from '../lib/time';
import { feedPath, tagPath } from '../lib/routes';
import { useTitle } from '../lib/hooks';
import { Avatar, Empty, ErrorBox, LoadMore, Loading, PageHeader, Sparkline, Tabs } from '../components/ui';
import { PostCard } from '../components/PostCard';
import { ProfileRow } from './Profile';

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const accounts = useAccounts((s) => s.accounts);
  const navigate = useNavigate();
  const q = params.get('q') ?? '';
  // Mit mehreren Konten sucht die App standardmäßig überall
  const accountParam = params.get('account') ?? (accounts.length > 1 ? 'all' : (accounts[0]?.id ?? ''));
  const all = accountParam === 'all' && accounts.length > 1;
  const accountId = all ? (accounts[0]?.id ?? '') : accountParam;
  const kind = (params.get('type') as SearchKind) ?? 'top';
  const [input, setInput] = useState(q);
  useEffect(() => setInput(q), [q]);
  useTitle(q ? `Suche: ${q}` : 'Suche');
  const account = accounts.find((a) => a.id === accountId);

  const set = (patch: Record<string, string>) => setParams({ q, account: all ? 'all' : accountId, type: kind, ...patch }, { replace: true });

  // URLs von Beiträgen/Profilen direkt auflösen
  const isUrl = /^https?:\/\//.test(q.trim());

  const res = useInfiniteQuery({
    queryKey: ['search', all ? 'all' : accountId, q, kind],
    enabled: !!q && !!account && !isUrl,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }): Promise<SearchResults & Partial<CombinedResults>> =>
      all ? searchAll(accounts, q, kind, pageParam) : getClient(accountId).search(q, kind, pageParam),
    getNextPageParam: (l) => l.cursor,
  });
  const resolved = useQuery({
    queryKey: ['resolve', accountId, q],
    enabled: isUrl && !!account,
    queryFn: () => getClient(accountId).resolveUrl?.(q.trim()) ?? Promise.resolve(undefined),
  });
  useEffect(() => {
    const r = resolved.data;
    if (!r) return;
    navigate(r.type === 'post' ? `/post/${accountId}/${encodeURIComponent(r.id)}` : `/profile/${accountId}/${encodeURIComponent(r.id)}`, { replace: true });
  }, [resolved.data, accountId, navigate]);

  const pages = res.data?.pages ?? [];
  const posts = useMemo(() => pages.flatMap((p) => p.posts), [pages]);
  const profiles = useMemo(() => pages.flatMap((p) => p.profiles), [pages]);
  const tags = useMemo(() => pages.flatMap((p) => p.tags), [pages]);
  const feeds = useMemo(() => pages.flatMap((p) => p.feeds ?? []), [pages]);
  // Bei „Alle Konten“: über welches Konto Hashtags und Feeds geöffnet werden
  const tagAcc = (name: string) => pages.find((p) => p.tagAccount?.[name])?.tagAccount?.[name] ?? accountId;
  const feedAcc = (uri: string) => pages.find((p) => p.feedAccount?.[uri])?.feedAccount?.[uri] ?? accountId;
  const searchErrors = pages[0]?.errors ?? [];

  const tabs = [
    { id: 'top', label: 'Top' },
    { id: 'latest', label: 'Neueste' },
    { id: 'people', label: 'Personen' },
    { id: 'tags', label: 'Hashtags' },
    ...(all
      ? accounts.some((a) => hasFeedSearch(a))
        ? [{ id: 'feeds', label: 'Feeds & Communities' }]
        : []
      : hasFeedSearch(account)
        ? [{ id: 'feeds', label: feedTerms(account).plural }]
        : []),
  ];

  return (
    <>
      <PageHeader title="Suche">
        <form
          style={{ padding: '0 14px 10px' }}
          onSubmit={(e) => {
            e.preventDefault();
            set({ q: input.trim() });
          }}
        >
          <div className="input-group">
            <Icon name="search" size={18} />
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Beiträge, Personen, #Hashtags oder Links" autoFocus aria-label="Suchbegriff" />
            {input && (
              <button type="button" className="icon-btn sm" onClick={() => setInput('')} aria-label="Leeren">
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
        </form>
        {accounts.length > 1 && (
          <ScrollChips style={{ paddingTop: 0 }}>
            <button className={`chip${all ? ' active' : ''}`} onClick={() => set({ account: 'all' })}>
              <Icon name="all-accounts" size={16} /> Alle Konten
            </button>
            {accounts.map((a) => (
              <button key={a.id} className={`chip${!all && a.id === accountId ? ' active' : ''}`} onClick={() => set({ account: a.id, type: kind === 'feeds' && !hasFeedSearch(a) ? 'top' : kind })}>
                <Avatar src={a.avatar} size={18} network={networkOf(a)} /> @{a.handle}
              </button>
            ))}
          </ScrollChips>
        )}
        {q && <Tabs tabs={tabs} active={kind} onChange={(id) => set({ type: id })} />}
      </PageHeader>
      {!accounts.length && <Empty title="Keine Konten" icon="search">Füge ein Konto hinzu, um zu suchen.</Empty>}
      {!q && account && <ExploreContent accountId={accountId} />}
      {res.isLoading && <Loading />}
      {resolved.isLoading && <Loading />}
      {res.error && <ErrorBox error={res.error} onRetry={() => res.refetch()} />}
      {searchErrors.map((e) => (
        <div key={e.accountId} className="error-box small">
          <Icon name="warning" size={18} /> @{e.handle}: {e.error}
        </div>
      ))}
      {kind === 'top' && profiles.length > 0 && (
        <>
          <div className="section-title">Personen</div>
          {profiles.slice(0, 3).map((p) => (
            <ProfileRow key={p.id} profile={p} />
          ))}
          {profiles.length > 3 && (
            <button className="side-link" style={{ color: 'var(--brand)', width: '100%' }} onClick={() => set({ type: 'people' })}>
              Alle Personen anzeigen
            </button>
          )}
        </>
      )}
      {kind === 'top' && tags.length > 0 && (
        <div className="chips" style={{ padding: '10px 16px' }}>
          {tags.slice(0, 8).map((t) => (
            <Link key={t.name} to={tagPath(tagAcc(t.name), t.name)} className="chip">
              #{t.name}
            </Link>
          ))}
        </div>
      )}
      {kind === 'people' && profiles.map((p) => <ProfileRow key={p.id} profile={p} />)}
      {kind === 'tags' &&
        tags.map((t) => (
          <Link key={t.name} to={tagPath(tagAcc(t.name), t.name)} className="feed-row">
            <span className="feed-tile">
              <Icon name="hashtag" />
            </span>
            <div className="who">
              <div className="t">#{t.name}</div>
              {t.uses !== undefined && <div className="s">{compactNumber(t.uses)} Beiträge · {compactNumber(t.accounts)} Personen</div>}
            </div>
            {t.history && <Sparkline values={t.history} />}
          </Link>
        ))}
      {kind === 'feeds' &&
        feeds.map((g) => (
          <Link key={g.uri} to={feedPath(feedAcc(g.uri), g.uri)} className="feed-row">
            <span className="feed-tile" style={g.avatar ? { background: 'none' } : undefined}>
              {g.avatar ? <img src={g.avatar} alt="" /> : <Icon name="feed" />}
            </span>
            <div className="who">
              <div className="t">{g.name}</div>
              <div className="s">
                {g.creator ? `von @${g.creator} · ` : ''}
                {compactNumber(g.likeCount)} {feedTerms(accounts.find((a) => a.id === feedAcc(g.uri))).count}
              </div>
            </div>
          </Link>
        ))}
      {(kind === 'top' || kind === 'latest' || (kind === 'tags' && !tags.length)) && posts.map((p) => <PostCard key={p.key} post={p} showSource={all} />)}
      {q && !res.isLoading && !res.error && !posts.length && !profiles.length && !tags.length && !feeds.length && !isUrl && (
        <Empty title="Keine Ergebnisse" icon="search">
          <p>Auf manchen Mastodon-Servern ist die Volltextsuche eingeschränkt. Versuche Hashtags, Personen oder die vollständige URL eines Beitrags.</p>
        </Empty>
      )}
      {q && !isUrl && pages.length > 0 && <LoadMore onLoad={() => res.fetchNextPage()} loading={res.isFetchingNextPage} done={!res.hasNextPage} />}
    </>
  );
}

/** Trends, Vorschläge und beliebte Feeds eines Kontos */
export function ExploreContent({ accountId }: { accountId: string }) {
  const trends = useQuery({ queryKey: ['trends', accountId], queryFn: () => getClient(accountId).getTrends(), staleTime: 10 * 60_000, retry: false });
  const sugg = useQuery({
    queryKey: ['suggested', accountId],
    queryFn: () => getClient(accountId).getSuggestedProfiles?.() ?? Promise.resolve([]),
    staleTime: 10 * 60_000,
    retry: false,
  });
  const client = getClient(accountId);
  const popular = useQuery({
    queryKey: ['feedSearch', accountId, ''],
    queryFn: () => client.searchFeedGenerators!(''),
    enabled: !!client.searchFeedGenerators,
    staleTime: 10 * 60_000,
  });
  return (
    <>
      {trends.isLoading && <Loading />}
      {!!trends.data?.length && (
        <>
          <div className="section-title">Im Trend</div>
          {trends.data.map((t, i) =>
            t.kind === 'link' ? (
              <a key={i} href={t.url} target="_blank" rel="noopener noreferrer" className="feed-row">
                <span className="feed-tile" style={t.image ? { background: 'none' } : undefined}>
                  {t.image ? <img src={t.image} alt="" /> : <Icon name="link" />}
                </span>
                <div className="who">
                  <div className="t">{t.name}</div>
                  <div className="s">{t.description}</div>
                </div>
                {t.history && <Sparkline values={t.history} />}
              </a>
            ) : (
              <Link key={i} to={t.kind === 'tag' ? tagPath(accountId, t.name) : t.feedUri ? feedPath(accountId, t.feedUri) : `/search?q=${encodeURIComponent(t.name)}&account=${accountId}`} className="feed-row">
                <span className="feed-tile">
                  <Icon name={t.kind === 'tag' ? 'hashtag' : 'trending'} />
                </span>
                <div className="who">
                  <div className="t">{t.kind === 'tag' ? `#${t.name}` : t.name}</div>
                  <div className="s">
                    {t.uses ? `${compactNumber(t.uses)} Beiträge` : ''}
                    {t.accounts ? ` · ${compactNumber(t.accounts)} Personen` : ''}
                    {t.description && t.kind !== 'tag' ? t.description : ''}
                  </div>
                </div>
                {t.history && <Sparkline values={t.history} />}
              </Link>
            ),
          )}
        </>
      )}
      {!!sugg.data?.length && (
        <>
          <div className="section-title">Vorschläge</div>
          {sugg.data.slice(0, 8).map((p) => (
            <ProfileRow key={p.id} profile={p} />
          ))}
        </>
      )}
      {!!popular.data?.length && (
        <>
          <div className="section-title">{feedTerms(useAccounts.getState().accounts.find((a) => a.id === accountId)).popular}</div>
          {popular.data.slice(0, 10).map((g) => (
            <Link key={g.uri} to={feedPath(accountId, g.uri)} className="feed-row">
              <span className="feed-tile" style={g.avatar ? { background: 'none' } : undefined}>
                {g.avatar ? <img src={g.avatar} alt="" /> : <Icon name="feed" />}
              </span>
              <div className="who">
                <div className="t">{g.name}</div>
                <div className="s ellipsis">{g.description}</div>
              </div>
            </Link>
          ))}
        </>
      )}
    </>
  );
}

export function ExplorePage() {
  useTitle('Entdecken');
  const accounts = useAccounts((s) => s.accounts);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  return (
    <>
      <PageHeader title="Entdecken">
        {accounts.length > 1 && (
          <ScrollChips>
            {accounts.map((a) => (
              <button key={a.id} className={`chip${a.id === accountId ? ' active' : ''}`} onClick={() => setAccountId(a.id)}>
                <Avatar src={a.avatar} size={18} network={networkOf(a)} /> {a.server}
              </button>
            ))}
          </ScrollChips>
        )}
      </PageHeader>
      {!accounts.length ? <Empty title="Keine Konten" icon="compass">Füge ein Konto hinzu, um Trends und Vorschläge zu sehen.</Empty> : <ExploreContent key={accountId} accountId={accountId} />}
    </>
  );
}

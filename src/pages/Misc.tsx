import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { apiFamily, getClient } from '../api/registry';
import { ModListsTab, ServersTab } from './ModerationExtras';
import { FiltersTab, LabelersTab, MutedWordsTab } from './Filters';
import { Icon } from '../icons/Icon';
import { ICON_NAMES } from '../icons/iconset';
import { useUi } from '../state/ui';
import { useTitle } from '../lib/hooks';
import { desktop } from '../lib/desktop';
import { Empty, LoadMore, PageHeader, Tabs } from '../components/ui';
import { ProfileRow } from './Profile';

export function ModerationPage() {
  const { accountId = '' } = useParams();
  const [tab, setTab] = useState<'mutes' | 'blocks' | 'requests' | 'words' | 'filters' | 'labelers' | 'modlists' | 'servers'>(
    (useSearchParams()[0].get('tab') as 'mutes') || 'mutes',
  );
  useTitle('Moderation');
  const client = getClient(accountId);
  const bsky = apiFamily(client.account) === 'bsky';
  const listTab = tab === 'mutes' || tab === 'blocks' || tab === 'requests';
  const q = useInfiniteQuery({
    queryKey: ['moderation', accountId, tab],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      if (tab === 'requests') return { items: (await client.getFollowRequests?.()) ?? [], cursor: undefined };
      const fn = tab === 'mutes' ? client.getMutes : client.getBlocks;
      return fn ? fn.call(client, pageParam) : { items: [], cursor: undefined };
    },
    getNextPageParam: (l) => l.cursor,
    enabled: listTab,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <PageHeader back title="Moderation" subtitle={`@${client.account.handle}`}>
        <Tabs
          fill
          active={tab}
          onChange={(t) => setTab(t as typeof tab)}
          tabs={[
            { id: 'mutes', label: 'Stummgeschaltet' },
            { id: 'blocks', label: 'Blockiert' },
            ...(client.getFollowRequests ? [{ id: 'requests', label: 'Folgeanfragen' }] : []),
            ...(bsky && client.getMutedWords ? [{ id: 'words', label: 'Wörter' }] : []),
            ...(client.getFilters ? [{ id: 'filters', label: 'Filter' }] : []),
            ...(bsky && client.getLabelers ? [{ id: 'labelers', label: 'Labeler' }] : []),
            ...(bsky && client.getModListSubscriptions ? [{ id: 'modlists', label: 'Listen' }] : []),
            ...(client.account.protocol === 'activitypub' && apiFamily(client.account) !== 'lemmy' ? [{ id: 'servers', label: 'Server' }] : []),
          ]}
        />
      </PageHeader>
      {tab === 'words' && <MutedWordsTab accountId={accountId} />}
      {tab === 'filters' && <FiltersTab accountId={accountId} />}
      {tab === 'labelers' && <LabelersTab accountId={accountId} />}
      {tab === 'modlists' && <ModListsTab accountId={accountId} />}
      {tab === 'servers' && <ServersTab accountId={accountId} />}
      {listTab && items.map((p) => (
        <ProfileRow
          key={p.id}
          profile={p}
          right={
            tab === 'requests' ? (
              <span className="row" onClick={(e) => e.preventDefault()}>
                <button className="btn sm primary" onClick={async () => (await client.answerFollowRequest!(p.id, true), q.refetch())}>
                  Annehmen
                </button>
                <button className="btn sm outline" onClick={async () => (await client.answerFollowRequest!(p.id, false), q.refetch())}>
                  Ablehnen
                </button>
              </span>
            ) : undefined
          }
        />
      ))}
      {listTab && !q.isLoading && !items.length && <Empty title="Niemand hier" icon={tab === 'blocks' ? 'block' : tab === 'mutes' ? 'mute' : 'user-plus'} />}
      {listTab && <LoadMore onLoad={() => q.fetchNextPage()} loading={q.isFetching} done={!q.hasNextPage} error={q.error} />}
    </>
  );
}

export function AboutPage() {
  useTitle('Über FeedSpace');
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    desktop?.info().then((i) => setVersion(`${i.version} (Electron ${i.electron}, ${i.platform})`));
  }, []);
  return (
    <>
      <PageHeader back title="Über FeedSpace" />
      <div className="welcome">
        <img className="hero-icon" src="/icon.svg" alt="FeedSpace-Logo" />
        <h2>FeedSpace</h2>
        <p>Ein gemeinsamer Desktop-Client für das offene soziale Netz: Bluesky und andere Dienste im AT Protocol, Mastodon, Pixelfed und weitere ActivityPub-Server sowie RSS- und Atom-Feeds.</p>
      </div>
      <div className="section">
        <h3 style={{ marginTop: 0 }}>Eigenes Iconset</h3>
        <p className="muted small">
          {ICON_NAMES.length} Icons im 24-px-Raster, eigens für FeedSpace gezeichnet.{' '}
          <a href="/icons/set/index.html" target="_blank">
            Übersicht öffnen
          </a>
        </p>
        <div className="chips">
          {ICON_NAMES.map((n) => (
            <span key={n} className="icon-btn" title={n} style={{ border: '1px solid var(--line)' }}>
              <Icon name={n} size={20} />
            </span>
          ))}
        </div>
      </div>
      <div className="section small muted">
        Lizenz: GNU GPL v3 oder neuer. FeedSpace speichert Zugangsdaten ausschließlich lokal auf deinem Gerät und verbindet sich direkt mit den Servern deiner
        Konten und Feeds. {version && <>Version {version}. </>}
        <Link to="/settings">Einstellungen</Link>
      </div>
    </>
  );
}

/** Öffnet den Editor mit vorbelegtem Text (z. B. /share?url=…) */
export function SharePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const openComposer = useUi((s) => s.openComposer);
  useEffect(() => {
    const text = [params.get('title'), params.get('text'), params.get('url')].filter(Boolean).join('\n');
    navigate('/', { replace: true });
    openComposer({ text });
  }, [params, navigate, openComposer]);
  return null;
}

export function NotFoundPage() {
  return (
    <>
      <PageHeader back title="Nicht gefunden" />
      <Empty title="Diese Seite gibt es nicht" icon="compass">
        <Link to="/" className="btn primary">
          Zur Startseite
        </Link>
      </Empty>
    </>
  );
}

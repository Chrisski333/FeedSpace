import { isPixelfed, StoriesBar } from './Pixelfed';
import { useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { feedsOf, useRss } from '../state/rss';
import { ALL_MIX_ID, sortByOrder, useMixes, type Mix } from '../state/mixes';
import { useSettings } from '../state/settings';
import { FeedView, resolveMixSources, toMergeSource } from '../components/Feed';
import { Avatar, PageHeader, SettingRow, Switch, Tabs, useMenu, type TabDef } from '../components/ui';
import { SkylightClient } from '../api/skylight';
import { apiFamily, getClient } from '../api/registry';
import { errorMessage, toast } from '../state/ui';
import { NETWORK_ICON, networkOf } from '../lib/sources';
import { useTitle } from '../lib/hooks';
import { NETWORKS } from './Accounts';

export function useAllMix(): Mix {
  const s = useSettings();
  return {
    id: ALL_MIX_ID,
    name: 'Alles',
    icon: 'all-feeds',
    sources: [],
    includeAllAccounts: true,
    includeAllRss: true,
    showReposts: s.showRepostsInMixes,
    showReplies: s.showRepliesInMixes,
  };
}

export function Welcome() {
  return (
    <div className="welcome">
      <img className="hero-icon" src="/icon.svg" alt="" />
      <h2>Willkommen bei FeedSpace</h2>
      <p>Bluesky, Spark, Skylight, Mastodon, Pixelfed, Misskey, Lemmy, PeerTube, das ganze Fediverse und deine RSS-Feeds – in einer App und auf Wunsch in einem gemeinsamen Feed.</p>
      <div className="network-grid">
        {NETWORKS.filter((n) => n.id !== 'rss').map((n) => (
          <Link key={n.id} to={`/accounts/add?network=${n.id}`} className="network-card">
            <span className={`logo ${n.cls}`}>
              <Icon name={n.icon} />
            </span>
            <span className="t">{n.id === 'fediverse' ? 'Weitere' : n.title}</span>
            <span className="s">{n.sub}</span>
          </Link>
        ))}
        <Link to="/accounts/add?network=rss" className="network-card">
          <span className="logo net-rss">
            <Icon name="rss" />
          </span>
          <span className="t">RSS-Konto</span>
          <span className="s">Blogs, News, Podcasts, YouTube</span>
        </Link>
      </div>
    </div>
  );
}

/** Startseite: gemeinsamer Feed + Tabs für eigene Mixe und einzelne Konten (wie die Feed-Tabs bei Bluesky) */
export function HomePage() {
  const { mixId, accountId, rssAccountId } = useParams();
  const navigate = useNavigate();
  const accounts = useAccounts((s) => s.accounts);
  const rssFeeds = useRss((s) => s.feeds);
  const rssAccounts = useRss((s) => s.accounts);
  const rssAccount = rssAccountId ? rssAccounts.find((r) => r.id === rssAccountId) : undefined;
  const hideRead = useSettings((s) => s.rssHideRead);
  const { mixes, hiddenTabs } = useMixes();
  const allMix = useAllMix();
  const menu = useMenu();

  const active = accountId ? `acc:${accountId}` : rssAccountId ? `rss:${rssAccountId}` : (mixId ?? ALL_MIX_ID);
  const mix = accountId || rssAccountId ? undefined : mixId ? mixes.find((m) => m.id === mixId) : allMix;
  const accountIds = accounts.map((a) => a.id);
  const rssIds = rssFeeds.map((f) => f.id);

  const tabOrder = useMixes((s) => s.tabOrder);
  const setTabOrder = useMixes((s) => s.setTabOrder);
  const unsortedTabs: TabDef[] = [
    { id: ALL_MIX_ID, label: 'Alles', to: '/' },
    ...mixes.filter((m) => !hiddenTabs.includes(m.id)).map((m) => ({ id: m.id, label: m.name, to: `/mix/${m.id}` })),
    ...accounts
      .filter((a) => !hiddenTabs.includes(`acc:${a.id}`))
      .map((a) => {
        const short = a.handle.split(/[@.]/)[0];
        const clash = accounts.filter((x) => x.handle.split(/[@.]/)[0] === short && networkOf(x) === networkOf(a)).length > 1;
        return { id: `acc:${a.id}`, label: clash ? a.handle : short, to: `/home/${a.id}`, color: a.color, icon: NETWORK_ICON[networkOf(a)], title: `@${a.handle}` };
      }),
    ...rssAccounts
      .filter((r) => !hiddenTabs.includes(`rss:${r.id}`))
      .map((r) => ({ id: `rss:${r.id}`, label: r.name, to: `/home-rss/${r.id}`, color: r.color, icon: 'rss', title: `RSS-Konto „${r.name}“` })),
  ];  const tabs = sortByOrder(unsortedTabs, tabOrder);


  const sources = useMemo(() => {
    if (accountId) return [toMergeSource({ type: 'account', accountId, feedId: 'home' })];
    if (rssAccountId) return feedsOf(rssFeeds, rssAccounts, rssAccountId).map((f) => toMergeSource({ type: 'rss', feedId: f.id }));
    if (!mix) return [];
    const server = { excludeReplies: mix.showReplies === false, excludeReposts: mix.showReposts === false };
    return resolveMixSources(mix, accountIds, rssIds).map((r) => toMergeSource(r, server));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, rssAccountId, mix?.id, JSON.stringify(mix?.sources), mix?.includeAllAccounts, mix?.includeAllRss, accountIds.join(), rssIds.join()]);
  // Pixelfed-Stories über dem Feed: im gemeinsamen Feed und auf der Seite eines Pixelfed-Kontos
  const storyAccounts = accountId
    ? accounts.filter((a) => a.id === accountId && isPixelfed(a)).map((a) => a.id)
    : rssAccountId
      ? []
      : sources.flatMap((s) => (s.account && isPixelfed(accounts.find((a) => a.id === s.account!.accountId)) ? [s.account.accountId] : []));
  const signature = `${active}|${sources.map((s) => s.key).join(',')}`;

  const title = accountId ? (accounts.find((a) => a.id === accountId)?.displayName ?? 'Konto') : rssAccountId ? (rssAccount?.name ?? 'RSS-Konto') : (mix?.name ?? 'Feed');
  useTitle(accountId || mixId || rssAccountId ? title : 'Startseite');

  const settingsMenu = (e: React.MouseEvent<HTMLElement>) =>
    menu.open(e, [
      { icon: 'plus', label: 'Feeds kombinieren …', onClick: () => navigate('/feeds/new') },
      { icon: 'edit', label: 'Diesen Mix bearbeiten', onClick: () => navigate(`/feeds/edit/${mixId}`), hidden: !mixId },
      { icon: 'sliders', label: 'Feeds verwalten', onClick: () => navigate('/feeds') },
      { icon: 'settings', label: 'Feed-Einstellungen', onClick: () => navigate('/settings#feeds') },
    ]);

  const noContent = !accounts.length && !rssFeeds.length;

  return (
    <>
      <PageHeader
        title={
          <span className="row" style={{ gap: 8 }}>
            <img src="/icon.svg" alt="" width={26} height={26} style={{ borderRadius: 7 }} className="mobile-only" />
            {accountId ? (
              <>
                <Avatar src={accounts.find((a) => a.id === accountId)?.avatar} size={26} network={networkOf(accounts.find((a) => a.id === accountId) ?? { protocol: 'atproto', software: 'bluesky' })} /> {title}
              </>
            ) : (
              'Startseite'
            )}
          </span>
        }
        right={
          <button className="icon-btn" onClick={settingsMenu} aria-label="Feed-Optionen">
            <Icon name="sliders" />
          </button>
        }
      >
        {!noContent && <Tabs tabs={tabs} active={active} onReorder={setTabOrder} />}
      </PageHeader>
      {noContent ? (
        <Welcome />
      ) : mix || accountId || rssAccount ? (
        <FeedView
          rememberPosition
          sources={sources}
          signature={signature}
          showSource={!accountId && sources.length > 1}
          filter={
            accountId
              ? undefined
              : rssAccountId
              ? { hideReadRss: hideRead }
              : { showReposts: mix?.showReposts !== false, showReplies: mix?.showReplies !== false, mediaOnly: mix?.mediaOnly, hideReadRss: hideRead }
          }
          header={storyAccounts.length ? <StoriesBar accountIds={storyAccounts} /> : undefined}
          emptyTitle="Hier ist noch nichts"
          emptyText={mix && !sources.length ? 'Diesem Feed sind keine Quellen zugeordnet.' : 'Folge mehr Leuten oder füge weitere Quellen hinzu.'}
        />
      ) : (
        <div className="empty">
          <h3>Feed nicht gefunden</h3>
          <Link to="/">Zur Startseite</Link>
        </div>
      )}
      {menu.node}
    </>
  );
}

/** Einzelner Feed eines Kontos (Startseite, Lokal, Liste, Custom Feed, Hashtag …) */
export function AccountFeedPage() {
  const { accountId = '', feedId = '' } = useParams();
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  const fid = decodeURIComponent(feedId);
  const feeds = useQuery({ queryKey: ['feeds', accountId], queryFn: () => getClient(accountId).listFeeds(), enabled: !!account, staleTime: 5 * 60_000 });
  const gen = useQuery({
    queryKey: ['generator', accountId, fid],
    queryFn: () => getClient(accountId).getFeedGenerator!(fid),
    enabled: !!account && fid.startsWith('at://') && fid.includes('.feed.generator'),
  });
  const info = useQuery({
    queryKey: ['feedInfo', accountId, fid],
    queryFn: async () => (await getClient(accountId).getFeedInfo?.(fid)) ?? null,
    enabled: !!account && !!getClient(accountId).getFeedInfo,
  });
  const desc = feeds.data?.find((f) => f.id === fid);
  const name = info.data?.name ?? desc?.name ?? gen.data?.name ?? feedName(fid);
  useTitle(name);
  const sources = useMemo(() => (account ? [toMergeSource({ type: 'account', accountId, feedId: fid })] : []), [accountId, fid, account]);

  if (!account) return <PageHeader title="Konto nicht gefunden" back />;
  const subscribable = info.data?.subscribed !== undefined;
  const saveable = subscribable || (fid.startsWith('at://') && (apiFamily(account) === 'bsky' || apiFamily(account) === 'spark'));
  const saved = subscribable ? !!info.data?.subscribed : (gen.data?.saved ?? !!desc);
  const description = info.data?.description || gen.data?.description || desc?.description;

  return (
    <>
      <PageHeader
        back
        title={name}
        subtitle={`@${account.handle}`}
        right={
          saveable && (
            <button
              className={`btn sm ${saved ? 'outline' : 'primary'}`}
              onClick={async () => {
                try {
                  const c = getClient(accountId);
                  if (subscribable) await c.subscribeFeed!(fid, !saved);
                  else await c.saveFeedGenerator!(fid, !saved);
                } catch (e) {
                  toast(errorMessage(e), 'error');
                }
                feeds.refetch();
                gen.refetch();
                info.refetch();
              }}
            >
              <Icon name={saved ? 'check' : 'plus'} size={16} />{' '}
              {subscribable ? (saved ? 'Abonniert' : 'Abonnieren') : saved ? 'Gespeichert' : 'Speichern'}
            </button>
          )
        }
      />
      {description && <div className="section small muted">{description}</div>}
      <SkylightDiscoverToggle accountId={accountId} feedUri={fid} />
      <FeedView rememberPosition sources={sources} signature={`${accountId}|${fid}`} />
    </>
  );
}

/** Skylight: eigenen Custom Feed in Skylight auffindbar machen (social.skylight.feed.discover) */
function SkylightDiscoverToggle({ accountId, feedUri }: { accountId: string; feedUri: string }) {
  const client = getClient(accountId);
  const own = client instanceof SkylightClient && client.isOwnFeed(feedUri);
  const q = useQuery({
    queryKey: ['skylightDiscover', accountId, feedUri],
    queryFn: () => (client as SkylightClient).getFeedDiscoverable(feedUri),
    enabled: own,
  });
  if (!own || q.data === undefined) return null;
  return (
    <SettingRow title="In Skylight auffindbar" desc="Dein Feed erscheint in der Feed-Auswahl von Skylight.">
      <Switch
        checked={q.data}
        label="In Skylight auffindbar"
        onChange={async (on) => {
          try {
            await (client as SkylightClient).setFeedDiscoverable(feedUri, on);
            q.refetch();
          } catch (e) {
            toast(errorMessage(e), 'error');
          }
        }}
      />
    </SettingRow>
  );
}

function feedName(id: string): string {
  if (id === 'home') return 'Startseite';
  if (id === 'local') return 'Lokal';
  if (id === 'federated') return 'Föderiert';
  if (id === 'bookmarks') return 'Lesezeichen';
  if (id === 'likes') return 'Likes';
  if (id === 'trending') return 'Im Trend';
  if (id === 'foryou') return 'Für dich';
  if (id === 'stories') return 'Stories';
  if (id === 'live') return 'Live';
  if (id === 'discover') return 'Entdecken';
  if (id.startsWith('tag:')) return `#${id.slice(4)}`;
  return 'Feed';
}

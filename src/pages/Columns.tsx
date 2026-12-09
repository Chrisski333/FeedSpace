import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { useRss } from '../state/rss';
import { ALL_MIX_ID, useMixes } from '../state/mixes';
import { useColumns, type ColumnDef, type ColumnWidth, type NewColumn } from '../state/columns';
import { useSettings } from '../state/settings';
import { FeedView, resolveMixSources, toMergeSource } from '../components/Feed';
import { Avatar, Modal, useMenu } from '../components/ui';
import { getClient } from '../api/registry';
import { NETWORK_ICON, networkOf } from '../lib/sources';
import { useTitle } from '../lib/hooks';
import { scrollToTop } from '../lib/feedEvents';
import { useAllMix } from './Home';
import { NotificationsPage } from './Notifications';

const WIDTHS: Record<ColumnWidth, number> = { narrow: 320, normal: 400, wide: 520 };

/** Spaltenansicht wie TweetDeck/Phanpy: mehrere Feeds nebeneinander */
export function ColumnsPage() {
  useTitle('Spalten');
  const accounts = useAccounts((s) => s.accounts);
  const { columns, width, ensureDefaults, setWidth } = useColumns();
  const [adding, setAdding] = useState(false);
  const menu = useMenu();

  useEffect(() => {
    if (accounts.length) ensureDefaults(accounts.map((a) => a.id));
  }, [accounts, ensureDefaults]);

  return (
    <div className="columns-page" style={{ ['--col-w' as string]: `${WIDTHS[width]}px` }}>
      <div className="columns-scroller">
        {columns.map((c, i) => (
          <Column key={c.id} col={c} first={i === 0} last={i === columns.length - 1} />
        ))}
        <div className="column column-add">
          <button className="btn primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={18} /> Spalte hinzufügen
          </button>
          <button
            className="btn sm ghost mt"
            onClick={(e) =>
              menu.open(e, [
                { header: true, label: 'Spaltenbreite' },
                ...(['narrow', 'normal', 'wide'] as ColumnWidth[]).map((w) => ({
                  icon: width === w ? 'check' : undefined,
                  label: w === 'narrow' ? 'Schmal' : w === 'normal' ? 'Normal' : 'Breit',
                  onClick: () => setWidth(w),
                })),
              ])
            }
          >
            <Icon name="sliders" size={16} /> Breite
          </button>
        </div>
      </div>
      {adding && <AddColumnDialog onClose={() => setAdding(false)} />}
      {menu.node}
    </div>
  );
}

function useColumnTitle(col: ColumnDef): { title: string; sub?: string; icon?: string; avatar?: string; network?: ReturnType<typeof networkOf> } {
  const accounts = useAccounts((s) => s.accounts);
  const mixes = useMixes((s) => s.mixes);
  if (col.kind === 'notifications') return { title: 'Mitteilungen', icon: 'bell' };
  if (col.kind === 'mix') {
    if (col.mixId === ALL_MIX_ID) return { title: 'Alles', icon: 'all-feeds' };
    const m = mixes.find((x) => x.id === col.mixId);
    return { title: m?.name ?? 'Feed (gelöscht)', icon: m?.icon ?? 'mix' };
  }
  const a = accounts.find((x) => x.id === col.accountId);
  return {
    title: col.feedId === 'home' ? 'Startseite' : (col.name ?? 'Feed'),
    sub: a ? `@${a.handle}` : 'Konto entfernt',
    avatar: a?.avatar,
    network: a ? networkOf(a) : undefined,
  };
}

function Column({ col, first, last }: { col: ColumnDef; first: boolean; last: boolean }) {
  const { remove, move } = useColumns();
  const head = useColumnTitle(col);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [nonce, setNonce] = useState(0);
  return (
    <section className="column" aria-label={head.title}>
      <header className="column-head">
        <button className="column-title" onClick={() => scrollToTop(bodyRef.current?.firstElementChild ?? null, true)} title="Nach oben">
          {head.avatar !== undefined || head.network ? (
            <Avatar src={head.avatar} size={26} network={head.network} />
          ) : (
            <span className="feed-tile sm">
              <Icon name={head.icon ?? 'feed'} size={16} />
            </span>
          )}
          <span className="who">
            <span className="t">{head.title}</span>
            {head.sub && <span className="s">{head.sub}</span>}
          </span>
        </button>
        <button className="icon-btn sm" onClick={() => setNonce((n) => n + 1)} aria-label="Neu laden" title="Neu laden">
          <Icon name="refresh" size={16} />
        </button>
        <button className="icon-btn sm" disabled={first} onClick={() => move(col.id, -1)} aria-label="Nach links">
          <Icon name="chevron-left" size={16} />
        </button>
        <button className="icon-btn sm" disabled={last} onClick={() => move(col.id, 1)} aria-label="Nach rechts">
          <Icon name="chevron-right" size={16} />
        </button>
        <button className="icon-btn sm" onClick={() => remove(col.id)} aria-label="Spalte entfernen">
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="column-body" ref={bodyRef} data-scroll-root>
        <ColumnContent key={nonce} col={col} />
      </div>
    </section>
  );
}

function ColumnContent({ col }: { col: ColumnDef }) {
  const accounts = useAccounts((s) => s.accounts);
  const rssFeeds = useRss((s) => s.feeds);
  const mixes = useMixes((s) => s.mixes);
  const allMix = useAllMix();
  const hideRead = useSettings((s) => s.rssHideRead);
  const mix = col.kind === 'mix' ? (col.mixId === ALL_MIX_ID ? allMix : mixes.find((m) => m.id === col.mixId)) : undefined;
  const accountIds = accounts.map((a) => a.id).join();
  const rssIds = rssFeeds.map((f) => f.id).join();
  const sources = useMemo(() => {
    if (col.kind === 'feed') return accounts.some((a) => a.id === col.accountId) ? [toMergeSource({ type: 'account', accountId: col.accountId, feedId: col.feedId })] : [];
    if (col.kind === 'mix' && mix) return resolveMixSources(mix, accountIds.split(',').filter(Boolean), rssIds.split(',').filter(Boolean)).map((r) => toMergeSource(r));
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [col, mix?.id, JSON.stringify(mix?.sources), mix?.includeAllAccounts, mix?.includeAllRss, accountIds, rssIds]);

  if (col.kind === 'notifications') return <NotificationsPage embedded />;
  return (
    <FeedView
      rememberPosition
      sources={sources}
      signature={`col|${col.id}|${sources.map((s) => s.key).join(',')}`}
      showSource={col.kind === 'mix' && sources.length > 1}
      filter={mix ? { showReposts: mix.showReposts !== false, showReplies: mix.showReplies !== false, mediaOnly: mix.mediaOnly, hideReadRss: hideRead } : undefined}
      emptyTitle="Hier ist noch nichts"
    />
  );
}

function AddColumnDialog({ onClose }: { onClose: () => void }) {
  const accounts = useAccounts((s) => s.accounts);
  const mixes = useMixes((s) => s.mixes);
  const add = useColumns((s) => s.add);
  const feeds = useQueries({
    queries: accounts.map((a) => ({ queryKey: ['feeds', a.id], queryFn: () => getClient(a.id).listFeeds(), staleTime: 5 * 60_000 })),
  });
  const pick = (c: NewColumn) => {
    add(c);
    onClose();
  };
  return (
    <Modal title="Spalte hinzufügen" onClose={onClose}>
      <div className="field-label">Allgemein</div>
      <button className="feed-row" onClick={() => pick({ kind: 'mix', mixId: ALL_MIX_ID })}>
        <span className="feed-tile">
          <Icon name="all-feeds" />
        </span>
        <span className="t">Alles</span>
      </button>
      <button className="feed-row" onClick={() => pick({ kind: 'notifications' })}>
        <span className="feed-tile">
          <Icon name="bell" />
        </span>
        <span className="t">Mitteilungen aller Konten</span>
      </button>
      {mixes.length > 0 && <div className="field-label mt">Kombinierte Feeds</div>}
      {mixes.map((m) => (
        <button key={m.id} className="feed-row" onClick={() => pick({ kind: 'mix', mixId: m.id })}>
          <span className="feed-tile">
            <Icon name={m.icon} />
          </span>
          <span className="t">{m.name}</span>
        </button>
      ))}
      {accounts.map((a, i) => (
        <div key={a.id}>
          <div className="field-label mt row" style={{ gap: 6 }}>
            <Icon name={NETWORK_ICON[networkOf(a)]} size={14} /> @{a.handle}
          </div>
          {(feeds[i].data ?? [{ id: 'home', name: 'Startseite', kind: 'home' as const }]).map((f) => (
            <button key={f.id} className="feed-row" onClick={() => pick({ kind: 'feed', accountId: a.id, feedId: f.id, name: f.name })}>
              <span className="feed-tile" style={f.avatar ? { background: 'none' } : undefined}>
                {f.avatar ? <img src={f.avatar} alt="" /> : <Icon name={f.id === 'home' ? 'home' : 'feed'} />}
              </span>
              <span className="t">{f.id === 'home' ? 'Startseite' : f.name}</span>
            </button>
          ))}
        </div>
      ))}
    </Modal>
  );
}

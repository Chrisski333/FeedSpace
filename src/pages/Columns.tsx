import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { feedsOf, useRss } from '../state/rss';
import { ALL_MIX_ID, useMixes } from '../state/mixes';
import { COLUMN_MAX_W, COLUMN_MIN_W, useColumns, type ColumnDef, type ColumnWidth, type NewColumn } from '../state/columns';
import { useSettings } from '../state/settings';
import { FeedView, resolveMixSources, toMergeSource } from '../components/Feed';
import { Avatar, Modal, RssAvatar, useMenu } from '../components/ui';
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

  const scroller = useHorizontalScroll(columns.length + width + columns.map((c) => c.width ?? '').join());

  return (
    <div className="columns-page" style={{ ['--col-w' as string]: `${WIDTHS[width]}px` }}>
      {scroller.canLeft && (
        <button className="columns-nav left" onClick={() => scroller.by(-1)} aria-label="Zu den Spalten links blättern" title="Nach links blättern">
          <Icon name="chevron-left" />
        </button>
      )}
      {scroller.canRight && (
        <button className="columns-nav right" onClick={() => scroller.by(1)} aria-label="Zu den Spalten rechts blättern" title="Nach rechts blättern">
          <Icon name="chevron-right" />
        </button>
      )}
      <div className="columns-scroller" ref={scroller.ref} tabIndex={-1}>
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
                { header: true, label: 'Breite aller Spalten' },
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

/**
 * Seitliches Blättern in der Spaltenansicht: Pfeil-Schaltflächen an den Rändern,
 * Mausrad über Spaltenköpfen (und überall mit gedrückter Umschalttaste) sowie
 * Alt+Pfeiltasten. Die horizontale Bildlaufleiste bleibt sichtbar.
 */
function useHorizontalScroll(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ canLeft: false, canRight: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setEdges({ canLeft: el.scrollLeft > 4, canRight: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      by(e.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    // Über Spaltenköpfen und freier Fläche blättert das senkrechte Mausrad seitlich
    // (nativ und nicht passiv, damit preventDefault wirkt)
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const target = e.target as HTMLElement;
      if (e.shiftKey || target.closest('.column-head, .column-add') || target === el) {
        el.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', update);
      ro.disconnect();
      window.removeEventListener('keydown', onKey);
    };
  }, [dep]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = () => {
    const col = ref.current?.querySelector<HTMLElement>('.column');
    return col ? col.offsetWidth : 400;
  };
  const by = (dir: -1 | 1) => ref.current?.scrollBy({ left: dir * step(), behavior: 'smooth' });
  return { ref, ...edges, by };
}

function useColumnTitle(col: ColumnDef): { title: string; sub?: string; icon?: string; avatar?: string; network?: ReturnType<typeof networkOf> } {
  const accounts = useAccounts((s) => s.accounts);
  const mixes = useMixes((s) => s.mixes);
  const rssAccounts = useRss((s) => s.accounts);
  if (col.kind === 'notifications') return { title: 'Mitteilungen', icon: 'bell' };
  if (col.kind === 'rss') {
    const r = rssAccounts.find((x) => x.id === col.rssAccountId);
    return { title: r?.name ?? 'RSS-Konto (entfernt)', sub: 'RSS-Konto', icon: 'rss' };
  }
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

const PRESETS: { label: string; w: number | undefined }[] = [
  { label: 'Allgemeine Breite', w: undefined },
  { label: 'Schmal', w: WIDTHS.narrow },
  { label: 'Normal', w: WIDTHS.normal },
  { label: 'Breit', w: WIDTHS.wide },
  { label: 'Sehr breit', w: 720 },
];

/** Ziehgriff am rechten Spaltenrand: Maus/Touch ziehen, Pfeiltasten, Doppelklick = zurücksetzen */
function ResizeHandle({ col, title }: { col: ColumnDef; title: string }) {
  const setColumnWidth = useColumns((s) => s.setColumnWidth);
  const [dragging, setDragging] = useState(false);
  const current = (el: HTMLElement) => el.parentElement?.getBoundingClientRect().width ?? WIDTHS.normal;
  return (
    <div
      className={`column-resize${dragging ? ' active' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Breite der Spalte „${title}“ ändern`}
      aria-valuemin={COLUMN_MIN_W}
      aria-valuemax={COLUMN_MAX_W}
      aria-valuenow={col.width}
      tabIndex={0}
      title="Ziehen, um die Breite zu ändern · Doppelklick: allgemeine Breite"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const startX = e.clientX;
        const startW = current(el);
        setDragging(true);
        const onMove = (ev: PointerEvent) => setColumnWidth(col.id, startW + ev.clientX - startX);
        const onUp = () => {
          setDragging(false);
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerup', onUp);
          el.removeEventListener('pointercancel', onUp);
        };
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', onUp);
        el.addEventListener('pointercancel', onUp);
      }}
      onDoubleClick={() => setColumnWidth(col.id, undefined)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        e.stopPropagation();
        setColumnWidth(col.id, current(e.currentTarget) + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 100 : 20));
      }}
    />
  );
}

function Column({ col, first, last }: { col: ColumnDef; first: boolean; last: boolean }) {
  const { remove, move, setColumnWidth } = useColumns();
  const head = useColumnTitle(col);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [nonce, setNonce] = useState(0);
  const menu = useMenu();
  return (
    <section className="column" aria-label={head.title} style={col.width ? { width: col.width } : undefined}>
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
        <button
          className="icon-btn sm"
          aria-label="Spaltenbreite"
          title="Spaltenbreite"
          onClick={(e) =>
            menu.open(e, [
              { header: true, label: 'Breite dieser Spalte' },
              ...PRESETS.map((p) => ({
                icon: col.width === p.w ? 'check' : undefined,
                label: p.label,
                onClick: () => setColumnWidth(col.id, p.w),
              })),
            ])
          }
        >
          <Icon name="sliders" size={16} />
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
      <ResizeHandle col={col} title={head.title} />
      {menu.node}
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
    if (col.kind === 'rss') {
      const { feeds, accounts: ra } = useRss.getState();
      return feedsOf(feeds, ra, col.rssAccountId).map((f) => toMergeSource({ type: 'rss', feedId: f.id }));
    }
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
      showSource={(col.kind === 'mix' || col.kind === 'rss') && sources.length > 1}
      filter={col.kind === 'rss' ? { hideReadRss: hideRead } : mix ? { showReposts: mix.showReposts !== false, showReplies: mix.showReplies !== false, mediaOnly: mix.mediaOnly, hideReadRss: hideRead } : undefined}
      emptyTitle="Hier ist noch nichts"
    />
  );
}

function AddColumnDialog({ onClose }: { onClose: () => void }) {
  const accounts = useAccounts((s) => s.accounts);
  const mixes = useMixes((s) => s.mixes);
  const rssAccounts = useRss((s) => s.accounts);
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
      {rssAccounts.length > 0 && <div className="field-label mt">RSS-Konten</div>}
      {rssAccounts.map((r) => (
        <button key={r.id} className="feed-row" onClick={() => pick({ kind: 'rss', rssAccountId: r.id })}>
          <RssAvatar size={40} color={r.color} />
          <span className="t">{r.name}</span>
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

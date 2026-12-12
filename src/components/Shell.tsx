import { useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { useMixes } from '../state/mixes';
import { useUi } from '../state/ui';
import { useRss } from '../state/rss';
import { useUnreadMessages, useUnreadNotifications } from '../lib/hooks';
import { networkOf } from '../lib/sources';
import { getClient } from '../api/registry';
import { compactNumber } from '../lib/time';
import { profilePath, tagPath } from '../lib/routes';
import { requestFeedRefresh } from '../lib/feedEvents';
import { useDragSort } from '../lib/dragSort';
import { Avatar, Sparkline, RssAvatar } from './ui';

interface NavItem {
  to: string;
  icon: string;
  activeIcon?: string;
  label: string;
  badge?: number;
  end?: boolean;
}

function useNavItems(): NavItem[] {
  const notif = useUnreadNotifications().total;
  const dms = useUnreadMessages();
  return [
    { to: '/', icon: 'home', activeIcon: 'home-fill', label: 'Startseite', end: true },
    { to: '/columns', icon: 'grid', label: 'Spalten' },
    { to: '/search', icon: 'search', activeIcon: 'search-fill', label: 'Suche' },
    { to: '/explore', icon: 'compass', activeIcon: 'compass-fill', label: 'Entdecken' },
    { to: '/notifications', icon: 'bell', activeIcon: 'bell-fill', label: 'Mitteilungen', badge: notif },
    { to: '/messages', icon: 'chat', activeIcon: 'chat-fill', label: 'Nachrichten', badge: dms },
    { to: '/feeds', icon: 'feed', label: 'Feeds' },
    { to: '/lists', icon: 'list', label: 'Listen' },
    { to: '/bookmarks', icon: 'bookmark', activeIcon: 'bookmark-fill', label: 'Lesezeichen' },
    { to: '/accounts', icon: 'user', activeIcon: 'user-fill', label: 'Konten' },
    { to: '/settings', icon: 'settings', activeIcon: 'settings-fill', label: 'Einstellungen' },
  ];
}

/** Erneuter Klick auf „Startseite“, während sie schon angezeigt wird: neu laden und nach oben */
function useHomeReclick() {
  const location = useLocation();
  return (to: string, e: React.MouseEvent) => {
    if (to === '/' && location.pathname === '/') {
      e.preventDefault();
      requestFeedRefresh();
    }
  };
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const items = useNavItems();
  const reclick = useHomeReclick();
  return (
    <>
      {items.map((it) => (
        <NavLink
          key={it.to}
          to={it.to}
          end={it.end}
          className={({ isActive }) => `navlink${isActive ? ' active' : ''}`}
          onClick={(e) => {
            reclick(it.to, e);
            onNavigate?.();
          }}
          title={it.label}
        >
          {({ isActive }) => (
            <>
              <Icon name={isActive && it.activeIcon ? it.activeIcon : it.icon} />
              {!!it.badge && <span className="badge">{it.badge > 99 ? '99+' : it.badge}</span>}
              <span className="label">{it.label}</span>
            </>
          )}
        </NavLink>
      ))}
    </>
  );
}

function AccountStack({ onNavigate }: { onNavigate?: () => void }) {
  const accounts = useAccounts((s) => s.accounts);
  const reorder = useAccounts((s) => s.reorder);
  // Reihenfolge per Drag-and-Drop ändern
  const sort = useDragSort(
    accounts.map((a) => a.id),
    reorder,
    'y',
  );
  const rssAccounts = useRss((s) => s.accounts);
  const reorderRss = useRss((s) => s.reorderAccounts);
  const rssSort = useDragSort(
    rssAccounts.map((a) => a.id),
    reorderRss,
    'y',
  );
  return (
    <div className="nav-accounts">
      {accounts.map((a) => {
        const { className: dnd, ...drag } = sort.itemProps(a.id);
        return (
          <Link
            key={a.id}
            to={profilePath(a.id, a.userId)}
            className={`navlink${dnd ? ' ' + dnd : ''}`}
            onClick={onNavigate}
            title={`@${a.handle} · zum Umsortieren ziehen`}
            {...drag}
          >
            <Avatar src={a.avatar} name={a.displayName} size={32} network={networkOf(a)} />
            <span className="label ellipsis" style={{ fontSize: '.9rem', minWidth: 0 }}>
              <span className="bold">{a.displayName}</span>
              <br />
              <span className="muted small">@{a.handle}</span>
            </span>
          </Link>
        );
      })}
      {rssAccounts.map((r) => {
        const { className: dnd, ...drag } = rssSort.itemProps(r.id);
        return (
          <NavLink
            key={r.id}
            to={`/rss-account/${r.id}`}
            className={({ isActive }) => `navlink${isActive ? ' active' : ''}${dnd ? ' ' + dnd : ''}`}
            onClick={onNavigate}
            title={`RSS-Konto „${r.name}“ · zum Umsortieren ziehen`}
            {...drag}
          >
            <RssAvatar size={32} color={r.color} />
            <span className="label ellipsis" style={{ fontSize: '.9rem', minWidth: 0 }}>
              <span className="bold">{r.name}</span>
              <br />
              <span className="muted small">RSS-Konto</span>
            </span>
          </NavLink>
        );
      })}
      <Link to="/accounts/add" className="navlink" onClick={onNavigate} title="Konto hinzufügen">
        <Icon name="user-plus" />
        <span className="label">Konto hinzufügen</span>
      </Link>
    </div>
  );
}

function LeftNav() {
  const openComposer = useUi((s) => s.openComposer);
  const reclickBrand = useHomeReclick();
  return (
    <nav className="leftnav" aria-label="Hauptnavigation">
      <Link to="/" className="brand" onClick={(e) => reclickBrand('/', e)}>
        <img src="/icon.svg" alt="" />
        <span className="brand-text">FeedSpace</span>
      </Link>
      <NavLinks />
      <div className="nav-compose">
        <button className="btn primary lg block" onClick={() => openComposer()} title="Neuer Beitrag">
          <Icon name="compose" />
          <span className="label">Neuer Beitrag</span>
        </button>
      </div>
      <AccountStack />
    </nav>
  );
}

function BottomBar() {
  const items = useNavItems();
  const reclick = useHomeReclick();
  const pick = ['/', '/search', '/feeds', '/notifications', '/messages'];
  return (
    <nav className="bottombar" aria-label="Navigation">
      {pick.map((p) => {
        const it = items.find((i) => i.to === p)!;
        return (
          <NavLink key={p} to={p} end={it.end} aria-label={it.label} onClick={(e) => reclick(p, e)}>
            {({ isActive }) => (
              <>
                <Icon name={isActive && it.activeIcon ? it.activeIcon : it.icon} />
                {!!it.badge && <span className="badge">{it.badge > 99 ? '99+' : it.badge}</span>}
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

function Drawer() {
  const open = useUi((s) => s.drawerOpen);
  const setDrawer = useUi((s) => s.setDrawer);
  if (!open) return null;
  const close = () => setDrawer(false);
  return (
    <>
      <div className="drawer-backdrop" onClick={close} />
      <nav className="drawer" aria-label="Menü">
        <Link to="/" className="brand" onClick={close}>
          <img src="/icon.svg" alt="" />
          <span className="brand-text">FeedSpace</span>
        </Link>
        <NavLinks onNavigate={close} />
        <AccountStack onNavigate={close} />
      </nav>
    </>
  );
}

function SearchBox() {
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <div className="input-group">
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Suchen" aria-label="Suchen" />
      </div>
    </form>
  );
}

function Trends() {
  const accounts = useAccounts((s) => s.accounts);
  const acc = accounts.find((a) => a.protocol === 'activitypub' && a.software !== 'pixelfed') ?? accounts[0];
  const q = useQuery({
    queryKey: ['trends', acc?.id],
    queryFn: () => getClient(acc!.id).getTrends(),
    enabled: !!acc,
    staleTime: 10 * 60_000,
    retry: false,
  });
  if (!acc || !q.data?.length) return null;
  return (
    <div className="side-card">
      <h3>Im Trend</h3>
      {q.data.slice(0, 8).map((t, i) => {
        const to =
          t.kind === 'tag'
            ? tagPath(acc.id, t.name)
            : t.feedUri
              ? `/feed/${acc.id}/${encodeURIComponent(t.feedUri)}`
              : t.kind === 'link'
                ? undefined
                : `/search?q=${encodeURIComponent(t.name)}`;
        const content = (
          <>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="ellipsis bold">{t.kind === 'tag' ? `#${t.name}` : t.name}</div>
              <div className="sub">
                {t.uses ? `${compactNumber(t.uses)} Beiträge` : t.description ?? ''}
                {t.accounts ? ` · ${compactNumber(t.accounts)} Personen` : ''}
              </div>
            </div>
            {t.history && <Sparkline values={t.history} />}
          </>
        );
        return to ? (
          <Link key={i} to={to} className="side-link">
            {content}
          </Link>
        ) : (
          <a key={i} href={t.url} target="_blank" rel="noopener noreferrer" className="side-link">
            {content}
          </a>
        );
      })}
      <Link to="/explore" className="side-link small" style={{ color: 'var(--brand)' }}>
        Mehr entdecken
      </Link>
    </div>
  );
}

function MyFeeds() {
  const mixes = useMixes((s) => s.mixes);
  return (
    <div className="side-card">
      <h3>Meine Feeds</h3>
      <Link to="/" className="side-link">
        <Icon name="all-feeds" /> Alles zusammen
      </Link>
      {mixes.map((m) => (
        <Link key={m.id} to={`/mix/${m.id}`} className="side-link">
          <Icon name={m.icon} /> <span className="ellipsis">{m.name}</span>
        </Link>
      ))}
      <Link to="/feeds/new" className="side-link" style={{ color: 'var(--brand)' }}>
        <Icon name="plus" /> Feed kombinieren
      </Link>
    </div>
  );
}

function RightBar() {
  const { pathname } = useLocation();
  return (
    <aside className="rightbar" aria-label="Seitenleiste">
      {!pathname.startsWith('/search') && <SearchBox />}
      <MyFeeds />
      <Trends />
      <div className="side-footer">
        <Link to="/settings">Einstellungen</Link>
        <a href="/icons/set/index.html" target="_blank">
          Iconset
        </a>
        <Link to="/about">Über FeedSpace</Link>
        <span>GPL-3.0</span>
      </div>
    </aside>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const openComposer = useUi((s) => s.openComposer);
  const columns = useLocation().pathname === '/columns';
  return (
    <div className={`shell${columns ? ' columns-mode' : ''}`}>
      <LeftNav />
      <main className="main" id="main">
        {children}
      </main>
      <RightBar />
      <BottomBar />
      <Drawer />
      <button className="fab" onClick={() => openComposer()} aria-label="Neuer Beitrag">
        <Icon name="compose" size={26} />
      </button>
    </div>
  );
}

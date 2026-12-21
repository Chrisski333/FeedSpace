import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { RssFeed, UPost } from '../api/types';
import { findFeeds, getRssPage, parseOpml, toOpml, invalidateRss, type FeedCandidate } from '../api/rss';
import { Icon } from '../icons/Icon';
import { feedsOf, rssOptionsFor, useRss } from '../state/rss';
import { useSettings } from '../state/settings';
import { errorMessage, toast, useUi } from '../state/ui';
import { uid, nextColor } from '../lib/id';
import { hostOf } from '../lib/http';
import { fullTime } from '../lib/time';
import { cachedRssPost, rememberRssPost, sharePost, toggleBookmark } from '../lib/actions';
import { useTitle } from '../lib/hooks';
import { requestFeedRefresh } from '../lib/feedEvents';
import { FeedView, toMergeSource } from '../components/Feed';
import { Avatar, Empty, ErrorBox, Loading, Modal, PageHeader, Spinner, Tabs, useConfirm, useMenu, usePrompt } from '../components/ui';
import { RichText } from '../components/RichText';
import { MediaGrid } from '../components/Media';
import { LinkCard } from '../components/Embeds';

function faviconFor(url: string): string | undefined {
  try {
    return `${new URL(url).origin}/favicon.ico`;
  } catch {
    return undefined;
  }
}

export function addRssFeed(c: FeedCandidate, accountId?: string): RssFeed {
  const store = useRss.getState();
  const target = accountId ?? store.accounts[0]?.id ?? store.addAccount('RSS-Feeds').id;
  const feed: RssFeed = {
    id: uid('rss_'),
    url: c.url,
    title: c.feed?.title || c.title || hostOf(c.url),
    siteUrl: c.feed?.siteUrl,
    description: c.feed?.description,
    icon: c.feed?.icon ?? faviconFor(c.feed?.siteUrl ?? c.url),
    color: nextColor(store.feeds.map((f) => f.color)),
    addedAt: new Date().toISOString(),
    accountId: target,
  };
  store.add(feed);
  return feed;
}

export const rssAccountPath = (id: string) => `/rss-account/${id}`;

/** Vorschläge für Namen neuer RSS-Konten */
const NAME_IDEAS = ['Nachrichten', 'Sport', 'Technik', 'Wissenschaft', 'Podcasts', 'Blogs', 'Videos'];

/** Neues RSS-Konto anlegen (aus „Konto hinzufügen“) */
export function CreateRssAccount() {
  const [name, setName] = useState('');
  const navigate = useNavigate();
  const accounts = useRss((s) => s.accounts);
  const create = () => {
    const acc = useRss.getState().addAccount(name);
    toast(`RSS-Konto „${acc.name}“ angelegt`, 'success');
    navigate(`${rssAccountPath(acc.id)}?add=1`, { replace: true });
  };
  return (
    <form
      className="pad"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) create();
      }}
    >
      <div className="row" style={{ marginBottom: 16 }}>
        <span className="feed-tile net-rss">
          <Icon name="rss" />
        </span>
        <div>
          <div className="bold">RSS-Konto anlegen</div>
          <div className="small muted">
            In einem RSS-Konto sammelst du Feeds von Blogs, Nachrichtenseiten, Podcasts oder YouTube-Kanälen. Mit mehreren Konten hältst du Ordnung – zum Beispiel eines für
            Nachrichten und eines für Sport. Eine Anmeldung ist nicht nötig.
          </div>
        </div>
      </div>
      <div className="field">
        <label htmlFor="rss-acc-name">Name des Kontos</label>
        <input id="rss-acc-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Nachrichten" maxLength={60} autoFocus />
      </div>
      <div className="chips">
        {NAME_IDEAS.filter((n) => !accounts.some((a) => a.name === n)).map((n) => (
          <button type="button" key={n} className={`chip${name === n ? ' active' : ''}`} onClick={() => setName(n)}>
            {n}
          </button>
        ))}
      </div>
      <button className="btn primary block mt" disabled={!name.trim()}>
        <Icon name="plus" size={18} /> Konto anlegen
      </button>
    </form>
  );
}

function AddFeedDialog({ accountId, onClose }: { accountId?: string; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [candidates, setCandidates] = useState<FeedCandidate[] | null>(null);
  const accounts = useRss((s) => s.accounts);
  const [target, setTarget] = useState(accountId ?? accounts[0]?.id ?? '');
  const navigate = useNavigate();

  const subscribe = (c: FeedCandidate) => {
    const f = addRssFeed(c, target || undefined);
    toast(`„${f.title}“ abonniert`, 'success');
    onClose();
    navigate(`/rss/${f.id}`);
  };

  const search = async () => {
    setBusy(true);
    setError(null);
    setCandidates(null);
    try {
      let found = await findFeeds(url);
      // Nur ein Feed auf der Webseite gefunden → direkt laden und abonnieren
      if (found.length === 1 && !found[0].feed) found = await findFeeds(found[0].url);
      if (found.length === 1 && found[0].feed) return subscribe(found[0]);
      setCandidates(found);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="RSS-Feed abonnieren" size="sm" onClose={onClose}>
      <form
        className="modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim()) search();
        }}
      >
        <div className="field">
          <label htmlFor="rss-url">Adresse eines Feeds oder einer Webseite</label>
          <input id="rss-url" className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com oder …/feed.xml" autoFocus inputMode="url" />
          <span className="hint">Feeds werden automatisch erkannt – auch für YouTube-Kanäle, Podcasts, Reddit, GitHub-Releases, Bluesky- und Mastodon-Profile.</span>
        </div>
        {accounts.length > 1 && (
          <div className="field">
            <label htmlFor="rss-target">RSS-Konto</label>
            <select id="rss-target" className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {error ? <ErrorBox error={error} /> : null}
        {candidates && (
          <div className="stack">
            <div className="field-label">Gefundene Feeds</div>
            {candidates.map((c) => (
              <button
                type="button"
                key={c.url}
                className="feed-row"
                style={{ border: '1px solid var(--line)', borderRadius: 12 }}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const all = await findFeeds(c.url);
                    subscribe(all[0]);
                  } catch (e) {
                    setError(e);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <span className="feed-tile net-rss">
                  <Icon name="rss" />
                </span>
                <div className="who" style={{ textAlign: 'left' }}>
                  <div className="t">{c.title || hostOf(c.url)}</div>
                  <div className="s ellipsis">{c.url}</div>
                </div>
              </button>
            ))}
          </div>
        )}
        <div className="row mt" style={{ justifyContent: 'flex-end' }}>
          <button className="btn primary" disabled={busy || !url.trim()}>
            {busy ? <Spinner small /> : <Icon name="search" size={18} />} Feed suchen
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Seite eines RSS-Kontos */
export function RssAccountPage() {
  const { rssAccountId = '' } = useParams();
  return <RssPage key={rssAccountId} accountId={rssAccountId} />;
}

/**
 * Artikel und Abos – entweder eines RSS-Kontos oder (ohne accountId) aller
 * RSS-Konten zusammen, dann mit einem Reiter je Konto.
 */
export function RssPage({ accountId }: { accountId?: string } = {}) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { feeds: allFeeds, accounts, remove, markAllRead, update, updateAccount, removeAccount } = useRss();
  const account = accountId ? accounts.find((a) => a.id === accountId) : undefined;
  useTitle(account?.name ?? 'RSS-Feeds');
  const hideRead = useSettings((s) => s.rssHideRead);
  const setSettings = useSettings((s) => s.set);
  const [tab, setTab] = useState<string>('all');
  const [nonce, setNonce] = useState(0);
  const [adding, setAdding] = useState(params.get('add') === '1');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const menu = useMenu();
  const { confirm, node } = useConfirm();
  const prompt = usePrompt();
  const feeds = accountId ? feedsOf(allFeeds, accounts, accountId) : allFeeds;

  useEffect(() => {
    if (params.get('add') === '1') setAdding(true);
  }, [params]);

  const visibleFeeds = tab === 'all' || tab === 'manage' ? feeds : feedsOf(allFeeds, accounts, tab);
  const sources = useMemo(() => visibleFeeds.map((f) => toMergeSource({ type: 'rss', feedId: f.id })), [visibleFeeds.map((f) => f.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (accountId && !account) return <PageHeader back title="RSS-Konto nicht gefunden" />;

  const importOpml = async (file: File) => {
    try {
      const entries = parseOpml(await file.text());
      const store = useRss.getState();
      let n = 0;
      for (const e of entries) {
        // Ohne festes Ziel: Ordner der OPML-Datei werden zu RSS-Konten
        const target = accountId ?? (e.folder ? (store.accounts.find((a) => a.name === e.folder) ?? store.addAccount(e.folder)).id : undefined);
        const resolved = target ?? useRss.getState().accounts[0]?.id;
        if (useRss.getState().feeds.some((f) => f.url === e.url && f.accountId === resolved)) continue;
        addRssFeed({ url: e.url, title: e.title, feed: { title: e.title, siteUrl: e.siteUrl, items: [] } }, target);
        n++;
      }
      toast(`${n} Feeds importiert`, 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const exportOpml = () => {
    const named = feeds.map((f) => ({ ...f, folder: accountId ? undefined : accounts.find((a) => a.id === (f.accountId ?? accounts[0]?.id))?.name }));
    const blob = new Blob([toOpml(named)], { type: 'text/x-opml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `feedspace-${(account?.name ?? 'feeds').toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-')}.opml`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const rename = async () => {
    if (!account) return;
    const v = await prompt.ask('RSS-Konto umbenennen', 'Name des Kontos', account.name);
    if (v?.trim()) updateAccount(account.id, { name: v.trim() });
  };

  const removeThis = async () => {
    if (!account) return;
    const n = feeds.length;
    if (!(await confirm(`RSS-Konto „${account.name}“ entfernen?${n ? ` Seine ${n} ${n === 1 ? 'Abo wird' : 'Abos werden'} ebenfalls entfernt.` : ''}`, 'Entfernen', true))) return;
    removeAccount(account.id);
    toast('RSS-Konto entfernt', 'success');
    navigate('/accounts');
  };

  const options = (e: React.MouseEvent<HTMLElement>) =>
    menu.open(e, [
      { icon: 'plus', label: 'Feed abonnieren', onClick: () => setAdding(true) },
      { icon: hideRead ? 'eye' : 'eye-off', label: hideRead ? 'Gelesene anzeigen' : 'Gelesene ausblenden', onClick: () => setSettings({ rssHideRead: !hideRead }) },
      { icon: 'refresh', label: 'Alle aktualisieren', onClick: () => (invalidateRss(), setNonce((n) => n + 1)) },
      { separator: true, label: '' },
      { icon: 'upload', label: 'OPML importieren', onClick: () => document.getElementById('opml-input')?.click() },
      { icon: 'download', label: 'OPML exportieren', onClick: exportOpml, hidden: !feeds.length },
      ...(account
        ? [
            { separator: true, label: '' },
            { icon: 'settings', label: 'Einstellungen des Kontos …', onClick: () => setSettingsOpen(true) },
            { icon: 'edit', label: 'Konto umbenennen …', onClick: rename },
            { icon: 'trash', label: 'RSS-Konto entfernen …', danger: true, onClick: removeThis },
          ]
        : []),
    ]);

  const moveMenu = (e: React.MouseEvent<HTMLElement>, f: RssFeed) =>
    menu.open(e, [
      { header: true, label: 'In RSS-Konto verschieben' },
      ...accounts.map((a) => ({
        icon: (f.accountId ?? accounts[0]?.id) === a.id ? 'check' : 'rss',
        label: a.name,
        onClick: () => {
          update(f.id, { accountId: a.id });
          toast(`„${f.title}“ ist jetzt in „${a.name}“`, 'success');
        },
      })),
      { icon: 'plus', label: 'Neues RSS-Konto …', onClick: async () => {
        const v = await prompt.ask('Neues RSS-Konto', 'Name des Kontos', '');
        if (v?.trim()) update(f.id, { accountId: useRss.getState().addAccount(v).id });
      } },
    ]);

  return (
    <>
      <PageHeader
        back={!!accountId}
        title={
          account ? (
            <span className="row">
              <span className="rss-account-dot" style={{ background: account.color }} /> <span className="ellipsis">{account.name}</span>
            </span>
          ) : (
            'RSS-Feeds'
          )
        }
        subtitle={account ? `RSS-Konto · ${feeds.length} ${feeds.length === 1 ? 'Abo' : 'Abos'}` : undefined}
        right={
          <>
            <button className="icon-btn" onClick={() => setAdding(true)} aria-label="Feed hinzufügen" title="Feed abonnieren">
              <Icon name="plus" />
            </button>
            <button className="icon-btn" onClick={options} aria-label="Optionen">
              <Icon name="more" />
            </button>
          </>
        }
      >
        {feeds.length > 0 && (
          <Tabs
            active={tab}
            onChange={setTab}
            tabs={[
              { id: 'all', label: 'Alle Artikel' },
              ...(accountId ? [] : accounts.map((a) => ({ id: a.id, label: a.name, color: a.color }))),
              { id: 'manage', label: `Abos (${feeds.length})` },
            ]}
          />
        )}
      </PageHeader>
      <input
        id="opml-input"
        type="file"
        accept=".opml,.xml,text/xml,text/x-opml"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) importOpml(f);
          e.target.value = '';
        }}
      />
      {!accountId && !accounts.length && (
        <Empty title="Noch keine RSS-Konten" icon="rss">
          <p>Lege ein RSS-Konto an, um Blogs, Nachrichtenseiten, Podcasts oder YouTube-Kanäle zu abonnieren – gern mehrere, etwa für Nachrichten und Sport.</p>
          <Link className="btn primary" to="/accounts/add?network=rss">
            <Icon name="plus" size={18} /> RSS-Konto anlegen
          </Link>
        </Empty>
      )}
      {(accountId || accounts.length > 0) && !feeds.length && (
        <Empty title="Noch keine Feeds" icon="rss">
          <p>Abonniere Blogs, Nachrichtenseiten, Podcasts oder YouTube-Kanäle. Artikel erscheinen auf Wunsch auch im gemeinsamen Feed.</p>
          <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => setAdding(true)}>
              <Icon name="plus" size={18} /> Feed abonnieren
            </button>
            <button className="btn outline" onClick={() => document.getElementById('opml-input')?.click()}>
              <Icon name="upload" size={18} /> OPML importieren
            </button>
          </div>
        </Empty>
      )}
      {tab === 'manage' ? (
        feeds.map((f) => {
          const acc = accounts.find((a) => a.id === (f.accountId ?? accounts[0]?.id));
          return (
            <div key={f.id} className="feed-row">
              <Link to={`/rss/${f.id}`} className="row grow" style={{ color: 'inherit', gap: 12, minWidth: 0 }}>
                <Avatar src={f.icon} name={f.title} size={40} square />
                <div className="who">
                  <div className="t row" style={{ gap: 6 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: f.color, flex: 'none' }} />
                    <span className="ellipsis">{f.title}</span>
                  </div>
                  <div className="s ellipsis">
                    {!accountId && acc ? `${acc.name} · ` : ''}
                    {f.url}
                  </div>
                </div>
              </Link>
              {accounts.length > 0 && (
                <button className="icon-btn sm" aria-label="In anderes RSS-Konto verschieben" title="In anderes RSS-Konto verschieben" onClick={(e) => moveMenu(e, f)}>
                  <Icon name="folder" size={18} />
                </button>
              )}
              <button
                className="icon-btn sm"
                aria-label="Umbenennen"
                title="Umbenennen"
                onClick={async () => {
                  const v = await prompt.ask('Umbenennen', 'Name des Feeds', f.title);
                  if (v?.trim()) update(f.id, { title: v.trim() });
                }}
              >
                <Icon name="edit" size={18} />
              </button>
              <button className="icon-btn sm" aria-label="Abo beenden" title="Abo beenden" onClick={async () => (await confirm(`„${f.title}“ nicht mehr abonnieren?`, 'Entfernen', true)) && remove(f.id)}>
                <Icon name="trash" size={18} />
              </button>
            </div>
          );
        })
      ) : feeds.length > 0 ? (
        <FeedView
          sources={sources}
          signature={`rss|${accountId ?? ''}|${tab}|${nonce}|${sources.map((s) => s.key).join()}`}
          showSource
          filter={{ hideReadRss: hideRead }}
          emptyTitle="Keine Artikel"
          header={
            <div className="row" style={{ padding: '8px 16px', justifyContent: 'flex-end' }}>
              <MarkAllRead feeds={visibleFeeds} onDone={(keys) => markAllRead(keys)} />
            </div>
          }
        />
      ) : null}
      {adding && (
        <AddFeedDialog
          accountId={accountId ?? (tab !== 'all' && tab !== 'manage' ? tab : undefined)}
          onClose={() => {
            setAdding(false);
            if (params.get('add')) setParams({}, { replace: true });
          }}
        />
      )}
      {settingsOpen && account && <RssAccountSettingsDialog accountId={account.id} onClose={() => setSettingsOpen(false)} />}
      {menu.node}
      {node}
      {prompt.node}
    </>
  );
}

/** Einstellungen je RSS-Konto: Reihenfolge und Umgang mit überarbeiteten Artikeln */
export function RssAccountSettingsDialog({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const account = useRss((s) => s.accounts.find((a) => a.id === accountId));
  const updateAccount = useRss((s) => s.updateAccount);
  const [name, setName] = useState(account?.name ?? '');
  const [sortBy, setSortBy] = useState<'date' | 'received'>(account?.sortBy ?? 'date');
  const [reportRevisions, setReportRevisions] = useState(account?.reportRevisions !== false);
  if (!account) return null;
  const save = () => {
    updateAccount(account.id, { name: name.trim() || account.name, sortBy, reportRevisions });
    // Feeds mit den neuen Einstellungen neu einsortieren
    invalidateRss();
    requestFeedRefresh();
    toast('Einstellungen gespeichert', 'success');
    onClose();
  };
  const SORTS = [
    {
      id: 'date' as const,
      label: 'Nach Datum der Artikel',
      desc: 'Wie vom Feed angegeben. Vordatierte Artikel stehen bis zu ihrem Datum dort, wo sie entdeckt wurden; Artikel, deren Datum der Feed nur neu setzt, bleiben an ihrer Stelle.',
    },
    {
      id: 'received' as const,
      label: 'Nach Empfangszeit',
      desc: 'Neue Artikel erscheinen oben, sobald FeedSpace sie abruft – auch wenn ihr Datum älter ist. So entgeht dir nichts, das ein Feed nachträglich oder rückdatiert veröffentlicht. Das Datum des Artikels wird weiterhin angezeigt.',
    },
  ];
  return (
    <Modal
      title="Einstellungen des RSS-Kontos"
      size="sm"
      onClose={onClose}
      footer={
        <button className="btn primary" onClick={save}>
          Speichern
        </button>
      }
    >
      <div className="modal-body">
        <div className="field">
          <label htmlFor="rss-acc-settings-name">Name</label>
          <input id="rss-acc-settings-name" className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="bold" style={{ marginBottom: 6 }}>
            Reihenfolge
          </legend>
          <div className="stack">
            {SORTS.map((o) => (
              <label key={o.id} className="row" style={{ alignItems: 'flex-start', cursor: 'pointer' }}>
                <input type="radio" name="rss-sort" checked={sortBy === o.id} onChange={() => setSortBy(o.id)} style={{ marginTop: 4 }} />
                <span>
                  <span className="bold">{o.label}</span>
                  <br />
                  <span className="small muted">{o.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="row mt" style={{ alignItems: 'flex-start', cursor: 'pointer' }}>
          <input type="checkbox" checked={reportRevisions} onChange={(e) => setReportRevisions(e.target.checked)} style={{ marginTop: 4 }} />
          <span>
            <span className="bold">Überarbeitete Artikel melden</span>
            <br />
            <span className="small muted">
              Wird ein Artikel deutlich überarbeitet (neuer Titel oder spürbar geänderter Text), rückt er als „Artikel überarbeitet“ wieder nach oben und gilt wieder als
              ungelesen – höchstens einmal pro Stunde. Kleine Korrekturen lösen das nicht aus. Abschalten, wenn ein Feed ständig Kleinigkeiten ändert.
            </span>
          </span>
        </label>
        <p className="hint">Die Einstellungen gelten für alle Feeds dieses Kontos – auch in kombinierten Feeds und Spalten.</p>
      </div>
    </Modal>
  );
}

function MarkAllRead({ feeds, onDone }: { feeds: RssFeed[]; onDone: (keys: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn sm ghost"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const keys: string[] = [];
        await Promise.all(
          feeds.map(async (f) => {
            let cursor: string | undefined;
            for (let i = 0; i < 10; i++) {
              const p = await getRssPage(f, cursor, undefined, rssOptionsFor(f)).catch(() => null);
              if (!p) break;
              keys.push(...p.items.map((x) => x.key));
              cursor = p.cursor;
              if (!cursor) break;
            }
          }),
        );
        onDone(keys);
        setBusy(false);
        toast('Alles als gelesen markiert', 'success');
      }}
    >
      {busy ? <Spinner small /> : <Icon name="check" size={16} />} Alle als gelesen markieren
    </button>
  );
}

export function RssFeedPage() {
  const { feedId = '' } = useParams();
  const feed = useRss((s) => s.feeds.find((f) => f.id === feedId));
  const hideRead = useSettings((s) => s.rssHideRead);
  const markAllRead = useRss((s) => s.markAllRead);
  useTitle(feed?.title ?? 'RSS-Feed');
  const sources = useMemo(() => (feed ? [toMergeSource({ type: 'rss', feedId: feed.id })] : []), [feed]);
  if (!feed) return <PageHeader back title="Feed nicht gefunden" />;
  return (
    <>
      <PageHeader
        back
        title={
          <span className="row">
            <Avatar src={feed.icon} name={feed.title} size={26} square /> <span className="ellipsis">{feed.title}</span>
          </span>
        }
        right={
          feed.siteUrl && (
            <a className="icon-btn" href={feed.siteUrl} target="_blank" rel="noopener noreferrer" aria-label="Webseite öffnen">
              <Icon name="external" />
            </a>
          )
        }
      />
      {feed.description && <div className="section small muted">{feed.description}</div>}
      <FeedView
        sources={sources}
        signature={`rss1|${feed.id}`}
        filter={{ hideReadRss: hideRead }}
        header={
          <div className="row" style={{ padding: '8px 16px', justifyContent: 'flex-end' }}>
            <MarkAllRead feeds={[feed]} onDone={markAllRead} />
          </div>
        }
      />
    </>
  );
}

/** Lesemodus für RSS-Artikel – Inhalte, Bilder, Videos und Podcasts direkt in der App */
export function ArticlePage() {
  const { key = '' } = useParams();
  const k = decodeURIComponent(key);
  const feedId = k.split('|')[0];
  const feed = useRss((s) => s.feeds.find((f) => f.id === feedId));
  const saved = useRss((s) => !!s.saved[k]);
  const markRead = useRss((s) => s.markRead);
  const openComposer = useUi((s) => s.openComposer);
  const q = useQuery({
    queryKey: ['article', k],
    queryFn: async (): Promise<UPost> => {
      const c = cachedRssPost(k);
      if (c) return c;
      if (!feed) throw new Error('Artikel nicht gefunden.');
      let cursor: string | undefined;
      for (let i = 0; i < 20; i++) {
        const page = await getRssPage(feed, cursor, undefined, rssOptionsFor(feed));
        const hit = page.items.find((p) => p.key === k);
        if (hit) return hit;
        cursor = page.cursor;
        if (!cursor) break;
      }
      throw new Error('Artikel ist nicht mehr im Feed enthalten.');
    },
  });
  const post = q.data;
  useTitle(post?.title ?? 'Artikel');
  useEffect(() => {
    if (post) {
      rememberRssPost(post);
      markRead(post.key);
    }
  }, [post, markRead]);

  return (
    <>
      <PageHeader
        back
        title={feed?.title ?? 'Artikel'}
        right={
          post && (
            <>
              <button className="icon-btn" onClick={() => toggleBookmark(post)} aria-label="Merken">
                <Icon name={saved ? 'bookmark-fill' : 'bookmark'} />
              </button>
              <button className="icon-btn" onClick={() => openComposer({ text: `${post.title ?? ''}\n${post.url ?? ''}`.trim() })} aria-label="In Beitrag teilen">
                <Icon name="compose" />
              </button>
              <button className="icon-btn" onClick={() => sharePost(post)} aria-label="Teilen">
                <Icon name="share" />
              </button>
            </>
          )
        }
      />
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} />}
      {post && (
        <article className="reader">
          <div className="row small muted">
            <Avatar src={feed?.icon} name={feed?.title} size={22} square />
            <span>{post.author.displayName}</span>
            <span>·</span>
            <time dateTime={post.createdAt}>{fullTime(post.createdAt)}</time>
          </div>
          {post.title && <h1>{post.title}</h1>}
          {post.card && <LinkCard card={post.card} />}
          {post.media.length > 0 && !post.content.html?.includes(post.media[0].url) && (
            <MediaGrid media={post.media} audioMeta={{ title: post.title, subtitle: feed?.title, artwork: feed?.icon, link: post.url }} />
          )}
          <div className="mt">
            <RichText content={post.content} accountId={post.sourceId} />
          </div>
          {post.url && (
            <div className="mt">
              <a className="btn outline" href={post.url} target="_blank" rel="noopener noreferrer">
                <Icon name="external" size={18} /> Original öffnen
              </a>
            </div>
          )}
        </article>
      )}
    </>
  );
}

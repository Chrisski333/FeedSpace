import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { RssFeed, UPost } from '../api/types';
import { findFeeds, getRssPage, parseOpml, toOpml, invalidateRss, type FeedCandidate } from '../api/rss';
import { Icon } from '../icons/Icon';
import { useRss } from '../state/rss';
import { useSettings } from '../state/settings';
import { errorMessage, toast, useUi } from '../state/ui';
import { uid, nextColor } from '../lib/id';
import { hostOf } from '../lib/http';
import { fullTime } from '../lib/time';
import { cachedRssPost, rememberRssPost, sharePost, toggleBookmark } from '../lib/actions';
import { useTitle } from '../lib/hooks';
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

export function addRssFeed(c: FeedCandidate, folder?: string): RssFeed {
  const store = useRss.getState();
  const feed: RssFeed = {
    id: uid('rss_'),
    url: c.url,
    title: c.feed?.title || c.title || hostOf(c.url),
    siteUrl: c.feed?.siteUrl,
    description: c.feed?.description,
    icon: c.feed?.icon ?? faviconFor(c.feed?.siteUrl ?? c.url),
    color: nextColor(store.feeds.map((f) => f.color)),
    addedAt: new Date().toISOString(),
    folder,
  };
  store.add(feed);
  return feed;
}

function AddFeedDialog({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [candidates, setCandidates] = useState<FeedCandidate[] | null>(null);
  const [folder, setFolder] = useState('');
  const navigate = useNavigate();
  // Nur die stabile Feed-Liste aus dem Store lesen und daraus ableiten –
  // ein Selektor, der jedes Mal ein neues Array liefert, erzeugt mit zustand 5 eine Endlosschleife.
  const feeds = useRss((s) => s.feeds);
  const folders = useMemo(() => [...new Set(feeds.map((f) => f.folder).filter(Boolean) as string[])], [feeds]);

  const search = async () => {
    setBusy(true);
    setError(null);
    setCandidates(null);
    try {
      let found = await findFeeds(url);
      // Nur ein Feed auf der Webseite gefunden → direkt laden und abonnieren
      if (found.length === 1 && !found[0].feed) found = await findFeeds(found[0].url);
      if (found.length === 1 && found[0].feed) {
        const f = addRssFeed(found[0], folder || undefined);
        toast(`„${f.title}“ abonniert`, 'success');
        onClose();
        navigate(`/rss/${f.id}`);
        return;
      }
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
        <div className="field">
          <label htmlFor="rss-folder">Ordner (optional)</label>
          <input id="rss-folder" className="input" list="rss-folders" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="z. B. Nachrichten, Tech, Podcasts" />
          <datalist id="rss-folders">
            {folders.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </div>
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
                    const f = addRssFeed(all[0], folder || undefined);
                    toast(`„${f.title}“ abonniert`, 'success');
                    onClose();
                    navigate(`/rss/${f.id}`);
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

/** Übersicht: alle RSS-Artikel, Ordner, Verwaltung, OPML */
export function RssPage() {
  useTitle('RSS-Feeds');
  const [params, setParams] = useSearchParams();
  const { feeds, remove, markAllRead, update } = useRss();
  const hideRead = useSettings((s) => s.rssHideRead);
  const setSettings = useSettings((s) => s.set);
  const [tab, setTab] = useState<string>('all');
  const [nonce, setNonce] = useState(0);
  const [adding, setAdding] = useState(params.get('add') === '1');
  const menu = useMenu();
  const { confirm, node } = useConfirm();
  const prompt = usePrompt();
  const folders = [...new Set(feeds.map((f) => f.folder).filter(Boolean) as string[])];

  useEffect(() => {
    if (params.get('add') === '1') setAdding(true);
  }, [params]);

  const visibleFeeds = tab === 'all' || tab === 'manage' ? feeds : feeds.filter((f) => f.folder === tab);
  const sources = useMemo(() => visibleFeeds.map((f) => toMergeSource({ type: 'rss', feedId: f.id })), [visibleFeeds.map((f) => f.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const importOpml = async (file: File) => {
    try {
      const entries = parseOpml(await file.text());
      let n = 0;
      for (const e of entries) {
        if (useRss.getState().feeds.some((f) => f.url === e.url)) continue;
        addRssFeed({ url: e.url, title: e.title, feed: { title: e.title, siteUrl: e.siteUrl, items: [] } }, e.folder);
        n++;
      }
      toast(`${n} Feeds importiert`, 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const exportOpml = () => {
    const blob = new Blob([toOpml(feeds)], { type: 'text/x-opml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'feedspace-feeds.opml';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const options = (e: React.MouseEvent<HTMLElement>) =>
    menu.open(e, [
      { icon: 'plus', label: 'Feed abonnieren', onClick: () => setAdding(true) },
      { icon: hideRead ? 'eye' : 'eye-off', label: hideRead ? 'Gelesene anzeigen' : 'Gelesene ausblenden', onClick: () => setSettings({ rssHideRead: !hideRead }) },
      { icon: 'refresh', label: 'Alle aktualisieren', onClick: () => (invalidateRss(), setNonce((n) => n + 1)) },
      { separator: true, label: '' },
      { icon: 'upload', label: 'OPML importieren', onClick: () => document.getElementById('opml-input')?.click() },
      { icon: 'download', label: 'OPML exportieren', onClick: exportOpml, hidden: !feeds.length },
    ]);

  return (
    <>
      <PageHeader
        title="RSS-Feeds"
        right={
          <>
            <button className="icon-btn" onClick={() => setAdding(true)} aria-label="Feed hinzufügen">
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
            tabs={[{ id: 'all', label: 'Alle Artikel' }, ...folders.map((f) => ({ id: f, label: f })), { id: 'manage', label: `Abos (${feeds.length})` }]}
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
      {!feeds.length && (
        <Empty title="Noch keine RSS-Feeds" icon="rss">
          <p>Abonniere Blogs, Nachrichtenseiten, Podcasts oder YouTube-Kanäle. Artikel erscheinen auf Wunsch auch im gemeinsamen Feed.</p>
          <div className="row" style={{ justifyContent: 'center' }}>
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
        feeds.map((f) => (
          <div key={f.id} className="feed-row">
            <Link to={`/rss/${f.id}`} className="row grow" style={{ color: 'inherit', gap: 12 }}>
              <Avatar src={f.icon} name={f.title} size={40} square />
              <div className="who">
                <div className="t row" style={{ gap: 6 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: f.color }} />
                  {f.title}
                </div>
                <div className="s ellipsis">
                  {f.folder ? `${f.folder} · ` : ''}
                  {f.url}
                </div>
              </div>
            </Link>
            <button
              className="icon-btn sm"
              aria-label="Ordner ändern"
              onClick={async () => {
                const v = await prompt.ask('Ordner', 'Ordner für diesen Feed (leer = keiner)', f.folder ?? '');
                if (v !== null) update(f.id, { folder: v.trim() || undefined });
              }}
            >
              <Icon name="folder" size={18} />
            </button>
            <button
              className="icon-btn sm"
              aria-label="Umbenennen"
              onClick={async () => {
                const v = await prompt.ask('Umbenennen', 'Name des Feeds', f.title);
                if (v?.trim()) update(f.id, { title: v.trim() });
              }}
            >
              <Icon name="edit" size={18} />
            </button>
            <button className="icon-btn sm" aria-label="Abo beenden" onClick={async () => (await confirm(`„${f.title}“ nicht mehr abonnieren?`, 'Entfernen', true)) && remove(f.id)}>
              <Icon name="trash" size={18} />
            </button>
          </div>
        ))
      ) : feeds.length > 0 ? (
        <FeedView
          sources={sources}
          signature={`rss|${tab}|${nonce}|${sources.map((s) => s.key).join()}`}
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
          onClose={() => {
            setAdding(false);
            if (params.get('add')) setParams({}, { replace: true });
          }}
        />
      )}
      {menu.node}
      {node}
      {prompt.node}
    </>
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
              const p = await getRssPage(f, cursor).catch(() => null);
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
        const page = await getRssPage(feed, cursor);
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

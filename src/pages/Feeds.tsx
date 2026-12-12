import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { feedsOf, useRss } from '../state/rss';
import { useMixes, sourceKey, type Mix, type SourceRef } from '../state/mixes';
import { feedTerms, getClient, hasFeedSearch } from '../api/registry';
import { useQueryClient } from '@tanstack/react-query';
import { networkOf } from '../lib/sources';
import { feedPath } from '../lib/routes';
import { uid } from '../lib/id';
import { useDebounced, useTitle } from '../lib/hooks';
import { errorMessage, toast } from '../state/ui';
import { Avatar, Empty, ErrorBox, Loading, PageHeader, Switch, useConfirm, RssAvatar } from '../components/ui';
import type { FeedDescriptor } from '../api/types';

const FEED_ICONS: Record<FeedDescriptor['kind'], string> = {
  home: 'home',
  local: 'users',
  federated: 'globe',
  list: 'list',
  generator: 'feed',
  hashtag: 'hashtag',
  bookmarks: 'bookmark',
  likes: 'heart',
  trending: 'trending',
  discover: 'compass',
  author: 'user',
  rss: 'rss',
};

const MIX_ICONS = ['all-feeds', 'sparkle', 'star', 'feed', 'mix', 'layers', 'globe', 'users', 'heart', 'image', 'video', 'headphones', 'article', 'rss', 'hashtag', 'compass', 'camera', 'palette', 'trending'];

export function FeedsPage() {
  useTitle('Feeds');
  const accounts = useAccounts((s) => s.accounts);
  const rssFeeds = useRss((s) => s.feeds);
  const rssAccounts = useRss((s) => s.accounts);
  const { mixes, remove, move, hiddenTabs, toggleTab } = useMixes();
  const navigate = useNavigate();
  const { confirm, node } = useConfirm();
  const queries = useQueries({
    queries: accounts.map((a) => ({ queryKey: ['feeds', a.id], queryFn: () => getClient(a.id).listFeeds(), staleTime: 5 * 60_000 })),
  });
  return (
    <>
      <PageHeader
        title="Feeds"
        right={
          <button className="btn sm primary" onClick={() => navigate('/feeds/new')}>
            <Icon name="plus" size={16} /> Kombinieren
          </button>
        }
      />
      <div className="info-box">
        <Icon name="mix" size={20} />
        <div>
          Kombiniere beliebige Konten, Listen, Custom Feeds und RSS-Feeds zu einem gemeinsamen Feed. Er erscheint als Tab auf der Startseite.
        </div>
      </div>
      <div className="section-title">Kombinierte Feeds</div>
      <Link to="/" className="feed-row">
        <span className="feed-tile">
          <Icon name="all-feeds" />
        </span>
        <div className="who">
          <div className="t">Alles</div>
          <div className="s">Startseiten aller Konten und alle RSS-Feeds</div>
        </div>
      </Link>
      {mixes.map((m, i) => (
        <div key={m.id} className="feed-row">
          <Link to={`/mix/${m.id}`} className="row grow" style={{ color: 'inherit', gap: 12 }}>
            <span className="feed-tile">
              <Icon name={m.icon} />
            </span>
            <div className="who">
              <div className="t">{m.name}</div>
              <div className="s">{describeMix(m, accounts.length, rssFeeds.length)}</div>
            </div>
          </Link>
          <button className="icon-btn sm" title={hiddenTabs.includes(m.id) ? 'Auf Startseite anzeigen' : 'Von Startseite ausblenden'} onClick={() => toggleTab(m.id)}>
            <Icon name={hiddenTabs.includes(m.id) ? 'eye-off' : 'eye'} size={18} />
          </button>
          <button className="icon-btn sm" disabled={i === 0} onClick={() => move(m.id, -1)} aria-label="Nach oben">
            <Icon name="chevron-up" size={18} />
          </button>
          <button className="icon-btn sm" disabled={i === mixes.length - 1} onClick={() => move(m.id, 1)} aria-label="Nach unten">
            <Icon name="chevron-down" size={18} />
          </button>
          <button className="icon-btn sm" onClick={() => navigate(`/feeds/edit/${m.id}`)} aria-label="Bearbeiten">
            <Icon name="edit" size={18} />
          </button>
          <button
            className="icon-btn sm"
            onClick={async () => (await confirm(`„${m.name}“ löschen?`, 'Löschen', true)) && remove(m.id)}
            aria-label="Löschen"
          >
            <Icon name="trash" size={18} />
          </button>
        </div>
      ))}

      {accounts.map((a, i) => {
        const q = queries[i];
        return (
          <div key={a.id}>
            <div className="section-title row">
              <Avatar src={a.avatar} size={20} network={networkOf(a)} /> @{a.handle}
              <span className="grow" />
              <button className="btn sm ghost" onClick={() => toggleTab(`acc:${a.id}`)} style={{ textTransform: 'none', letterSpacing: 0 }}>
                <Icon name={hiddenTabs.includes(`acc:${a.id}`) ? 'eye-off' : 'eye'} size={16} /> Tab
              </button>
            </div>
            {q.isLoading && <Loading />}
            {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
            {q.data?.map((f) => (
              <Link key={f.id} to={feedPath(a.id, f.id)} className="feed-row">
                <span className="feed-tile" style={f.avatar ? { background: 'none' } : undefined}>
                  {f.avatar ? <img src={f.avatar} alt="" /> : <Icon name={FEED_ICONS[f.kind]} />}
                </span>
                <div className="who">
                  <div className="t">{f.name}</div>
                  {f.description && <div className="s ellipsis">{f.description}</div>}
                </div>
                {f.pinned && <Icon name="pin" size={16} className="muted" />}
              </Link>
            ))}
            {hasFeedSearch(a) && <FeedDiscovery accountId={a.id} />}
            {a.software === 'peertube' && (
              <Link to={`/live/${a.id}`} className="feed-row" style={{ color: 'var(--brand)' }}>
                <span className="feed-tile" style={{ background: 'var(--bg-active)', color: 'var(--brand)' }}>
                  <Icon name="video" />
                </span>
                <span className="t">Livestream starten …</span>
              </Link>
            )}
          </div>
        );
      })}
      <div className="section-title">RSS</div>
      {rssAccounts.map((r) => {
        const n = feedsOf(rssFeeds, rssAccounts, r.id).length;
        return (
          <div key={r.id} className="feed-row">
            <Link to={`/rss-account/${r.id}`} className="row grow" style={{ color: 'inherit', gap: 12, minWidth: 0 }}>
              <RssAvatar size={40} color={r.color} />
              <div className="who">
                <div className="t">{r.name}</div>
                <div className="s">
                  RSS-Konto · {n} {n === 1 ? 'Abo' : 'Abos'}
                </div>
              </div>
            </Link>
            <button className="icon-btn sm" title={hiddenTabs.includes(`rss:${r.id}`) ? 'Auf Startseite anzeigen' : 'Von Startseite ausblenden'} onClick={() => toggleTab(`rss:${r.id}`)}>
              <Icon name={hiddenTabs.includes(`rss:${r.id}`) ? 'eye-off' : 'eye'} size={18} />
            </button>
          </div>
        );
      })}
      {rssAccounts.length > 1 && (
        <Link to="/rss" className="feed-row">
          <span className="feed-tile net-rss">
            <Icon name="rss" />
          </span>
          <div className="who">
            <div className="t">Alle RSS-Artikel</div>
            <div className="s">{rssFeeds.length} Abonnements aus allen RSS-Konten</div>
          </div>
        </Link>
      )}
      <Link to="/accounts/add?network=rss" className="feed-row">
        <span className="feed-tile">
          <Icon name="plus" />
        </span>
        <div className="who">
          <div className="t">RSS-Konto anlegen</div>
        </div>
      </Link>
      {node}
    </>
  );
}

function describeMix(m: Mix, nAcc: number, nRss: number): string {
  const parts: string[] = [];
  if (m.includeAllAccounts) parts.push(`alle ${nAcc} Konten`);
  if (m.includeAllRss) parts.push(`alle ${nRss} RSS-Feeds`);
  const acc = m.sources.filter((s) => s.type === 'account').length;
  const rss = m.sources.filter((s) => s.type === 'rss').length;
  const rssAcc = m.sources.filter((s) => s.type === 'rssAccount').length;
  if (rssAcc) parts.push(`${rssAcc} RSS-Konto${rssAcc > 1 ? 'en' : ''}`);
  if (acc) parts.push(`${acc} Konto-Feed${acc > 1 ? 's' : ''}`);
  if (rss) parts.push(`${rss} RSS-Feed${rss > 1 ? 's' : ''}`);
  if (m.mediaOnly) parts.push('nur Medien');
  return parts.join(' · ') || 'Keine Quellen';
}

/** Custom Feeds (Bluesky, Spark) bzw. Communities (Lemmy, PieFed) suchen und speichern */
function FeedDiscovery({ accountId }: { accountId: string }) {
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  const terms = feedTerms(account);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const query = useDebounced(q, 400);
  const res = useQuery({
    queryKey: ['feedSearch', accountId, query],
    queryFn: () => getClient(accountId).searchFeedGenerators!(query),
    enabled: open,
  });
  if (!open)
    return (
      <button className="feed-row" style={{ width: '100%', color: 'var(--brand)' }} onClick={() => setOpen(true)}>
        <span className="feed-tile" style={{ background: 'var(--bg-active)', color: 'var(--brand)' }}>
          <Icon name="search" />
        </span>
        <span className="t">{terms.discover}</span>
      </button>
    );
  return (
    <div className="section">
      <div className="input-group">
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={terms.search} autoFocus />
      </div>
      {res.isLoading && <Loading />}
      {res.data?.map((g) => (
        <div key={g.uri} className="feed-row" style={{ padding: '10px 0' }}>
          <Link to={feedPath(accountId, g.uri)} className="row grow" style={{ color: 'inherit', gap: 12 }}>
            <span className="feed-tile" style={g.avatar ? { background: 'none' } : undefined}>
              {g.avatar ? <img src={g.avatar} alt="" /> : <Icon name="feed" />}
            </span>
            <div className="who">
              <div className="t">{g.name}</div>
              <div className="s">
                {g.creator ? `von @${g.creator} · ` : ''}
                {g.likeCount ?? 0} {terms.count}
              </div>
              {g.description && <div className="s" style={{ WebkitLineClamp: 2, display: '-webkit-box', WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{g.description}</div>}
            </div>
          </Link>
          {terms.canSave && (
            <button
              className={`btn sm ${g.saved ? 'ghost' : 'outline'}`}
              disabled={g.saved}
              title={g.saved ? terms.saved : undefined}
              onClick={async () => {
                try {
                  await getClient(accountId).saveFeedGenerator!(g.uri, true);
                  toast(`„${g.name}“ ${terms.saved}`, 'success');
                  qc.invalidateQueries({ queryKey: ['feeds', accountId] });
                  qc.invalidateQueries({ queryKey: ['feedSearch', accountId] });
                } catch (e) {
                  toast(errorMessage(e), 'error');
                }
              }}
            >
              <Icon name={g.saved ? 'check' : 'plus'} size={16} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** Editor für kombinierte Feeds („Mixe“) */
export function MixEditorPage() {
  const { mixId } = useParams();
  const navigate = useNavigate();
  const existing = useMixes((s) => s.mixes.find((m) => m.id === mixId));
  const add = useMixes((s) => s.add);
  const update = useMixes((s) => s.update);
  const accounts = useAccounts((s) => s.accounts);
  const rssAccounts = useRss((s) => s.accounts);
  const rssFeeds = useRss((s) => s.feeds);
  const [mix, setMix] = useState<Mix>(
    existing ?? { id: uid('mix_'), name: '', icon: 'mix', sources: [], showReposts: true, showReplies: true, mediaOnly: false },
  );
  useTitle(existing ? 'Feed bearbeiten' : 'Feeds kombinieren');
  const queries = useQueries({
    queries: accounts.map((a) => ({ queryKey: ['feeds', a.id], queryFn: () => getClient(a.id).listFeeds(), staleTime: 5 * 60_000 })),
  });

  const has = (s: SourceRef) => mix.sources.some((x) => sourceKey(x) === sourceKey(s));
  const toggle = (s: SourceRef) =>
    setMix((m) => ({ ...m, sources: has(s) ? m.sources.filter((x) => sourceKey(x) !== sourceKey(s)) : [...m.sources, s] }));

  const save = () => {
    if (!mix.name.trim()) return toast('Bitte gib einen Namen ein.', 'error');
    if (!mix.sources.length && !mix.includeAllAccounts && !mix.includeAllRss) return toast('Bitte wähle mindestens eine Quelle.', 'error');
    if (existing) update(mix.id, mix);
    else add(mix);
    navigate(`/mix/${mix.id}`);
  };

  return (
    <>
      <PageHeader
        back
        title={existing ? 'Feed bearbeiten' : 'Feeds kombinieren'}
        right={
          <button className="btn primary sm" onClick={save}>
            Speichern
          </button>
        }
      />
      <div className="section">
        <div className="field">
          <label htmlFor="mix-name">Name</label>
          <input id="mix-name" className="input" value={mix.name} onChange={(e) => setMix({ ...mix, name: e.target.value })} placeholder="z. B. Fotografie, News, Freunde" autoFocus />
        </div>
        <div className="field-label">Symbol</div>
        <div className="chips mt" style={{ marginBottom: 6 }}>
          {MIX_ICONS.map((ic) => (
            <button key={ic} className={`icon-btn${mix.icon === ic ? ' chip active' : ''}`} onClick={() => setMix({ ...mix, icon: ic })} aria-label={ic} style={{ border: mix.icon === ic ? undefined : '1px solid var(--line)' }}>
              <Icon name={ic} />
            </button>
          ))}
        </div>
      </div>
      <div className="section-title">Optionen</div>
      <label className="setting-row">
        <div className="text">
          <div className="title">Reposts/Boosts anzeigen</div>
        </div>
        <Switch checked={mix.showReposts !== false} onChange={(v) => setMix({ ...mix, showReposts: v })} />
      </label>
      <label className="setting-row">
        <div className="text">
          <div className="title">Antworten anzeigen</div>
        </div>
        <Switch checked={mix.showReplies !== false} onChange={(v) => setMix({ ...mix, showReplies: v })} />
      </label>
      <label className="setting-row">
        <div className="text">
          <div className="title">Nur Beiträge mit Medien</div>
          <div className="desc">Bilder, Videos, Audio und eingebettete Player</div>
        </div>
        <Switch checked={!!mix.mediaOnly} onChange={(v) => setMix({ ...mix, mediaOnly: v })} />
      </label>
      <label className="setting-row">
        <div className="text">
          <div className="title">Alle Konten automatisch</div>
          <div className="desc">Startseiten aller (auch künftig hinzugefügter) Konten</div>
        </div>
        <Switch checked={!!mix.includeAllAccounts} onChange={(v) => setMix({ ...mix, includeAllAccounts: v })} />
      </label>
      <label className="setting-row">
        <div className="text">
          <div className="title">Alle RSS-Feeds automatisch</div>
        </div>
        <Switch checked={!!mix.includeAllRss} onChange={(v) => setMix({ ...mix, includeAllRss: v })} />
      </label>

      {accounts.map((a, i) => (
        <div key={a.id}>
          <div className="section-title row">
            <Avatar src={a.avatar} size={20} network={networkOf(a)} /> @{a.handle}
          </div>
          {queries[i].isLoading && <Loading />}
          {queries[i].error && <ErrorBox error={queries[i].error} />}
          {queries[i].data?.map((f) => {
            const ref: SourceRef = { type: 'account', accountId: a.id, feedId: f.id, feedName: f.name };
            return (
              <label key={f.id} className="source-pick">
                <input type="checkbox" checked={has(ref) || (f.id === 'home' && !!mix.includeAllAccounts)} disabled={f.id === 'home' && mix.includeAllAccounts} onChange={() => toggle(ref)} />
                <span className="feed-tile" style={{ width: 32, height: 32, borderRadius: 9, ...(f.avatar ? { background: 'none' } : {}) }}>
                  {f.avatar ? <img src={f.avatar} alt="" /> : <Icon name={FEED_ICONS[f.kind]} size={18} />}
                </span>
                <span className="grow">{f.name}</span>
              </label>
            );
          })}
        </div>
      ))}
      <div className="section-title">RSS-Feeds</div>
      {rssFeeds.length === 0 && (
        <div className="pad small muted">
          Noch keine RSS-Feeds. <Link to="/accounts/add?network=rss">RSS-Konto anlegen</Link>
        </div>
      )}
      {rssAccounts.map((r) => {
        const accRef: SourceRef = { type: 'rssAccount', rssAccountId: r.id };
        const whole = has(accRef) || !!mix.includeAllRss;
        return (
          <div key={r.id}>
            <label className="source-pick">
              <input type="checkbox" checked={whole} disabled={mix.includeAllRss} onChange={() => toggle(accRef)} />
              <RssAvatar size={32} color={r.color} />
              <span className="grow">
                <b>{r.name}</b> <span className="muted small">· ganzes RSS-Konto</span>
              </span>
            </label>
            {feedsOf(rssFeeds, rssAccounts, r.id).map((f) => {
              const ref: SourceRef = { type: 'rss', feedId: f.id };
              return (
                <label key={f.id} className="source-pick" style={{ paddingLeft: 40 }}>
                  <input type="checkbox" checked={has(ref) || whole} disabled={whole} onChange={() => toggle(ref)} />
                  <Avatar src={f.icon} name={f.title} size={28} square />
                  <span className="grow">{f.title}</span>
                </label>
              );
            })}
          </div>
        );
      })}
      {!accounts.length && !rssFeeds.length && <Empty title="Keine Quellen" icon="mix">Füge zuerst Konten oder RSS-Feeds hinzu.</Empty>}
      <div className="pad">
        <button className="btn primary block" onClick={save}>
          Speichern
        </button>
      </div>
    </>
  );
}

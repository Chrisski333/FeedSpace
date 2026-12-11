import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast } from '../state/ui';
import { networkOf } from '../lib/sources';
import { useTitle } from '../lib/hooks';
import { savedRssPosts } from '../lib/actions';
import { useRss } from '../state/rss';
import { Avatar, Empty, ErrorBox, LoadMore, Loading, Modal, PageHeader, Tabs, useConfirm } from '../components/ui';
import { FeedView } from '../components/Feed';
import { PostCard } from '../components/PostCard';
import { ProfileRow } from './Profile';

export function ListsPage() {
  useTitle('Listen');
  const accounts = useAccounts((s) => s.accounts);
  const [creating, setCreating] = useState<string | null>(null);
  const qs = useQueries({ queries: accounts.map((a) => ({ queryKey: ['lists', a.id], queryFn: () => getClient(a.id).getLists() })) });
  return (
    <>
      <PageHeader title="Listen" />
      {!accounts.length && <Empty title="Keine Konten" icon="list" />}
      {accounts.map((a, i) => (
        <div key={a.id}>
          <div className="section-title row">
            <Avatar src={a.avatar} size={20} network={networkOf(a)} /> @{a.handle}
            <span className="grow" />
            <button className="btn sm ghost" style={{ textTransform: 'none', letterSpacing: 0 }} onClick={() => setCreating(a.id)}>
              <Icon name="plus" size={16} /> Neue Liste
            </button>
          </div>
          {qs[i].isLoading && <Loading />}
          {qs[i].error && <ErrorBox error={qs[i].error} />}
          {qs[i].data?.length === 0 && <div className="pad small muted">Noch keine Listen.</div>}
          {qs[i].data?.map((l) => (
            <Link key={l.id} to={`/lists/${a.id}/${encodeURIComponent(l.id)}`} className="feed-row">
              <span className="feed-tile" style={l.avatar ? { background: 'none' } : undefined}>
                {l.avatar ? <img src={l.avatar} alt="" /> : <Icon name={l.purpose === 'moderation' ? 'block' : 'list'} />}
              </span>
              <div className="who">
                <div className="t">{l.name}</div>
                <div className="s">
                  {l.purpose === 'moderation' ? 'Moderationsliste' : 'Liste'}
                  {l.memberCount !== undefined && ` · ${l.memberCount} Mitglieder`}
                  {l.description && ` · ${l.description}`}
                </div>
              </div>
            </Link>
          ))}
        </div>
      ))}
      {creating && <CreateList accountId={creating} onClose={() => setCreating(null)} />}
    </>
  );
}

function CreateList({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [purpose, setPurpose] = useState<'curate' | 'moderation'>('curate');
  const qc = useQueryClient();
  const isBsky = useAccounts((s) => s.accounts.find((a) => a.id === accountId)?.protocol === 'atproto');
  return (
    <Modal
      title="Neue Liste"
      size="sm"
      onClose={onClose}
      footer={
        <button
          className="btn primary"
          disabled={!name.trim()}
          onClick={async () => {
            try {
              await getClient(accountId).createList({ name: name.trim(), description: desc.trim() || undefined, purpose: isBsky ? purpose : undefined });
              qc.invalidateQueries({ queryKey: ['lists', accountId] });
              qc.invalidateQueries({ queryKey: ['feeds', accountId] });
              toast('Liste erstellt', 'success');
              onClose();
            } catch (e) {
              toast(errorMessage(e), 'error');
            }
          }}
        >
          Erstellen
        </button>
      }
    >
      <div className="modal-body">
        <div className="field">
          <label htmlFor="list-name">Name</label>
          <input id="list-name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        {isBsky && (
          <div className="field">
            <label>Art der Liste</label>
            <div className="chips">
              <button className={`chip${purpose === 'curate' ? ' active' : ''}`} onClick={() => setPurpose('curate')}>
                <Icon name="list" size={14} /> Kuratiert – als Feed lesen
              </button>
              <button className={`chip${purpose === 'moderation' ? ' active' : ''}`} onClick={() => setPurpose('moderation')}>
                <Icon name="block" size={14} /> Moderation – gemeinsam stummschalten/blockieren
              </button>
            </div>
          </div>
        )}
        {isBsky && (
          <div className="field">
            <label htmlFor="list-desc">Beschreibung</label>
            <textarea id="list-desc" className="textarea" value={desc} onChange={(e) => setDesc(e.target.value)} />
          </div>
        )}
        <p className="hint">Mitglieder fügst du über das Menü auf ihrem Profil hinzu.</p>
      </div>
    </Modal>
  );
}

export function ListPage() {
  const { accountId = '', listId = '' } = useParams();
  const id = decodeURIComponent(listId);
  const [tab, setTab] = useState('posts');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { confirm, node } = useConfirm();
  const client = getClient(accountId);
  const lists = useQuery({ queryKey: ['lists', accountId], queryFn: () => client.getLists() });
  // Fremde Listen (z. B. abonnierte Moderationslisten) direkt nachladen
  const info = useQuery({ queryKey: ['listInfo', accountId, id], queryFn: () => client.getListInfo!(id), enabled: !!client.getListInfo });
  const own = lists.data?.find((l) => l.id === id);
  const list = own ?? info.data;
  const isOwn = !!own || !!info.data?.isOwn || (!client.getListInfo && !lists.isLoading);
  const isModList = list?.purpose === 'moderation';
  const subscription = info.data?.subscription;
  const subscribe = async (mode: 'mute' | 'block' | 'none') => {
    if (mode === 'block' && !(await confirm(`Alle Konten in „${list?.name}“ blockieren?`, 'Blockieren', true))) return;
    try {
      await client.subscribeModList!(id, mode);
      toast(mode === 'none' ? 'Abo beendet' : mode === 'block' ? 'Liste wird blockiert' : 'Liste wird stummgeschaltet', 'success');
      info.refetch();
      qc.invalidateQueries({ queryKey: ['modListSubs', accountId] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  useTitle(list?.name ?? 'Liste');
  const members = useInfiniteQuery({
    queryKey: ['listMembers', accountId, id],
    enabled: tab === 'members',
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => getClient(accountId).getListMembers(id, pageParam),
    getNextPageParam: (l) => l.cursor,
  });
  const sources = useMemo(() => [{ key: `list:${accountId}:${id}`, fetch: (c?: string) => getClient(accountId).getListFeed(id, c) }], [accountId, id]);
  const items = members.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <PageHeader
        back
        title={list?.name ?? 'Liste'}
        subtitle={info.data?.creator && !isOwn ? `von @${info.data.creator.handle}` : isModList ? 'Moderationsliste' : undefined}
        right={
          isOwn && (
          <button
            className="icon-btn"
            aria-label="Liste löschen"
            onClick={async () => {
              if (!(await confirm('Diese Liste löschen?', 'Löschen', true))) return;
              try {
                await getClient(accountId).deleteList(id);
                qc.invalidateQueries({ queryKey: ['lists', accountId] });
                navigate('/lists');
              } catch (e) {
                toast(errorMessage(e), 'error');
              }
            }}
          >
            <Icon name="trash" />
          </button>
          )
        }
      >
        <Tabs
          fill
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'posts', label: 'Beiträge' },
            { id: 'members', label: 'Mitglieder' },
          ]}
        />
      </PageHeader>
      {isModList && client.subscribeModList && (
        <div className="section">
          {list?.description && <p style={{ marginTop: 0 }}>{list.description}</p>}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {subscription ? (
              <>
                <span className="grow small">
                  <Icon name={subscription === 'block' ? 'block' : 'mute'} size={14} /> Du hast diese Liste {subscription === 'block' ? 'blockiert' : 'stummgeschaltet'}.
                </span>
                <button className="btn sm outline" onClick={() => subscribe('none')}>
                  Abo beenden
                </button>
              </>
            ) : (
              <>
                <span className="grow small muted">Alle Konten auf dieser Liste für dich …</span>
                <button className="btn sm outline" onClick={() => subscribe('mute')}>
                  <Icon name="mute" size={14} /> Stummschalten
                </button>
                <button className="btn sm danger" onClick={() => subscribe('block')}>
                  <Icon name="block" size={14} /> Blockieren
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {tab === 'posts' ? (
        <FeedView sources={sources} signature={sources[0].key} />
      ) : (
        <>
          {items.map((p) => (
            <ProfileRow
              key={p.id}
              profile={p}
              right={
                isOwn && (
                <button
                  className="btn sm outline"
                  onClick={async (e) => {
                    e.preventDefault();
                    try {
                      await getClient(accountId).removeFromList(id, p);
                      members.refetch();
                    } catch (err) {
                      toast(errorMessage(err), 'error');
                    }
                  }}
                >
                  Entfernen
                </button>
                )
              }
            />
          ))}
          {!members.isLoading && !items.length && <Empty title="Keine Mitglieder" icon="users" />}
          <LoadMore onLoad={() => members.fetchNextPage()} loading={members.isFetching} done={!members.hasNextPage} error={members.error} />
        </>
      )}
      {node}
    </>
  );
}

/** Lesezeichen aller Konten + gemerkte RSS-Artikel */
export function BookmarksPage() {
  useTitle('Lesezeichen');
  const accounts = useAccounts((s) => s.accounts);
  const saved = useRss((s) => s.saved);
  const [tab, setTab] = useState('all');
  const rssSaved = useMemo(() => savedRssPosts(), [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const withBookmarks = accounts.filter((a) => getClient(a.id).features.bookmarks);
  const active = tab === 'all' ? withBookmarks : withBookmarks.filter((a) => a.id === tab);
  const sources = useMemo(
    () => (tab === 'rss' ? [] : active.map((a) => ({ key: `a:${a.id}:bookmarks`, fetch: (c?: string) => getClient(a.id).getFeed('bookmarks', c) }))),
    [tab, active.map((a) => a.id).join()], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return (
    <>
      <PageHeader title="Lesezeichen">
        <Tabs
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'all', label: 'Alle' },
            ...withBookmarks.map((a) => ({ id: a.id, label: `@${a.handle.split('@')[0]}`, color: a.color })),
            { id: 'rss', label: `RSS (${rssSaved.length})` },
          ]}
        />
      </PageHeader>
      {tab === 'rss' ? (
        rssSaved.length ? (
          rssSaved.map((p) => <PostCard key={p.key} post={p} />)
        ) : (
          <Empty title="Keine gemerkten Artikel" icon="bookmark" />
        )
      ) : (
        <FeedView sources={sources} signature={`bm|${tab}|${sources.map((s) => s.key).join()}`} showSource={sources.length > 1} emptyTitle="Keine Lesezeichen" />
      )}
    </>
  );
}

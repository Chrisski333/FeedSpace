import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import type { Account, UPixelfedCollection, UPost, UStoryGroup } from '../api/types';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast } from '../state/ui';
import { useTitle } from '../lib/hooks';
import { shortTime } from '../lib/time';
import { HScrollButtons, useHScroll } from '../lib/hscroll';
import { Avatar, Empty, ErrorBox, LoadMore, Loading, Modal, PageHeader, Spinner, useConfirm } from '../components/ui';

/** Pixelfed-Funktionen (Stories, Sammlungen) gibt es nur bei Pixelfed-Konten */
export const isPixelfed = (a?: Pick<Account, 'protocol' | 'software'>) => !!a && a.protocol === 'activitypub' && a.software === 'pixelfed';

export const pfCollectionPath = (accountId: string, id: string) => `/pixelfed-collection/${accountId}/${id}`;

// ---------------------------------------------------------------------------
// Stories
// ---------------------------------------------------------------------------

/** Leiste mit den Stories der Leute, denen die Pixelfed-Konten folgen */
export function StoriesBar({ accountIds }: { accountIds: string[] }) {
  const accounts = useAccounts((s) => s.accounts).filter((a) => accountIds.includes(a.id) && isPixelfed(a));
  const qs = useQueries({
    queries: accounts.map((a) => ({
      queryKey: ['stories', a.id],
      queryFn: () => getClient(a.id).getStories!(),
      staleTime: 2 * 60_000,
      retry: false,
    })),
  });
  const [viewing, setViewing] = useState<{ groups: UStoryGroup[]; index: number } | null>(null);
  const [posting, setPosting] = useState<string | null>(null);
  const h = useHScroll<HTMLDivElement>(accounts.length);
  if (!accounts.length) return null;

  const others = qs.flatMap((q) => q.data?.groups ?? []);
  // Ungesehene zuerst
  const groups = [...others].sort((x, y) => Number(x.seen) - Number(y.seen));
  const selfs = accounts.map((a, i) => ({ account: a, self: qs[i].data?.self, failed: !!qs[i].error }));
  if (!groups.length && selfs.every((s) => s.failed)) return null;

  return (
    <div className="stories-bar hscroll-wrap">
      <div className="stories-scroll" ref={h.ref}>
        {selfs
          .filter((s) => !s.failed)
          .map(({ account, self }) => (
            <div key={account.id} className="story-chip">
              <button
                className={`story-ring self${self ? '' : ' empty'}`}
                onClick={() => (self ? setViewing({ groups: [self], index: 0 }) : setPosting(account.id))}
                aria-label={self ? 'Deine Story ansehen' : 'Neue Story'}
              >
                <Avatar src={account.avatar} name={account.displayName} size={58} />
              </button>
              <button className="story-add" onClick={() => setPosting(account.id)} aria-label={`Neue Story mit @${account.handle}`} title="Neue Story">
                <Icon name="plus" size={14} />
              </button>
              <span className="story-name">{accounts.length > 1 ? `@${account.handle.split('@')[0]}` : 'Deine Story'}</span>
            </div>
          ))}
        {groups.map((g, i) => (
          <div key={`${g.sourceId}|${g.id}`} className="story-chip">
            <button className={`story-ring${g.seen ? ' seen' : ''}`} onClick={() => setViewing({ groups, index: i })} aria-label={`Story von @${g.handle}`}>
              <Avatar src={g.avatar} name={g.handle} size={58} />
            </button>
            <span className="story-name">{g.handle.split('@')[0]}</span>
          </div>
        ))}
      </div>
      <HScrollButtons {...h} />
      {viewing && <StoryViewer groups={viewing.groups} start={viewing.index} onClose={() => setViewing(null)} />}
      {posting && <NewStoryDialog accountId={posting} onClose={() => setPosting(null)} />}
    </div>
  );
}

function StoryViewer({ groups, start, onClose }: { groups: UStoryGroup[]; start: number; onClose: () => void }) {
  const [gi, setGi] = useState(start);
  const [ii, setIi] = useState(() => Math.max(0, groups[start].items.findIndex((x) => !x.seen)));
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [reply, setReply] = useState('');
  const qc = useQueryClient();
  const { confirm, node } = useConfirm();
  const g = groups[gi];
  const item = g?.items[ii];
  const client = g ? getClient(g.sourceId) : undefined;
  const videoRef = useRef<HTMLVideoElement>(null);

  const next = () => {
    if (ii < g.items.length - 1) setIi(ii + 1);
    else if (gi < groups.length - 1) {
      setGi(gi + 1);
      setIi(0);
    } else onClose();
  };
  const prev = () => {
    if (ii > 0) setIi(ii - 1);
    else if (gi > 0) {
      setGi(gi - 1);
      setIi(0);
    }
  };

  // Als gesehen markieren
  useEffect(() => {
    if (!item || item.seen || g.isSelf) return;
    item.seen = true;
    client?.markStorySeen?.(item.id).catch(() => undefined);
  }, [item, g, client]);

  // Fortschritt und automatisches Weiterblättern
  useEffect(() => {
    setProgress(0);
    if (!item || item.type === 'video') return;
    const started = Date.now();
    let elapsed = 0;
    let last = started;
    const t = setInterval(() => {
      const now = Date.now();
      if (!pausedRef.current) elapsed += now - last;
      last = now;
      const p = elapsed / (item.duration * 1000);
      setProgress(Math.min(1, p));
      if (p >= 1) {
        clearInterval(t);
        next();
      }
    }, 50);
    return () => clearInterval(t);
  }, [gi, ii]); // eslint-disable-line react-hooks/exhaustive-deps
  const pausedRef = useRef(paused);
  pausedRef.current = paused || !!reply;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') next();
      if (e.key === 'ArrowLeft') prev();
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (!groups.length) onClose();
  }, [groups.length, onClose]);
  if (!g || !item) return null;

  const sendReply = async () => {
    try {
      await client!.replyToStory!(item.id, reply.trim());
      toast('Antwort gesendet', 'success');
      setReply('');
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <div className="story-viewer" role="dialog" aria-label={`Story von @${g.handle}`}>
      <div className="story-frame" onMouseDown={() => setPaused(true)} onMouseUp={() => setPaused(false)} onMouseLeave={() => setPaused(false)}>
        <div className="story-progress">
          {g.items.map((x, i) => (
            <span key={x.id}>
              <span style={{ width: `${i < ii ? 100 : i === ii ? progress * 100 : 0}%` }} />
            </span>
          ))}
        </div>
        <div className="story-head">
          <Avatar src={g.avatar} name={g.handle} size={32} />
          <span className="grow">
            <b>{g.isSelf ? 'Deine Story' : `@${g.handle}`}</b> <span className="small">· {shortTime(item.createdAt)}</span>
          </span>
          {g.isSelf && (
            <button
              className="icon-btn"
              aria-label="Story löschen"
              title="Story löschen"
              onClick={async (e) => {
                e.stopPropagation();
                setPaused(true);
                if (!(await confirm('Diese Story löschen?', 'Löschen', true))) return setPaused(false);
                try {
                  await client!.deleteStory!(item.id);
                  toast('Story gelöscht', 'success');
                  qc.invalidateQueries({ queryKey: ['stories', g.sourceId] });
                  onClose();
                } catch (err) {
                  toast(errorMessage(err), 'error');
                }
              }}
            >
              <Icon name="trash" />
            </button>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="Schließen">
            <Icon name="close" />
          </button>
        </div>
        {item.type === 'video' ? (
          <video
            ref={videoRef}
            key={item.id}
            src={item.src}
            autoPlay
            playsInline
            onEnded={next}
            onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 1))}
          />
        ) : (
          <img key={item.id} src={item.src} alt="" />
        )}
        <button className="story-nav left" onClick={prev} aria-label="Vorherige Story" />
        <button className="story-nav right" onClick={next} aria-label="Nächste Story" />
        {!g.isSelf && client?.replyToStory && (
          <form
            className="story-reply"
            onSubmit={(e) => {
              e.preventDefault();
              if (reply.trim()) sendReply();
            }}
          >
            <input className="input" value={reply} onChange={(e) => setReply(e.target.value)} placeholder={`Antwort an @${g.handle.split('@')[0]} …`} aria-label="Antwort auf die Story" />
            <button className="icon-btn" disabled={!reply.trim()} aria-label="Senden">
              <Icon name="send" />
            </button>
          </form>
        )}
      </div>
      {node}
    </div>
  );
}

function NewStoryDialog({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<string>();
  const [duration, setDuration] = useState(10);
  const [canReply, setCanReply] = useState(true);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  useEffect(() => {
    if (!file) return;
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const post = async () => {
    if (!file) return;
    setBusy(true);
    try {
      await getClient(accountId).postStory!(file, duration, { canReply, canReact: true });
      toast('Story veröffentlicht – sie ist 24 Stunden sichtbar', 'success');
      qc.invalidateQueries({ queryKey: ['stories', accountId] });
      onClose();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Neue Story"
      size="sm"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={!file || busy} onClick={post}>
          {busy ? <Spinner small /> : <Icon name="send" size={16} />} Veröffentlichen
        </button>
      }
    >
      <div className="modal-body">
        <label className="story-pick">
          {preview ? file?.type.startsWith('video') ? <video src={preview} muted autoPlay loop playsInline /> : <img src={preview} alt="" /> : (
            <span className="muted">
              <Icon name="image" size={32} />
              <br />
              Foto (JPEG, PNG) oder Video (MP4) wählen
            </span>
          )}
          <input type="file" accept="image/jpeg,image/png,video/mp4" hidden onChange={(e) => setFile(e.target.files?.[0])} />
        </label>
        <div className="field mt">
          <label htmlFor="story-dur">Anzeigedauer: {duration} Sekunden</label>
          <input id="story-dur" type="range" min={3} max={30} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
        </div>
        <label className="check-row">
          <input type="checkbox" checked={canReply} onChange={(e) => setCanReply(e.target.checked)} /> Antworten erlauben
        </label>
        <p className="hint">Stories verschwinden nach 24 Stunden automatisch.</p>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Sammlungen
// ---------------------------------------------------------------------------

const VIS_LABEL: Record<UPixelfedCollection['visibility'], string> = { public: 'Öffentlich', private: 'Nur Follower', draft: 'Entwurf' };

function CollectionTile({ c }: { c: UPixelfedCollection }) {
  return (
    <Link to={pfCollectionPath(c.sourceId, c.id)} className="pf-collection">
      <span className="pf-thumb">{c.thumb ? <img src={c.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Icon name="layers" size={30} />}</span>
      <span className="t ellipsis">{c.title}</span>
      <span className="s">
        {c.postCount !== undefined ? `${c.postCount} ${c.postCount === 1 ? 'Beitrag' : 'Beiträge'} · ` : ''}
        {VIS_LABEL[c.visibility]}
      </span>
    </Link>
  );
}

/** Reiter „Sammlungen“ im Pixelfed-Profil */
export function ProfilePixelfedCollections({ accountId, actorId, isSelf }: { accountId: string; actorId: string; isSelf: boolean }) {
  const client = getClient(accountId);
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['pfCollections', accountId, actorId], queryFn: () => client.getPixelfedCollections!(actorId) });
  const [creating, setCreating] = useState(false);
  return (
    <>
      {isSelf && (
        <div className="section">
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Icon name="plus" size={16} /> Neue Sammlung
          </button>
          <p className="small muted mt">Fasse eigene Fotos und Videos zu Sammlungen zusammen – etwa nach Reise, Thema oder Projekt.</p>
        </div>
      )}
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.length && <Empty title="Keine Sammlungen" icon="layers" />}
      {!!q.data?.length && (
        <div className="pf-collections">
          {q.data.map((c) => (
            <CollectionTile key={c.id} c={c} />
          ))}
        </div>
      )}
      {creating && (
        <CollectionEditor
          accountId={accountId}
          onClose={() => setCreating(false)}
          onSaved={(c) => {
            setCreating(false);
            q.refetch();
            if (c) navigate(pfCollectionPath(accountId, c.id));
          }}
        />
      )}
    </>
  );
}

export function PixelfedCollectionPage() {
  const { accountId = '', id = '' } = useParams();
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  const client = account ? getClient(accountId) : undefined;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { confirm, node } = useConfirm();
  const [editing, setEditing] = useState(false);
  const info = useQuery({ queryKey: ['pfCollection', accountId, id], queryFn: () => client!.getPixelfedCollection!(id), enabled: !!client?.getPixelfedCollection });
  const items = useInfiniteQuery({
    queryKey: ['pfCollectionItems', accountId, id],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => client!.getPixelfedCollectionItems!(id, pageParam),
    getNextPageParam: (l) => l.cursor,
    enabled: !!client?.getPixelfedCollectionItems,
  });
  const c = info.data;
  useTitle(c?.title ?? 'Sammlung');
  if (!account || !client?.getPixelfedCollection) return <PageHeader back title="Sammlung" />;
  const own = !!c && c.ownerId === account.userId;
  const posts = items.data?.pages.flatMap((p) => p.items) ?? [];

  const removePost = async (p: UPost) => {
    if (!(await confirm('Diesen Beitrag aus der Sammlung nehmen?', 'Entfernen'))) return;
    try {
      await client.removeFromPixelfedCollection!(id, p.id);
      toast('Aus der Sammlung entfernt', 'success');
      items.refetch();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <>
      <PageHeader
        back
        title={c?.title ?? 'Sammlung'}
        subtitle={c ? `${VIS_LABEL[c.visibility]}${c.postCount !== undefined ? ` · ${c.postCount} Beiträge` : ''}` : undefined}
        right={
          <>
            {c?.url && (
              <a className="icon-btn" href={c.url} target="_blank" rel="noopener noreferrer" aria-label="Im Browser öffnen">
                <Icon name="external" />
              </a>
            )}
            {own && (
              <button className="icon-btn" onClick={() => setEditing(true)} aria-label="Bearbeiten">
                <Icon name="edit" />
              </button>
            )}
          </>
        }
      />
      {info.isLoading && <Loading />}
      {info.error && <ErrorBox error={info.error} onRetry={() => info.refetch()} />}
      {c?.description && <div className="section">{c.description}</div>}
      <div className="photo-grid">
        {posts.map((p) => {
          const m = p.media[0];
          const thumb = m?.previewUrl ?? (m?.type === 'image' ? m.url : undefined);
          return (
            <div key={p.key} className="pf-grid-item">
              <button onClick={() => navigate(`/post/${accountId}/${encodeURIComponent(p.id)}`)} aria-label={m?.alt || 'Beitrag öffnen'}>
                {thumb ? <img src={thumb} alt={m?.alt ?? ''} loading="lazy" referrerPolicy="no-referrer" /> : <span className="grid-placeholder"><Icon name="image" size={28} /></span>}
                {p.media.length > 1 && <Icon name="layers" className="multi" size={20} />}
              </button>
              {own && (
                <button className="pf-remove" onClick={() => removePost(p)} aria-label="Aus der Sammlung entfernen" title="Aus der Sammlung entfernen">
                  <Icon name="close" size={14} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {!items.isLoading && !posts.length && (
        <Empty title="Noch keine Beiträge" icon="image">
          {own ? 'Füge Beiträge über ihr Menü („Zu Sammlung hinzufügen …“) hinzu.' : undefined}
        </Empty>
      )}
      <LoadMore onLoad={() => items.fetchNextPage()} loading={items.isFetching} done={!items.hasNextPage} error={items.error} />
      {editing && c && (
        <CollectionEditor
          accountId={accountId}
          collection={c}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            info.refetch();
          }}
          onDelete={async () => {
            if (!(await confirm(`Sammlung „${c.title}“ löschen? Die Beiträge selbst bleiben erhalten.`, 'Löschen', true))) return;
            try {
              await client.deletePixelfedCollection!(c.id);
              toast('Sammlung gelöscht', 'success');
              qc.invalidateQueries({ queryKey: ['pfCollections', accountId] });
              navigate(-1);
            } catch (e) {
              toast(errorMessage(e), 'error');
            }
          }}
        />
      )}
      {node}
    </>
  );
}

function CollectionEditor({
  accountId,
  collection,
  onClose,
  onSaved,
  onDelete,
}: {
  accountId: string;
  collection?: UPixelfedCollection;
  onClose: () => void;
  onSaved: (c?: UPixelfedCollection) => void;
  onDelete?: () => void;
}) {
  const [title, setTitle] = useState(collection?.title ?? '');
  const [description, setDescription] = useState(collection?.description ?? '');
  const [visibility, setVisibility] = useState<UPixelfedCollection['visibility']>(collection?.visibility ?? 'public');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const client = getClient(accountId);
      const input = { title: title.trim(), description: description.trim(), visibility };
      if (collection) {
        await client.updatePixelfedCollection!(collection.id, input);
        toast('Sammlung gespeichert', 'success');
        onSaved();
      } else {
        const c = await client.createPixelfedCollection!(input);
        toast('Sammlung angelegt', 'success');
        onSaved(c);
      }
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={collection ? 'Sammlung bearbeiten' : 'Neue Sammlung'}
      size="sm"
      onClose={onClose}
      footer={
        <>
          {onDelete && (
            <button className="btn danger" onClick={onDelete}>
              Löschen
            </button>
          )}
          <span className="grow" />
          <button className="btn primary" disabled={busy || !title.trim()} onClick={save}>
            Speichern
          </button>
        </>
      }
    >
      <div className="modal-body">
        <div className="field">
          <label htmlFor="pfc-title">Titel</label>
          <input id="pfc-title" className="input" value={title} maxLength={50} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </div>
        <div className="field">
          <label htmlFor="pfc-desc">Beschreibung</label>
          <textarea id="pfc-desc" className="textarea" rows={3} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="pfc-vis">Sichtbarkeit</label>
          <select id="pfc-vis" className="input" value={visibility} onChange={(e) => setVisibility(e.target.value as UPixelfedCollection['visibility'])}>
            <option value="public">Öffentlich</option>
            <option value="private">Nur Follower</option>
            <option value="draft">Entwurf (nur für dich)</option>
          </select>
        </div>
      </div>
    </Modal>
  );
}

/** Eigenen Pixelfed-Beitrag in eine Sammlung aufnehmen */
export function AddToPixelfedCollectionDialog({ post, onClose }: { post: UPost; onClose: () => void }) {
  const account = useAccounts((s) => s.accounts.find((a) => a.id === post.sourceId));
  const client = getClient(post.sourceId);
  const q = useQuery({ queryKey: ['pfCollections', post.sourceId, account?.userId], queryFn: () => client.getPixelfedCollections!(account!.userId), enabled: !!account });
  const [creating, setCreating] = useState(false);
  const add = async (c: UPixelfedCollection) => {
    try {
      await client.addToPixelfedCollection!(c.id, post.id);
      toast(`Zu „${c.title}“ hinzugefügt`, 'success');
      onClose();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  return (
    <Modal title="Zu Sammlung hinzufügen" size="sm" onClose={onClose}>
      <div className="modal-body">
        {q.isLoading && <Loading />}
        {q.error && <ErrorBox error={q.error} />}
        {q.data?.map((c) => (
          <button key={c.id} className="feed-row" style={{ width: '100%' }} onClick={() => add(c)}>
            <span className="feed-tile" style={c.thumb ? { background: 'none' } : undefined}>
              {c.thumb ? <img src={c.thumb} alt="" /> : <Icon name="layers" />}
            </span>
            <div className="who">
              <div className="t">{c.title}</div>
              <div className="s">{VIS_LABEL[c.visibility]}</div>
            </div>
          </button>
        ))}
        {q.data && !q.data.length && <p className="muted small">Du hast noch keine Sammlungen.</p>}
        <button className="btn outline block mt" onClick={() => setCreating(true)}>
          <Icon name="plus" size={16} /> Neue Sammlung
        </button>
      </div>
      {creating && (
        <CollectionEditor
          accountId={post.sourceId}
          onClose={() => setCreating(false)}
          onSaved={(c) => {
            setCreating(false);
            if (c) add(c);
            else q.refetch();
          }}
        />
      )}
    </Modal>
  );
}

import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import type { UProfile, UStarterPack } from '../api/types';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast } from '../state/ui';
import { copyText } from '../lib/actions';
import { feedPath } from '../lib/routes';
import { useDebounced, useTitle } from '../lib/hooks';
import { compactNumber } from '../lib/time';
import { Avatar, Empty, ErrorBox, Loading, Modal, PageHeader, useConfirm } from '../components/ui';
import { DisplayName } from '../components/RichText';
import { ProfileRow } from './Profile';

/**
 * Bluesky-Starterpacks: von jemandem zusammengestellte Konten (und bis zu drei
 * Feeds), denen man mit einem Klick gemeinsam folgen kann.
 */

export const starterPackPath = (accountId: string, uri: string) => `/starterpack/${accountId}/${encodeURIComponent(uri)}`;

/** Starterpacks eines Profils (Tab im Profil) */
export function ProfileStarterPacks({ accountId, actorId, isSelf }: { accountId: string; actorId: string; isSelf: boolean }) {
  const client = getClient(accountId);
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['starterPacks', accountId, actorId], queryFn: () => client.getStarterPacks!(actorId) });
  const [creating, setCreating] = useState(false);
  return (
    <>
      {isSelf && (
        <div className="section">
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Icon name="plus" size={16} /> Neues Starterpack
          </button>
          <p className="small muted mt">Stelle Konten und Feeds zusammen, damit andere ihnen mit einem Klick folgen können – ideal, um Neue in einer Community willkommen zu heißen.</p>
        </div>
      )}
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.length && <Empty title="Keine Starterpacks" icon="users" />}
      {q.data?.map((sp) => <StarterPackRow key={sp.uri} sp={sp} />)}
      {creating && (
        <StarterPackEditor
          accountId={accountId}
          onClose={() => setCreating(false)}
          onSaved={(uri) => {
            setCreating(false);
            navigate(starterPackPath(accountId, uri));
          }}
        />
      )}
    </>
  );
}

export function StarterPackRow({ sp }: { sp: UStarterPack }) {
  return (
    <Link to={starterPackPath(sp.sourceId, sp.uri)} className="feed-row">
      <span className="feed-tile">
        <Icon name="users" />
      </span>
      <div className="who">
        <div className="t">{sp.name}</div>
        <div className="s">
          von @{sp.creator.handle}
          {sp.memberCount ? ` · ${sp.memberCount} Konten` : ''}
          {sp.joinedAllTime ? ` · ${compactNumber(sp.joinedAllTime)} beigetreten` : ''}
        </div>
      </div>
    </Link>
  );
}

export function StarterPackPage() {
  const { accountId = '', uri = '' } = useParams();
  const spUri = decodeURIComponent(uri);
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { confirm, node } = useConfirm();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const client = account ? getClient(accountId) : undefined;
  const q = useQuery({ queryKey: ['starterPack', accountId, spUri], queryFn: () => client!.getStarterPack!(spUri), enabled: !!client?.getStarterPack });
  useTitle(q.data?.name ?? 'Starterpack');
  if (!account || !client?.getStarterPack) return <PageHeader back title="Starterpack" />;
  const sp = q.data;
  const own = !!sp && sp.creator.id === account.userId;
  const notFollowed = (sp?.members ?? []).filter((m) => !m.isSelf && !m.relationship?.following);

  const followAll = async () => {
    if (!sp) return;
    setBusy(true);
    try {
      const n = await client.followAll!(sp.members);
      toast(n ? `Du folgst jetzt ${n} weiteren ${n === 1 ? 'Konto' : 'Konten'}` : 'Du folgst bereits allen', 'success');
      // Feeds des Starterpacks gleich mit speichern
      for (const f of sp.feeds) await client.saveFeedGenerator?.(f.uri, true).catch(() => undefined);
      q.refetch();
      qc.invalidateQueries({ queryKey: ['feeds', accountId] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        back
        title={sp?.name ?? 'Starterpack'}
        subtitle={sp ? `von @${sp.creator.handle}` : undefined}
        right={
          sp && (
            <>
              {sp.url && (
                <button className="icon-btn" onClick={() => copyText(sp.url!)} aria-label="Link kopieren" title="Link kopieren">
                  <Icon name="link" />
                </button>
              )}
              {own && (
                <button className="icon-btn" onClick={() => setEditing(true)} aria-label="Bearbeiten">
                  <Icon name="edit" />
                </button>
              )}
            </>
          )
        }
      />
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {sp && (
        <div className="section starter-pack-head">
          <div className="row" style={{ gap: 10 }}>
            <Avatar src={sp.creator.avatar} name={sp.creator.displayName} size={40} />
            <div className="grow">
              <div className="bold">
                <DisplayName name={sp.creator.displayName} verified={sp.creator.verified} />
              </div>
              <div className="small muted">
                {sp.memberCount} Konten
                {sp.feeds.length ? ` · ${sp.feeds.length} ${sp.feeds.length === 1 ? 'Feed' : 'Feeds'}` : ''}
                {sp.joinedAllTime ? ` · ${compactNumber(sp.joinedAllTime)} Personen sind darüber beigetreten` : ''}
              </div>
            </div>
          </div>
          {sp.description && <p className="mt">{sp.description}</p>}
          <button className="btn primary block mt" disabled={busy || !notFollowed.length} onClick={followAll}>
            <Icon name="user-plus" size={18} /> {notFollowed.length ? `Allen folgen (${notFollowed.length})` : 'Du folgst bereits allen'}
          </button>
        </div>
      )}
      {sp && sp.feeds.length > 0 && <div className="section-title">Feeds</div>}
      {sp?.feeds.map((f) => (
        <Link key={f.uri} to={feedPath(accountId, f.uri)} className="feed-row">
          <span className="feed-tile" style={f.avatar ? { background: 'none' } : undefined}>
            {f.avatar ? <img src={f.avatar} alt="" /> : <Icon name="feed" />}
          </span>
          <div className="who">
            <div className="t">{f.name}</div>
            {f.description && <div className="s ellipsis">{f.description}</div>}
          </div>
        </Link>
      ))}
      {sp && <div className="section-title">Konten</div>}
      {sp?.members.map((p) => <ProfileRow key={p.id} profile={p} />)}
      {editing && sp && (
        <StarterPackEditor
          accountId={accountId}
          pack={sp}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            q.refetch();
          }}
          onDelete={async () => {
            if (!(await confirm(`Starterpack „${sp.name}“ löschen?`, 'Löschen', true))) return;
            try {
              await client.deleteStarterPack!(sp.uri);
              toast('Starterpack gelöscht', 'success');
              qc.invalidateQueries({ queryKey: ['starterPacks', accountId] });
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

/** Starterpack anlegen/bearbeiten: Name, Beschreibung, Konten (Suche) und bis zu drei Feeds */
function StarterPackEditor({
  accountId,
  pack,
  onClose,
  onSaved,
  onDelete,
}: {
  accountId: string;
  pack?: UStarterPack;
  onClose: () => void;
  onSaved: (uri: string) => void;
  onDelete?: () => void;
}) {
  const client = getClient(accountId);
  const [name, setName] = useState(pack?.name ?? '');
  const [description, setDescription] = useState(pack?.description ?? '');
  const [members, setMembers] = useState<UProfile[]>(pack?.members ?? []);
  const [feedUris, setFeedUris] = useState<string[]>(pack?.feeds.map((f) => f.uri) ?? []);
  const [term, setTerm] = useState('');
  const [busy, setBusy] = useState(false);
  const query = useDebounced(term, 300);
  const results = useQuery({ queryKey: ['typeahead', accountId, query], queryFn: () => client.typeahead(query), enabled: query.trim().length > 1 });
  const saved = useQuery({ queryKey: ['feeds', accountId], queryFn: () => client.listFeeds(), staleTime: 5 * 60_000 });
  const feedChoices = (saved.data ?? []).filter((f) => f.kind === 'generator' && f.uri);
  useEffect(() => setTerm(''), [members.length]);

  const save = async () => {
    setBusy(true);
    try {
      const uri = await client.saveStarterPack!({ uri: pack?.uri, name: name.trim(), description: description.trim(), memberIds: members.map((m) => m.id), feedUris });
      toast('Starterpack gespeichert', 'success');
      onSaved(uri);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={pack ? 'Starterpack bearbeiten' : 'Neues Starterpack'}
      onClose={onClose}
      footer={
        <>
          {onDelete && (
            <button className="btn danger" onClick={onDelete}>
              Löschen
            </button>
          )}
          <span className="grow" />
          <button className="btn primary" disabled={busy || !name.trim() || !members.length} onClick={save}>
            Speichern
          </button>
        </>
      }
    >
      <div className="modal-body">
      <div className="field">
        <label htmlFor="sp-name">Name</label>
        <input id="sp-name" className="input" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} autoFocus placeholder="z. B. Astronomie auf Bluesky" />
      </div>
      <div className="field">
        <label htmlFor="sp-desc">Beschreibung</label>
        <textarea id="sp-desc" className="textarea" rows={3} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="field-label">Konten ({members.length}/150)</div>
      <div className="input-group mt">
        <Icon name="search" size={18} />
        <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Konto suchen und hinzufügen" aria-label="Konto suchen" />
      </div>
      {results.data
        ?.filter((r) => !members.some((m) => m.id === r.id))
        .slice(0, 6)
        .map((r) => (
          <button key={r.id} className="feed-row" style={{ width: '100%' }} onClick={() => members.length < 150 && setMembers([...members, r])}>
            <Avatar src={r.avatar} name={r.displayName} size={32} />
            <div className="who">
              <div className="t">{r.displayName}</div>
              <div className="s">@{r.handle}</div>
            </div>
            <Icon name="plus" size={18} />
          </button>
        ))}
      <div className="chips mt">
        {members.map((m) => (
          <span key={m.id} className="chip active">
            <Avatar src={m.avatar} size={18} /> @{m.handle}
            <button className="icon-btn sm" aria-label={`@${m.handle} entfernen`} onClick={() => setMembers(members.filter((x) => x.id !== m.id))}>
              <Icon name="close" size={14} />
            </button>
          </span>
        ))}
      </div>
      {feedChoices.length > 0 && (
        <>
          <div className="field-label mt">Feeds (bis zu 3)</div>
          <div className="chips mt">
            {feedChoices.map((f) => {
              const on = feedUris.includes(f.uri!);
              return (
                <button
                  key={f.uri}
                  className={`chip${on ? ' active' : ''}`}
                  disabled={!on && feedUris.length >= 3}
                  onClick={() => setFeedUris(on ? feedUris.filter((u) => u !== f.uri) : [...feedUris, f.uri!])}
                >
                  {f.name}
                </button>
              );
            })}
          </div>
        </>
      )}
      </div>
    </Modal>
  );
}

import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import type { UCollection, UProfile } from '../api/types';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast } from '../state/ui';
import { copyText } from '../lib/actions';
import { useTitle } from '../lib/hooks';
import { Empty, ErrorBox, Loading, Modal, PageHeader, SettingRow, Switch, useConfirm } from '../components/ui';
import { ProfileRow } from './Profile';

/**
 * Collections (Mastodon 4.6+): Sammlungen von Konten, die jemand zum Folgen empfiehlt.
 * Bis zu 25 Konten je Collection; aufgenommen werden nur Konten, die zugestimmt haben.
 */

const STATE_LABEL: Record<string, string> = {
  pending: 'Zustimmung ausstehend',
  rejected: 'abgelehnt',
  revoked: 'zurückgezogen',
};

/** Liste der Collections eines Profils (Tab im Profil) */
export function ProfileCollections({ accountId, actorId, isSelf }: { accountId: string; actorId: string; isSelf: boolean }) {
  const client = getClient(accountId);
  const q = useQuery({ queryKey: ['collections', accountId, actorId], queryFn: () => client.getCollections!(actorId) });
  const [creating, setCreating] = useState(false);
  return (
    <>
      {isSelf && (
        <div className="section">
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Icon name="plus" size={16} /> Neue Collection
          </button>
          <p className="small muted mt">Empfiehl bis zu {client.account.limits?.collectionLimits?.maxItems ?? 25} Konten, denen andere folgen sollten – z. B. zu einem Thema.</p>
        </div>
      )}
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.length && <Empty title="Keine Collections" icon="users" />}
      {q.data?.map((c) => <CollectionRow key={c.id} c={c} />)}
      {creating && (
        <CollectionEditor
          accountId={accountId}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            q.refetch();
          }}
        />
      )}
    </>
  );
}

export function CollectionRow({ c }: { c: UCollection }) {
  return (
    <Link to={`/collection/${c.sourceId}/${encodeURIComponent(c.id)}`} className="feed-row">
      <span className="feed-tile">
        <Icon name="users" />
      </span>
      <div className="who">
        <div className="t">
          {c.name}
          {!c.discoverable && <Icon name="lock" size={13} className="muted" />}
        </div>
        <div className="s">
          {c.itemCount} {c.itemCount === 1 ? 'Konto' : 'Konten'}
          {c.tag ? ` · #${c.tag}` : ''}
          {c.description ? ` · ${c.description}` : ''}
        </div>
      </div>
    </Link>
  );
}

/** Vorschaukarte für in Beiträgen verlinkte Collections */
export function CollectionCard({ c }: { c: UCollection }) {
  return (
    <Link to={`/collection/${c.sourceId}/${encodeURIComponent(c.id)}`} className="link-card collection-card" onClick={(e) => e.stopPropagation()}>
      <div className="body">
        <div className="host">
          <Icon name="users" size={13} /> Collection · {c.itemCount} {c.itemCount === 1 ? 'Konto' : 'Konten'}
        </div>
        <div className="title">{c.name}</div>
        {c.description && <div className="desc">{c.description}</div>}
      </div>
    </Link>
  );
}

/** Detailseite: Konten der Collection mit „Folgen“; für die eigene Collection bearbeiten */
export function CollectionPage() {
  const { accountId = '', id = '' } = useParams();
  const collectionId = decodeURIComponent(id);
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { confirm, node } = useConfirm();
  const [editing, setEditing] = useState(false);
  const client = account ? getClient(accountId) : undefined;
  const q = useQuery({ queryKey: ['collection', accountId, collectionId], queryFn: () => client!.getCollection!(collectionId), enabled: !!client?.getCollection });
  useTitle(q.data?.collection.name ?? 'Collection');
  if (!account || !client?.getCollection) return <PageHeader back title="Collection" />;
  const c = q.data?.collection;
  const own = !!c && c.accountId === account.userId;
  const owner = q.data?.accounts.find((a) => a.id === c?.accountId);
  const members = (q.data?.accounts ?? []).filter((a) => a.id !== c?.accountId);
  const itemOf = (p: UProfile) => c?.items.find((i) => i.accountId === p.id);
  const myItem = c?.items.find((i) => i.accountId === account.userId);

  const act = async (fn: () => Promise<void>, msg: string) => {
    try {
      await fn();
      toast(msg, 'success');
      q.refetch();
      qc.invalidateQueries({ queryKey: ['collections', accountId] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <>
      <PageHeader
        back
        title={c?.name ?? 'Collection'}
        subtitle={owner ? `von @${owner.handle}` : undefined}
        right={
          c && (
            <>
              {c.url && (
                <button className="icon-btn" onClick={() => copyText(c.url!)} aria-label="Link kopieren" title="Link kopieren">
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
      {c && (
        <div className="section">
          {c.description && <p>{c.description}</p>}
          <div className="small muted">
            {c.itemCount} {c.itemCount === 1 ? 'Konto' : 'Konten'}
            {c.tag && (
              <>
                {' · '}
                <Link to={`/tag/${accountId}/${encodeURIComponent(c.tag)}`}>#{c.tag}</Link>
              </>
            )}
            {!c.discoverable && ' · nicht im Profil sichtbar'}
            {c.sensitive && ' · sensibel'}
          </div>
          {myItem && !own && (
            <button className="btn sm outline mt" onClick={async () => (await confirm('Nicht mehr in dieser Collection empfohlen werden?', 'Zurückziehen', true)) && act(() => client.revokeCollectionItem!(c.id, myItem.id), 'Du wirst hier nicht mehr empfohlen')}>
              Meine Aufnahme zurückziehen
            </button>
          )}
        </div>
      )}
      {c && !members.length && <Empty title="Noch keine Konten" icon="users">{own ? 'Füge Konten über das Menü „…“ in ihrem Profil hinzu.' : undefined}</Empty>}
      {members.map((p) => {
        const item = itemOf(p);
        return (
          <ProfileRow
            key={p.id}
            profile={p}
            right={
              <span className="row" onClick={(e) => e.preventDefault()}>
                {item && item.state !== 'accepted' && <span className="small muted">{STATE_LABEL[item.state] ?? item.state}</span>}
                {own && item && (
                  <button className="icon-btn sm" aria-label={`@${p.handle} entfernen`} onClick={() => act(() => client.removeFromCollection!(c!.id, item.id), 'Entfernt')}>
                    <Icon name="close" size={16} />
                  </button>
                )}
              </span>
            }
          />
        );
      })}
      {editing && c && (
        <CollectionEditor
          accountId={accountId}
          collection={c}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            q.refetch();
          }}
          onDeleted={() => {
            qc.invalidateQueries({ queryKey: ['collections', accountId] });
            navigate(-1);
          }}
        />
      )}
      {node}
    </>
  );
}

export function CollectionEditor({
  accountId,
  collection,
  onClose,
  onSaved,
  onDeleted,
}: {
  accountId: string;
  collection?: UCollection;
  onClose: () => void;
  onSaved: (c: UCollection) => void;
  onDeleted?: () => void;
}) {
  const client = getClient(accountId);
  const limits = client.account.limits?.collectionLimits;
  const [name, setName] = useState(collection?.name ?? '');
  const [description, setDescription] = useState(collection?.description ?? '');
  const [tag, setTag] = useState(collection?.tag ?? '');
  const [discoverable, setDiscoverable] = useState(collection?.discoverable ?? true);
  const [sensitive, setSensitive] = useState(collection?.sensitive ?? false);
  const [busy, setBusy] = useState(false);
  const { confirm, node } = useConfirm();
  const save = async () => {
    setBusy(true);
    try {
      onSaved(await client.saveCollection!({ id: collection?.id, name: name.trim(), description: description.trim(), tag: tag.trim(), discoverable, sensitive }));
      toast('Collection gespeichert', 'success');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={collection ? 'Collection bearbeiten' : 'Neue Collection'}
      onClose={onClose}
      footer={
        <>
          {collection && onDeleted && (
            <button
              className="btn danger"
              onClick={async () => {
                if (!(await confirm(`„${collection.name}“ löschen?`, 'Löschen', true))) return;
                try {
                  await client.deleteCollection!(collection.id);
                  toast('Collection gelöscht', 'success');
                  onDeleted();
                } catch (e) {
                  toast(errorMessage(e), 'error');
                }
              }}
            >
              Löschen
            </button>
          )}
          <span className="grow" />
          <button className="btn primary" disabled={busy || !name.trim()} onClick={save}>
            Speichern
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="col-name">Name</label>
        <input id="col-name" className="input" value={name} maxLength={limits?.maxName ?? 40} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="col-desc">Beschreibung</label>
        <input id="col-desc" className="input" value={description} maxLength={limits?.maxDescription ?? 100} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="col-tag">Hashtag (optional)</label>
        <input id="col-tag" className="input" value={tag} onChange={(e) => setTag(e.target.value.replace(/\s/g, ''))} placeholder="#Astronomie" />
      </div>
      <SettingRow title="Im Profil zeigen" desc="Sonst nur über den Link erreichbar">
        <Switch checked={discoverable} onChange={setDiscoverable} label="Im Profil zeigen" />
      </SettingRow>
      <SettingRow title="Sensibel" desc="Mit Inhaltswarnung anzeigen">
        <Switch checked={sensitive} onChange={setSensitive} label="Sensibel" />
      </SettingRow>
      {node}
    </Modal>
  );
}

/** Dialog „Zu Collection hinzufügen“ aus dem Profilmenü */
export function AddToCollectionDialog({ accountId, profile, onClose }: { accountId: string; profile: UProfile; onClose: () => void }) {
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId))!;
  const client = getClient(accountId);
  const q = useQuery({ queryKey: ['collections', accountId, account.userId], queryFn: () => client.getCollections!(account.userId) });
  const [creating, setCreating] = useState(false);
  const add = async (c: UCollection) => {
    try {
      await client.addToCollection!(c.id, profile);
      toast(profile.featureApproval === 'manual' ? `Anfrage an @${profile.handle} gesendet` : `@${profile.handle} zu „${c.name}“ hinzugefügt`, 'success');
      onClose();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  return (
    <Modal title={`@${profile.handle} empfehlen`} onClose={onClose}>
      {profile.featureApproval === 'manual' && <p className="small muted">@{profile.handle} bestätigt die Aufnahme selbst – bis dahin steht sie als „ausstehend“ in der Collection.</p>}
      {q.isLoading && <Loading />}
      {q.data?.map((c) => (
        <button key={c.id} className="feed-row" style={{ width: '100%' }} onClick={() => add(c)} disabled={c.items.some((i) => i.accountId === profile.id)}>
          <span className="feed-tile">
            <Icon name="users" />
          </span>
          <div className="who">
            <div className="t">{c.name}</div>
            <div className="s">{c.items.some((i) => i.accountId === profile.id) ? 'schon enthalten' : `${c.itemCount} Konten`}</div>
          </div>
        </button>
      ))}
      <button className="btn outline mt" onClick={() => setCreating(true)}>
        <Icon name="plus" size={16} /> Neue Collection
      </button>
      {creating && <CollectionEditor accountId={accountId} onClose={() => setCreating(false)} onSaved={(c) => (setCreating(false), add(c))} />}
    </Modal>
  );
}

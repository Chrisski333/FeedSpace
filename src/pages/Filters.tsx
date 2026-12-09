import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import type { UFilter, ULabeler, UMutedWord } from '../api/types';
import { Icon } from '../icons/Icon';
import { errorMessage, toast } from '../state/ui';
import { Avatar, Empty, ErrorBox, Loading, Modal, Switch, useConfirm } from '../components/ui';

const DURATIONS: { label: string; seconds: number | null }[] = [
  { label: 'Unbegrenzt', seconds: null },
  { label: '24 Stunden', seconds: 86_400 },
  { label: '7 Tage', seconds: 7 * 86_400 },
  { label: '30 Tage', seconds: 30 * 86_400 },
];

const untilText = (iso?: string) => (iso ? `bis ${new Date(iso).toLocaleString('de', { dateStyle: 'medium', timeStyle: 'short' })}` : 'unbegrenzt');

async function run(fn: () => Promise<unknown>, ok?: string) {
  try {
    await fn();
    if (ok) toast(ok, 'success');
    return true;
  } catch (e) {
    toast(errorMessage(e), 'error');
    return false;
  }
}

// ---------------------------------------------------------------------------
// Bluesky: stummgeschaltete Wörter
// ---------------------------------------------------------------------------

export function MutedWordsTab({ accountId }: { accountId: string }) {
  const client = getClient(accountId);
  const q = useQuery({ queryKey: ['mutedWords', accountId], queryFn: () => client.getMutedWords!() });
  const [value, setValue] = useState('');
  const [tagsOnly, setTagsOnly] = useState(false);
  const [excludeFollowing, setExcludeFollowing] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);

  const add = async () => {
    const v = value.trim();
    if (!v) return;
    const word: UMutedWord = {
      value: v,
      targets: tagsOnly ? ['tag'] : ['content', 'tag'],
      excludeFollowing,
      expiresAt: duration ? new Date(Date.now() + duration * 1000).toISOString() : undefined,
    };
    if (await run(() => client.addMutedWord!(word), `„${v}“ stummgeschaltet`)) {
      setValue('');
      q.refetch();
    }
  };

  return (
    <>
      <div className="info-box">
        <Icon name="mute" size={20} />
        <div className="small">
          Beiträge mit diesen Wörtern oder Hashtags werden in Feeds ausgeblendet und in Unterhaltungen eingeklappt. Die Liste wird in deinem Konto
          gespeichert und gilt auch in der Bluesky-App und in Skylight.
        </div>
      </div>
      <div className="section">
        <div className="input-group">
          <Icon name="mute" size={18} />
          <input value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="Wort, Wortgruppe oder #Hashtag" aria-label="Wort stummschalten" />
        </div>
        <div className="chips mt">
          <button className={`chip${!tagsOnly ? ' active' : ''}`} onClick={() => setTagsOnly(false)}>
            Text und Hashtags
          </button>
          <button className={`chip${tagsOnly ? ' active' : ''}`} onClick={() => setTagsOnly(true)}>
            Nur Hashtags
          </button>
        </div>
        <div className="chips mt">
          {DURATIONS.map((d) => (
            <button key={d.label} className={`chip${duration === d.seconds ? ' active' : ''}`} onClick={() => setDuration(d.seconds)}>
              {d.label}
            </button>
          ))}
        </div>
        <label className="row mt small">
          <Switch checked={excludeFollowing} onChange={setExcludeFollowing} label="Personen, denen ich folge, ausnehmen" /> Personen, denen ich folge, ausnehmen
        </label>
        <button className="btn primary mt" onClick={add} disabled={!value.trim()}>
          <Icon name="plus" size={16} /> Hinzufügen
        </button>
      </div>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.length && <Empty title="Keine stummgeschalteten Wörter" icon="mute" />}
      {q.data?.map((w) => (
        <div key={w.id ?? w.value} className="feed-row">
          <span className="feed-tile">
            <Icon name={w.targets.includes('content') ? 'text' : 'hashtag'} />
          </span>
          <div className="who">
            <div className="t">{w.value}</div>
            <div className="s">
              {w.targets.includes('content') ? 'Text und Hashtags' : 'Nur Hashtags'} · {untilText(w.expiresAt)}
              {w.excludeFollowing ? ' · außer Personen, denen du folgst' : ''}
            </div>
          </div>
          <button className="icon-btn sm" aria-label={`„${w.value}“ entfernen`} onClick={async () => (await run(() => client.removeMutedWord!(w)), q.refetch())}>
            <Icon name="trash" size={18} />
          </button>
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Mastodon: Filter
// ---------------------------------------------------------------------------

const CONTEXTS: { id: UFilter['context'][number]; label: string }[] = [
  { id: 'home', label: 'Startseite & Listen' },
  { id: 'notifications', label: 'Mitteilungen' },
  { id: 'public', label: 'Öffentliche Timelines' },
  { id: 'thread', label: 'Unterhaltungen' },
  { id: 'account', label: 'Profile' },
];

const ACTIONS: { id: UFilter['action']; label: string }[] = [
  { id: 'warn', label: 'Mit Warnung anzeigen' },
  { id: 'blur', label: 'Medien verbergen' },
  { id: 'hide', label: 'Ganz ausblenden' },
];

export function FiltersTab({ accountId }: { accountId: string }) {
  const client = getClient(accountId);
  const q = useQuery({ queryKey: ['filters', accountId], queryFn: () => client.getFilters!() });
  const [editing, setEditing] = useState<UFilter | null>(null);
  const { confirm, node } = useConfirm();
  return (
    <>
      <div className="info-box">
        <Icon name="filter" size={20} />
        <div className="small">Filter werden vom Server angewendet – in FeedSpace genauso wie im Web und in anderen Apps.</div>
      </div>
      <div className="section">
        <button className="btn primary" onClick={() => setEditing({ title: '', keywords: [{ keyword: '', wholeWord: true }], context: ['home', 'notifications', 'public', 'thread'], action: 'warn', expiresIn: null })}>
          <Icon name="plus" size={16} /> Neuer Filter
        </button>
      </div>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.length && <Empty title="Keine Filter" icon="filter" />}
      {q.data?.map((f) => (
        <div key={f.id} className="feed-row">
          <button className="row grow" style={{ gap: 12, textAlign: 'left' }} onClick={() => setEditing(f)}>
            <span className="feed-tile">
              <Icon name="filter" />
            </span>
            <div className="who">
              <div className="t">{f.title}</div>
              <div className="s">
                {f.keywords.map((k) => k.keyword).join(', ') || 'keine Stichwörter'} · {ACTIONS.find((a) => a.id === f.action)?.label} · {untilText(f.expiresAt)}
              </div>
            </div>
          </button>
          <button
            className="icon-btn sm"
            aria-label={`Filter „${f.title}“ löschen`}
            onClick={async () => {
              if (await confirm(`Filter „${f.title}“ löschen?`, 'Löschen', true)) {
                await run(() => client.deleteFilter!(f.id!), 'Filter gelöscht');
                q.refetch();
              }
            }}
          >
            <Icon name="trash" size={18} />
          </button>
        </div>
      ))}
      {editing && (
        <FilterEditor
          filter={editing}
          onClose={() => setEditing(null)}
          onSave={async (f) => {
            if (await run(() => client.saveFilter!(f), 'Filter gespeichert')) {
              setEditing(null);
              q.refetch();
            }
          }}
        />
      )}
      {node}
    </>
  );
}

function FilterEditor({ filter, onClose, onSave }: { filter: UFilter; onClose: () => void; onSave: (f: UFilter) => void }) {
  const [f, setF] = useState<UFilter>(filter);
  const keywords = f.keywords.filter((k) => !k.destroy);
  const setKeyword = (i: number, patch: Partial<UFilter['keywords'][number]>) =>
    setF({ ...f, keywords: f.keywords.map((k, j) => (j === i ? { ...k, ...patch } : k)) });
  const valid = f.title.trim() && keywords.some((k) => k.keyword.trim()) && f.context.length;
  return (
    <Modal
      title={filter.id ? 'Filter bearbeiten' : 'Neuer Filter'}
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={!valid} onClick={() => onSave({ ...f, keywords: f.keywords.filter((k) => k.id || k.keyword.trim()) })}>
          Speichern
        </button>
      }
    >
      <div className="field">
        <label htmlFor="filter-title">Name</label>
        <input id="filter-title" className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="z. B. Spoiler" autoFocus />
      </div>
      <div className="field-label">Stichwörter</div>
      {f.keywords.map((k, i) =>
        k.destroy ? null : (
          <div key={k.id ?? `new${i}`} className="row mt" style={{ gap: 8 }}>
            <input className="input grow" value={k.keyword} onChange={(e) => setKeyword(i, { keyword: e.target.value })} placeholder="Wort oder Wortgruppe" aria-label="Stichwort" />
            <label className="row small" title="Nur ganze Wörter">
              <Switch checked={k.wholeWord} onChange={(v) => setKeyword(i, { wholeWord: v })} label="Ganzes Wort" /> ganzes Wort
            </label>
            <button
              className="icon-btn sm"
              aria-label="Stichwort entfernen"
              onClick={() => setF({ ...f, keywords: k.id ? f.keywords.map((x, j) => (j === i ? { ...x, destroy: true } : x)) : f.keywords.filter((_, j) => j !== i) })}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        ),
      )}
      <button className="btn sm ghost mt" onClick={() => setF({ ...f, keywords: [...f.keywords, { keyword: '', wholeWord: true }] })}>
        <Icon name="plus" size={16} /> Stichwort
      </button>
      <div className="field-label mt">Filtern in</div>
      <div className="chips mt">
        {CONTEXTS.map((c) => (
          <button
            key={c.id}
            className={`chip${f.context.includes(c.id) ? ' active' : ''}`}
            onClick={() => setF({ ...f, context: f.context.includes(c.id) ? f.context.filter((x) => x !== c.id) : [...f.context, c.id] })}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="field-label mt">Aktion</div>
      <div className="chips mt">
        {ACTIONS.map((a) => (
          <button key={a.id} className={`chip${f.action === a.id ? ' active' : ''}`} onClick={() => setF({ ...f, action: a.id })}>
            {a.label}
          </button>
        ))}
      </div>
      <div className="field-label mt">Gültig {filter.expiresAt ? `(derzeit ${untilText(filter.expiresAt)})` : ''}</div>
      <div className="chips mt">
        {filter.id && (
          <button className={`chip${f.expiresIn === undefined ? ' active' : ''}`} onClick={() => setF({ ...f, expiresIn: undefined })}>
            Nicht ändern
          </button>
        )}
        {DURATIONS.map((d) => (
          <button key={d.label} className={`chip${f.expiresIn === d.seconds ? ' active' : ''}`} onClick={() => setF({ ...f, expiresIn: d.seconds })}>
            {d.label}
          </button>
        ))}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Bluesky: Labeler (Moderationsdienste)
// ---------------------------------------------------------------------------

const SETTINGS: { id: 'ignore' | 'warn' | 'hide'; label: string }[] = [
  { id: 'ignore', label: 'Anzeigen' },
  { id: 'warn', label: 'Warnen' },
  { id: 'hide', label: 'Ausblenden' },
];

export function LabelersTab({ accountId }: { accountId: string }) {
  const client = getClient(accountId);
  const q = useQuery({ queryKey: ['labelers', accountId], queryFn: () => client.getLabelers!() });
  const [handle, setHandle] = useState('');
  const [found, setFound] = useState<ULabeler | null>(null);
  const [searching, setSearching] = useState(false);

  const find = async () => {
    if (!handle.trim()) return;
    setSearching(true);
    try {
      setFound(await client.findLabeler!(handle));
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setSearching(false);
    }
  };

  return (
    <>
      <div className="info-box">
        <Icon name="flag" size={20} />
        <div className="small">
          Labeler sind Moderationsdienste im AT Protocol, die Beiträge und Konten kennzeichnen. Abonnierte Labeler gelten auch in der Bluesky-App; für
          jedes Label legst du fest, ob es angezeigt, mit Warnung versehen oder ausgeblendet wird.
        </div>
      </div>
      <div className="section">
        <div className="input-group">
          <Icon name="search" size={18} />
          <input value={handle} onChange={(e) => setHandle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && find()} placeholder="Handle eines Labelers, z. B. moderation.bsky.app" aria-label="Labeler suchen" />
          <button className="btn sm primary" onClick={find} disabled={searching || !handle.trim()}>
            Suchen
          </button>
        </div>
      </div>
      {found && (
        <LabelerCard
          labeler={found}
          accountId={accountId}
          onChange={async () => {
            setFound(await client.findLabeler!(found.did).catch(() => null));
            q.refetch();
          }}
        />
      )}
      <div className="section-title">Abonniert</div>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.length && <Empty title="Keine zusätzlichen Labeler abonniert" icon="flag" />}
      {q.data?.map((l) => <LabelerCard key={l.did} labeler={l} accountId={accountId} onChange={() => q.refetch()} />)}
    </>
  );
}

function LabelerCard({ labeler, accountId, onChange }: { labeler: ULabeler; accountId: string; onChange: () => void }) {
  const client = getClient(accountId);
  const [open, setOpen] = useState(false);
  return (
    <div className="labeler-card">
      <div className="row" style={{ gap: 12 }}>
        <Avatar src={labeler.avatar} name={labeler.name} size={40} />
        <div className="who grow">
          <div className="t">{labeler.name}</div>
          <div className="s">
            @{labeler.handle}
            {labeler.likeCount ? ` · ${labeler.likeCount} Likes` : ''}
          </div>
        </div>
        <button
          className={`btn sm ${labeler.subscribed ? 'outline' : 'primary'}`}
          onClick={async () => (await run(() => client.subscribeLabeler!(labeler.did, !labeler.subscribed), labeler.subscribed ? 'Abo beendet' : 'Labeler abonniert'), onChange())}
        >
          {labeler.subscribed ? 'Abonniert' : 'Abonnieren'}
        </button>
      </div>
      {labeler.description && <div className="small muted mt">{labeler.description}</div>}
      {labeler.subscribed && labeler.labels.length > 0 && (
        <button className="btn sm ghost mt" onClick={() => setOpen(!open)}>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} /> {labeler.labels.length} Labels einstellen
        </button>
      )}
      {open &&
        labeler.labels.map((l) => (
          <div key={l.identifier} className="label-pref">
            <div className="grow">
              <div className="t">{l.name}</div>
              {l.description && <div className="s small muted">{l.description}</div>}
            </div>
            <div className="chips">
              {SETTINGS.map((s) => (
                <button
                  key={s.id}
                  className={`chip${l.setting === s.id ? ' active' : ''}`}
                  onClick={async () => (await run(() => client.setLabelPreference!(labeler.did, l.identifier, s.id)), onChange())}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        ))}
    </div>
  );
}

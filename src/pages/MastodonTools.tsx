import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import type { Account, NotificationPolicyValue, UNotificationPolicy, UNotificationRequest, UScheduledPost } from '../api/types';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast } from '../state/ui';
import { useTitle } from '../lib/hooks';
import { fullTime } from '../lib/time';
import { hasNotificationRequests } from '../lib/mastoFeatures';
import { Avatar, Empty, ErrorBox, Loading, Modal, PageHeader, Tabs, useConfirm } from '../components/ui';
import { DisplayName } from '../components/RichText';
import { ProfileRow } from './Profile';
import { NotificationItem } from './Notifications';

const VISIBILITY: Record<string, string> = { public: 'Öffentlich', unlisted: 'Nicht gelistet', private: 'Nur Follower', direct: 'Nur Erwähnte' };

/** Datum für <input type="datetime-local"> in lokaler Zeit */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------------- Geplante Beiträge ----------------

export function ScheduledPostsPage() {
  const { accountId = '' } = useParams();
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  useTitle('Geplante Beiträge');
  const client = account ? getClient(accountId) : undefined;
  const q = useQuery({ queryKey: ['scheduled', accountId], queryFn: () => client!.getScheduledPosts!(), enabled: !!client?.getScheduledPosts });
  const { confirm, node } = useConfirm();
  const [editing, setEditing] = useState<UScheduledPost | null>(null);
  if (!account || !client?.getScheduledPosts) return <PageHeader back title="Geplante Beiträge" />;

  const cancel = async (p: UScheduledPost) => {
    if (!(await confirm('Diesen geplanten Beitrag zurückziehen? Er wird dann nicht veröffentlicht.', 'Zurückziehen', true))) return;
    try {
      await client.cancelScheduledPost!(p.id);
      toast('Geplanter Beitrag zurückgezogen', 'success');
      q.refetch();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <>
      <PageHeader back title="Geplante Beiträge" subtitle={`@${account.handle}`} />
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.length && (
        <Empty title="Keine geplanten Beiträge" icon="clock">
          Beim Schreiben kannst du über das Uhr-Symbol einen Zeitpunkt für die Veröffentlichung wählen.
        </Empty>
      )}
      {q.data?.map((p) => (
        <div key={p.id} className="scheduled-post">
          <div className="row small muted" style={{ gap: 6 }}>
            <Icon name="clock" size={14} /> <b>{fullTime(p.scheduledAt)}</b>
            {p.visibility && <span>· {VISIBILITY[p.visibility] ?? p.visibility}</span>}
            {p.mediaCount > 0 && <span>· {p.mediaCount} Medien</span>}
            {p.pollOptions?.length ? <span>· Umfrage</span> : null}
          </div>
          {p.spoiler && <div className="small bold mt">CW: {p.spoiler}</div>}
          <div className="scheduled-text">{p.text || <span className="muted">(ohne Text)</span>}</div>
          {p.pollOptions?.length ? (
            <ul className="small muted" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {p.pollOptions.map((o, i) => (
                <li key={i}>{o}</li>
              ))}
            </ul>
          ) : null}
          <div className="row mt" style={{ gap: 8 }}>
            <button className="btn sm outline" onClick={() => setEditing(p)}>
              <Icon name="calendar" size={14} /> Zeitpunkt ändern
            </button>
            <button className="btn sm danger" onClick={() => cancel(p)}>
              <Icon name="trash" size={14} /> Zurückziehen
            </button>
          </div>
        </div>
      ))}
      {editing && (
        <RescheduleDialog
          post={editing}
          onClose={() => setEditing(null)}
          onSave={async (iso) => {
            try {
              await client.reschedulePost!(editing.id, iso);
              toast('Zeitpunkt geändert', 'success');
              setEditing(null);
              q.refetch();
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

function RescheduleDialog({ post, onClose, onSave }: { post: UScheduledPost; onClose: () => void; onSave: (iso: string) => void }) {
  const [value, setValue] = useState(toLocalInput(post.scheduledAt));
  const date = new Date(value);
  // Mastodon verlangt mindestens fünf Minuten Vorlauf
  const tooSoon = !(date.getTime() > Date.now() + 5 * 60_000);
  return (
    <Modal
      title="Zeitpunkt ändern"
      size="sm"
      onClose={onClose}
      footer={
        <button className="btn primary" disabled={tooSoon} onClick={() => onSave(date.toISOString())}>
          Speichern
        </button>
      }
    >
      <div className="modal-body">
        <div className="field">
          <label htmlFor="resched">Veröffentlichen am</label>
          <input id="resched" className="input" type="datetime-local" value={value} min={toLocalInput(new Date(Date.now() + 6 * 60_000).toISOString())} onChange={(e) => setValue(e.target.value)} />
        </div>
        {tooSoon && <p className="hint">Der Zeitpunkt muss mindestens fünf Minuten in der Zukunft liegen.</p>}
      </div>
    </Modal>
  );
}

// ---------------- Mitteilungsanfragen ----------------

const POLICY_ROWS: { key: keyof Omit<UNotificationPolicy, 'pendingRequests'>; title: string; desc: string }[] = [
  { key: 'notFollowing', title: 'Personen, denen du nicht folgst', desc: 'Bis du ihnen manuell zustimmst' },
  { key: 'notFollowers', title: 'Personen, die dir nicht folgen', desc: 'Einschließlich derer, die dir seit weniger als drei Tagen folgen' },
  { key: 'newAccounts', title: 'Neue Konten', desc: 'Die in den letzten 30 Tagen erstellt wurden' },
  { key: 'privateMentions', title: 'Unerwünschte private Erwähnungen', desc: 'Sofern es keine Antwort auf deine Erwähnung ist oder du der Person folgst' },
  { key: 'limitedAccounts', title: 'Von Moderatoren eingeschränkte Konten', desc: 'Durch die Moderation deines Servers eingeschränkt' },
];

const POLICY_LABEL: Record<NotificationPolicyValue, string> = { accept: 'Annehmen', filter: 'Filtern', drop: 'Ignorieren' };

export function NotificationRequestsPage() {
  const { accountId = '' } = useParams();
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  useTitle('Mitteilungsanfragen');
  const [tab, setTab] = useState('requests');
  const client = account ? getClient(accountId) : undefined;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifRequests', accountId], queryFn: () => client!.getNotificationRequests!(), enabled: !!client?.getNotificationRequests });
  const policy = useQuery({ queryKey: ['notifPolicy', accountId], queryFn: () => client!.getNotificationPolicy!(), enabled: !!client?.getNotificationPolicy });
  const [open, setOpen] = useState<UNotificationRequest | null>(null);
  if (!account || !client?.getNotificationRequests) return <PageHeader back title="Mitteilungsanfragen" />;

  const answer = async (r: UNotificationRequest, accept: boolean) => {
    try {
      await client.answerNotificationRequest!(r.id, accept);
      toast(accept ? `Mitteilungen von @${r.account.handle} werden angezeigt` : 'Anfrage verworfen', 'success');
      setOpen(null);
      q.refetch();
      policy.refetch();
      qc.invalidateQueries({ queryKey: ['notifications'] });
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const setPolicy = async (key: keyof UNotificationPolicy, value: NotificationPolicyValue) => {
    try {
      await client.setNotificationPolicy!({ [key]: value });
      policy.refetch();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <>
      <PageHeader back title="Mitteilungsanfragen" subtitle={`@${account.handle}`}>
        <Tabs
          fill
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'requests', label: q.data?.length ? `Anfragen (${q.data.length})` : 'Anfragen' },
            { id: 'policy', label: 'Einstellungen' },
          ]}
        />
      </PageHeader>
      {tab === 'requests' && (
        <>
          <p className="section small muted" style={{ margin: 0 }}>
            Mitteilungen von Personen, die deine Filtereinstellungen betreffen, landen hier statt in deinen Mitteilungen.
          </p>
          {q.isLoading && <Loading />}
          {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
          {q.data && !q.data.length && <Empty title="Keine Anfragen" icon="inbox" />}
          {q.data?.map((r) => (
            <ProfileRow
              key={r.id}
              profile={r.account}
              right={
                <span className="row" style={{ gap: 6 }} onClick={(e) => e.preventDefault()}>
                  <button className="btn sm ghost" onClick={() => setOpen(r)} title="Gefilterte Mitteilungen ansehen">
                    <Icon name="eye" size={14} /> {r.count}
                  </button>
                  <button className="btn sm primary" onClick={() => answer(r, true)}>
                    Annehmen
                  </button>
                  <button className="btn sm outline" onClick={() => answer(r, false)}>
                    Verwerfen
                  </button>
                </span>
              }
            />
          ))}
        </>
      )}
      {tab === 'policy' && (
        <>
          {policy.isLoading && <Loading />}
          {policy.error && <ErrorBox error={policy.error} onRetry={() => policy.refetch()} />}
          {policy.data && (
            <>
              <p className="section small muted" style={{ margin: 0 }}>
                <b>Filtern</b>: in die Anfragen verschieben. <b>Ignorieren</b>: gar nicht erst zustellen.
              </p>
              {POLICY_ROWS.map((row) => (
                <div key={row.key} className="setting-row">
                  <div className="grow">
                    <div>{row.title}</div>
                    <div className="small muted">{row.desc}</div>
                  </div>
                  <select className="input" style={{ width: 'auto' }} value={policy.data[row.key]} onChange={(e) => setPolicy(row.key, e.target.value as NotificationPolicyValue)} aria-label={row.title}>
                    {(['accept', 'filter', 'drop'] as const).map((v) => (
                      <option key={v} value={v}>
                        {POLICY_LABEL[v]}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </>
          )}
        </>
      )}
      {open && <RequestItemsDialog request={open} onClose={() => setOpen(null)} onAnswer={(a) => answer(open, a)} />}
    </>
  );
}

function RequestItemsDialog({ request, onClose, onAnswer }: { request: UNotificationRequest; onClose: () => void; onAnswer: (accept: boolean) => void }) {
  const client = getClient(request.sourceId);
  const q = useQuery({ queryKey: ['notifRequestItems', request.sourceId, request.account.id], queryFn: () => client.getNotificationRequestItems!(request.account.id) });
  return (
    <Modal
      title={
        <span className="row" style={{ gap: 8 }}>
          <Avatar src={request.account.avatar} size={24} />
          <DisplayName name={request.account.displayName} emojis={request.account.emojis} />
        </span>
      }
      onClose={onClose}
      footer={
        <>
          <button className="btn outline" onClick={() => onAnswer(false)}>
            Verwerfen
          </button>
          <button className="btn primary" onClick={() => onAnswer(true)}>
            Annehmen
          </button>
        </>
      }
    >
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} />}
      {q.data?.map((n) => (
        <NotificationItem key={n.key} n={n} showAccount={false} />
      ))}
      {q.data && !q.data.length && <Empty title="Keine Mitteilungen" icon="inbox" />}
    </Modal>
  );
}

/** Hinweis über den Mitteilungen: gefilterte Anfragen warten */
export function NotificationRequestsBanner({ accounts }: { accounts: Account[] }) {
  const eligible = accounts.filter(hasNotificationRequests);
  const q = useQuery({
    queryKey: ['notifRequestCounts', eligible.map((a) => a.id).join()],
    enabled: eligible.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () =>
      Promise.all(
        eligible.map(async (a) => ({
          account: a,
          count: await getClient(a.id)
            .getNotificationPolicy!()
            .then((p) => p.pendingRequests ?? 0)
            .catch(() => 0),
        })),
      ),
  });
  const pending = (q.data ?? []).filter((x) => x.count > 0);
  if (!pending.length) return null;
  return (
    <>
      {pending.map(({ account, count }) => (
        <Link key={account.id} to={`/notification-requests/${account.id}`} className="requests-banner">
          <Icon name="inbox" size={20} />
          <span className="grow">
            <b>
              {count} {count === 1 ? 'Mitteilungsanfrage' : 'Mitteilungsanfragen'}
            </b>
            <span className="small muted"> · gefiltert für @{account.handle}</span>
          </span>
          <Icon name="chevron-right" size={18} />
        </Link>
      ))}
    </>
  );
}

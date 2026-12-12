import { ScrollChips } from '../lib/hscroll';
import { NotificationRequestsBanner } from './MastodonTools';
import { useSettings } from '../state/settings';
import { isNotificationFromMutedDomain } from '../lib/domains';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type { UNotification } from '../api/types';
import { getClient } from '../api/registry';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast } from '../state/ui';
import { shortTime } from '../lib/time';
import { postPath, profilePath } from '../lib/routes';
import { networkOf, useSourceInfo } from '../lib/sources';
import { useTitle, useUnreadNotifications } from '../lib/hooks';
import { Avatar, Empty, LoadMore, PageHeader, Tabs } from '../components/ui';
import { PostCard } from '../components/PostCard';
import { DisplayName } from '../components/RichText';
import { sanitizeHtml } from '../lib/html';

const ICON: Record<UNotification['type'], string> = {
  like: 'heart-fill',
  repost: 'repost',
  reply: 'reply',
  mention: 'at',
  quote: 'quote',
  follow: 'user-plus',
  follow_request: 'user-plus',
  poll: 'poll',
  update: 'edit',
  status: 'bell',
  starterpack: 'users',
  verified: 'check-circle',
  collection: 'users',
  other: 'info',
};

function text(n: UNotification, protocol: string): string {
  switch (n.type) {
    case 'collection':
      return n.collectionEvent === 'updated'
        ? `hat die Collection „${n.collection?.name ?? ''}“ aktualisiert, in der du empfohlen wirst`
        : `hat dich in die Collection „${n.collection?.name ?? ''}“ aufgenommen`;
    case 'like':
      return protocol === 'atproto' ? 'gefällt dein Beitrag' : 'hat deinen Beitrag favorisiert';
    case 'repost':
      return protocol === 'atproto' ? 'hat deinen Beitrag repostet' : 'hat deinen Beitrag geteilt';
    case 'follow':
      return 'folgt dir jetzt';
    case 'follow_request':
      return 'möchte dir folgen';
    case 'poll':
      return 'Eine Umfrage ist beendet';
    case 'update':
      return 'hat einen Beitrag bearbeitet, den du geteilt hast';
    case 'status':
      return 'hat etwas gepostet';
    case 'starterpack':
      return 'ist über dein Starterpaket beigetreten';
    case 'verified':
      return 'Dein Verifizierungsstatus hat sich geändert';
    default:
      return '';
  }
}

export function NotificationsPage({ embedded }: { embedded?: boolean } = {}) {
  useTitle(embedded ? '' : 'Mitteilungen', !embedded);
  const accounts = useAccounts((s) => s.accounts);
  const [filter, setFilter] = useState<'all' | 'mentions'>('all');
  const [only, setOnly] = useState<string | null>(null);
  const unread = useUnreadNotifications();
  const qc = useQueryClient();
  const active = only ? accounts.filter((a) => a.id === only) : accounts;

  // Gemeinsame Liste: je Konto eigene Seiten, chronologisch zusammengeführt
  const q = useInfiniteQuery({
    queryKey: ['notifications', active.map((a) => a.id).join(), filter],
    initialPageParam: {} as Record<string, string | null | undefined>,
    queryFn: async ({ pageParam }) => {
      const results = await Promise.all(
        active.map(async (a) => {
          const cursor = pageParam[a.id];
          if (cursor === null) return { id: a.id, items: [] as UNotification[], cursor: null as string | null, error: undefined as string | undefined };
          try {
            const page = await getClient(a.id).getNotifications(cursor ?? undefined, filter);
            // Kein Fortschritt (gleicher Cursor) → Konto ist erschöpft
            const next = page.cursor && page.cursor !== cursor && page.items.length ? page.cursor : null;
            return { id: a.id, items: page.items, cursor: next, error: undefined };
          } catch (e) {
            return { id: a.id, items: [] as UNotification[], cursor: null, error: errorMessage(e) };
          }
        }),
      );
      return {
        items: results.flatMap((r) => r.items).sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt)),
        next: Object.fromEntries(results.map((r) => [r.id, r.cursor])),
        errors: results.filter((r) => r.error).map((r) => `@${accounts.find((a) => a.id === r.id)?.handle}: ${r.error}`),
      };
    },
    getNextPageParam: (last) => (Object.values(last.next).some((c) => c) ? last.next : undefined),
    enabled: accounts.length > 0,
  });

  // Als gelesen markieren, sobald die Liste geladen ist
  useEffect(() => {
    if (!q.data || q.data.pages.length !== 1) return;
    const t = setTimeout(() => {
      active.forEach((a) => {
        if (unread.byAccount[a.id]) getClient(a.id).markNotificationsRead().then(() => qc.invalidateQueries({ queryKey: ['unread', a.id] })).catch(() => undefined);
      });
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data?.pages.length, only]);

  const mutedDomains = useSettings((s) => s.mutedDomains);
  const items = useMemo(() => {
    const seen = new Set<string>();
    const proto = (id: string) => accounts.find((a) => a.id === id)?.protocol;
    return (q.data?.pages.flatMap((p) => p.items) ?? []).filter(
      (n) => !seen.has(n.key) && !!seen.add(n.key) && !isNotificationFromMutedDomain(n, proto(n.sourceId), mutedDomains),
    );
  }, [q.data, mutedDomains]); // eslint-disable-line react-hooks/exhaustive-deps
  const errors = q.data?.pages[0]?.errors ?? [];

  return (
    <>
      <HeaderShell embedded={embedded}>
        <Tabs
          fill
          active={filter}
          onChange={(id) => setFilter(id as 'all' | 'mentions')}
          tabs={[
            { id: 'all', label: 'Alle' },
            { id: 'mentions', label: 'Erwähnungen' },
          ]}
        />
        {accounts.length > 1 && (
          <ScrollChips>
            <button className={`chip${!only ? ' active' : ''}`} onClick={() => setOnly(null)}>
              <Icon name="all-accounts" size={16} /> Alle Konten {unread.total > 0 && <span className="badge" style={{ border: 0 }}>{unread.total}</span>}
            </button>
            {accounts.map((a) => (
              <button key={a.id} className={`chip${only === a.id ? ' active' : ''}`} onClick={() => setOnly(a.id)}>
                <Avatar src={a.avatar} size={18} network={networkOf(a)} /> @{a.handle}
                {unread.byAccount[a.id] > 0 && <span className="badge" style={{ border: 0 }}>{unread.byAccount[a.id]}</span>}
              </button>
            ))}
          </ScrollChips>
        )}
      </HeaderShell>
      {!accounts.length && <Empty title="Keine Konten" icon="bell">Füge ein Konto hinzu, um Mitteilungen zu sehen.</Empty>}
      {errors.map((e, i) => (
        <div key={i} className="error-box">
          <Icon name="warning" size={20} /> {e}
        </div>
      ))}
      <NotificationRequestsBanner accounts={active} />
      {items.map((n) => (
        <NotificationItem key={n.key} n={n} showAccount={accounts.length > 1 && !only} />
      ))}
      {!q.isLoading && !items.length && accounts.length > 0 && <Empty title="Keine Mitteilungen" icon="bell" />}
      {accounts.length > 0 && <LoadMore onLoad={() => q.fetchNextPage()} loading={q.isFetching} done={!q.hasNextPage} error={q.error} />}
    </>
  );
}

export function NotificationItem({ n, showAccount }: { n: UNotification; showAccount: boolean }) {
  const navigate = useNavigate();
  const src = useSourceInfo(n.sourceId);
  const protocol = n.post?.protocol ?? n.subject?.protocol ?? (src?.network === 'bluesky' ? 'atproto' : 'activitypub');
  const [answered, setAnswered] = useState<boolean | null>(null);

  // Antworten, Erwähnungen und Zitate wie normale Beiträge darstellen
  if (n.post && ['reply', 'mention', 'quote', 'status'].includes(n.type)) {
    return (
      <div style={{ position: 'relative' }}>
        {showAccount && src && <AccountTag color={src.color} handle={src.sub} />}
        <PostCard post={n.post} />
      </div>
    );
  }

  const first = n.actors[0];
  const others = n.actors.length - 1;
  return (
    <div
      className={`notif${n.isRead === false ? ' unread' : ''}`}
      onClick={() => {
        if (n.collection) navigate(`/collection/${n.sourceId}/${encodeURIComponent(n.collection.id)}`);
        else if (n.starterPackUri) navigate(`/starterpack/${n.sourceId}/${encodeURIComponent(n.starterPackUri)}`);
        else if (n.subject) navigate(postPath(n.subject));
        else if (n.post) navigate(postPath(n.post));
        else if (first) navigate(profilePath(n.sourceId, first.handle));
      }}
    >
      <div className={`notif-icon ${n.type}`}>
        <Icon name={ICON[n.type]} />
      </div>
      <div className="notif-body">
        <div className="notif-avatars">
          {n.actors.slice(0, 8).map((a) => (
            <Link key={a.id} to={profilePath(n.sourceId, a.handle)} onClick={(e) => e.stopPropagation()}>
              <Avatar src={a.avatar} name={a.displayName} size={32} />
            </Link>
          ))}
        </div>
        <div className="notif-text">
          {first && (
            <strong>
              <DisplayName name={first.displayName} emojis={first.emojis} verified={first.verified} />
            </strong>
          )}
          {n.type === 'other' && n.fallback ? (
            // Mastodon-Ersatztext für Mitteilungsarten, die FeedSpace noch nicht kennt
            <span className="rich html" dangerouslySetInnerHTML={{ __html: sanitizeHtml(n.fallback.title) }} />
          ) : (
            <>
              {others > 0 && ` und ${others} ${others === 1 ? 'weitere Person' : 'weitere'}`} {text(n, protocol)}
            </>
          )}{' '}
          <span className="time">· {shortTime(n.createdAt)}</span>
          {showAccount && src && <span className="small muted"> · {src.sub}</span>}
        </div>
        {n.type === 'other' && n.fallback?.summary && <div className="notif-subject rich html" dangerouslySetInnerHTML={{ __html: sanitizeHtml(n.fallback.summary) }} />}
        {(n.subject || n.post) && <div className="notif-subject">{(n.subject ?? n.post)!.content.text || (n.subject ?? n.post)!.media.length + ' Medien'}</div>}
        {n.type === 'follow_request' && n.requestAccountId && (
          <div className="row mt" onClick={(e) => e.stopPropagation()}>
            {answered === null ? (
              <>
                <button
                  className="btn sm primary"
                  onClick={async () => {
                    await getClient(n.sourceId).answerFollowRequest!(n.requestAccountId!, true);
                    setAnswered(true);
                    toast('Anfrage angenommen', 'success');
                  }}
                >
                  Annehmen
                </button>
                <button
                  className="btn sm outline"
                  onClick={async () => {
                    await getClient(n.sourceId).answerFollowRequest!(n.requestAccountId!, false);
                    setAnswered(false);
                  }}
                >
                  Ablehnen
                </button>
              </>
            ) : (
              <span className="small muted">{answered ? 'Angenommen' : 'Abgelehnt'}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function AccountTag({ color, handle }: { color: string; handle: string }) {
  return (
    <span
      className="small account-tag"
      title={handle}
      style={{ position: 'absolute', right: 14, top: 10, zIndex: 1, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 5, pointerEvents: 'none' }}
    >
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: color }} />
      <span className="handle">{handle}</span>
    </span>
  );
}

/** In der Spaltenansicht ohne Seitentitel, sonst als normale Kopfzeile */
function HeaderShell({ embedded, children }: { embedded?: boolean; children: React.ReactNode }) {
  if (embedded) return <div className="column-subheader">{children}</div>;
  return <PageHeader title="Mitteilungen">{children}</PageHeader>;
}

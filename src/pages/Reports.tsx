import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import type { UReport } from '../api/types';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast } from '../state/ui';
import { shortTime } from '../lib/time';
import { useTitle } from '../lib/hooks';
import { Empty, ErrorBox, LoadMore, Loading, PageHeader, Tabs } from '../components/ui';
import { PostCard } from '../components/PostCard';

/** Lemmy/PieFed: Meldungen aus den moderierten Communities bearbeiten */
export function ReportsPage() {
  const { accountId = '' } = useParams();
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  const [tab, setTab] = useState<'open' | 'all'>('open');
  useTitle('Meldungen');
  const client = account ? getClient(accountId) : undefined;
  const q = useInfiniteQuery({
    queryKey: ['reports', accountId, tab],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => client!.getReports!(tab === 'open', pageParam),
    getNextPageParam: (l) => l.cursor,
    enabled: !!client?.getReports,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  if (!client?.getReports) {
    return (
      <>
        <PageHeader back title="Meldungen" />
        <Empty title="Nicht verfügbar" icon="flag">
          Meldungen lassen sich mit Lemmy- und PieFed-Konten bearbeiten, die Communities moderieren.
        </Empty>
      </>
    );
  }

  const resolve = async (r: UReport, resolved: boolean) => {
    try {
      await client.resolveReport!(r, resolved);
      toast(resolved ? 'Meldung erledigt' : 'Meldung wieder geöffnet', 'success');
      q.refetch();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <>
      <PageHeader back title="Meldungen" subtitle={`@${account!.handle}`}>
        <Tabs
          tabs={[
            { id: 'open', label: 'Offen' },
            { id: 'all', label: 'Alle' },
          ]}
          active={tab}
          onChange={(t) => setTab(t as typeof tab)}
        />
      </PageHeader>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !items.length && (
        <Empty title={tab === 'open' ? 'Keine offenen Meldungen' : 'Keine Meldungen'} icon="check-circle">
          Hier erscheinen Meldungen zu Beiträgen und Kommentaren in Communities, die du moderierst.
        </Empty>
      )}
      {items.map((r) => (
        <div key={r.id} className="report-item">
          <div className="report-head">
            <Icon name="flag" size={16} />
            <div className="grow">
              <strong>{r.reason || 'Ohne Begründung'}</strong>
              <div className="small muted">
                gemeldet von @{r.reporter.handle} · {shortTime(r.createdAt)}
                {r.community ? ` · ${r.community}` : ''}
                {r.kind === 'comment' ? ' · Kommentar' : ''}
              </div>
            </div>
            <button className={`btn sm ${r.resolved ? 'outline' : 'primary'}`} onClick={() => resolve(r, !r.resolved)}>
              <Icon name={r.resolved ? 'refresh' : 'check'} size={16} /> {r.resolved ? 'Wieder öffnen' : 'Erledigt'}
            </button>
          </div>
          <PostCard post={r.post} hideReplyContext />
        </div>
      ))}
      {items.length > 0 && <LoadMore onLoad={() => q.fetchNextPage()} loading={q.isFetchingNextPage} done={!q.hasNextPage} />}
    </>
  );
}

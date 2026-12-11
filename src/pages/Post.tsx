import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import type { UThread, UThreadNode } from '../api/types';
import { PostCard, ThreadPositionContext } from '../components/PostCard';
import { ErrorBox, Loading, PageHeader, LoadMore, Empty } from '../components/ui';
import { ProfileRow } from './Profile';
import { useAccounts } from '../state/accounts';
import { useUi } from '../state/ui';
import { Icon } from '../icons/Icon';
import { useTitle } from '../lib/hooks';

export function ThreadPage() {
  const { accountId = '', postId = '' } = useParams();
  const id = decodeURIComponent(postId);
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  const openComposer = useUi((s) => s.openComposer);
  const q = useQuery({ queryKey: ['thread', accountId, id], queryFn: () => getClient(accountId).getThread(id), enabled: !!account });
  const focusRef = useRef<HTMLDivElement>(null);
  useTitle(q.data ? `${q.data.focus.author.displayName}: „${q.data.focus.content.text.slice(0, 40)}“` : 'Beitrag');

  useEffect(() => {
    if (q.data?.ancestors.length) focusRef.current?.scrollIntoView({ block: 'start' });
  }, [q.data]);
  const numbering = useMemo(() => (q.data ? threadNumbering(q.data) : null), [q.data]);

  if (!account) return <PageHeader back title="Konto nicht gefunden" />;
  return (
    <>
      <PageHeader back title="Beitrag" subtitle={`über @${account.handle}`} />
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <ThreadPositionContext.Provider value={numbering}>
          {q.data.ancestors.map((p, i) => (
            <PostCard key={p.key} post={p} threadAbove={i > 0} threadBelow hideReplyContext />
          ))}
          <div ref={focusRef} style={{ scrollMarginTop: 60 }}>
            <PostCard post={q.data.focus} focus />
          </div>
          {!q.data.focus.viewer.replyDisabled && (
            <button className="post" style={{ width: '100%', alignItems: 'center', paddingBottom: 12 }} onClick={() => openComposer({ replyTo: q.data!.focus })}>
              <Icon name="reply" />
              <span className="muted">Antwort schreiben …</span>
            </button>
          )}
          <ThreadReplies nodes={q.data.replies} depth={0} />
          {q.data.replies.length === 0 && <div className="load-more small">Noch keine Antworten</div>}
        </ThreadPositionContext.Provider>
      )}
    </>
  );
}

/**
 * Nummerierung („1/5“) für Threads, die eine Person mit mehreren eigenen Beiträgen
 * hintereinander geschrieben hat – vom Thread-Anfang über die gezeigten Vorgänger
 * und den aufgerufenen Beitrag bis zu den Fortsetzungen derselben Person.
 */
export function threadNumbering(t: UThread): Map<string, { index: number; total: number }> | null {
  const head = [...t.ancestors, t.focus];
  const author = head[0].author.id;
  // Der gezeigte Anfang muss der echte Thread-Anfang sein
  if (head[0].isReply) return null;
  const chain = [];
  for (const p of head) {
    if (p.author.id !== author) break;
    chain.push(p);
  }
  if (chain.length === head.length) {
    let nodes = t.replies;
    for (let guard = 0; guard < 200; guard++) {
      const next = nodes.find((n) => n.post.author.id === author);
      if (!next) break;
      chain.push(next.post);
      nodes = next.replies;
    }
  }
  if (chain.length < 2) return null;
  return new Map(chain.map((p, i) => [p.key, { index: i + 1, total: chain.length }]));
}

/** Antworten mit Verbindungslinien, wie bei Bluesky: direkte Unterhaltungsketten bleiben verbunden */
function ThreadReplies({ nodes, depth }: { nodes: UThreadNode[]; depth: number }) {
  const [showHidden, setShowHidden] = useState(false);
  const visible = nodes.filter((n) => !n.post.hiddenByAuthor);
  const hidden = nodes.filter((n) => n.post.hiddenByAuthor);
  return (
    <>
      {visible.map((n) => (
        <ReplyChain key={n.post.key} node={n} depth={depth} />
      ))}
      {hidden.length > 0 && (
        <button className="hidden-replies-toggle small" onClick={() => setShowHidden(!showHidden)}>
          <Icon name={showHidden ? 'eye-off' : 'eye'} size={16} />{' '}
          {showHidden ? 'Ausgeblendete Antworten verbergen' : `${hidden.length} vom Autor ausgeblendete ${hidden.length === 1 ? 'Antwort' : 'Antworten'} anzeigen`}
        </button>
      )}
      {showHidden &&
        hidden.map((n) => (
          <div key={n.post.key} className="reply-hidden-by-author">
            <ReplyChain node={n} depth={depth} />
          </div>
        ))}
    </>
  );
}

function ReplyChain({ node, depth }: { node: UThreadNode; depth: number }) {
  // Kette entlang der ersten Antwort verfolgen
  const chain: UThreadNode[] = [node];
  let cur = node;
  while (cur.replies.length === 1 && chain.length < 12) {
    cur = cur.replies[0];
    chain.push(cur);
  }
  const rest = cur.replies;
  return (
    <div style={depth > 0 ? { borderLeft: '2px solid var(--line)', marginLeft: depth === 1 ? 38 : 16 } : undefined}>
      {chain.map((n, i) => (
        <PostCard key={n.post.key} post={n.post} threadAbove={i > 0} threadBelow={i < chain.length - 1} hideReplyContext />
      ))}
      {rest.length > 0 && depth < 4 && <ThreadReplies nodes={rest} depth={depth + 1} />}
    </div>
  );
}

/** Wer hat geliked / geteilt / zitiert */
export function InteractionsPage({ kind }: { kind: 'likes' | 'reposts' | 'quotes' }) {
  const { accountId = '', postId = '' } = useParams();
  const id = decodeURIComponent(postId);
  const title = kind === 'likes' ? 'Gefällt' : kind === 'reposts' ? 'Geteilt von' : 'Zitate';
  useTitle(title);
  const profiles = useInfiniteQuery({
    queryKey: ['interactions', kind, accountId, id],
    enabled: kind !== 'quotes',
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => (kind === 'likes' ? getClient(accountId).getLikedBy(id, pageParam) : getClient(accountId).getRepostedBy(id, pageParam)),
    getNextPageParam: (last) => last.cursor,
  });
  const quotes = useInfiniteQuery({
    queryKey: ['quotes', accountId, id],
    enabled: kind === 'quotes',
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => getClient(accountId).getQuotes!(id, pageParam),
    getNextPageParam: (last) => last.cursor,
  });
  const items = useMemo(() => profiles.data?.pages.flatMap((p) => p.items) ?? [], [profiles.data]);
  const qItems = useMemo(() => quotes.data?.pages.flatMap((p) => p.items) ?? [], [quotes.data]);
  const active = kind === 'quotes' ? quotes : profiles;
  return (
    <>
      <PageHeader back title={title} />
      {kind === 'quotes' ? qItems.map((p) => <PostCard key={p.key} post={p} />) : items.map((p) => <ProfileRow key={p.id} profile={p} />)}
      {!active.isLoading && (kind === 'quotes' ? qItems : items).length === 0 && !active.error && <Empty title="Noch niemand" icon={kind === 'likes' ? 'heart' : kind === 'reposts' ? 'repost' : 'quote'} />}
      <LoadMore onLoad={() => active.fetchNextPage()} loading={active.isFetching} done={!active.hasNextPage} error={active.error} />
    </>
  );
}

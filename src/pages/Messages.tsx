import { ScrollChips } from '../lib/hscroll';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UConversation, UMessage } from '../api/types';
import { getClient } from '../api/registry';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast, useUi } from '../state/ui';
import { networkOf } from '../lib/sources';
import { fullTime, shortTime } from '../lib/time';
import { useMessageAccounts, useTitle } from '../lib/hooks';
import { Avatar, Empty, ErrorBox, LoadMore, Loading, PageHeader } from '../components/ui';
import { RichText } from '../components/RichText';
import { QuoteCard } from '../components/Embeds';
import { MediaGrid } from '../components/Media';

export function MessagesPage() {
  useTitle('Nachrichten');
  const accounts = useMessageAccounts();
  const openComposer = useUi((s) => s.openComposer);
  const [only, setOnly] = useState<string | null>(null);
  const active = only ? accounts.filter((a) => a.id === only) : accounts;
  const q = useQuery({
    queryKey: ['convos', active.map((a) => a.id).join()],
    enabled: accounts.length > 0,
    refetchInterval: 60_000,
    queryFn: async () => {
      const res = await Promise.all(
        active.map(async (a) => {
          try {
            return { items: (await getClient(a.id).listConversations()).items, error: undefined as string | undefined, a };
          } catch (e) {
            return { items: [] as UConversation[], error: errorMessage(e), a };
          }
        }),
      );
      return {
        items: res.flatMap((r) => r.items).sort((x, y) => Date.parse(y.lastMessage?.createdAt ?? '0') - Date.parse(x.lastMessage?.createdAt ?? '0')),
        errors: res.filter((r) => r.error).map((r) => `@${r.a.handle}: ${r.error}`),
      };
    },
  });
  return (
    <>
      <PageHeader
        title="Nachrichten"
        right={
          accounts.some((a) => getClient(a.id).features.directMessages === 'statuses') && (
            <button className="icon-btn" onClick={() => openComposer({ visibility: 'direct' })} aria-label="Neue private Erwähnung" title="Neue private Nachricht (Fediverse)">
              <Icon name="compose" />
            </button>
          )
        }
      >
        {accounts.length > 1 && (
          <ScrollChips>
            <button className={`chip${!only ? ' active' : ''}`} onClick={() => setOnly(null)}>
              Alle
            </button>
            {accounts.map((a) => (
              <button key={a.id} className={`chip${only === a.id ? ' active' : ''}`} onClick={() => setOnly(a.id)}>
                <Avatar src={a.avatar} size={18} network={networkOf(a)} /> @{a.handle}
              </button>
            ))}
          </ScrollChips>
        )}
      </PageHeader>
      <div className="info-box">
        <Icon name="info" size={20} />
        <div className="small">
          Bluesky-Chats nutzen den Bluesky-Chatdienst – das App-Passwort muss dafür mit „Zugriff auf Direktnachrichten“ erstellt worden sein. Bei
          Mastodon & Co. sind Direktnachrichten Beiträge mit der Sichtbarkeit „Nur Erwähnte“. Misskey-Chats und private Nachrichten von Lemmy/PieFed
          erscheinen ebenfalls hier. Neue Unterhaltungen startest du über das Profil einer Person.
        </div>
      </div>
      {q.isLoading && <Loading />}
      {q.data?.errors.map((e, i) => (
        <div key={i} className="error-box">
          <Icon name="warning" size={20} /> {e}
        </div>
      ))}
      {q.data?.items.map((c) => <ConvoRow key={`${c.sourceId}|${c.id}`} c={c} />)}
      {!accounts.length && (
        <Empty title="Keine Konten mit Nachrichten" icon="chat">
          Füge ein Bluesky-, Mastodon-, Misskey- oder Lemmy-Konto hinzu, um Direktnachrichten zu nutzen.
        </Empty>
      )}
      {q.data && !q.data.items.length && <Empty title="Keine Unterhaltungen" icon="chat" />}
    </>
  );
}

function ConvoRow({ c }: { c: UConversation }) {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === c.sourceId));
  const m = c.members[0];
  return (
    <Link to={`/messages/${c.sourceId}/${encodeURIComponent(c.id)}`} className={`convo-item${c.unread ? ' unread' : ''}`}>
      <Avatar src={m?.avatar} name={m?.displayName} size={48} network={acc ? networkOf(acc) : undefined} />
      <div className="who">
        <div className="row">
          <strong className="ellipsis">{c.members.map((x) => x.displayName).join(', ') || 'Unterhaltung'}</strong>
          {c.status === 'request' && <span className="follows-you">Anfrage</span>}
          {c.muted && <Icon name="mute" size={14} className="muted" />}
          <span className="grow" />
          {c.lastMessage && <span className="small muted">{shortTime(c.lastMessage.createdAt)}</span>}
        </div>
        <div className="last">
          {c.lastMessage?.fromSelf && 'Du: '}
          {c.lastMessage?.text ?? ''}
        </div>
        <div className="small muted">über @{acc?.handle}</div>
      </div>
      {c.unread > 0 && <span className="badge">{c.unread}</span>}
    </Link>
  );
}

export function ConversationPage() {
  const { accountId = '', convoId = '' } = useParams();
  const id = decodeURIComponent(convoId);
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<UMessage[]>([]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const q = useInfiniteQuery({
    queryKey: ['messages', accountId, id],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => getClient(accountId).getMessages(id, pageParam),
    getNextPageParam: (l) => l.cursor,
    refetchInterval: 15_000,
  });
  const convos = useQuery({ queryKey: ['convoMeta', accountId], queryFn: () => getClient(accountId).listConversations(), staleTime: 60_000 });
  const convo = convos.data?.items.find((c) => c.id === id);
  const name = convo?.members.map((m) => m.displayName).join(', ') ?? 'Unterhaltung';
  useTitle(name);

  useEffect(() => {
    getClient(accountId)
      .markConversationRead?.(id)
      .then(() => qc.invalidateQueries({ queryKey: ['unreadDm', accountId] }))
      .catch(() => undefined);
  }, [accountId, id, qc]);

  const messages = useMemo(() => {
    const loaded = q.data?.pages.flatMap((p) => p.items) ?? [];
    const ids = new Set(loaded.map((m) => m.id));
    return [...sent.filter((m) => !ids.has(m.id)).reverse(), ...loaded];
  }, [q.data, sent]);

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setSending(true);
    try {
      const m = await getClient(accountId).sendMessage(id, t);
      if (m) setSent((s) => [...s, m]);
      setText('');
      inputRef.current?.focus();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <PageHeader
        back
        title={
          <span className="row">
            {convo?.members[0] && <Avatar src={convo.members[0].avatar} name={convo.members[0].displayName} size={30} />}
            <span className="ellipsis">{name}</span>
          </span>
        }
      />
      <div className="chat">
        <div className="chat-scroll">
          {messages.map((m) => (
            <div key={m.id} className={`bubble-row${m.fromSelf ? ' self' : ''}`}>
              {m.deleted ? (
                <div className="bubble" style={{ fontStyle: 'italic', opacity: 0.7 }}>
                  Nachricht gelöscht
                </div>
              ) : (
                <>
                  {(m.text || m.html) && (
                    <div className={`bubble${m.html ? ' html' : ''}`}>
                      <RichText content={{ text: m.text, segments: m.segments, html: m.html }} accountId={accountId} className="" />
                    </div>
                  )}
                  {m.embed && (
                    <div style={{ width: 320, maxWidth: '100%' }}>
                      <QuoteCard quote={m.embed} />
                    </div>
                  )}
                  {!!m.media?.length && (
                    <div style={{ width: 320, maxWidth: '100%' }}>
                      <MediaGrid media={m.media} />
                    </div>
                  )}
                  {!!m.reactions?.length && <div className="small">{m.reactions.map((r) => r.value).join(' ')}</div>}
                </>
              )}
              <span className="bubble-time" title={fullTime(m.createdAt)}>
                {shortTime(m.createdAt)}
              </span>
            </div>
          ))}
          {q.isLoading && <Loading />}
          {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
          {q.hasNextPage && <LoadMore onLoad={() => q.fetchNextPage()} loading={q.isFetchingNextPage} done={false} />}
        </div>
        <form
          className="chat-input"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            placeholder="Nachricht schreiben"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            aria-label="Nachricht"
          />
          <button className="round-play" disabled={sending || !text.trim()} aria-label="Senden">
            <Icon name="send" size={20} />
          </button>
        </form>
      </div>
    </>
  );
}

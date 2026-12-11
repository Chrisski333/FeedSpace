import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import { Icon } from '../icons/Icon';
import { errorMessage, toast } from '../state/ui';
import { useSettings } from '../state/settings';
import { normalizeDomain } from '../lib/domains';
import { hasDomainBlocks } from '../lib/mastoFeatures';
import { Empty, ErrorBox, Loading, useConfirm } from '../components/ui';

/** Bluesky: abonnierte Moderationslisten (alle Mitglieder stummschalten oder blockieren) */
export function ModListsTab({ accountId }: { accountId: string }) {
  const client = getClient(accountId);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['modListSubs', accountId], queryFn: () => client.getModListSubscriptions!() });
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);

  const subscribe = async (mode: 'mute' | 'block') => {
    setBusy(true);
    try {
      const info = await client.getListInfo!(link.trim());
      if (info.purpose !== 'moderation') throw new Error('Das ist keine Moderationsliste. Nur Moderationslisten lassen sich abonnieren.');
      await client.subscribeModList!(info.id, mode);
      toast(mode === 'block' ? `Alle in „${info.name}“ werden blockiert` : `Alle in „${info.name}“ werden stummgeschaltet`, 'success');
      setLink('');
      q.refetch();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="section">
        <p className="small muted">
          Mit einer abonnierten Moderationsliste werden alle Konten darauf für dich stummgeschaltet oder blockiert – auch solche, die später hinzukommen.
        </p>
        <div className="row mt" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input
            className="input grow"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="Link zur Liste (bsky.app/profile/…/lists/…) oder at://-Adresse"
            aria-label="Link zur Moderationsliste"
          />
          <button className="btn outline" disabled={busy || !link.trim()} onClick={() => subscribe('mute')}>
            <Icon name="mute" size={16} /> Stummschalten
          </button>
          <button className="btn danger" disabled={busy || !link.trim()} onClick={() => subscribe('block')}>
            <Icon name="block" size={16} /> Blockieren
          </button>
        </div>
      </div>
      {q.isLoading && <Loading />}
      {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
      {q.data && !q.data.length && <Empty title="Keine Moderationslisten abonniert" icon="list" />}
      {q.data?.map((l) => (
        <div key={l.id} className="feed-row">
          <span className="feed-tile" style={l.avatar ? { background: 'none' } : undefined}>
            {l.avatar ? <img src={l.avatar} alt="" /> : <Icon name={l.subscription === 'block' ? 'block' : 'mute'} />}
          </span>
          <Link to={`/lists/${accountId}/${encodeURIComponent(l.id)}`} className="who" style={{ color: 'inherit' }}>
            <div className="t">{l.name}</div>
            <div className="s">
              {l.subscription === 'block' ? 'Blockiert' : 'Stummgeschaltet'}
              {l.creator && ` · von @${l.creator.handle}`}
              {l.memberCount !== undefined && ` · ${l.memberCount} Konten`}
            </div>
          </Link>
          <button
            className="btn sm outline"
            onClick={async () => {
              try {
                await client.subscribeModList!(l.id, 'none');
                toast('Abo beendet', 'success');
                q.refetch();
                qc.invalidateQueries({ queryKey: ['listInfo', accountId, l.id] });
              } catch (e) {
                toast(errorMessage(e), 'error');
              }
            }}
          >
            Abo beenden
          </button>
        </div>
      ))}
    </>
  );
}

/** Fediverse: ganze Server blockieren (serverseitig) oder lokal stummschalten */
export function ServersTab({ accountId }: { accountId: string }) {
  const client = getClient(accountId);
  const muted = useSettings((s) => s.mutedDomains);
  const setSettings = useSettings((s) => s.set);
  const { confirm, node } = useConfirm();
  const canBlock = hasDomainBlocks(client.account) && !!client.blockDomain && !!client.getBlockedDomains;
  const q = useQuery({ queryKey: ['blockedDomains', accountId], queryFn: () => client.getBlockedDomains!(), enabled: canBlock });
  const [input, setInput] = useState('');
  const domain = normalizeDomain(input);

  return (
    <>
      <div className="section">
        <p className="small muted">
          <b>Stummschalten</b> blendet Beiträge und Mitteilungen von einem Server in FeedSpace aus (für alle Fediverse-Konten). <b>Blockieren</b> geschieht auf deinem
          Server: Du siehst nichts mehr von dort, und Follower von diesem Server werden entfernt.
        </p>
        <div className="row mt" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input className="input grow" value={input} onChange={(e) => setInput(e.target.value)} placeholder="z. B. beispiel.social" aria-label="Server" />
          <button
            className="btn outline"
            disabled={!domain || muted.includes(domain)}
            onClick={() => {
              setSettings({ mutedDomains: [...muted, domain] });
              setInput('');
              toast(`${domain} stummgeschaltet`, 'success');
            }}
          >
            <Icon name="mute" size={16} /> Stummschalten
          </button>
          {canBlock && (
            <button
              className="btn danger"
              disabled={!domain}
              onClick={async () => {
                if (!(await confirmDomainBlock(confirm, domain))) return;
                try {
                  await client.blockDomain!(domain, true);
                  setInput('');
                  toast(`${domain} blockiert`, 'success');
                  q.refetch();
                } catch (e) {
                  toast(errorMessage(e), 'error');
                }
              }}
            >
              <Icon name="block" size={16} /> Blockieren
            </button>
          )}
        </div>
      </div>
      {canBlock && (
        <>
          <div className="section-title">Blockiert (@{client.account.handle})</div>
          {q.isLoading && <Loading />}
          {q.error && <ErrorBox error={q.error} onRetry={() => q.refetch()} />}
          {q.data?.length === 0 && <div className="pad small muted">Keine blockierten Server.</div>}
          {q.data?.map((d) => (
            <div key={d} className="feed-row">
              <span className="feed-tile">
                <Icon name="server" />
              </span>
              <div className="who">
                <div className="t">{d}</div>
              </div>
              <button
                className="btn sm outline"
                onClick={async () => {
                  try {
                    await client.blockDomain!(d, false);
                    toast(`Blockierung von ${d} aufgehoben`, 'success');
                    q.refetch();
                  } catch (e) {
                    toast(errorMessage(e), 'error');
                  }
                }}
              >
                Aufheben
              </button>
            </div>
          ))}
        </>
      )}
      <div className="section-title">Stummgeschaltet (in FeedSpace)</div>
      {!muted.length && <div className="pad small muted">Keine stummgeschalteten Server.</div>}
      {muted.map((d) => (
        <div key={d} className="feed-row">
          <span className="feed-tile">
            <Icon name="server" />
          </span>
          <div className="who">
            <div className="t">{d}</div>
          </div>
          <button className="btn sm outline" onClick={() => setSettings({ mutedDomains: muted.filter((x) => x !== d) })}>
            Aufheben
          </button>
        </div>
      ))}
      {node}
    </>
  );
}

export function confirmDomainBlock(confirm: (msg: string, ok?: string, danger?: boolean) => Promise<boolean>, domain: string) {
  return confirm(
    `Den ganzen Server ${domain} blockieren? Du siehst keine Beiträge und Mitteilungen mehr von dort, und deine Follower von diesem Server werden entfernt.`,
    'Server blockieren',
    true,
  );
}

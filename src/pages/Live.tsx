import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getClient } from '../api/registry';
import { PeerTubeClient, type PeerTubeLive } from '../api/peertube';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { errorMessage, toast } from '../state/ui';
import { copyText } from '../lib/actions';
import { useTitle } from '../lib/hooks';
import { Empty, ErrorBox, Loading, PageHeader, SettingRow, Switch, useConfirm } from '../components/ui';

/** PeerTube: Livestreams anlegen und die Zugangsdaten für OBS & Co. anzeigen */
export function LivePage() {
  const { accountId = '' } = useParams();
  const account = useAccounts((s) => s.accounts.find((a) => a.id === accountId));
  useTitle('Livestreams');
  const client = account ? getClient(accountId) : undefined;
  if (!account || !(client instanceof PeerTubeClient)) {
    return (
      <>
        <PageHeader back title="Livestreams" />
        <Empty title="Nicht verfügbar" icon="video">
          Livestreams lassen sich nur mit einem PeerTube-Konto starten.
        </Empty>
      </>
    );
  }
  return <LiveManager client={client} handle={account.handle} />;
}

function LiveManager({ client, handle }: { client: PeerTubeClient; handle: string }) {
  const id = client.account.id;
  const config = useQuery({ queryKey: ['ptLiveConfig', id], queryFn: () => client.getLiveConfig() });
  const channels = useQuery({ queryKey: ['ptChannels', id], queryFn: () => client.getMyChannels() });
  const lives = useQuery({ queryKey: ['ptLives', id], queryFn: () => client.listMyLives(), refetchInterval: 15_000 });
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [channelId, setChannelId] = useState<number>();
  const [privacy, setPrivacy] = useState<'public' | 'unlisted' | 'private'>('public');
  const [permanentLive, setPermanent] = useState(false);
  const [saveReplay, setSaveReplay] = useState(true);
  const [busy, setBusy] = useState(false);
  const { confirm, node: confirmNode } = useConfirm();

  const create = async () => {
    const channel = channelId ?? channels.data?.[0]?.id;
    if (!channel) return toast('Kein Kanal gefunden.', 'error');
    if (name.trim().length < 3) return toast('Der Titel braucht mindestens 3 Zeichen.', 'error');
    setBusy(true);
    try {
      await client.createLive({ channelId: channel, name: name.trim(), description: description.trim() || undefined, privacy, permanentLive, saveReplay: saveReplay && !!config.data?.allowReplay });
      setName('');
      setDescription('');
      toast('Livestream angelegt – trage die Zugangsdaten in deiner Streaming-Software ein.', 'success');
      lives.refetch();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader back title="Livestreams" subtitle={`@${handle}`} />
      {config.isLoading && <Loading />}
      {config.error && <ErrorBox error={config.error} onRetry={() => config.refetch()} />}
      {config.data && !config.data.enabled && (
        <Empty title="Livestreams sind auf diesem Server deaktiviert" icon="video">
          Die Betreiber von {new URL(client.account.activitypub!.instance).host} haben Livestreams nicht freigeschaltet.
        </Empty>
      )}
      {config.data?.enabled && (
        <>
          <div className="info-box">
            <Icon name="info" size={20} />
            <div className="small">
              Lege einen Livestream an und trage danach <strong>Server-URL</strong> und <strong>Streamschlüssel</strong> in deiner Streaming-Software ein
              (z. B. OBS: Einstellungen → Stream → Dienst „Benutzerdefiniert“). Sobald du dort „Streaming starten“ wählst, ist der Livestream auf PeerTube
              zu sehen.
              {config.data.maxDuration ? ` Maximale Dauer: ${Math.round(config.data.maxDuration / 60_000)} Minuten.` : ''}
            </div>
          </div>
          <div className="section">
            <div className="field">
              <label htmlFor="live-name">Titel</label>
              <input id="live-name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Worum geht es?" />
            </div>
            <div className="field">
              <label htmlFor="live-desc">Beschreibung</label>
              <textarea id="live-desc" className="input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            {(channels.data?.length ?? 0) > 1 && (
              <div className="field">
                <label htmlFor="live-channel">Kanal</label>
                <select id="live-channel" className="select" value={channelId ?? channels.data![0].id} onChange={(e) => setChannelId(Number(e.target.value))}>
                  {channels.data!.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.displayName}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="field">
              <label htmlFor="live-privacy">Sichtbarkeit</label>
              <select id="live-privacy" className="select" value={privacy} onChange={(e) => setPrivacy(e.target.value as typeof privacy)}>
                <option value="public">Öffentlich</option>
                <option value="unlisted">Nicht gelistet (nur mit Link)</option>
                <option value="private">Privat</option>
              </select>
            </div>
          </div>
          <SettingRow title="Dauerhafter Livestream" desc="Derselbe Streamschlüssel lässt sich mehrmals verwenden.">
            <Switch checked={permanentLive} onChange={setPermanent} label="Dauerhafter Livestream" />
          </SettingRow>
          {config.data.allowReplay && (
            <SettingRow title="Aufzeichnung speichern" desc="Nach dem Ende bleibt der Livestream als Video erhalten.">
              <Switch checked={saveReplay} onChange={setSaveReplay} label="Aufzeichnung speichern" />
            </SettingRow>
          )}
          <div className="section">
            <button className="btn primary" disabled={busy || !channels.data?.length} onClick={create}>
              <Icon name="video" size={18} /> Livestream anlegen
            </button>
          </div>
        </>
      )}

      <div className="section-title">Deine Livestreams</div>
      {lives.isLoading && <Loading />}
      {lives.error && <ErrorBox error={lives.error} onRetry={() => lives.refetch()} />}
      {lives.data && !lives.data.length && <Empty title="Noch keine Livestreams" icon="video" />}
      {lives.data?.map((l) => (
        <LiveCard
          key={l.id}
          live={l}
          accountId={id}
          onDelete={async () => {
            if (!(await confirm(`„${l.name}“ löschen?`, 'Löschen', true))) return;
            try {
              await client.deleteLive(l.id);
              lives.refetch();
            } catch (e) {
              toast(errorMessage(e), 'error');
            }
          }}
        />
      ))}
      {confirmNode}
    </>
  );
}

function LiveCard({ live, accountId, onDelete }: { live: PeerTubeLive; accountId: string; onDelete: () => void }) {
  const [showKey, setShowKey] = useState(false);
  const running = live.stateId === 1;
  return (
    <div className="live-card">
      <div className="row">
        {live.thumbnail && <img src={live.thumbnail} alt="" className="live-thumb" />}
        <div className="grow">
          <Link to={`/post/${accountId}/${encodeURIComponent(live.postId)}`} className="t">
            {live.name}
          </Link>
          <div className="small muted">
            {running ? <span className="live-badge">LIVE</span> : null} {translateState(live)}
            {live.permanentLive ? ' · dauerhaft' : ''}
            {live.saveReplay ? ' · wird aufgezeichnet' : ''}
          </div>
        </div>
        <button className="icon-btn sm" onClick={onDelete} aria-label="Livestream löschen">
          <Icon name="trash" size={18} />
        </button>
      </div>
      {live.rtmpUrl && <Credential label="Server-URL (RTMP)" value={live.rtmpUrl} />}
      {live.rtmpsUrl && <Credential label="Server-URL (RTMPS, verschlüsselt)" value={live.rtmpsUrl} />}
      {live.streamKey && (
        <Credential
          label="Streamschlüssel"
          value={live.streamKey}
          hidden={!showKey}
          extra={
            <button className="icon-btn sm" onClick={() => setShowKey(!showKey)} aria-label={showKey ? 'Verbergen' : 'Anzeigen'}>
              <Icon name={showKey ? 'eye-off' : 'eye'} size={16} />
            </button>
          }
        />
      )}
    </div>
  );
}

function Credential({ label, value, hidden, extra }: { label: string; value: string; hidden?: boolean; extra?: React.ReactNode }) {
  return (
    <div className="credential">
      <div className="small muted">{label}</div>
      <div className="row">
        <code className="grow ellipsis">{hidden ? '•'.repeat(Math.min(24, value.length)) : value}</code>
        {extra}
        <button className="icon-btn sm" onClick={() => copyText(value, `${label} kopiert`)} aria-label={`${label} kopieren`}>
          <Icon name="copy" size={16} />
        </button>
      </div>
    </div>
  );
}

function translateState(l: PeerTubeLive): string {
  switch (l.stateId) {
    case 1:
      return 'läuft gerade';
    case 4:
      return 'wartet auf deinen Stream';
    case 5:
      return 'beendet';
    default:
      return l.state || 'unbekannt';
  }
}

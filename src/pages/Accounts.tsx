import { hasNotificationRequests, hasScheduledPosts } from '../lib/mastoFeatures';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Account } from '../api/types';
import { loginAtproto } from '../api/atproto';
import { finishOAuth, loginWithToken, oauthLogin, normalizeInstance, detectSoftware, fetchInstanceLimits } from '../api/mastodon';
import { finishMisskeyLogin, loginMisskey, misskeyAccountFromToken } from '../api/misskey';
import { loginLemmy } from '../api/lemmy';
import { loginPeerTube } from '../api/peertube';
import { dropClient, networkLabel } from '../api/registry';
import { Icon } from '../icons/Icon';
import { useAccounts } from '../state/accounts';
import { useSettings } from '../state/settings';
import { errorMessage, toast } from '../state/ui';
import { uid, nextColor, SOURCE_COLORS } from '../lib/id';
import { networkOf } from '../lib/sources';
import { CreateRssAccount, RssAccountSettingsDialog, rssAccountPath } from './Rss';
import { feedsOf, useRss } from '../state/rss';
import { profilePath } from '../lib/routes';
import { useTitle } from '../lib/hooks';
import { Avatar, ErrorBox, Loading, PageHeader, RssAvatar, Spinner, useConfirm, useMenu, usePrompt } from '../components/ui';

function storeAccount(data: Omit<Account, 'id' | 'color' | 'addedAt'>): Account {
  const store = useAccounts.getState();
  const existing = store.accounts.find((a) => a.protocol === data.protocol && a.software === data.software && a.userId === data.userId && a.server === data.server);
  const acc: Account = {
    ...data,
    id: existing?.id ?? uid('acc_'),
    color: existing?.color ?? nextColor(store.accounts.map((a) => a.color)),
    addedAt: existing?.addedAt ?? new Date().toISOString(),
  };
  dropClient(acc.id);
  store.add(acc);
  return acc;
}

export function AccountsPage() {
  useTitle('Konten');
  const { accounts, remove, move, update } = useAccounts();
  const defaults = useSettings((s) => s.defaultComposeAccounts);
  const setSettings = useSettings((s) => s.set);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const menu = useMenu();
  const { confirm, node } = useConfirm();

  const { accounts: rssAccounts, feeds: rssFeeds, updateAccount: updateRss, removeAccount: removeRss, reorderAccounts } = useRss();
  const { ask, node: promptNode } = usePrompt();
  const [rssSettings, setRssSettings] = useState<string | null>(null);
  const moveRss = (id: string, dir: -1 | 1) => {
    const ids = rssAccounts.map((a) => a.id);
    const i = ids.indexOf(id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    reorderAccounts(ids);
  };
  const toggleDefault = (id: string) => setSettings({ defaultComposeAccounts: defaults.includes(id) ? defaults.filter((x) => x !== id) : [...defaults, id] });

  return (
    <>
      <PageHeader
        title="Konten"
        right={
          <button className="btn sm primary" onClick={() => navigate('/accounts/add')}>
            <Icon name="user-plus" size={16} /> Hinzufügen
          </button>
        }
      />
      <div className="info-box">
        <Icon name="info" size={20} />
        <div className="small">
          Du kannst beliebig viele Konten je Netzwerk verbinden. Die Farbe kennzeichnet Beiträge des Kontos im gemeinsamen Feed. Mit dem Stern legst du fest, welche
          Konten im Editor vorausgewählt sind (Crossposting).
        </div>
      </div>
      {accounts.map((a, i) => (
        <div key={a.id} className="feed-row">
          <Link to={profilePath(a.id, a.userId)} className="row grow" style={{ color: 'inherit', gap: 12 }}>
            <Avatar src={a.avatar} name={a.displayName} size={46} network={networkOf(a)} />
            <div className="who">
              <div className="t row" style={{ gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: a.color, flex: 'none' }} />
                <span className="ellipsis">{a.displayName}</span>
              </div>
              <div className="s ellipsis">@{a.handle}</div>
              <div className="s">
                {networkLabel(a)} · {a.server}
              </div>
            </div>
          </Link>
          <button className="icon-btn sm" onClick={() => toggleDefault(a.id)} title="Im Editor vorauswählen" aria-pressed={defaults.includes(a.id)}>
            <Icon name="star" size={18} style={defaults.includes(a.id) ? { fill: 'var(--warn)', color: 'var(--warn)' } : undefined} />
          </button>
          <button
            className="icon-btn sm"
            aria-label="Optionen"
            onClick={(e) =>
              menu.open(e, [
                { icon: 'chevron-up', label: 'Nach oben', onClick: () => move(a.id, -1), hidden: i === 0 },
                { icon: 'chevron-down', label: 'Nach unten', onClick: () => move(a.id, 1), hidden: i === accounts.length - 1 },
                { header: true, label: 'Farbe' },
                ...SOURCE_COLORS.map((c) => ({
                  label: (
                    <span className="row">
                      <span style={{ width: 16, height: 16, borderRadius: '50%', background: c }} /> {c === a.color ? '(aktuell)' : ''}
                    </span>
                  ),
                  onClick: () => update(a.id, { color: c }),
                })),
                { separator: true, label: '' },
                { icon: 'flag', label: 'Meldungen (Moderation) …', onClick: () => navigate(`/reports/${a.id}`), hidden: a.software !== 'lemmy' && a.software !== 'piefed' },
                { icon: 'video', label: 'Livestreams …', onClick: () => navigate(`/live/${a.id}`), hidden: a.software !== 'peertube' },
                { icon: 'clock', label: 'Geplante Beiträge …', onClick: () => navigate(`/scheduled/${a.id}`), hidden: !hasScheduledPosts(a) },
                { icon: 'inbox', label: 'Mitteilungsanfragen …', onClick: () => navigate(`/notification-requests/${a.id}`), hidden: !hasNotificationRequests(a) },
                { icon: 'block', label: 'Moderation & Filter …', onClick: () => navigate(`/moderation/${a.id}`) },
                {
                  icon: 'login',
                  label: 'Erneut anmelden',
                  onClick: () => navigate(`/accounts/add?network=${loginNetwork(a)}&handle=${encodeURIComponent(a.handle)}&server=${encodeURIComponent(a.protocol === 'atproto' ? (a.atproto?.service ?? '') : (a.activitypub?.instance ?? ''))}`),
                },
                {
                  icon: 'logout',
                  label: 'Konto entfernen',
                  danger: true,
                  onClick: async () => {
                    if (!(await confirm(`@${a.handle} aus FeedSpace entfernen? Das Konto selbst bleibt bestehen.`, 'Entfernen', true))) return;
                    remove(a.id);
                    dropClient(a.id);
                    qc.removeQueries();
                    toast('Konto entfernt', 'success');
                  },
                },
              ])
            }
          >
            <Icon name="more" size={18} />
          </button>
        </div>
      ))}
      {rssAccounts.length > 0 && <div className="section-title">RSS-Konten</div>}
      {rssAccounts.map((r, i) => {
        const n = feedsOf(rssFeeds, rssAccounts, r.id).length;
        return (
          <div key={r.id} className="feed-row">
            <Link to={rssAccountPath(r.id)} className="row grow" style={{ color: 'inherit', gap: 12, minWidth: 0 }}>
              <RssAvatar size={46} />
              <div className="who">
                <div className="t row" style={{ gap: 6 }}>
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: r.color, flex: 'none' }} />
                  <span className="ellipsis">{r.name}</span>
                </div>
                <div className="s">
                  RSS-Konto · {n} {n === 1 ? 'Abo' : 'Abos'}
                  {r.sortBy === 'received' ? ' · nach Empfangszeit' : ''}
                  {r.reportRevisions === false ? ' · ohne Überarbeitungen' : ''}
                </div>
              </div>
            </Link>
            <button
              className="icon-btn sm"
              aria-label={`Optionen für ${r.name}`}
              onClick={(e) =>
                menu.open(e, [
                  { icon: 'chevron-up', label: 'Nach oben', hidden: i === 0, onClick: () => moveRss(r.id, -1) },
                  { icon: 'chevron-down', label: 'Nach unten', hidden: i === rssAccounts.length - 1, onClick: () => moveRss(r.id, 1) },
                  { icon: 'settings', label: 'Einstellungen …', onClick: () => setRssSettings(r.id) },
                  {
                    icon: 'edit',
                    label: 'Umbenennen …',
                    onClick: async () => {
                      const v = await ask('RSS-Konto umbenennen', 'Name des Kontos', r.name);
                      if (v?.trim()) updateRss(r.id, { name: v.trim() });
                    },
                  },
                  { header: true, label: 'Farbe' },
                  ...SOURCE_COLORS.map((c) => ({
                    label: (
                      <span className="row">
                        <span style={{ width: 16, height: 16, borderRadius: '50%', background: c }} /> {c === r.color ? '(aktuell)' : ''}
                      </span>
                    ),
                    onClick: () => updateRss(r.id, { color: c }),
                  })),
                  { separator: true, label: '' },
                  {
                    icon: 'logout',
                    label: 'RSS-Konto entfernen',
                    danger: true,
                    onClick: async () => {
                      if (!(await confirm(`RSS-Konto „${r.name}“ entfernen?${n ? ` Seine ${n} ${n === 1 ? 'Abo wird' : 'Abos werden'} ebenfalls entfernt.` : ''}`, 'Entfernen', true))) return;
                      removeRss(r.id);
                      toast('RSS-Konto entfernt', 'success');
                    },
                  },
                ])
              }
            >
              <Icon name="more" size={18} />
            </button>
          </div>
        );
      })}
      {!accounts.length && !rssAccounts.length && (
        <div className="pad">
          <button className="btn primary block" onClick={() => navigate('/accounts/add')}>
            Erstes Konto hinzufügen
          </button>
        </div>
      )}
      {rssSettings && <RssAccountSettingsDialog accountId={rssSettings} onClose={() => setRssSettings(null)} />}
      {menu.node}
      {node}
      {promptNode}
    </>
  );
}

export type Network = 'bluesky' | 'spark' | 'skylight' | 'mastodon' | 'pixelfed' | 'misskey' | 'lemmy' | 'peertube' | 'fediverse' | 'rss';
type OAuthNetwork = 'mastodon' | 'pixelfed' | 'fediverse';
type PasswordNetwork = 'lemmy' | 'peertube';

const POPULAR: Record<Exclude<Network, 'bluesky' | 'spark' | 'skylight' | 'rss'>, string[]> = {
  mastodon: ['mastodon.social', 'chaos.social', 'norden.social', 'troet.cafe', 'mastodon.online', 'social.tchncs.de'],
  pixelfed: ['pixelfed.social', 'pixelfed.de', 'pixey.org', 'pxlmo.com'],
  misskey: ['misskey.io', 'misskey.design', 'mi.0px.io'],
  lemmy: ['lemmy.world', 'feddit.org', 'lemmy.ml', 'piefed.social'],
  peertube: ['tilvids.com', 'framatube.org', 'peertube.tv'],
  fediverse: [],
};

export const NETWORKS: { id: Network; title: string; sub: string; icon: string; cls: string; group: 'at' | 'fedi' | 'other' }[] = [
  { id: 'bluesky', title: 'Bluesky', sub: 'AT Protocol – bsky.social oder eigener PDS', icon: 'butterfly', cls: 'net-bluesky', group: 'at' },
  { id: 'spark', title: 'Spark', sub: 'Fotos und Kurzvideos im AT Protocol', icon: 'spark', cls: 'net-spark', group: 'at' },
  { id: 'skylight', title: 'Skylight', sub: 'Kurzvideos im AT Protocol', icon: 'skylight', cls: 'net-skylight', group: 'at' },
  { id: 'mastodon', title: 'Mastodon', sub: 'Jede Mastodon-Instanz', icon: 'mastodon', cls: 'net-mastodon', group: 'fedi' },
  { id: 'pixelfed', title: 'Pixelfed', sub: 'Fotos im Fediverse', icon: 'pixelfed', cls: 'net-pixelfed', group: 'fedi' },
  { id: 'misskey', title: 'Misskey', sub: 'Misskey, CherryPick und verwandte Server', icon: 'misskey', cls: 'net-misskey', group: 'fedi' },
  { id: 'lemmy', title: 'Lemmy & PieFed', sub: 'Foren und Communities im Fediverse', icon: 'lemmy', cls: 'net-lemmy', group: 'fedi' },
  { id: 'peertube', title: 'PeerTube', sub: 'Videoplattform im Fediverse', icon: 'peertube', cls: 'net-peertube', group: 'fedi' },
  { id: 'fediverse', title: 'Weitere Fediverse-Server', sub: 'Akkoma, Pleroma, GoToSocial, Friendica, Sharkey, Iceshrimp …', icon: 'globe', cls: 'net-fedi', group: 'fedi' },
  { id: 'rss', title: 'RSS-Feeds', sub: 'Eigenes Konto für Blogs, Nachrichten, Podcasts – frei benennbar', icon: 'rss', cls: 'net-rss', group: 'other' },
];

/** Anmeldeweg für ein bestehendes Konto (erneut anmelden) */
function loginNetwork(a: Account): Network {
  const sw = a.software;
  if (a.protocol === 'atproto') return sw === 'spark' || sw === 'skylight' ? sw : 'bluesky';
  if (sw === 'lemmy' || sw === 'piefed') return 'lemmy';
  if (sw === 'pixelfed' || sw === 'misskey' || sw === 'peertube' || sw === 'mastodon') return sw;
  return 'fediverse';
}

export function AddAccountPage() {
  useTitle('Konto hinzufügen');
  const [params] = useSearchParams();
  const [network, setNetwork] = useState<Network | null>((params.get('network') as Network) ?? null);
  // Server-Adresse; wird beim automatischen Wechsel (Server-Erkennung) übernommen
  const [server, setServer] = useState(params.get('server') ?? '');
  const card = (n: (typeof NETWORKS)[number]) => (
    <button key={n.id} className="network-card" onClick={() => setNetwork(n.id)}>
      <span className={`logo ${n.cls}`}>
        <Icon name={n.icon} />
      </span>
      <span className="t">{n.title}</span>
      <span className="s">{n.sub}</span>
    </button>
  );
  return (
    <>
      <PageHeader back title="Konto hinzufügen" />
      {!network && (
        <div className="welcome" style={{ paddingTop: 20 }}>
          <p>Wähle das Netzwerk, mit dem du dich verbinden möchtest.</p>
          <div className="section-title" style={{ textAlign: 'left', padding: '4px 0 8px' }}>AT Protocol</div>
          <div className="network-grid">{NETWORKS.filter((n) => n.group === 'at').map(card)}</div>
          <div className="section-title" style={{ textAlign: 'left', padding: '20px 0 8px' }}>Fediverse (ActivityPub)</div>
          <div className="network-grid">{NETWORKS.filter((n) => n.group === 'fedi').map(card)}</div>
          <div className="section-title" style={{ textAlign: 'left', padding: '20px 0 8px' }}>Weitere Quellen</div>
          <div className="network-grid">{NETWORKS.filter((n) => n.group === 'other').map(card)}</div>
        </div>
      )}
      {network === 'rss' && <CreateRssAccount />}
      {(network === 'bluesky' || network === 'spark' || network === 'skylight') && (
        <BlueskyLogin key={network} software={network} initialHandle={params.get('handle') ?? ''} initialService={server} />
      )}
      {(network === 'mastodon' || network === 'pixelfed' || network === 'fediverse') && (
        <FediLogin
          key={network}
          network={network}
          initialInstance={server}
          onSwitch={(n, inst) => {
            setServer(inst);
            setNetwork(n);
          }}
        />
      )}
      {network === 'misskey' && <MisskeyLogin initialInstance={server} />}
      {(network === 'lemmy' || network === 'peertube') && <PasswordLogin key={network} network={network} initialInstance={server} />}
    </>
  );
}

const AT_TEXT: Record<'bluesky' | 'spark' | 'skylight', { title: string; note: string; cls: string; icon: string }> = {
  bluesky: { title: 'Bei Bluesky anmelden', note: 'Funktioniert mit bsky.social und jedem eigenen PDS im AT Protocol.', cls: 'net-bluesky', icon: 'butterfly' },
  spark: {
    title: 'Bei Spark anmelden',
    note: 'Spark nutzt dein Konto im AT Protocol (z. B. dein Bluesky-Konto). FeedSpace zeigt dann Sparks Fotos und Videos und veröffentlicht im Spark-Format.',
    cls: 'net-spark',
    icon: 'spark',
  },
  skylight: {
    title: 'Bei Skylight anmelden',
    note: 'Skylight nutzt dein Konto im AT Protocol (z. B. dein Bluesky-Konto) und speichert Videos als Bluesky-Beiträge. FeedSpace zeigt dir hier vor allem Videos.',
    cls: 'net-skylight',
    icon: 'skylight',
  },
};

function BlueskyLogin({ software, initialHandle, initialService }: { software: 'bluesky' | 'spark' | 'skylight'; initialHandle: string; initialService: string }) {
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState(initialHandle);
  const [password, setPassword] = useState('');
  const [service, setService] = useState(initialService && !initialService.includes('bsky.social') ? initialService : '');
  const [token, setToken] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [advanced, setAdvanced] = useState(!!service);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const text = AT_TEXT[software];
  return (
    <form
      className="pad"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const data = await loginAtproto({ identifier, password, service: service || undefined, authFactorToken: token || undefined, software });
          const acc = storeAccount(data);
          toast(`Angemeldet als @${acc.handle} (${networkLabel(acc)})`, 'success');
          navigate('/');
        } catch (err) {
          const msg = errorMessage(err);
          if (/AuthFactorTokenRequired|sign in code|2fa/i.test(msg)) {
            setNeeds2fa(true);
            setError(new Error('Bitte gib den Bestätigungscode ein, den du per E-Mail erhalten hast.'));
          } else setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="row" style={{ marginBottom: 16 }}>
        <span className={`feed-tile ${text.cls}`}>
          <Icon name={text.icon} />
        </span>
        <div>
          <div className="bold">{text.title}</div>
          <div className="small muted">{text.note}</div>
        </div>
      </div>
      <div className="field">
        <label htmlFor="bs-id">Handle oder E-Mail</label>
        <input id="bs-id" className="input" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="name.bsky.social" autoComplete="username" autoCapitalize="off" required />
      </div>
      <div className="field">
        <label htmlFor="bs-pw">App-Passwort</label>
        <input id="bs-pw" className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="xxxx-xxxx-xxxx-xxxx" autoComplete="current-password" required />
        <span className="hint">
          Erstelle ein App-Passwort unter{' '}
          <a href="https://bsky.app/settings/app-passwords" target="_blank" rel="noopener noreferrer">
            Einstellungen → Datenschutz und Sicherheit → App-Passwörter
          </a>{' '}
          (bzw. bei deinem Hosting-Anbieter). Aktiviere „Zugriff auf Direktnachrichten erlauben“, wenn du Chats nutzen möchtest.
        </span>
      </div>
      {needs2fa && (
        <div className="field">
          <label htmlFor="bs-2fa">Bestätigungscode</label>
          <input id="bs-2fa" className="input" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="one-time-code" />
        </div>
      )}
      {advanced ? (
        <div className="field">
          <label htmlFor="bs-pds">Hosting-Anbieter (PDS)</label>
          <input id="bs-pds" className="input" value={service} onChange={(e) => setService(e.target.value)} placeholder="automatisch ermitteln" />
          <span className="hint">Leer lassen, um den PDS aus deinem Handle zu ermitteln.</span>
        </div>
      ) : (
        <button type="button" className="btn sm ghost" onClick={() => setAdvanced(true)}>
          <Icon name="server" size={16} /> Eigener Hosting-Anbieter
        </button>
      )}
      {error ? <ErrorBox error={error} /> : null}
      <button className="btn primary block lg mt" disabled={busy || !identifier || !password}>
        {busy ? <Spinner small /> : <Icon name="login" />} Anmelden
      </button>
    </form>
  );
}

/** Server-Software während der Eingabe erkennen */
function useDetectedSoftware(instance: string) {
  const [software, setSoftware] = useState<{ id: string; label: string } | null>(null);
  useEffect(() => {
    setSoftware(null);
    if (!instance.includes('.')) return;
    const t = setTimeout(() => {
      try {
        detectSoftware(normalizeInstance(instance)).then((s) => setSoftware({ id: s.software, label: s.software === 'other' ? 'unbekannt' : networkLabel({ software: s.software, protocol: 'activitypub' }) }));
      } catch {
        /* ungültige Eingabe */
      }
    }, 600);
    return () => clearTimeout(t);
  }, [instance]);
  return software;
}

function ServerField({ id, instance, setInstance, network, detected }: { id: string; instance: string; setInstance: (v: string) => void; network: keyof typeof POPULAR; detected: { label: string } | null }) {
  return (
    <>
      <div className="field">
        <label htmlFor={id}>Server</label>
        <input id={id} className="input" value={instance} onChange={(e) => setInstance(e.target.value)} placeholder={POPULAR[network][0] ?? 'example.social'} autoCapitalize="off" inputMode="url" required />
        {detected && <span className="hint">Erkannt: {detected.label}</span>}
      </div>
      {POPULAR[network].length > 0 && (
        <div className="chips" style={{ marginBottom: 14 }}>
          {POPULAR[network].map((s) => (
            <button type="button" key={s} className={`chip${instance === s ? ' active' : ''}`} onClick={() => setInstance(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function LoginHeader({ cls, icon, title, note }: { cls: string; icon: string; title: string; note: string }) {
  return (
    <div className="row" style={{ marginBottom: 16 }}>
      <span className={`feed-tile ${cls}`}>
        <Icon name={icon} />
      </span>
      <div>
        <div className="bold">{title}</div>
        <div className="small muted">{note}</div>
      </div>
    </div>
  );
}

const SWITCH_TO: Record<string, Network> = { misskey: 'misskey', lemmy: 'lemmy', piefed: 'lemmy', peertube: 'peertube' };

function FediLogin({ network, initialInstance, onSwitch }: { network: OAuthNetwork; initialInstance: string; onSwitch: (n: Network, instance: string) => void }) {
  const navigate = useNavigate();
  const [instance, setInstance] = useState(initialInstance.replace(/^https?:\/\//, ''));
  const [token, setToken] = useState('');
  const [useToken, setUseToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const detected = useDetectedSoftware(instance);
  const label = network === 'pixelfed' ? 'Pixelfed' : network === 'mastodon' ? 'Mastodon' : 'Fediverse';
  // Mastodon 5.0: Kann man auf diesem Server direkt aus der App ein Konto anlegen?
  const signupInfo = useQuery({
    queryKey: ['signupInfo', instance],
    queryFn: () => fetchInstanceLimits(normalizeInstance(instance)),
    enabled: !!detected && ['mastodon', 'glitch', 'hometown'].includes(detected.id),
    staleTime: 10 * 60_000,
    retry: false,
  });

  return (
    <form
      className="pad"
      onSubmit={async (e) => {
        e.preventDefault();
        // Mastodon 5.0: „Konto anlegen“ startet die Registrierung über OAuth (prompt=create)
        const signup = (e.nativeEvent as SubmitEvent).submitter?.dataset.signup === '1';
        setBusy(true);
        setError(null);
        try {
          // Misskey, Lemmy, PieFed und PeerTube haben eigene Anmeldeabläufe
          const sw = (await detectSoftware(normalizeInstance(instance))).software;
          if (SWITCH_TO[sw]) {
            toast(`${networkLabel({ software: sw, protocol: 'activitypub' })} erkannt – Anmeldung wird umgestellt`, 'info');
            onSwitch(SWITCH_TO[sw], instance);
            return;
          }
          const data = useToken ? await loginWithToken(instance, token.trim()) : await oauthLogin(instance, { signup });
          if (data) {
            const acc = storeAccount(data);
            toast(signup ? `Willkommen, @${acc.handle}!` : `Angemeldet als @${acc.handle}`, 'success');
            navigate('/');
          }
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <LoginHeader
        cls={`net-${network === 'fediverse' ? 'fedi' : network}`}
        icon={network === 'fediverse' ? 'globe' : network}
        title={`Bei ${label} anmelden`}
        note="Die Anmeldeseite deines Servers öffnet sich in einem eigenen Fenster (OAuth). Dein Passwort sieht FeedSpace nie."
      />
      <ServerField id="fedi-inst" instance={instance} setInstance={setInstance} network={network} detected={detected} />
      {useToken && (
        <div className="field">
          <label htmlFor="fedi-token">Zugriffstoken</label>
          <input id="fedi-token" className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} required />
          <span className="hint">Erstelle unter Einstellungen → Entwicklung eine Anwendung mit den Rechten read, write, follow und push und kopiere das Token.</span>
        </div>
      )}
      <button type="button" className="btn sm ghost" onClick={() => setUseToken(!useToken)}>
        <Icon name="key" size={16} /> {useToken ? 'Stattdessen über die Anmeldeseite anmelden' : 'Mit Zugriffstoken anmelden'}
      </button>
      {error ? <ErrorBox error={error} /> : null}
      <button className="btn primary block lg mt" disabled={busy || !instance}>
        {busy ? <Spinner small /> : <Icon name="login" />} {useToken ? 'Anmelden' : 'Weiter zur Anmeldung'}
      </button>
      {!useToken && signupInfo.data?.oauthSignup && (
        <button className="btn outline block mt" data-signup="1" disabled={busy || !instance}>
          <Icon name="user-plus" /> Neues Konto auf {instance.replace(/^https?:\/\//, '').split('/')[0]} anlegen
        </button>
      )}
    </form>
  );
}

function MisskeyLogin({ initialInstance }: { initialInstance: string }) {
  const navigate = useNavigate();
  const [instance, setInstance] = useState(initialInstance.replace(/^https?:\/\//, ''));
  const [token, setToken] = useState('');
  const [useToken, setUseToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const detected = useDetectedSoftware(instance);
  return (
    <form
      className="pad"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const inst = normalizeInstance(instance);
          const data = useToken ? await misskeyAccountFromToken(inst, token.trim()) : await loginMisskey(inst);
          if (data) {
            const acc = storeAccount(data);
            toast(`Angemeldet als @${acc.handle}`, 'success');
            navigate('/');
          }
        } catch (err) {
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <LoginHeader
        cls="net-misskey"
        icon="misskey"
        title="Bei Misskey anmelden"
        note="Die Anmeldeseite deines Servers öffnet sich in einem eigenen Fenster (MiAuth). Dort bestätigst du den Zugriff für FeedSpace."
      />
      <ServerField id="mk-inst" instance={instance} setInstance={setInstance} network="misskey" detected={detected} />
      {useToken && (
        <div className="field">
          <label htmlFor="mk-token">Zugriffstoken</label>
          <input id="mk-token" className="input" type="password" value={token} onChange={(e) => setToken(e.target.value)} required />
          <span className="hint">Unter Einstellungen → API → „Zugriffstoken generieren“ mit allen Berechtigungen erstellen.</span>
        </div>
      )}
      <button type="button" className="btn sm ghost" onClick={() => setUseToken(!useToken)}>
        <Icon name="key" size={16} /> {useToken ? 'Stattdessen über die Anmeldeseite anmelden' : 'Mit Zugriffstoken anmelden'}
      </button>
      {error ? <ErrorBox error={error} /> : null}
      <button className="btn primary block lg mt" disabled={busy || !instance}>
        {busy ? <Spinner small /> : <Icon name="login" />} {useToken ? 'Anmelden' : 'Weiter zur Anmeldung'}
      </button>
    </form>
  );
}

function PasswordLogin({ network, initialInstance }: { network: PasswordNetwork; initialInstance: string }) {
  const navigate = useNavigate();
  const [instance, setInstance] = useState(initialInstance.replace(/^https?:\/\//, ''));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [needsOtp, setNeedsOtp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const detected = useDetectedSoftware(instance);
  const isPeerTube = network === 'peertube';
  return (
    <form
      className="pad"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const inst = normalizeInstance(instance);
          let data;
          if (isPeerTube) data = await loginPeerTube(inst, username.trim(), password, otp || undefined);
          else {
            const sw = (await detectSoftware(inst)).software;
            data = await loginLemmy(inst, sw === 'piefed' ? 'piefed' : 'lemmy', username.trim(), password, otp || undefined);
          }
          const acc = storeAccount(data);
          toast(`Angemeldet als @${acc.handle} (${networkLabel(acc)})`, 'success');
          navigate('/');
        } catch (err) {
          if (/zwei-faktor|totp|otp/i.test(errorMessage(err))) setNeedsOtp(true);
          setError(err);
        } finally {
          setBusy(false);
        }
      }}
    >
      <LoginHeader
        cls={isPeerTube ? 'net-peertube' : 'net-lemmy'}
        icon={isPeerTube ? 'peertube' : 'lemmy'}
        title={isPeerTube ? 'Bei PeerTube anmelden' : 'Bei Lemmy oder PieFed anmelden'}
        note={
          isPeerTube
            ? 'PeerTube meldet Apps mit Benutzername und Passwort an. FeedSpace speichert nur das Zugriffstoken, nicht dein Passwort.'
            : 'Lemmy und PieFed melden Apps mit Benutzername und Passwort an. FeedSpace speichert nur das Zugriffstoken, nicht dein Passwort.'
        }
      />
      <ServerField id="pw-inst" instance={instance} setInstance={setInstance} network={network} detected={detected} />
      <div className="field">
        <label htmlFor="pw-user">Benutzername{isPeerTube ? ' oder E-Mail' : ' oder E-Mail'}</label>
        <input id="pw-user" className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="off" required />
      </div>
      <div className="field">
        <label htmlFor="pw-pass">Passwort</label>
        <input id="pw-pass" className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      </div>
      {needsOtp ? (
        <div className="field">
          <label htmlFor="pw-otp">Zwei-Faktor-Code</label>
          <input id="pw-otp" className="input" value={otp} onChange={(e) => setOtp(e.target.value)} autoComplete="one-time-code" inputMode="numeric" />
        </div>
      ) : (
        <button type="button" className="btn sm ghost" onClick={() => setNeedsOtp(true)}>
          <Icon name="key" size={16} /> Zwei-Faktor-Code eingeben
        </button>
      )}
      {error ? <ErrorBox error={error} /> : null}
      <button className="btn primary block lg mt" disabled={busy || !instance || !username || !password}>
        {busy ? <Spinner small /> : <Icon name="login" />} Anmelden
      </button>
    </form>
  );
}

export function MiAuthCallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const pending = JSON.parse(localStorage.getItem('fs.miauthPending') ?? 'null');
    if (!pending) {
      setError(new Error('Keine laufende Anmeldung gefunden.'));
      return;
    }
    finishMisskeyLogin(pending.instance, pending.session)
      .then((data) => {
        localStorage.removeItem('fs.miauthPending');
        const acc = storeAccount(data);
        toast(`Angemeldet als @${acc.handle}`, 'success');
        navigate('/', { replace: true });
      })
      .catch(setError);
  }, [navigate]);
  return (
    <>
      <PageHeader title="Anmeldung" />
      {error ? <ErrorBox error={error} /> : <Loading />}
    </>
  );
}

export function OAuthCallbackPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const code = params.get('code');
    if (!code) {
      setError(new Error(params.get('error_description') ?? 'Anmeldung abgebrochen.'));
      return;
    }
    finishOAuth(code, params.get('state'))
      .then((data) => {
        const acc = storeAccount(data);
        toast(`Angemeldet als @${acc.handle}`, 'success');
        navigate('/', { replace: true });
      })
      .catch(setError);
  }, [params, navigate]);
  return (
    <>
      <PageHeader title="Anmeldung" />
      {error ? (
        <>
          <ErrorBox error={error} />
          <div className="pad">
            <Link to="/accounts/add" className="btn primary">
              Erneut versuchen
            </Link>
          </div>
        </>
      ) : (
        <Loading />
      )}
    </>
  );
}

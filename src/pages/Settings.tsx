import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../icons/Icon';
import { useSettings, type ThemeMode } from '../state/settings';
import { useAccounts } from '../state/accounts';
import { useMixes } from '../state/mixes';
import { useRss } from '../state/rss';
import { toast } from '../state/ui';
import { useTitle } from '../lib/hooks';
import { desktop, isDesktop } from '../lib/desktop';
import { PageHeader, SettingRow, Switch, useConfirm } from '../components/ui';
import { useUpdateStatus } from '../components/UpdateNotice';
import { ICON_NAMES } from '../icons/iconset';

export function SettingsPage() {
  useTitle('Einstellungen');
  const s = useSettings();
  const { confirm, node } = useConfirm();
  const [proxy, setProxy] = useState(s.proxyUrl);
  const themes: { id: ThemeMode; label: string; icon: string }[] = [
    { id: 'system', label: 'System', icon: 'sliders' },
    { id: 'light', label: 'Hell', icon: 'sun' },
    { id: 'dim', label: 'Gedimmt', icon: 'moon' },
    { id: 'dark', label: 'Dunkel', icon: 'moon' },
  ];
  return (
    <>
      <PageHeader title="Einstellungen" />
      <div className="section-title">Darstellung</div>
      <div className="section">
        <div className="field-label">Farbschema</div>
        <div className="chips mt">
          {themes.map((t) => (
            <button key={t.id} className={`chip${s.theme === t.id ? ' active' : ''}`} onClick={() => s.set({ theme: t.id })}>
              <Icon name={t.icon} size={16} /> {t.label}
            </button>
          ))}
        </div>
        <div className="field mt">
          <label htmlFor="font-scale">Schriftgröße: {Math.round(s.fontScale * 100)} %</label>
          <input id="font-scale" type="range" min={0.85} max={1.3} step={0.05} value={s.fontScale} onChange={(e) => s.set({ fontScale: Number(e.target.value) })} />
        </div>
      </div>
      <SettingRow title="Bewegungen reduzieren" desc="Animationen weitgehend abschalten">
        <Switch checked={s.reduceMotion} onChange={(v) => s.set({ reduceMotion: v })} />
      </SettingRow>

      <div className="section-title">Medien</div>
      <SettingRow title="Videos automatisch abspielen" desc="Stumm, sobald sie sichtbar sind">
        <Switch checked={s.autoplayVideos} onChange={(v) => s.set({ autoplayVideos: v })} />
      </SettingRow>
      <SettingRow title="GIFs automatisch abspielen">
        <Switch checked={s.autoplayGifs} onChange={(v) => s.set({ autoplayGifs: v })} />
      </SettingRow>
      <SettingRow title="Sensible Medien immer anzeigen" desc="Sonst werden als sensibel markierte Bilder verschleiert">
        <Switch checked={s.showSensitiveMedia} onChange={(v) => s.set({ showSensitiveMedia: v })} />
      </SettingRow>
      <SettingRow title="Inhaltswarnungen automatisch aufklappen">
        <Switch checked={s.expandContentWarnings} onChange={(v) => s.set({ expandContentWarnings: v })} />
      </SettingRow>

      <div className="section-title" id="feeds">
        Gemeinsamer Feed
      </div>
      <SettingRow title="Reposts/Boosts im Feed „Alles“ anzeigen">
        <Switch checked={s.showRepostsInMixes} onChange={(v) => s.set({ showRepostsInMixes: v })} />
      </SettingRow>
      <SettingRow title="Antworten im Feed „Alles“ anzeigen">
        <Switch checked={s.showRepliesInMixes} onChange={(v) => s.set({ showRepliesInMixes: v })} />
      </SettingRow>
      <SettingRow title="Bei Antworten den Vorgänger zeigen" desc="Der Beitrag, auf den geantwortet wurde, erscheint verbunden darüber – wie bei Bluesky">
        <Switch checked={s.showReplyParents} onChange={(v) => s.set({ showReplyParents: v })} />
      </SettingRow>
      <SettingRow title="Doppelte Beiträge zusammenfassen" desc="Erscheint ein Beitrag über mehrere Konten, wird er nur einmal gezeigt">
        <Switch checked={s.dedupeMixes} onChange={(v) => s.set({ dedupeMixes: v })} />
      </SettingRow>
      <SettingRow title="Kombinierte Feeds verwalten">
        <Link to="/feeds" className="btn sm outline">
          Öffnen
        </Link>
      </SettingRow>

      <div className="section-title">Verfassen</div>
      <SettingRow title="Standardsprache für Beiträge">
        <select className="select" style={{ width: 'auto' }} value={s.postLanguage} onChange={(e) => s.set({ postLanguage: e.target.value })}>
          {['de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'tr', 'uk'].map((l) => (
            <option key={l} value={l}>
              {l.toUpperCase()}
            </option>
          ))}
        </select>
      </SettingRow>
      <SettingRow title="Alternativtext erzwingen" desc="Beiträge mit Bildern ohne Beschreibung können nicht gesendet werden">
        <Switch checked={s.requireAltText} onChange={(v) => s.set({ requireAltText: v })} />
      </SettingRow>
      <SettingRow title="Übersetzen in">
        <select className="select" style={{ width: 'auto' }} value={s.translateTo} onChange={(e) => s.set({ translateTo: e.target.value })}>
          {['de', 'en', 'fr', 'es', 'it', 'nl'].map((l) => (
            <option key={l} value={l}>
              {l.toUpperCase()}
            </option>
          ))}
        </select>
      </SettingRow>

      <div className="section-title">RSS</div>
      <SettingRow title="Artikel im Reader öffnen" desc="Sonst direkt die Webseite im Browser öffnen">
        <Switch checked={s.openRssInReader} onChange={(v) => s.set({ openRssInReader: v })} />
      </SettingRow>
      <SettingRow title="Gelesene Artikel ausblenden">
        <Switch checked={s.rssHideRead} onChange={(v) => s.set({ rssHideRead: v })} />
      </SettingRow>
      {!isDesktop && (
      <div className="section">
        <div className="field">
          <label htmlFor="proxy">CORS-Proxy für RSS-Feeds und Link-Vorschauen</label>
          <input id="proxy" className="input" value={proxy} onChange={(e) => setProxy(e.target.value)} onBlur={() => s.set({ proxyUrl: proxy.trim() })} />
          <span className="hint">
            Viele Webseiten erlauben Browsern keinen direkten Abruf (CORS). FeedSpace versucht es zuerst direkt und nutzt sonst diesen Proxy. <span className="kbd">{'{url}'}</span> wird durch die
            Zieladresse ersetzt. Standard: <span className="kbd">/api/proxy?url={'{url}'}</span> (im mitgelieferten Server enthalten).
          </span>
        </div>
      </div>
      )}

      {isDesktop && (
        <>
          <div className="section-title">Desktop</div>
          <SettingRow title="Systembenachrichtigungen" desc="Bei neuen Mitteilungen und Nachrichten, wenn das Fenster nicht im Vordergrund ist">
            <Switch checked={s.desktopNotifications} onChange={(v) => s.set({ desktopNotifications: v })} />
          </SettingRow>
          <UpdateSettings />
        </>
      )}

      <div className="section-title">Moderation</div>
      <ModerationLinks />

      <div className="section-title">Daten</div>
      <SettingRow title="Einstellungen exportieren" desc="Feeds, Mixe und Einstellungen als Datei sichern (ohne Zugangsdaten)">
        <button className="btn sm outline" onClick={exportData}>
          <Icon name="download" size={16} /> Export
        </button>
      </SettingRow>
      <SettingRow title="Einstellungen importieren">
        <label className="btn sm outline">
          <Icon name="upload" size={16} /> Import
          <input type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importData(e.target.files[0])} />
        </label>
      </SettingRow>
      <SettingRow title="Alle Daten löschen" desc="Entfernt alle Konten, Feeds und Einstellungen von diesem Gerät">
        <button
          className="btn sm danger"
          onClick={async () => {
            if (await confirm('Wirklich alle Daten dieser App auf diesem Gerät löschen?', 'Alles löschen', true)) {
              localStorage.clear();
              location.href = '/';
            }
          }}
        >
          Löschen
        </button>
      </SettingRow>
      <div className="section-title">Über</div>
      <SettingRow title="FeedSpace" desc={`Version 0.1 · ${ICON_NAMES.length} eigene Icons · GPL-3.0`}>
        <Link to="/about" className="btn sm outline">
          Mehr
        </Link>
      </SettingRow>
      {node}
    </>
  );
}

function ModerationLinks() {
  const accounts = useAccounts((s) => s.accounts);
  return (
    <>
      {accounts.map((a) => (
        <SettingRow key={a.id} title={`@${a.handle}`} desc="Stummgeschaltete und blockierte Konten und Server, Filter, Wörter, Moderationslisten und Labeler">
          <Link to={`/moderation/${a.id}`} className="btn sm outline">
            Verwalten
          </Link>
        </SettingRow>
      ))}
    </>
  );
}

function exportData() {
  const data = {
    version: 1,
    settings: { ...useSettings.getState(), set: undefined, reset: undefined },
    mixes: useMixes.getState().mixes,
    rss: useRss.getState().feeds,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'feedspace-einstellungen.json';
  a.click();
}

async function importData(file: File) {
  try {
    const data = JSON.parse(await file.text());
    if (data.settings) {
      const { set, reset, ...rest } = data.settings;
      void set;
      void reset;
      useSettings.getState().set(rest);
    }
    if (Array.isArray(data.mixes)) data.mixes.forEach((m: never) => useMixes.getState().add(m));
    if (Array.isArray(data.rss)) data.rss.forEach((f: never) => useRss.getState().add(f));
    toast('Import abgeschlossen', 'success');
  } catch {
    toast('Datei konnte nicht gelesen werden', 'error');
  }
}


/** Updates: Version, automatische Suche, manuell prüfen */
function UpdateSettings() {
  const s = useSettings();
  const status = useUpdateStatus((x) => x.status);
  const [version, setVersion] = useState<string>();
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    desktop?.info().then((i) => setVersion(i.version));
  }, []);
  const u = desktop?.updates;
  if (!u) return null;
  const text =
    status.state === 'checking' || checking
      ? 'Suche nach Updates …'
      : status.state === 'none'
        ? 'FeedSpace ist auf dem neuesten Stand.'
        : status.state === 'available'
          ? `Version ${status.version} ist verfügbar.`
          : status.state === 'downloading'
            ? `Update wird geladen … ${status.percent ?? 0} %`
            : status.state === 'downloaded'
              ? `Version ${status.version} ist bereit – wird beim Neustart installiert.`
              : status.state === 'error'
                ? `Update-Suche nicht möglich: ${status.message}`
                : undefined;
  return (
    <>
      <SettingRow title="Automatisch nach Updates suchen" desc="Beim Start und danach alle 6 Stunden">
        <Switch checked={s.autoUpdate} onChange={(v) => s.set({ autoUpdate: v })} />
      </SettingRow>
      <SettingRow title={`Version ${version ?? '…'}`} desc={text}>
        {status.state === 'available' ? (
          <button className="btn sm primary" onClick={() => u.download()}>
            {status.canInstall ? 'Aktualisieren' : 'Herunterladen'}
          </button>
        ) : status.state === 'downloaded' ? (
          <button className="btn sm primary" onClick={() => u.install()}>
            Neu starten
          </button>
        ) : (
          <button
            className="btn sm outline"
            disabled={checking || status.state === 'downloading'}
            onClick={async () => {
              setChecking(true);
              await u.check(true).finally(() => setChecking(false));
            }}
          >
            Jetzt suchen
          </button>
        )}
      </SettingRow>
    </>
  );
}

/**
 * Automatische Updates der Desktop-App.
 *
 * Neue Versionen erscheinen als GitHub-Release (Tag v<Version>, z. B. v1.0.0).
 * - Windows (Installer) und Linux (AppImage): electron-updater lädt das Update,
 *   prüft die Prüfsumme und installiert es beim Neustart.
 * - macOS: Ohne kostenpflichtige Apple-Signatur kann sich die App nicht selbst
 *   ersetzen. Sie meldet die neue Version und öffnet den Download der .dmg.
 * - Linux .deb: Hinweis mit Link zur Release-Seite.
 */
import { app, ipcMain, net, shell } from 'electron';
import updaterPkg from 'electron-updater';

const { autoUpdater } = updaterPkg;
const OWNER = 'Chrisski333';
const REPO = 'FeedSpace';

let send = () => {};
let log = () => {};
let state = { state: 'idle' };
let latestRelease = null;

function setState(s) {
  state = s;
  send('update:status', s);
}

/** Kann sich die App auf diesem System selbst aktualisieren? */
function canSelfUpdate() {
  if (!app.isPackaged) return false;
  if (process.platform === 'win32') return true;
  if (process.platform === 'linux') return !!process.env.APPIMAGE;
  return false;
}

function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number);
  const pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

/** Neueste Version über die GitHub-Schnittstelle (für macOS und .deb) */
async function fetchLatestRelease() {
  const res = await net.fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'FeedSpace-Updater' },
  });
  if (res.status === 404) throw Object.assign(new Error('Keine veröffentlichten Versionen gefunden – das Repository ist privat oder hat noch kein Release.'), { code: 'no-releases' });
  if (!res.ok) throw new Error(`GitHub antwortete mit ${res.status}`);
  return res.json();
}

function macDownloadUrl(rel) {
  const assets = rel.assets ?? [];
  return assets.find((a) => a.name.endsWith('.dmg'))?.browser_download_url ?? rel.html_url;
}

export async function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    if (manual) setState({ state: 'error', message: 'Updates gibt es nur in der installierten App.' });
    return state;
  }
  setState({ state: 'checking' });
  try {
    if (canSelfUpdate()) {
      const r = await autoUpdater.checkForUpdates();
      const v = r?.updateInfo?.version;
      if (v && newer(v, app.getVersion())) setState({ state: 'available', version: v, notes: r.updateInfo.releaseNotes ?? '', canInstall: true });
      else setState({ state: 'none', version: app.getVersion() });
    } else {
      const rel = await fetchLatestRelease();
      latestRelease = rel;
      const v = String(rel.tag_name).replace(/^v/, '');
      if (newer(v, app.getVersion())) setState({ state: 'available', version: v, notes: rel.body ?? '', canInstall: false, url: process.platform === 'darwin' ? macDownloadUrl(rel) : rel.html_url });
      else setState({ state: 'none', version: app.getVersion() });
    }
  } catch (e) {
    const msg = e?.code === 'no-releases' || /404|HttpError: 40[14]/.test(String(e?.message ?? e)) ? 'Keine veröffentlichten Versionen gefunden – das Repository ist privat oder hat noch kein Release.' : String(e?.message ?? e);
    log('Update-Prüfung fehlgeschlagen:', msg);
    setState({ state: manual ? 'error' : 'idle', message: msg });
  }
  return state;
}

export function setupUpdater({ getWindow, logger }) {
  log = logger;
  send = (channel, payload) => {
    const w = getWindow();
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  };
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = { info: (m) => log('Update:', m), warn: (m) => log('Update (Warnung):', m), error: (m) => log('Update (Fehler):', m), debug: () => {} };
  autoUpdater.on('download-progress', (p) => setState({ ...state, state: 'downloading', percent: Math.round(p.percent ?? 0) }));
  autoUpdater.on('update-downloaded', (info) => setState({ state: 'downloaded', version: info.version }));
  autoUpdater.on('error', (e) => {
    log('Update-Fehler:', e);
    if (state.state === 'downloading') setState({ state: 'error', message: String(e?.message ?? e) });
  });

  ipcMain.handle('update:check', (_e, manual) => checkForUpdates(!!manual));
  ipcMain.handle('update:status', () => state);
  ipcMain.handle('update:download', async () => {
    if (state.state !== 'available') return state;
    if (!state.canInstall) {
      await shell.openExternal(state.url ?? latestRelease?.html_url ?? `https://github.com/${OWNER}/${REPO}/releases/latest`);
      return state;
    }
    setState({ ...state, state: 'downloading', percent: 0 });
    autoUpdater.downloadUpdate().catch((e) => setState({ state: 'error', message: String(e?.message ?? e) }));
    return state;
  });
  ipcMain.handle('update:install', () => {
    if (state.state === 'downloaded') setImmediate(() => autoUpdater.quitAndInstall(false, true));
  });
}

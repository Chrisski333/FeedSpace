/**
 * FeedSpace – Desktop-Hauptprozess (Electron)
 *
 * - lädt die App über das interne Protokoll app://feedspace (kein Server nötig)
 * - führt Netzwerkanfragen der App direkt aus (keine CORS-Beschränkung, kein Proxy)
 * - öffnet die OAuth-Anmeldung für Mastodon & Co. in einem eigenen Fenster
 * - deutsches Menü, Kontextmenü mit Rechtschreibprüfung, Fensterposition merken
 */
import { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, net, protocol, screen, session, shell, clipboard } from 'electron';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { release as osRelease } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupUpdater } from './updater.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_HOST = 'feedspace';
const APP_ORIGIN = `app://${APP_HOST}`;
const DIST = join(__dirname, '..', 'dist');
const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const isMac = process.platform === 'darwin';
const MAX_RESPONSE_BYTES = 80 * 1024 * 1024;
/** Sicherheitsrichtlinie für die App-Oberfläche: nur eigene Skripte, Medien und Einbettungen von https-Seiten */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  'img-src * data: blob:',
  'media-src * data: blob:',
  "connect-src 'self' https: http: data: blob:",
  "worker-src 'self' blob:",
  'frame-src https:',
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

app.setName('FeedSpace');
// Eigenes Profilverzeichnis (z. B. für Tests oder eine portable Installation)
if (process.env.FEEDSPACE_USER_DATA) {
  app.setPath('userData', process.env.FEEDSPACE_USER_DATA);
  app.setAppLogsPath(join(process.env.FEEDSPACE_USER_DATA, 'logs'));
}
if (process.platform === 'win32') app.setAppUserModelId('de.feedspace.app');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
]);

// ---------------------------------------------------------------------------
// Protokoll für die Fehlersuche (macOS: ~/Library/Logs/FeedSpace/main.log,
// Windows/Linux: im Profilordner unter „logs“)
// ---------------------------------------------------------------------------

function logFile() {
  try {
    return join(app.getPath('logs'), 'main.log');
  } catch {
    return join(app.getPath('userData'), 'main.log');
  }
}

function log(...parts) {
  const line = `[${new Date().toISOString()}] [pid ${process.pid}] ${parts.map((p) => (p instanceof Error ? p.stack ?? p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
  if (!app.isPackaged || process.env.FEEDSPACE_DEBUG) process.stdout.write(line);
  // Synchron schreiben, damit auch Meldungen direkt vor dem Beenden ankommen
  try {
    const file = logFile();
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, line);
  } catch {
    /* Protokoll ist optional */
  }
}

log('Programmstart', {
  version: app.getVersion(),
  electron: process.versions.electron,
  platform: process.platform,
  arch: process.arch,
  system: typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : osRelease(),
  packaged: app.isPackaged,
  exe: process.execPath,
});

process.on('uncaughtException', (e) => log('Unbehandelter Fehler:', e));
process.on('unhandledRejection', (e) => log('Unbehandelte Ablehnung:', e));
app.on('child-process-gone', (_e, details) => log('Hilfsprozess beendet:', details));

// Nur eine Instanz der App. Läuft bereits eine, übernimmt diese (siehe „second-instance“).
const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  log('FeedSpace läuft bereits – übergebe an die laufende Instanz und beende mich.');
  app.exit(0);
}

/** @type {BrowserWindow | null} */
let mainWindow = null;

// ---------------------------------------------------------------------------
// Fensterzustand
// ---------------------------------------------------------------------------

const stateFile = () => join(app.getPath('userData'), 'window-state.json');

async function loadWindowState() {
  try {
    return JSON.parse(await readFile(stateFile(), 'utf8'));
  } catch {
    return { width: 1320, height: 900, maximized: false };
  }
}

let saveTimer = null;
function saveWindowState(win) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (win.isDestroyed()) return;
    const maximized = win.isMaximized();
    const bounds = maximized ? win.getNormalBounds() : win.getBounds();
    writeFile(stateFile(), JSON.stringify({ ...bounds, maximized })).catch(() => undefined);
  }, 400);
}

// ---------------------------------------------------------------------------
// Internes Protokoll app://feedspace → dist/
// ---------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 });
    let rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (rel.startsWith('..')) return new Response('Forbidden', { status: 403 });
    let file = join(DIST, rel);
    let isFile = false;
    try {
      isFile = (await stat(file)).isFile();
    } catch {
      isFile = false;
    }
    // Single-Page-App: unbekannte Pfade liefern index.html
    if (!isFile) file = join(DIST, 'index.html');
    const body = await readFile(file);
    return new Response(body, {
      headers: {
        'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
        ...(extname(file) === '.html' ? { 'Content-Security-Policy': CSP } : {}),
      },
    });
  });
}

// ---------------------------------------------------------------------------
// Netzwerkzugriff für die App (statt CORS-Proxy)
// ---------------------------------------------------------------------------

function decodeBody(body) {
  if (!body) return { data: undefined, type: undefined };
  if (body.kind === 'text') return { data: body.data, type: undefined };
  if (body.kind === 'bytes') return { data: Buffer.from(body.data), type: body.type };
  if (body.kind === 'form') {
    const fd = new FormData();
    for (const e of body.entries) {
      if (e.file) fd.append(e.name, new Blob([Buffer.from(e.file.data)], { type: e.file.type || 'application/octet-stream' }), e.file.name || 'datei');
      else fd.append(e.name, e.value);
    }
    return { form: fd };
  }
  return { data: undefined, type: undefined };
}

ipcMain.handle('net:fetch', async (_event, req) => {
  const target = new URL(req.url);
  if (!/^https?:$/.test(target.protocol)) throw new Error('Nur http(s) erlaubt');
  const headers = new Headers(req.headers ?? []);
  let body;
  const decoded = decodeBody(req.body);
  if (decoded.form) {
    // Multipart-Body inkl. Boundary erzeugen
    const r = new Response(decoded.form);
    headers.set('content-type', r.headers.get('content-type'));
    body = Buffer.from(await r.arrayBuffer());
  } else {
    body = decoded.data;
    if (decoded.type && !headers.has('content-type')) headers.set('content-type', decoded.type);
  }
  // Wie ein normaler Browser-Client auftreten, aber ohne app://-Origin
  headers.delete('origin');
  if (!headers.has('user-agent')) headers.set('user-agent', `FeedSpace/${app.getVersion()} (Desktop; +https://joinmastodon.org)`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs ?? 120_000);
  try {
    const res = await net.fetch(target.toString(), {
      method: req.method ?? 'GET',
      headers,
      body: ['GET', 'HEAD'].includes((req.method ?? 'GET').toUpperCase()) ? undefined : body,
      redirect: 'follow',
      signal: controller.signal,
    });
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_RESPONSE_BYTES) throw new Error('Antwort zu groß');
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_RESPONSE_BYTES) throw new Error('Antwort zu groß');
    return { status: res.status, statusText: res.statusText, url: res.url, headers: [...res.headers.entries()], body: buf };
  } finally {
    clearTimeout(timer);
  }
});

// ---------------------------------------------------------------------------
// OAuth-Anmeldung (Mastodon, Pixelfed, Akkoma, GoToSocial …)
// ---------------------------------------------------------------------------

ipcMain.handle('oauth:authorize', (_event, { authUrl, redirectUri }) => {
  return new Promise((resolve, reject) => {
    const authSession = session.fromPartition('persist:oauth');
    const win = new BrowserWindow({
      width: 520,
      height: 760,
      parent: mainWindow ?? undefined,
      modal: false,
      title: 'Anmelden – FeedSpace',
      autoHideMenuBar: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1422' : '#ffffff',
      webPreferences: { session: authSession, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    let done = false;
    const finish = (url) => {
      if (done) return;
      done = true;
      authSession.webRequest.onBeforeRequest(null);
      resolve(url);
      setImmediate(() => !win.isDestroyed() && win.close());
    };
    const matches = (url) => typeof url === 'string' && url.startsWith(redirectUri);
    authSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, cb) => {
      if (matches(details.url)) {
        cb({ cancel: true });
        finish(details.url);
      } else cb({});
    });
    win.webContents.on('will-redirect', (e, url) => {
      if (matches(url)) {
        e.preventDefault();
        finish(url);
      }
    });
    win.webContents.on('will-navigate', (e, url) => {
      if (matches(url)) {
        e.preventDefault();
        finish(url);
      }
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    win.on('closed', () => {
      if (!done) {
        authSession.webRequest.onBeforeRequest(null);
        reject(new Error('Anmeldung abgebrochen.'));
      }
    });
    win.loadURL(authUrl).catch((e) => {
      if (!done) reject(e);
    });
  });
});

// ---------------------------------------------------------------------------
// Sonstige IPC-Funktionen
// ---------------------------------------------------------------------------

ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, electron: process.versions.electron }));
ipcMain.handle('app:badge', (_e, count) => {
  try {
    app.setBadgeCount(Math.max(0, Number(count) || 0));
  } catch {
    /* nicht auf allen Plattformen */
  }
});
ipcMain.handle('app:openExternal', (_e, url) => {
  if (/^(https?|mailto):/.test(url)) return shell.openExternal(url);
});
ipcMain.handle('app:saveFile', async (_e, { name, data }) => {
  const res = await dialog.showSaveDialog(mainWindow, { defaultPath: name });
  if (res.canceled || !res.filePath) return false;
  await writeFile(res.filePath, Buffer.from(data));
  return true;
});
ipcMain.handle('app:focus', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

// ---------------------------------------------------------------------------
// Menü
// ---------------------------------------------------------------------------

function send(channel, ...args) {
  mainWindow?.webContents.send(channel, ...args);
}

function buildMenu() {
  const nav = (label, path, accelerator) => ({ label, accelerator, click: () => send('menu:navigate', path) });
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [
    ...(isMac
      ? [
          {
            label: 'FeedSpace',
            submenu: [
              { role: 'about', label: 'Über FeedSpace' },
              { type: 'separator' },
              { label: 'Einstellungen …', accelerator: 'Cmd+,', click: () => send('menu:navigate', '/settings') },
              { type: 'separator' },
              { role: 'services', label: 'Dienste' },
              { type: 'separator' },
              { role: 'hide', label: 'FeedSpace ausblenden' },
              { role: 'hideOthers', label: 'Andere ausblenden' },
              { role: 'unhide', label: 'Alle einblenden' },
              { type: 'separator' },
              { role: 'quit', label: 'FeedSpace beenden' },
            ],
          },
        ]
      : []),
    {
      label: 'Datei',
      submenu: [
        { label: 'Neuer Beitrag', accelerator: 'CmdOrCtrl+N', click: () => send('menu:compose') },
        { label: 'RSS-Feed abonnieren …', accelerator: 'CmdOrCtrl+Shift+R', click: () => send('menu:navigate', '/rss?add=1') },
        { label: 'Konto hinzufügen …', click: () => send('menu:navigate', '/accounts/add') },
        { type: 'separator' },
        ...(isMac ? [] : [{ label: 'Einstellungen', accelerator: 'Ctrl+,', click: () => send('menu:navigate', '/settings') }, { type: 'separator' }]),
        isMac ? { role: 'close', label: 'Fenster schließen' } : { role: 'quit', label: 'Beenden' },
      ],
    },
    {
      label: 'Bearbeiten',
      submenu: [
        { role: 'undo', label: 'Rückgängig' },
        { role: 'redo', label: 'Wiederholen' },
        { type: 'separator' },
        { role: 'cut', label: 'Ausschneiden' },
        { role: 'copy', label: 'Kopieren' },
        { role: 'paste', label: 'Einfügen' },
        { role: 'selectAll', label: 'Alles auswählen' },
        { type: 'separator' },
        { label: 'Suchen', accelerator: 'CmdOrCtrl+F', click: () => send('menu:navigate', '/search') },
      ],
    },
    {
      label: 'Gehe zu',
      submenu: [
        nav('Startseite', '/', 'CmdOrCtrl+1'),
        nav('Mitteilungen', '/notifications', 'CmdOrCtrl+2'),
        nav('Nachrichten', '/messages', 'CmdOrCtrl+3'),
        nav('Feeds', '/feeds', 'CmdOrCtrl+4'),
        nav('RSS-Feeds', '/rss', 'CmdOrCtrl+5'),
        nav('Entdecken', '/explore', 'CmdOrCtrl+6'),
        nav('Lesezeichen', '/bookmarks', 'CmdOrCtrl+7'),
        nav('Listen', '/lists', 'CmdOrCtrl+8'),
        nav('Konten', '/accounts', 'CmdOrCtrl+9'),
        { type: 'separator' },
        { label: 'Zurück', accelerator: isMac ? 'Cmd+[' : 'Alt+Left', click: () => mainWindow?.webContents.navigationHistory.goBack() },
        { label: 'Vorwärts', accelerator: isMac ? 'Cmd+]' : 'Alt+Right', click: () => mainWindow?.webContents.navigationHistory.goForward() },
        { label: 'Aktualisieren', accelerator: 'F5', click: () => send('menu:refresh') },
      ],
    },
    {
      label: 'Ansicht',
      submenu: [
        { role: 'resetZoom', label: 'Originalgröße' },
        { role: 'zoomIn', label: 'Vergrößern' },
        { role: 'zoomOut', label: 'Verkleinern' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Vollbild' },
        { type: 'separator' },
        { role: 'reload', label: 'App neu laden', accelerator: 'CmdOrCtrl+Shift+F5' },
        { role: 'toggleDevTools', label: 'Entwicklerwerkzeuge' },
      ],
    },
    {
      role: 'windowMenu',
      label: 'Fenster',
    },
    {
      role: 'help',
      label: 'Hilfe',
      submenu: [
        { label: 'Über FeedSpace', click: () => send('menu:navigate', '/about') },
        { label: 'Protokolldatei anzeigen', click: () => shell.showItemInFolder(logFile()) },
        { label: 'Tastenkürzel: N = Beitrag, / = Suche, . = Aktualisieren', enabled: false },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// Kontextmenü
// ---------------------------------------------------------------------------

function attachContextMenu(win) {
  win.webContents.on('context-menu', (_e, p) => {
    /** @type {Electron.MenuItemConstructorOptions[]} */
    const items = [];
    if (p.misspelledWord) {
      for (const s of p.dictionarySuggestions.slice(0, 5)) items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
      items.push({ label: 'Zum Wörterbuch hinzufügen', click: () => win.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
      items.push({ type: 'separator' });
    }
    if (p.linkURL && /^https?:/.test(p.linkURL)) {
      items.push({ label: 'Link im Browser öffnen', click: () => shell.openExternal(p.linkURL) });
      items.push({ label: 'Link kopieren', click: () => clipboard.writeText(p.linkURL) });
      items.push({ type: 'separator' });
    }
    if (p.mediaType === 'image' && p.srcURL) {
      items.push({ label: 'Bild speichern unter …', click: () => win.webContents.downloadURL(p.srcURL) });
      items.push({ label: 'Bildadresse kopieren', click: () => clipboard.writeText(p.srcURL) });
      items.push({ type: 'separator' });
    }
    if ((p.mediaType === 'video' || p.mediaType === 'audio') && p.srcURL && /^https?:/.test(p.srcURL)) {
      items.push({ label: 'Medium speichern unter …', click: () => win.webContents.downloadURL(p.srcURL) });
      items.push({ type: 'separator' });
    }
    if (p.isEditable) {
      items.push({ role: 'cut', label: 'Ausschneiden', enabled: p.editFlags.canCut });
      items.push({ role: 'copy', label: 'Kopieren', enabled: p.editFlags.canCopy });
      items.push({ role: 'paste', label: 'Einfügen', enabled: p.editFlags.canPaste });
      items.push({ role: 'selectAll', label: 'Alles auswählen' });
    } else if (p.selectionText) {
      items.push({ role: 'copy', label: 'Kopieren' });
    }
    while (items.length && items[items.length - 1].type === 'separator') items.pop();
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
}

// ---------------------------------------------------------------------------
// Hauptfenster
// ---------------------------------------------------------------------------

function iconPath() {
  const candidates = [join(__dirname, '..', 'build', 'icon.png'), join(DIST, 'icons', 'icon-512.png')];
  return candidates.find((p) => existsSync(p));
}

/** Gespeicherte Position nur verwenden, wenn sie (noch) auf einem Bildschirm liegt */
function visibleBounds(state) {
  if (state.x === undefined || state.y === undefined) return {};
  const fits = screen.getAllDisplays().some(({ workArea: a }) => state.x + 80 > a.x && state.y + 40 > a.y && state.x < a.x + a.width - 80 && state.y < a.y + a.height - 40);
  return fits ? { x: state.x, y: state.y } : {};
}

function errorPage(title, details) {
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const html = `<!doctype html><meta charset="utf-8"><title>FeedSpace</title><body style="font:15px system-ui;padding:40px;color:#0b1530;background:#fff">
    <h2>${esc(title)}</h2><p>${esc(details)}</p><p style="color:#5b6785">Protokoll: ${esc(logFile())}</p>
    <p><button onclick="location.href='${APP_ORIGIN}/'" style="font:inherit;padding:8px 16px">Erneut versuchen</button></p></body>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

async function createWindow() {
  const state = await loadWindowState();
  log('Starte Fenster', { version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron });
  const win = new BrowserWindow({
    ...visibleBounds(state),
    width: state.width ?? 1320,
    height: state.height ?? 900,
    minWidth: 420,
    minHeight: 560,
    show: false,
    title: 'FeedSpace',
    icon: iconPath(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1422' : '#ffffff',
    autoHideMenuBar: false,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      webviewTag: false,
    },
  });
  mainWindow = win;
  if (state.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  // Sicherheitsnetz: Fenster auf jeden Fall zeigen, auch wenn die Oberfläche nicht lädt
  const showTimer = setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) {
      log('Fenster nach Zeitüberschreitung angezeigt (ready-to-show blieb aus)');
      win.show();
    }
  }, 6000);
  win.once('show', () => clearTimeout(showTimer));
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = abgebrochen (z. B. Navigation)
    log('Laden fehlgeschlagen:', { code, desc, url });
    win.loadURL(errorPage('FeedSpace konnte nicht geladen werden', `${desc} (${code})`));
    win.show();
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    log('Oberflächenprozess beendet:', details);
    if (details.reason !== 'clean-exit' && !win.isDestroyed()) {
      win.loadURL(errorPage('Die Oberfläche wurde unerwartet beendet', `Grund: ${details.reason} (Code ${details.exitCode})`));
      win.show();
    }
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') log('Konsole:', e.message);
  });
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, () => saveWindowState(win));
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  // Externe Links im Standardbrowser öffnen
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    const allowed = url.startsWith(APP_ORIGIN) || (DEV_URL && url.startsWith(DEV_URL));
    if (!allowed) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  attachContextMenu(win);

  try {
    if (DEV_URL) await win.loadURL(DEV_URL);
    else await win.loadURL(`${APP_ORIGIN}/`);
    log('Oberfläche geladen');
  } catch (e) {
    log('loadURL fehlgeschlagen:', e);
  }
}

function configureSession() {
  const ses = session.defaultSession;
  try {
    ses.setSpellCheckerLanguages(['de-DE', 'en-US'].filter((l) => ses.availableSpellCheckerLanguages.includes(l)));
  } catch {
    /* Rechtschreibprüfung optional */
  }
  // Eingebettete Player (YouTube, Vimeo …) erwarten einen Referer einer Webseite
  ses.webRequest.onBeforeSendHeaders(
    { urls: ['https://www.youtube-nocookie.com/*', 'https://www.youtube.com/*', 'https://player.vimeo.com/*', 'https://www.dailymotion.com/*', 'https://open.spotify.com/*', 'https://w.soundcloud.com/*'] },
    (details, cb) => {
      const headers = { ...details.requestHeaders };
      if (!headers.Referer || headers.Referer.startsWith('app:')) headers.Referer = 'https://feedspace.app/';
      cb({ requestHeaders: headers });
    },
  );
  // Benachrichtigungen erlauben, alles andere (Kamera, Standort …) ablehnen
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(['notifications', 'clipboard-sanitized-write', 'fullscreen', 'media'].includes(permission)));
}

app.on('second-instance', () => {
  log('Zweiter Start erkannt – zeige Fenster');
  if (!app.isReady()) return;
  // Gibt es (noch) kein Fenster, eines öffnen – statt den Start stillschweigend zu verschlucken
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow().catch((e) => log('Fenster konnte nicht geöffnet werden:', e));
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

app.whenReady()
  .then(async () => {
    if (!hasLock) return;
    log('Electron bereit');
    registerAppProtocol();
    configureSession();
    setupUpdater({ getWindow: () => mainWindow, logger: log });
    buildMenu();
    await createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  })
  .catch((e) => {
    log('Start fehlgeschlagen:', e);
    dialog.showErrorBox('FeedSpace konnte nicht starten', `${e?.message ?? e}\n\nProtokoll: ${logFile()}`);
    app.quit();
  });

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});


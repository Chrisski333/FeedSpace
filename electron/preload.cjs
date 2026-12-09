/**
 * Brücke zwischen App-Oberfläche und Desktop-Hauptprozess.
 * Stellt nur eng begrenzte Funktionen bereit (kein Node.js-Zugriff im Renderer).
 */
const { contextBridge, ipcRenderer } = require('electron');

const listeners = new Map();

contextBridge.exposeInMainWorld('feedspace', {
  isDesktop: true,
  platform: process.platform,
  /** Netzwerkanfrage ohne CORS-Beschränkung */
  fetch: (req) => ipcRenderer.invoke('net:fetch', req),
  /** OAuth-Anmeldung im eigenen Fenster; liefert die Rückruf-URL */
  authorize: (authUrl, redirectUri) => ipcRenderer.invoke('oauth:authorize', { authUrl, redirectUri }),
  info: () => ipcRenderer.invoke('app:info'),
  setBadge: (count) => ipcRenderer.invoke('app:badge', count),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  saveFile: (name, data) => ipcRenderer.invoke('app:saveFile', { name, data }),
  focus: () => ipcRenderer.invoke('app:focus'),
  /** Automatische Updates */
  updates: {
    check: (manual) => ipcRenderer.invoke('update:check', manual),
    status: () => ipcRenderer.invoke('update:status'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    onStatus: (cb) => {
      const h = (_e, s) => cb(s);
      ipcRenderer.on('update:status', h);
      return () => ipcRenderer.removeListener('update:status', h);
    },
  },
  /** Menübefehle empfangen (Navigation, neuer Beitrag, Aktualisieren) */
  onMenu: (cb) => {
    const nav = (_e, path) => cb({ type: 'navigate', path });
    const compose = () => cb({ type: 'compose' });
    const refresh = () => cb({ type: 'refresh' });
    ipcRenderer.on('menu:navigate', nav);
    ipcRenderer.on('menu:compose', compose);
    ipcRenderer.on('menu:refresh', refresh);
    const id = Symbol();
    listeners.set(id, [nav, compose, refresh]);
    return () => {
      ipcRenderer.removeListener('menu:navigate', nav);
      ipcRenderer.removeListener('menu:compose', compose);
      ipcRenderer.removeListener('menu:refresh', refresh);
      listeners.delete(id);
    };
  },
});

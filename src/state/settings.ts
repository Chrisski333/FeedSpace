import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type ThemeMode = 'system' | 'light' | 'dark' | 'dim';

export interface Settings {
  theme: ThemeMode;
  fontScale: number;
  autoplayVideos: boolean;
  autoplayGifs: boolean;
  /** Sensible Medien direkt anzeigen statt zu verpixeln */
  showSensitiveMedia: boolean;
  /** Inhaltswarnungen automatisch aufklappen */
  expandContentWarnings: boolean;
  reduceMotion: boolean;
  /** CORS-Proxy für RSS & Link-Vorschauen. `{url}` wird durch die URL-kodierte Adresse ersetzt. */
  proxyUrl: string;
  showRepostsInMixes: boolean;
  showRepliesInMixes: boolean;
  /** Gleiche Beiträge, die über mehrere Konten erscheinen, nur einmal zeigen */
  dedupeMixes: boolean;
  /** Konten, die im Editor vorausgewählt sind */
  defaultComposeAccounts: string[];
  postLanguage: string;
  requireAltText: boolean;
  translateTo: string;
  rssRefreshMinutes: number;
  /** Ungelesen-Markierung für RSS-Artikel */
  rssHideRead: boolean;
  openRssInReader: boolean;
  /** Systembenachrichtigungen bei neuen Mitteilungen (Desktop) */
  desktopNotifications: boolean;
  /** Bei Antworten den Beitrag zeigen, auf den geantwortet wurde */
  showReplyParents: boolean;
  /** Automatisch nach neuen Versionen suchen (Desktop) */
  autoUpdate: boolean;
  /** Lokal stummgeschaltete Fediverse-Server */
  mutedDomains: string[];
}

interface SettingsStore extends Settings {
  set: (patch: Partial<Settings>) => void;
  reset: () => void;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  fontScale: 1,
  autoplayVideos: true,
  autoplayGifs: true,
  showSensitiveMedia: false,
  expandContentWarnings: false,
  reduceMotion: false,
  proxyUrl: '/api/proxy?url={url}',
  showRepostsInMixes: true,
  showRepliesInMixes: true,
  dedupeMixes: true,
  defaultComposeAccounts: [],
  postLanguage: 'de',
  requireAltText: false,
  translateTo: 'de',
  rssRefreshMinutes: 15,
  rssHideRead: false,
  openRssInReader: true,
  desktopNotifications: true,
  showReplyParents: true,
  autoUpdate: true,
  mutedDomains: [],
};

export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      set: (patch) => set(patch),
      reset: () => set(DEFAULT_SETTINGS),
    }),
    { name: 'fs.settings', version: 1 },
  ),
);

export const getSettings = () => useSettings.getState();

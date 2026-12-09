import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { RssFeed } from '../api/types';

interface RssStore {
  feeds: RssFeed[];
  /** gelesene Artikel: Schlüssel → Zeitstempel */
  read: Record<string, number>;
  /** lokal gemerkte Artikel */
  saved: Record<string, number>;
  add: (f: RssFeed) => void;
  update: (id: string, patch: Partial<RssFeed>) => void;
  remove: (id: string) => void;
  markRead: (key: string, read?: boolean) => void;
  markAllRead: (keys: string[]) => void;
  toggleSaved: (key: string) => void;
}

const MAX_READ = 5000;

export const useRss = create<RssStore>()(
  persist(
    (set) => ({
      feeds: [],
      read: {},
      saved: {},
      add: (f) =>
        set((s) => (s.feeds.some((x) => x.url === f.url) ? s : { feeds: [...s.feeds, f] })),
      update: (id, patch) => set((s) => ({ feeds: s.feeds.map((f) => (f.id === id ? { ...f, ...patch } : f)) })),
      remove: (id) => set((s) => ({ feeds: s.feeds.filter((f) => f.id !== id) })),
      markRead: (key, read = true) =>
        set((s) => {
          const next = { ...s.read };
          if (read) next[key] = Date.now();
          else delete next[key];
          return { read: prune(next) };
        }),
      markAllRead: (keys) =>
        set((s) => {
          const next = { ...s.read };
          const now = Date.now();
          for (const k of keys) next[k] = now;
          return { read: prune(next) };
        }),
      toggleSaved: (key) =>
        set((s) => {
          const next = { ...s.saved };
          if (next[key]) delete next[key];
          else next[key] = Date.now();
          return { saved: next };
        }),
    }),
    { name: 'fs.rss', version: 1 },
  ),
);

function prune(map: Record<string, number>): Record<string, number> {
  const entries = Object.entries(map);
  if (entries.length <= MAX_READ) return map;
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, MAX_READ));
}

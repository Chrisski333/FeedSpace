import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { RssAccount, RssFeed } from '../api/types';
import { nextColor, uid } from '../lib/id';

interface RssStore {
  /** RSS-Konten: frei benannte Sammlungen von Feeds */
  accounts: RssAccount[];
  feeds: RssFeed[];
  /** gelesene Artikel: Schlüssel → Zeitstempel */
  read: Record<string, number>;
  /** lokal gemerkte Artikel */
  saved: Record<string, number>;
  addAccount: (name: string, color?: string) => RssAccount;
  updateAccount: (id: string, patch: Partial<Omit<RssAccount, 'id'>>) => void;
  /** Entfernt das Konto samt seiner Feeds */
  removeAccount: (id: string) => void;
  reorderAccounts: (ids: string[]) => void;
  add: (f: RssFeed) => void;
  update: (id: string, patch: Partial<RssFeed>) => void;
  remove: (id: string) => void;
  markRead: (key: string, read?: boolean) => void;
  markAllRead: (keys: string[]) => void;
  toggleSaved: (key: string) => void;
}

const MAX_READ = 5000;

/** Ein Feed ist in einem Konto, wenn er dort eingetragen ist – ältere Feeds ohne Konto gehören zum ersten */
export function feedsOf(feeds: RssFeed[], accounts: RssAccount[], accountId: string): RssFeed[] {
  const fallback = accounts[0]?.id;
  return feeds.filter((f) => (f.accountId && accounts.some((a) => a.id === f.accountId) ? f.accountId : fallback) === accountId);
}

export const useRss = create<RssStore>()(
  persist(
    (set, get) => ({
      accounts: [],
      feeds: [],
      read: {},
      saved: {},
      addAccount: (name, color) => {
        const acc: RssAccount = {
          id: uid('rssacc_'),
          name: name.trim() || 'RSS-Feeds',
          color: color ?? nextColor(get().accounts.map((a) => a.color)),
          addedAt: new Date().toISOString(),
        };
        set((s) => ({ accounts: [...s.accounts, acc] }));
        return acc;
      },
      updateAccount: (id, patch) => set((s) => ({ accounts: s.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)) })),
      removeAccount: (id) =>
        set((s) => {
          const gone = new Set(feedsOf(s.feeds, s.accounts, id).map((f) => f.id));
          return { accounts: s.accounts.filter((a) => a.id !== id), feeds: s.feeds.filter((f) => !gone.has(f.id)) };
        }),
      reorderAccounts: (ids) =>
        set((s) => ({ accounts: [...s.accounts].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) })),
      add: (f) =>
        set((s) => {
          // Dieselbe Adresse darf in verschiedenen Konten vorkommen, aber nicht doppelt im selben
          if (s.feeds.some((x) => x.url === f.url && (x.accountId ?? s.accounts[0]?.id) === f.accountId)) return s;
          return { feeds: [...s.feeds, f] };
        }),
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
    {
      name: 'fs.rss',
      version: 2,
      migrate: (state, version) => migrateRss(state as Partial<RssStore>, version) as RssStore,
    },
  ),
);

/**
 * Version 1 → 2: Aus den bisherigen Ordnern werden RSS-Konten (je Ordner eines),
 * Feeds ohne Ordner landen im Konto „RSS-Feeds“.
 */
export function migrateRss(state: Partial<RssStore>, version: number): Partial<RssStore> {
  if (version >= 2) return state;
  const feeds = state.feeds ?? [];
  const accounts: RssAccount[] = [];
  const byName = new Map<string, RssAccount>();
  const now = new Date().toISOString();
  const accountFor = (name: string) => {
    let a = byName.get(name);
    if (!a) {
      a = { id: uid('rssacc_'), name, color: nextColor(accounts.map((x) => x.color)), addedAt: now };
      byName.set(name, a);
      accounts.push(a);
    }
    return a;
  };
  // Erst die Feeds ohne Ordner, damit „RSS-Feeds“ vorne steht
  if (feeds.some((f) => !f.folder)) accountFor('RSS-Feeds');
  const migrated = feeds.map((f) => {
    const { folder, ...rest } = f;
    return { ...rest, accountId: accountFor(folder?.trim() || 'RSS-Feeds').id };
  });
  return { ...state, accounts, feeds: migrated };
}

function prune(map: Record<string, number>): Record<string, number> {
  const entries = Object.entries(map);
  if (entries.length <= MAX_READ) return map;
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, MAX_READ));
}

/** Gelesen – es sei denn, der Artikel wurde danach überarbeitet (rückt dann wieder nach oben) */
export function isRssRead(read: Record<string, number>, post: { key: string; revisedAt?: string }): boolean {
  const at = read[post.key];
  return !!at && !(post.revisedAt && Date.parse(post.revisedAt) > at);
}

/** Einstellungen des RSS-Kontos, zu dem ein Feed gehört */
export function rssOptionsFor(feed: RssFeed): { sortBy?: 'date' | 'received'; reportRevisions?: boolean } {
  const { accounts } = useRss.getState();
  const acc = accounts.find((a) => a.id === feed.accountId) ?? accounts[0];
  return { sortBy: acc?.sortBy, reportRevisions: acc?.reportRevisions };
}

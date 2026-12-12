import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Eine Quelle in einem gemeinsamen Feed („Mix“) */
export type SourceRef =
  | { type: 'account'; accountId: string; feedId: string; feedName?: string }
  | { type: 'rss'; feedId: string }
  /** alle Feeds eines RSS-Kontos – auch solche, die später hinzukommen */
  | { type: 'rssAccount'; rssAccountId: string };

export interface Mix {
  id: string;
  name: string;
  /** Icon-Name aus dem FeedSpace-Iconset */
  icon: string;
  sources: SourceRef[];
  /** Mix enthält automatisch alle Konten (Startfeed) und RSS-Feeds */
  includeAllAccounts?: boolean;
  includeAllRss?: boolean;
  showReposts?: boolean;
  showReplies?: boolean;
  /** Nur Beiträge mit Medien */
  mediaOnly?: boolean;
}

export const ALL_MIX_ID = 'all';

interface MixStore {
  mixes: Mix[];
  /** Reihenfolge/Sichtbarkeit der Tabs auf der Startseite */
  hiddenTabs: string[];
  add: (m: Mix) => void;
  update: (id: string, patch: Partial<Mix>) => void;
  remove: (id: string) => void;
  move: (id: string, dir: -1 | 1) => void;
  toggleTab: (id: string) => void;
  /** Reihenfolge der Tabs auf der Startseite (per Drag-and-Drop) */
  tabOrder: string[];
  setTabOrder: (ids: string[]) => void;
}

export const useMixes = create<MixStore>()(
  persist(
    (set) => ({
      mixes: [],
      hiddenTabs: [],
      tabOrder: [],
      setTabOrder: (tabOrder) => set({ tabOrder }),
      add: (m) => set((s) => ({ mixes: [...s.mixes, m] })),
      update: (id, patch) => set((s) => ({ mixes: s.mixes.map((m) => (m.id === id ? { ...m, ...patch } : m)) })),
      remove: (id) => set((s) => ({ mixes: s.mixes.filter((m) => m.id !== id) })),
      move: (id, dir) =>
        set((s) => {
          const i = s.mixes.findIndex((m) => m.id === id);
          const j = i + dir;
          if (i < 0 || j < 0 || j >= s.mixes.length) return s;
          const next = [...s.mixes];
          [next[i], next[j]] = [next[j], next[i]];
          return { mixes: next };
        }),
      toggleTab: (id) =>
        set((s) => ({
          hiddenTabs: s.hiddenTabs.includes(id) ? s.hiddenTabs.filter((x) => x !== id) : [...s.hiddenTabs, id],
        })),
    }),
    {
      name: 'fs.mixes',
      version: 2,
      // Version 2: frühere Symbole „galaxy“/„orbit“ gibt es nicht mehr
      migrate: (state, version) => {
        const st = state as { mixes?: Mix[] };
        if (version < 2 && st.mixes) {
          const map: Record<string, string> = { galaxy: 'all-feeds', 'galaxy-fill': 'all-feeds', orbit: 'mix' };
          st.mixes = st.mixes.map((m) => (map[m.icon] ? { ...m, icon: map[m.icon] } : m));
        }
        return state as MixStore;
      },
    },
  ),
);

export function sourceKey(s: SourceRef): string {
  return s.type === 'account' ? `a:${s.accountId}:${s.feedId}` : s.type === 'rssAccount' ? `ra:${s.rssAccountId}` : `r:${s.feedId}`;
}

/** Tabs nach gespeicherter Reihenfolge sortieren; neue Tabs behalten ihren Platz am Ende */
export function sortByOrder<T extends { id: string }>(items: T[], order: string[]): T[] {
  const pos = (id: string) => {
    const i = order.indexOf(id);
    return i < 0 ? order.length + items.findIndex((x) => x.id === id) : i;
  };
  return [...items].sort((a, b) => pos(a.id) - pos(b.id));
}

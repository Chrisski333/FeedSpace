import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Eine Quelle in einem gemeinsamen Feed („Mix“) */
export type SourceRef =
  | { type: 'account'; accountId: string; feedId: string; feedName?: string }
  | { type: 'rss'; feedId: string };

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
}

export const useMixes = create<MixStore>()(
  persist(
    (set) => ({
      mixes: [],
      hiddenTabs: [],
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
    { name: 'fs.mixes', version: 1 },
  ),
);

export function sourceKey(s: SourceRef): string {
  return s.type === 'account' ? `a:${s.accountId}:${s.feedId}` : `r:${s.feedId}`;
}

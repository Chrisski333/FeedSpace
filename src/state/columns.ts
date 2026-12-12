import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uid } from '../lib/id';

/** Eine Spalte der Spaltenansicht */
export type ColumnDef =
  | { id: string; kind: 'mix'; mixId: string }
  | { id: string; kind: 'feed'; accountId: string; feedId: string; name?: string }
  | { id: string; kind: 'notifications' }
  | { id: string; kind: 'rss'; rssAccountId: string };

/** Spalte ohne ID (für „hinzufügen“) – Omit je Variante */
export type NewColumn = ColumnDef extends infer T ? (T extends ColumnDef ? Omit<T, 'id'> : never) : never;

export type ColumnWidth = 'narrow' | 'normal' | 'wide';

interface ColumnStore {
  columns: ColumnDef[];
  width: ColumnWidth;
  add: (c: NewColumn) => void;
  remove: (id: string) => void;
  move: (id: string, dir: -1 | 1) => void;
  setWidth: (w: ColumnWidth) => void;
  /** Erste Nutzung: sinnvolle Startspalten */
  ensureDefaults: (accountIds: string[]) => void;
}

export const useColumns = create<ColumnStore>()(
  persist(
    (set, get) => ({
      columns: [],
      width: 'normal',
      add: (c) => set((s) => ({ columns: [...s.columns, { ...c, id: uid('col_') } as ColumnDef] })),
      remove: (id) => set((s) => ({ columns: s.columns.filter((c) => c.id !== id) })),
      move: (id, dir) =>
        set((s) => {
          const i = s.columns.findIndex((c) => c.id === id);
          const j = i + dir;
          if (i < 0 || j < 0 || j >= s.columns.length) return s;
          const next = [...s.columns];
          [next[i], next[j]] = [next[j], next[i]];
          return { columns: next };
        }),
      setWidth: (width) => set({ width }),
      ensureDefaults: (accountIds) => {
        if (get().columns.length) return;
        const cols: ColumnDef[] = [
          { id: uid('col_'), kind: 'mix', mixId: 'all' },
          { id: uid('col_'), kind: 'notifications' },
          ...accountIds.slice(0, 2).map((accountId) => ({ id: uid('col_'), kind: 'feed' as const, accountId, feedId: 'home' })),
        ];
        set({ columns: cols });
      },
    }),
    { name: 'fs.columns', version: 1 },
  ),
);

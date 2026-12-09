import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Account } from '../api/types';

interface AccountsStore {
  accounts: Account[];
  add: (a: Account) => void;
  update: (id: string, patch: Partial<Account>) => void;
  remove: (id: string) => void;
  move: (id: string, dir: -1 | 1) => void;
  /** Neue Reihenfolge (per Drag-and-Drop) */
  reorder: (ids: string[]) => void;
}

export const useAccounts = create<AccountsStore>()(
  persist(
    (set) => ({
      accounts: [],
      add: (a) =>
        set((s) => {
          // Gleiches Konto erneut anmelden → ersetzen statt doppelt anlegen
          const existing = s.accounts.find((x) => x.protocol === a.protocol && x.software === a.software && x.userId === a.userId && x.server === a.server);
          if (existing) {
            return { accounts: s.accounts.map((x) => (x.id === existing.id ? { ...a, id: existing.id, color: existing.color } : x)) };
          }
          return { accounts: [...s.accounts, a] };
        }),
      update: (id, patch) => set((s) => ({ accounts: s.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)) })),
      remove: (id) => set((s) => ({ accounts: s.accounts.filter((a) => a.id !== id) })),
      reorder: (ids) =>
        set((s) => ({ accounts: ids.map((id) => s.accounts.find((a) => a.id === id)).filter((a): a is Account => !!a).concat(s.accounts.filter((a) => !ids.includes(a.id))) })),
      move: (id, dir) =>
        set((s) => {
          const i = s.accounts.findIndex((a) => a.id === id);
          const j = i + dir;
          if (i < 0 || j < 0 || j >= s.accounts.length) return s;
          const next = [...s.accounts];
          [next[i], next[j]] = [next[j], next[i]];
          return { accounts: next };
        }),
    }),
    { name: 'fs.accounts', version: 1 },
  ),
);

export const getAccount = (id: string) => useAccounts.getState().accounts.find((a) => a.id === id);

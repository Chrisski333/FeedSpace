import { useEffect, useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useAccounts } from '../state/accounts';
import { getClient } from '../api/registry';
import type { Account } from '../api/types';

function dmMode(a: Account) {
  try {
    return getClient(a.id).features.directMessages;
  } catch {
    return 'none' as const;
  }
}

/** Konten, deren Netzwerk Direktnachrichten kennt (nicht z. B. PeerTube oder Spark) */
export function useMessageAccounts(): Account[] {
  const accounts = useAccounts((s) => s.accounts);
  return useMemo(() => accounts.filter((a) => dmMode(a) !== 'none'), [accounts]);
}

/** Ungelesene Benachrichtigungen je Konto (alle 60 s aktualisiert) */
export function useUnreadNotifications() {
  const accounts = useAccounts((s) => s.accounts);
  const results = useQueries({
    queries: accounts.map((a) => ({
      queryKey: ['unread', a.id],
      queryFn: () => getClient(a.id).getUnreadCount(),
      refetchInterval: 60_000,
      staleTime: 30_000,
      retry: false,
    })),
  });
  const byAccount: Record<string, number> = {};
  let total = 0;
  accounts.forEach((a, i) => {
    const n = results[i]?.data ?? 0;
    byAccount[a.id] = n;
    total += n;
  });
  return { total, byAccount };
}

/** Ungelesene Direktnachrichten */
export function useUnreadMessages() {
  const accounts = useMessageAccounts();
  const results = useQueries({
    queries: accounts.map((a) => ({
      queryKey: ['unreadDm', a.id],
      queryFn: () => getClient(a.id).getMessageUnreadCount?.() ?? Promise.resolve(0),
      refetchInterval: 120_000,
      staleTime: 60_000,
      retry: false,
    })),
  });
  return results.reduce((n, r) => n + (r.data ?? 0), 0);
}

export function useTitle(title: string, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    document.title = title ? `${title} · FeedSpace` : 'FeedSpace';
  }, [title, enabled]);
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

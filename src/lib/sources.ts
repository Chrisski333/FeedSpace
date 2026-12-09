import { useAccounts } from '../state/accounts';
import { useRss } from '../state/rss';
import type { Account } from '../api/types';

export type Network = 'bluesky' | 'spark' | 'skylight' | 'mastodon' | 'pixelfed' | 'misskey' | 'lemmy' | 'peertube' | 'fedi' | 'rss';

export interface SourceInfo {
  id: string;
  kind: 'account' | 'rss';
  name: string;
  sub: string;
  color: string;
  avatar?: string;
  network: Network;
}

export function networkOf(a: Pick<Account, 'software' | 'protocol'>): Network {
  if (a.protocol === 'atproto') return a.software === 'spark' ? 'spark' : a.software === 'skylight' ? 'skylight' : 'bluesky';
  if (a.software === 'pixelfed') return 'pixelfed';
  if (a.software === 'misskey') return 'misskey';
  if (a.software === 'lemmy' || a.software === 'piefed') return 'lemmy';
  if (a.software === 'peertube') return 'peertube';
  if (a.software === 'mastodon' || a.software === 'glitch' || a.software === 'hometown') return 'mastodon';
  return 'fedi';
}

export const NETWORK_ICON: Record<Network, string> = {
  bluesky: 'butterfly',
  spark: 'spark',
  skylight: 'skylight',
  mastodon: 'mastodon',
  pixelfed: 'pixelfed',
  misskey: 'misskey',
  lemmy: 'lemmy',
  peertube: 'peertube',
  fedi: 'globe',
  rss: 'rss',
};

export function useSourceInfo(id: string): SourceInfo | undefined {
  const acc = useAccounts((s) => s.accounts.find((a) => a.id === id));
  const feed = useRss((s) => s.feeds.find((f) => f.id === id));
  if (acc)
    return {
      id,
      kind: 'account',
      name: acc.displayName,
      sub: `@${acc.handle}`,
      color: acc.color,
      avatar: acc.avatar,
      network: networkOf(acc),
    };
  if (feed) return { id, kind: 'rss', name: feed.title, sub: feed.siteUrl ?? feed.url, color: feed.color, avatar: feed.icon, network: 'rss' };
  return undefined;
}

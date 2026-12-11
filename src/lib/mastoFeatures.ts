import type { Account } from '../api/types';

/** Welche Mastodon-Funktionen die Server-Software eines Kontos tatsächlich anbietet */
const MASTODON = ['mastodon', 'hometown', 'glitch'];

export function hasScheduledPosts(a: Pick<Account, 'protocol' | 'software'>) {
  return a.protocol === 'activitypub' && [...MASTODON, 'pleroma', 'akkoma'].includes(a.software);
}

export function hasNotificationRequests(a: Pick<Account, 'protocol' | 'software'>) {
  return a.protocol === 'activitypub' && MASTODON.includes(a.software);
}

export function hasDomainBlocks(a: Pick<Account, 'protocol' | 'software'>) {
  return a.protocol === 'activitypub' && [...MASTODON, 'pleroma', 'akkoma', 'pixelfed', 'sharkey', 'iceshrimp'].includes(a.software);
}

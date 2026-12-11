import type { UAuthor, UNotification, UPost } from '../api/types';
import { getSettings } from '../state/settings';

/**
 * Lokal stummgeschaltete Server (Fediverse). Mastodon kennt serverseitig nur das
 * Blockieren ganzer Domains; „Stummschalten“ blendet Beiträge und Mitteilungen
 * von diesen Servern nur in FeedSpace aus.
 */

export function normalizeDomain(input: string): string {
  let d = input.trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').replace(/^@?[^@/]*@/, '');
  return d.split(/[/?#:]/)[0].replace(/\.$/, '');
}

/** Server eines Fediverse-Kontos (aus `name@server` oder der Profil-URL) */
export function authorDomain(a: Pick<UAuthor, 'handle' | 'url'>): string | undefined {
  const parts = a.handle.split('@').filter(Boolean);
  if (parts.length > 1) return parts[parts.length - 1].toLowerCase();
  try {
    return a.url ? new URL(a.url).hostname.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

export function domainMatches(domain: string | undefined, list: string[]): boolean {
  if (!domain || !list.length) return false;
  return list.some((d) => domain === d || domain.endsWith(`.${d}`));
}

export function isPostFromMutedDomain(p: UPost, muted: string[] = getSettings().mutedDomains): boolean {
  if (!muted.length || p.protocol !== 'activitypub') return false;
  return domainMatches(authorDomain(p.author), muted) || (!!p.repostedBy && domainMatches(authorDomain(p.repostedBy), muted));
}

export function isNotificationFromMutedDomain(n: UNotification, protocol: string | undefined, muted: string[] = getSettings().mutedDomains): boolean {
  if (!muted.length || protocol !== 'activitypub' || !n.actors.length) return false;
  return n.actors.every((a) => domainMatches(authorDomain(a), muted));
}

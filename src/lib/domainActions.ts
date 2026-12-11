import { getClient } from '../api/registry';
import { getSettings } from '../state/settings';
import { errorMessage, toast } from '../state/ui';
import { normalizeDomain } from './domains';

export function isDomainMuted(domain: string) {
  return getSettings().mutedDomains.includes(normalizeDomain(domain));
}

/** Server lokal (nur in FeedSpace) stummschalten bzw. wieder zeigen */
export function toggleDomainMute(domain: string) {
  const d = normalizeDomain(domain);
  const s = getSettings();
  const muted = s.mutedDomains.includes(d);
  s.set({ mutedDomains: muted ? s.mutedDomains.filter((x) => x !== d) : [...s.mutedDomains, d] });
  toast(muted ? `${d} wird wieder angezeigt` : `${d} stummgeschaltet – Beiträge von dort werden ausgeblendet`, 'success');
}

/** Server über das Konto serverseitig blockieren (Mastodon u. a.) */
export async function blockDomainVia(accountId: string, domain: string) {
  try {
    await getClient(accountId).blockDomain!(normalizeDomain(domain), true);
    toast(`${normalizeDomain(domain)} blockiert`, 'success');
  } catch (e) {
    toast(errorMessage(e), 'error');
  }
}

/** Server-Domain eines Kontos aus der Server-Adresse */
export function accountDomain(server: string) {
  return normalizeDomain(server);
}

import { fetchInstanceLimits } from '../api/mastodon';
import { apiFamily, dropClient } from '../api/registry';
import { useAccounts } from '../state/accounts';

/**
 * Server-Fähigkeiten (z. B. nach einem Update auf Mastodon 5.0) beim Start neu
 * abfragen, damit neue Funktionen ohne erneute Anmeldung verfügbar werden.
 */
export async function refreshInstanceLimits() {
  const { accounts, update } = useAccounts.getState();
  await Promise.all(
    accounts
      .filter((a) => apiFamily(a) === 'mastodon' && a.activitypub?.instance)
      .map(async (a) => {
        try {
          const limits = await fetchInstanceLimits(a.activitypub!.instance);
          if (JSON.stringify(limits) === JSON.stringify(a.limits)) return;
          update(a.id, { limits: { ...a.limits, ...limits } });
          dropClient(a.id);
        } catch {
          /* Server nicht erreichbar – beim nächsten Start erneut */
        }
      }),
  );
}

const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto', style: 'short' });
const dtf = new Intl.DateTimeFormat('de', { dateStyle: 'medium', timeStyle: 'short' });
const df = new Intl.DateTimeFormat('de', { day: 'numeric', month: 'short' });
const dfy = new Intl.DateTimeFormat('de', { day: 'numeric', month: 'short', year: 'numeric' });

/** Kurze relative Zeit wie bei Bluesky/Mastodon: „5 Min.“, „3 Std.“, „12. März“ */
export function shortTime(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const diff = Math.round((now - t) / 1000);
  if (diff < 0) return 'jetzt';
  if (diff < 60) return `${diff} s`;
  if (diff < 3600) return `${Math.floor(diff / 60)} Min.`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} Std.`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)} T.`;
  const d = new Date(t);
  return d.getFullYear() === new Date(now).getFullYear() ? df.format(d) : dfy.format(d);
}

export function fullTime(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : dtf.format(new Date(t));
}

export function relativeFuture(iso: string, now = Date.now()): string {
  const diff = Math.round((Date.parse(iso) - now) / 1000);
  if (diff < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (diff < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

export function compactNumber(n: number | undefined): string {
  if (!n) return '0';
  if (n < 1000) return String(n);
  return new Intl.NumberFormat('de', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

export function formatDuration(sec: number): string {
  if (!Number.isFinite(sec)) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

import { getSettings } from '../state/settings';
import { isDesktop } from './desktop';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
  }
}

export function proxied(url: string): string {
  const tpl = getSettings().proxyUrl?.trim();
  if (!tpl) return url;
  return tpl.includes('{url}') ? tpl.replace('{url}', encodeURIComponent(url)) : tpl + encodeURIComponent(url);
}

/**
 * Lädt eine fremde URL. Versucht zuerst den direkten Abruf (funktioniert, wenn der
 * Server CORS erlaubt) und weicht sonst auf den konfigurierten CORS-Proxy aus.
 */
export async function fetchCrossOrigin(url: string, init: RequestInit = {}, timeoutMs = 20000): Promise<Response> {
  // Desktop-App: direkter Abruf ohne CORS-Beschränkung, kein Proxy nötig
  if (isDesktop) return tryFetch(url, init, timeoutMs);
  const direct = await tryFetch(url, init, timeoutMs).catch(() => null);
  if (direct && direct.ok) return direct;
  const viaProxy = proxied(url);
  if (viaProxy === url) {
    if (direct) return direct;
    throw new Error(`${url} konnte nicht geladen werden (CORS). Bitte einen Proxy in den Einstellungen festlegen.`);
  }
  const res = await tryFetch(viaProxy, init, timeoutMs);
  return res;
}

async function tryFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: init.signal ?? ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeUrl(input: string): string {
  let s = input.trim();
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  const u = new URL(s);
  return u.toString();
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

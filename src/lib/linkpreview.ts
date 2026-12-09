import type { ULinkCard } from '../api/types';
import { fetchCrossOrigin } from './http';
import { detectEmbed } from './embeds';

const cache = new Map<string, ULinkCard | null>();

/** Lädt Open-Graph-Metadaten einer Seite für Link-Vorschauen (Bluesky-Karten). */
export async function fetchLinkPreview(url: string): Promise<ULinkCard | null> {
  if (cache.has(url)) return cache.get(url)!;
  try {
    const res = await fetchCrossOrigin(url, { headers: { Accept: 'text/html' } }, 10000);
    if (!res.ok) throw new Error(String(res.status));
    const ct = res.headers.get('content-type') ?? '';
    if (ct.startsWith('image/')) {
      const card = { url, title: url.split('/').pop() ?? url, image: url };
      cache.set(url, card);
      return card;
    }
    const html = (await res.text()).slice(0, 400_000);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const meta = (...names: string[]) => {
      for (const n of names) {
        const el = doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`);
        const v = el?.getAttribute('content')?.trim();
        if (v) return v;
      }
      return undefined;
    };
    const abs = (u?: string) => {
      if (!u) return undefined;
      try {
        return new URL(u, url).toString();
      } catch {
        return undefined;
      }
    };
    const card: ULinkCard = {
      url,
      title: meta('og:title', 'twitter:title') ?? doc.title?.trim() ?? url,
      description: meta('og:description', 'twitter:description', 'description'),
      image: abs(meta('og:image', 'og:image:url', 'twitter:image', 'twitter:image:src')),
      providerName: meta('og:site_name'),
      embedUrl: detectEmbed(url)?.embedUrl,
    };
    cache.set(url, card);
    return card;
  } catch {
    cache.set(url, null);
    return null;
  }
}

/**
 * Erkennt Links, die in der App direkt abgespielt werden können
 * (YouTube, Vimeo, PeerTube, Spotify, SoundCloud, Twitch, Tenor-GIFs …).
 */
export interface PlayerEmbed {
  provider: string;
  embedUrl: string;
  aspect: number; // Breite/Höhe
  height?: number; // feste Höhe (Audio-Player)
}

export function detectEmbed(rawUrl: string): PlayerEmbed | undefined {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return undefined;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, '');

  // YouTube
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    let id = u.searchParams.get('v');
    const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,})/);
    if (m) id = m[1];
    if (id) {
      const start = parseTime(u.searchParams.get('t') ?? u.searchParams.get('start'));
      const isShort = u.pathname.startsWith('/shorts/');
      return {
        provider: 'YouTube',
        embedUrl: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1${start ? `&start=${start}` : ''}`,
        aspect: isShort ? 9 / 16 : 16 / 9,
      };
    }
  }
  if (host === 'youtu.be') {
    const id = u.pathname.slice(1);
    const start = parseTime(u.searchParams.get('t'));
    if (id) return { provider: 'YouTube', embedUrl: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1${start ? `&start=${start}` : ''}`, aspect: 16 / 9 };
  }
  // Vimeo
  if (host === 'vimeo.com') {
    const m = u.pathname.match(/^\/(\d+)/);
    if (m) return { provider: 'Vimeo', embedUrl: `https://player.vimeo.com/video/${m[1]}?autoplay=1`, aspect: 16 / 9 };
  }
  // Twitch
  if (host === 'twitch.tv') {
    const parent = typeof location !== 'undefined' ? location.hostname : 'localhost';
    const vid = u.pathname.match(/^\/videos\/(\d+)/);
    if (vid) return { provider: 'Twitch', embedUrl: `https://player.twitch.tv/?video=${vid[1]}&parent=${parent}`, aspect: 16 / 9 };
    const ch = u.pathname.match(/^\/([\w]+)\/?$/);
    if (ch) return { provider: 'Twitch', embedUrl: `https://player.twitch.tv/?channel=${ch[1]}&parent=${parent}`, aspect: 16 / 9 };
  }
  // Spotify
  if (host === 'open.spotify.com') {
    const m = u.pathname.match(/^\/(?:intl-[a-z]+\/)?(track|album|playlist|episode|show|artist)\/(\w+)/);
    if (m) return { provider: 'Spotify', embedUrl: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, aspect: 0, height: m[1] === 'track' || m[1] === 'episode' ? 152 : 380 };
  }
  // SoundCloud
  if (host === 'soundcloud.com' && u.pathname.split('/').filter(Boolean).length >= 2) {
    return {
      provider: 'SoundCloud',
      embedUrl: `https://w.soundcloud.com/player/?url=${encodeURIComponent(u.toString())}&auto_play=true&visual=true`,
      aspect: 0,
      height: 166,
    };
  }
  // Bandcamp kann nur per Album-ID eingebettet werden → nicht unterstützt.
  // PeerTube (/w/<id> oder /videos/watch/<uuid>)
  const pt = u.pathname.match(/^\/(?:w|videos\/watch)\/([\w-]{8,})$/);
  if (pt) return { provider: 'PeerTube', embedUrl: `${u.origin}/videos/embed/${pt[1]}?autoplay=1`, aspect: 16 / 9 };
  // Dailymotion
  if (host === 'dailymotion.com') {
    const m = u.pathname.match(/^\/video\/(\w+)/);
    if (m) return { provider: 'Dailymotion', embedUrl: `https://www.dailymotion.com/embed/video/${m[1]}?autoplay=1`, aspect: 16 / 9 };
  }
  return undefined;
}

/** Direkt darstellbare Medien-Links (GIF-Dienste, Bild-/Video-Dateien) */
export function directMediaType(rawUrl: string): 'image' | 'video' | 'audio' | undefined {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return undefined;
  }
  const p = u.pathname.toLowerCase();
  if (/\.(gif|png|jpe?g|webp|avif)$/.test(p)) return 'image';
  if (/\.(mp4|webm|mov|m4v)$/.test(p)) return 'video';
  if (/\.(mp3|ogg|oga|m4a|aac|opus|wav|flac)$/.test(p)) return 'audio';
  if (u.hostname === 'media.tenor.com' || u.hostname.endsWith('giphy.com')) return 'image';
  return undefined;
}

function parseTime(t: string | null): number | undefined {
  if (!t) return undefined;
  if (/^\d+$/.test(t)) return Number(t);
  const m = t.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/);
  if (!m) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) || undefined;
}

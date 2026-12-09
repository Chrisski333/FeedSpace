import DOMPurify from 'dompurify';

const ALLOWED_TAGS = [
  'a', 'p', 'br', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'code', 'pre', 'blockquote',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'img', 'figure', 'figcaption', 'hr', 'sub', 'sup',
  'table', 'thead', 'tbody', 'tr', 'td', 'th', 'video', 'audio', 'source', 'picture', 'small', 'mark', 'abbr',
  'dl', 'dt', 'dd', 'details', 'summary', 'ruby', 'rt',
];
const ALLOWED_ATTR = ['href', 'src', 'alt', 'title', 'class', 'rel', 'target', 'width', 'height', 'controls', 'poster', 'type', 'srcset', 'lang', 'datetime', 'data-cv-mention', 'data-cv-tag'];

let hooked = false;
function hook() {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer nofollow');
    }
    if (node.tagName === 'IMG') {
      node.setAttribute('loading', 'lazy');
      node.setAttribute('decoding', 'async');
      node.setAttribute('referrerpolicy', 'no-referrer');
    }
    // Nur Klassen behalten, die Mastodon für Mentions/Hashtags/unsichtbare Teile nutzt
    if (node.hasAttribute('class')) {
      const keep = (node.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter((c) => ['mention', 'hashtag', 'invisible', 'ellipsis', 'h-card', 'u-url', 'quote-inline', 'reference-link-inline'].includes(c));
      if (keep.length) node.setAttribute('class', keep.join(' '));
      else node.removeAttribute('class');
    }
  });
}

/** Bereinigt HTML aus Mastodon-Beiträgen und RSS-Feeds. */
export function sanitizeHtml(html: string, opts: { allowMedia?: boolean; baseUrl?: string } = {}): string {
  hook();
  const tags = opts.allowMedia ? ALLOWED_TAGS : ALLOWED_TAGS.filter((t) => !['img', 'video', 'audio', 'source', 'picture', 'figure', 'figcaption'].includes(t));
  let out = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: tags,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|data:image\/(?:png|gif|jpe?g|webp|avif)):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  });
  if (opts.baseUrl) out = absolutizeUrls(out, opts.baseUrl);
  return out;
}

function absolutizeUrls(html: string, base: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild!;
  root.querySelectorAll('[href],[src],[poster]').forEach((el) => {
    for (const attr of ['href', 'src', 'poster']) {
      const v = el.getAttribute(attr);
      if (v && !/^(https?:|mailto:|tel:|data:|#)/i.test(v)) {
        try {
          el.setAttribute(attr, new URL(v, base).toString());
        } catch {
          el.removeAttribute(attr);
        }
      }
    }
  });
  return root.innerHTML;
}

/** HTML in reinen Text umwandeln (für Vorschauen, Längenberechnung, Suche) */
export function htmlToText(html: string): string {
  if (!html) return '';
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n');
  const doc = new DOMParser().parseFromString(withBreaks, 'text/html');
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Ersetzt :shortcode: durch Custom-Emoji-Bilder (Mastodon) */
export function emojify(html: string, emojis: { shortcode: string; url: string }[] | undefined): string {
  if (!emojis?.length) return html;
  const map = new Map(emojis.map((e) => [e.shortcode, e.url]));
  return html.replace(/:([a-zA-Z0-9_+-]+):/g, (m, code) => {
    const url = map.get(code);
    return url ? `<img class="emoji" src="${escapeHtml(url)}" alt=":${code}:" title=":${code}:" draggable="false">` : m;
  });
}

export function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}

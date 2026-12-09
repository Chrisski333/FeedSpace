import { marked } from 'marked';
import { emojify, escapeHtml, htmlToText, sanitizeHtml } from './html';

marked.setOptions({ gfm: true, breaks: true });

/** Markdown (Lemmy, PieFed, PeerTube) → bereinigtes HTML */
export function markdownToHtml(md: string | undefined | null, baseUrl?: string): string {
  if (!md) return '';
  // Lemmy-Spoiler ":::spoiler Titel … :::" in <details> umwandeln
  const withSpoilers = md.replace(/^:::\s*spoiler\s+(.*)\n([\s\S]*?)\n:::\s*$/gm, (_m, title, body) => `<details><summary>${escapeHtml(title)}</summary>\n\n${body}\n\n</details>`);
  const html = marked.parse(withSpoilers, { async: false }) as string;
  return sanitizeHtml(html, { allowMedia: true, baseUrl });
}

export function markdownToText(md: string | undefined | null): string {
  return htmlToText(markdownToHtml(md));
}

export interface MfmResult {
  html: string;
  text: string;
  mentions: { url: string; id: string; acct: string }[];
  tags: { name: string; url: string }[];
}

/**
 * Misskey Flavored Markdown → HTML. Unterstützt Erwähnungen, Hashtags, Links,
 * Custom-Emojis, **fett**, *kursiv*, ~~durchgestrichen~~, `Code`, Codeblöcke,
 * Zitate, <center>/<small> und entfernt Effekte wie $[shake …] (Inhalt bleibt).
 */
export function mfmToHtml(src: string | null | undefined, opts: { host: string; emojis?: { shortcode: string; url: string }[] }): MfmResult {
  const mentions: MfmResult['mentions'] = [];
  const tags: MfmResult['tags'] = [];
  if (!src) return { html: '', text: '', mentions, tags };
  let text = src;
  // MFM-Funktionen $[name.args Inhalt] mehrfach auflösen (verschachtelt)
  for (let i = 0; i < 6 && /\$\[[\w.,=-]+ /.test(text); i++) text = text.replace(/\$\[[\w.,=-]+ ([^[\]]*?)\]/g, '$1');
  const blocks: string[] = [];
  // Codeblöcke schützen
  text = text.replace(/```(?:\w+)?\n?([\s\S]*?)```/g, (_m, code) => {
    blocks.push(`<pre><code>${escapeHtml(code)}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  let html = escapeHtml(text);
  html = html
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*\*([\s\S]+?)\*\*\*/g, '<b><i>$1</i></b>')
    .replace(/\*\*([\s\S]+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/~~([\s\S]+?)~~/g, '<del>$1</del>')
    .replace(/&lt;(\/?)(center|small|b|i|s|plain)&gt;/g, (_m, close, tag) => (tag === 'plain' || tag === 'center' ? '' : `<${close}${tag === 's' ? 'del' : tag}>`))
    .replace(/^&gt; ?(.*)$/gm, '<blockquote>$1</blockquote>');
  // Links: [Text](URL) und nackte URLs
  html = html.replace(/\??\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) => `<a href="${url}">${label}</a>`);
  html = html.replace(/(^|[\s(>])(https?:\/\/[^\s<>"')]+)/g, (_m, pre, url) => `${pre}<a href="${url}">${url.replace(/^https?:\/\//, '')}</a>`);
  // Erwähnungen @user oder @user@host
  html = html.replace(/(^|[\s(>])@([\w.-]+)(?:@([\w.-]+\.[\w-]+))?/g, (_m, pre, user, host) => {
    const h = host ?? opts.host;
    const acct = host ? `${user}@${host}` : `${user}@${opts.host}`;
    const url = `https://${h}/@${user}`;
    mentions.push({ url, id: '', acct });
    return `${pre}<a href="${url}" class="mention">@${user}${host ? `@${host}` : ''}</a>`;
  });
  // Hashtags
  html = html.replace(/(^|[\s(>])#([\p{L}\p{N}_]+)/gu, (_m, pre, tag) => {
    const url = `https://${opts.host}/tags/${encodeURIComponent(tag)}`;
    tags.push({ name: tag, url });
    return `${pre}<a href="${url}" class="hashtag" rel="tag">#${tag}</a>`;
  });
  html = html.replace(/\u0000(\d+)\u0000/g, (_m, i) => blocks[Number(i)]);
  html = html.replace(/\n/g, '<br>');
  // Emojis erst nach dem Bereinigen einsetzen (emojify erzeugt nur geprüfte <img>-Tags)
  return { html: emojify(sanitizeHtml(html), opts.emojis), text: src.replace(/\$\[[\w.,=-]+ ([^[\]]*?)\]/g, '$1'), mentions, tags };
}

import { memo, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { UContent } from '../api/types';
import { emojify } from '../lib/html';
import { profilePath, tagPath } from '../lib/routes';

/**
 * Stellt Beitragstexte dar: Bluesky-Facetten als Segmente, Mastodon/RSS als
 * bereinigtes HTML. Erwähnungen und Hashtags öffnen sich innerhalb der App.
 */
export const RichText = memo(function RichText({
  content,
  accountId,
  className,
  clamp,
}: {
  content: UContent;
  accountId: string;
  className?: string;
  clamp?: boolean;
}) {
  const navigate = useNavigate();

  const onHtmlClick = useCallback(
    (e: React.MouseEvent) => {
      const a = (e.target as HTMLElement).closest('a');
      if (!a) return;
      e.stopPropagation();
      const href = a.getAttribute('href') ?? '';
      const cls = a.className;
      // Hashtag
      if (cls.includes('hashtag') || a.getAttribute('rel')?.includes('tag')) {
        const tag = (a.textContent ?? '').replace(/^#/, '') || href.split('/').pop() || '';
        const known = content.tags?.find((t) => t.url === href || t.name.toLowerCase() === tag.toLowerCase());
        e.preventDefault();
        navigate(tagPath(accountId, known?.name ?? tag));
        return;
      }
      // Erwähnung
      const mention = content.mentions?.find((m) => m.url === href);
      if (mention || cls.includes('mention')) {
        e.preventDefault();
        navigate(profilePath(accountId, mention ? mention.acct : (a.textContent ?? '').replace(/^@/, '')));
        return;
      }
    },
    [accountId, content.mentions, content.tags, navigate],
  );

  if (content.segments) {
    return (
      <div className={`rich${clamp ? ' clamp' : ''}${className ? ' ' + className : ''}`}>
        {content.segments.map((s, i) => {
          if (s.kind === 'link')
            return (
              <a key={i} href={s.href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
                {shortenUrl(s.text)}
              </a>
            );
          if (s.kind === 'mention')
            return (
              <Link key={i} to={profilePath(accountId, s.actor)} onClick={(e) => e.stopPropagation()}>
                {s.text}
              </Link>
            );
          if (s.kind === 'tag')
            return (
              <Link key={i} to={tagPath(accountId, s.tag)} onClick={(e) => e.stopPropagation()}>
                {s.text}
              </Link>
            );
          return <span key={i}>{s.text}</span>;
        })}
      </div>
    );
  }
  if (content.html !== undefined) {
    return (
      <div
        className={`rich html${clamp ? ' clamp' : ''}${className ? ' ' + className : ''}`}
        onClick={onHtmlClick}
        dangerouslySetInnerHTML={{ __html: content.html }}
      />
    );
  }
  return <div className={`rich${className ? ' ' + className : ''}`}>{content.text}</div>;
});

function shortenUrl(s: string): string {
  return s.replace(/^https?:\/\/(www\.)?/, '');
}

/** Anzeigename inkl. Custom-Emojis (Mastodon) */
export function DisplayName({ name, emojis, className }: { name: string; emojis?: { shortcode: string; url: string }[]; className?: string }) {
  if (!emojis?.length || !name.includes(':')) return <span className={className}>{name}</span>;
  const esc = name.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  return <span className={className} dangerouslySetInnerHTML={{ __html: emojify(esc, emojis) }} />;
}

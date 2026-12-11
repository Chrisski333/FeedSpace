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
export function DisplayName({
  name,
  emojis,
  className,
  verified,
}: {
  name: string;
  emojis?: { shortcode: string; url: string }[];
  className?: string;
  /** Bluesky: verifiziert bzw. vertrauenswürdige Prüfstelle */
  verified?: 'verified' | 'verifier';
}) {
  const badge = verified ? <VerifiedBadge kind={verified} /> : null;
  if (!emojis?.length || !name.includes(':'))
    return (
      <>
        <span className={className}>{name}</span>
        {badge}
      </>
    );
  const esc = name.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  return (
    <>
      <span className={className} dangerouslySetInnerHTML={{ __html: emojify(esc, emojis) }} />
      {badge}
    </>
  );
}

/** Blaues Häkchen (verifiziert) bzw. gezacktes Siegel (vertrauenswürdige Prüfstelle) wie bei Bluesky */
export function VerifiedBadge({ kind }: { kind: 'verified' | 'verifier' }) {
  const title = kind === 'verifier' ? 'Vertrauenswürdige Prüfstelle: kann andere Konten verifizieren' : 'Verifiziertes Konto';
  return (
    <svg className={`verified-badge ${kind}`} viewBox="0 0 24 24" width="1em" height="1em" role="img" aria-label={title}>
      <title>{title}</title>
      {kind === 'verifier' ? (
        <path
          fill="currentColor"
          d="M12 1.6l2.4 1.8 3-.2 1 2.8 2.6 1.6-.7 2.9 1.3 2.7-2 2.2-.1 3-2.9.7-1.6 2.6-2.9-.7L12 22.4l-2.1-1.4-2.9.7-1.6-2.6-2.9-.7-.1-3-2-2.2 1.3-2.7-.7-2.9 2.6-1.6 1-2.8 3 .2Z"
        />
      ) : (
        <circle cx="12" cy="12" r="10.5" fill="currentColor" />
      )}
      <path d="m7.4 12.4 3.1 3.1 6.1-6.6" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

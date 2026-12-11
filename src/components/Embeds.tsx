import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ULinkCard, UPoll, UPost } from '../api/types';
import { Icon } from '../icons/Icon';
import { detectEmbed } from '../lib/embeds';
import { hostOf } from '../lib/http';
import { relativeFuture, shortTime } from '../lib/time';
import { postPath } from '../lib/routes';
import { Avatar } from './ui';
import { DisplayName, RichText } from './RichText';
import { MediaGrid } from './Media';

/** Link-Vorschau mit integriertem Player für YouTube, Vimeo, Spotify, PeerTube … */
export function LinkCard({ card, compact }: { card: ULinkCard; compact?: boolean }) {
  const [playing, setPlaying] = useState(false);
  // Erkannter Player – sonst die vom Netzwerk gelieferte Einbettungsadresse (z. B. PeerTube-Instanzen)
  const embed = card.embedUrl ? (detectEmbed(card.url) ?? { provider: card.providerName ?? hostOf(card.url), embedUrl: card.embedUrl, aspect: 16 / 9 }) : undefined;

  if (card.directMedia) {
    return <MediaGrid media={[card.directMedia]} />;
  }
  if (playing && embed) {
    return (
      <div className="embed-frame" style={embed.height ? { height: embed.height } : { aspectRatio: `${embed.aspect}` }} onClick={(e) => e.stopPropagation()}>
        <iframe
          src={embed.embedUrl}
          title={card.title ?? embed.provider}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        />
      </div>
    );
  }
  const host = card.providerName || hostOf(card.url);
  return (
    <a
      className={`link-card${compact && !embed ? ' compact' : ''}`}
      href={card.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        e.stopPropagation();
        if (embed) {
          e.preventDefault();
          setPlaying(true);
        }
      }}
    >
      {card.image && (
        <div className="thumb">
          <img src={card.image} alt="" loading="lazy" referrerPolicy="no-referrer" />
          {embed && (
            <span className="media-more" style={{ background: 'rgba(0,0,0,.2)' }}>
              <span className="play-circle">
                <Icon name="play" />
              </span>
            </span>
          )}
        </div>
      )}
      <div className="body">
        <div className="host">
          <Icon name={embed ? 'play' : 'globe'} size={13} />
          {host}
          {embed && ' · in der App abspielen'}
        </div>
        {card.title && <div className="title">{card.title}</div>}
        {card.description && <div className="desc">{card.description}</div>}
      </div>
    </a>
  );
}

/** Zitierter Beitrag */
export function QuoteCard({ quote }: { quote: NonNullable<UPost['quote']> }) {
  const navigate = useNavigate();
  if ('unavailable' in quote) {
    return (
      <div className="quote-unavailable">
        <Icon name="info" size={18} /> {quote.reason}
      </div>
    );
  }
  return (
    <div
      className="quote"
      role="link"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        navigate(postPath(quote));
      }}
    >
      <div className="post-head">
        <Avatar src={quote.author.avatar} name={quote.author.displayName} size={20} />
        <DisplayName className="name" name={quote.author.displayName} emojis={quote.author.emojis} verified={quote.author.verified} />
        <span className="handle">@{quote.author.handle}</span>
        <span className="sep">·</span>
        <span className="time">{shortTime(quote.createdAt)}</span>
      </div>
      {quote.contentWarning ? (
        <div className="muted small mt">
          <Icon name="warning" size={14} /> {quote.contentWarning}
        </div>
      ) : (
        <RichText content={quote.content} accountId={quote.sourceId} clamp />
      )}
      {quote.media.length > 0 && <MediaGrid media={quote.media} sensitive={quote.sensitive} reason={quote.contentWarning} />}
      {quote.card && !quote.media.length && <LinkCard card={quote.card} compact />}
    </div>
  );
}

/** Mastodon-Umfrage */
export function Poll({ poll, onVote, canVote }: { poll: UPoll; onVote?: (choices: number[]) => Promise<void>; canVote: boolean }) {
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const voted = poll.voted || poll.expired || !canVote;
  const results = voted || showResults;
  const total = poll.multiple ? (poll.votersCount ?? poll.votesCount) : poll.votesCount;
  const max = Math.max(...poll.options.map((o) => o.votes ?? 0));
  return (
    <div className="poll" onClick={(e) => e.stopPropagation()}>
      {poll.options.map((o, i) => {
        const pct = total ? Math.round(((o.votes ?? 0) / total) * 100) : 0;
        const own = poll.ownVotes?.includes(i);
        const sel = selected.includes(i);
        return (
          <button
            key={i}
            className={`poll-option${poll.multiple ? ' multi' : ''}${own ? ' own' : ''}${sel ? ' selected' : ''}`}
            disabled={results}
            onClick={() => setSelected(poll.multiple ? (sel ? selected.filter((x) => x !== i) : [...selected, i]) : [i])}
          >
            {results && <span className="bar" style={{ width: `${pct}%`, opacity: o.votes === max ? 1 : 0.7 }} />}
            {!results && <span className="mark" />}
            <span>
              {o.title} {own && <Icon name="check" size={15} />}
            </span>
            {results && o.votes !== null && <span className="pct">{pct}%</span>}
          </button>
        );
      })}
      <div className="poll-meta">
        {!results && onVote && (
          <button
            className="btn sm primary"
            disabled={!selected.length || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onVote(selected);
              } finally {
                setBusy(false);
              }
            }}
          >
            Abstimmen
          </button>
        )}
        {!voted && (
          <button className="btn sm ghost" onClick={() => setShowResults(!showResults)}>
            {showResults ? 'Abstimmen' : 'Ergebnisse'}
          </button>
        )}
        <span>
          {total ?? 0} {poll.multiple ? 'Personen' : 'Stimmen'} ·{' '}
          {poll.expired ? 'Beendet' : poll.expiresAt ? `endet ${relativeFuture(poll.expiresAt)}` : 'unbegrenzt'}
        </span>
      </div>
    </div>
  );
}

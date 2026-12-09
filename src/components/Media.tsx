import { useCallback, useEffect, useRef, useState } from 'react';
import type { UMedia } from '../api/types';
import { Icon } from '../icons/Icon';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { usePlayer } from '../state/player';
import { formatDuration } from '../lib/time';

/**
 * HLS-Anbindung (Bluesky-, Skylight- und PeerTube-Videos sind HLS-Streams).
 * Wo Media Source Extensions verfügbar sind, spielt immer hls.js ab – auf allen
 * Systemen gleich, wie in der Bluesky-Web-App. Den eingebauten HLS-Player des
 * Systems nutzen wir nur, wenn hls.js nicht laufen kann.
 */
export function useHls(video: HTMLVideoElement | null, media: UMedia, active: boolean, onFatal?: (msg: string) => void) {
  useEffect(() => {
    if (!video || !active) return;
    const isHls = media.hls || /\.m3u8(\?|$)/i.test(media.url);
    if (!isHls) {
      if (video.src !== media.url) video.src = media.url;
      return;
    }
    let hls: import('hls.js').default | null = null;
    let cancelled = false;
    let recovered = false;
    import('hls.js')
      .then(({ default: Hls }) => {
        if (cancelled) return;
        if (!Hls.isSupported()) {
          video.src = media.url;
          return;
        }
        const h = new Hls({ capLevelToPlayerSize: true, startLevel: -1, maxBufferLength: 20 });
        hls = h;
        h.on(Hls.Events.ERROR, (_e, data) => {
          if (!data.fatal) return;
          console.error('Video (HLS):', data.type, data.details, media.url);
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !recovered) {
            recovered = true;
            h.startLoad();
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
            recovered = true;
            h.recoverMediaError();
          } else {
            // Letzter Versuch: eingebauter Player des Systems
            h.destroy();
            hls = null;
            if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = media.url;
            else onFatal?.(`${data.details}`);
          }
        });
        h.loadSource(media.url);
        h.attachMedia(video);
      })
      .catch((e) => {
        console.error('Video: hls.js konnte nicht geladen werden', e);
        video.src = media.url;
      });
    return () => {
      cancelled = true;
      hls?.destroy();
    };
  }, [video, media.url, media.hls, active, onFatal]);
}

const MEDIA_ERRORS: Record<number, string> = {
  1: 'abgebrochen',
  2: 'Netzwerkfehler',
  3: 'Videoformat konnte nicht dekodiert werden',
  4: 'Videoformat oder Adresse wird nicht unterstützt',
};

/** Inline-Videoplayer mit Autoplay im sichtbaren Bereich (stumm), wie bei Bluesky */
export function VideoPlayer({ media, inLightbox, link }: { media: UMedia; inLightbox?: boolean; link?: string }) {
  const autoplay = useSettings((s) => (media.type === 'gifv' ? s.autoplayGifs : s.autoplayVideos));
  const [el, setEl] = useState<HTMLVideoElement | null>(null);
  const [activated, setActivated] = useState(inLightbox || autoplay || media.type === 'gifv');
  // Per Klick gestartet → sofort mit Ton abspielen
  const [userStarted, setUserStarted] = useState(false);
  // null = noch unbekannt (IntersectionObserver hat sich noch nicht gemeldet)
  const [visible, setVisible] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isGif = media.type === 'gifv';
  const onFatal = useCallback((msg: string) => setError(`Stream konnte nicht geladen werden (${msg})`), []);
  useHls(el, media, activated, onFatal);

  useEffect(() => {
    if (!el || inLightbox) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting && e.intersectionRatio > 0.5), { threshold: [0, 0.5, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, [el, inLightbox]);

  // Nach dem Klick auf „Abspielen“ direkt starten (mit Ton)
  useEffect(() => {
    if (!el || !userStarted) return;
    el.muted = false;
    el.play().catch((e) => {
      // Manche Systeme verlangen stummen Start
      if (e?.name === 'AbortError') return;
      console.error('Video: Wiedergabe mit Ton abgelehnt', e);
      el.muted = true;
      el.play().catch((e2) => setError(String(e2?.message ?? e2)));
    });
  }, [el, userStarted]);

  useEffect(() => {
    if (!el || inLightbox || userStarted) return;
    if ((autoplay || isGif) && visible && activated) {
      el.muted = true;
      el.play().catch(() => undefined);
    } else if (visible === false && !el.paused) {
      el.pause();
    }
  }, [visible, el, autoplay, activated, inLightbox, isGif, userStarted]);

  // Außer Sicht pausieren, auch wenn per Klick gestartet
  useEffect(() => {
    if (el && userStarted && visible === false && !inLightbox && !el.paused) el.pause();
  }, [el, userStarted, visible, inLightbox]);

  const ratio = media.width && media.height ? media.width / media.height : 16 / 9;
  return (
    <div
      className="video-wrap"
      style={inLightbox ? { margin: 0, background: 'transparent', maxHeight: '100%' } : { aspectRatio: `${Math.max(ratio, 0.56)}` }}
      onClick={(e) => e.stopPropagation()}
    >
      {activated ? (
        <video
          ref={setEl}
          poster={media.previewUrl}
          controls={!isGif || inLightbox}
          loop={isGif}
          muted={!inLightbox || isGif}
          playsInline
          autoPlay={inLightbox}
          preload="metadata"
          aria-label={media.alt || 'Video'}
          style={inLightbox ? { maxHeight: '100%' } : { height: '100%', objectFit: 'contain' }}
          onError={(e) => {
            const err = e.currentTarget.error;
            if (!err) return;
            console.error('Video-Fehler:', err.code, err.message, media.url);
            setError(MEDIA_ERRORS[err.code] ?? err.message ?? 'unbekannter Fehler');
          }}
          onClick={(e) => {
            if (isGif) {
              const v = e.currentTarget;
              if (v.paused) v.play();
              else v.pause();
            }
          }}
        />
      ) : (
        <button
          className="video-poster-btn"
          onClick={() => {
            setActivated(true);
            setUserStarted(true);
          }}
          aria-label="Video abspielen"
        >
          {media.previewUrl && <img src={media.previewUrl} alt={media.alt ?? ''} referrerPolicy="no-referrer" />}
          <span className="play-circle">
            <Icon name="play" />
          </span>
        </button>
      )}
      {error && (
        <div className="video-error" role="alert">
          <Icon name="warning" />
          <div>Das Video lässt sich nicht abspielen: {error}.</div>
          <a href={link ?? media.url} target="_blank" rel="noopener noreferrer" className="btn sm outline">
            Im Browser öffnen
          </a>
        </div>
      )}
      {isGif && <span className="gif-badge">GIF</span>}
    </div>
  );
}

export function AudioCard({ media, title, subtitle, artwork, link }: { media: UMedia; title?: string; subtitle?: string; artwork?: string; link?: string }) {
  const play = usePlayer((s) => s.play);
  const track = usePlayer((s) => s.track);
  const playing = usePlayer((s) => s.playing);
  const setPlaying = usePlayer((s) => s.setPlaying);
  const isCurrent = track?.url === media.url;
  return (
    <div className="audio-card" onClick={(e) => e.stopPropagation()}>
      {artwork ? (
        <img className="art" src={artwork} alt="" referrerPolicy="no-referrer" />
      ) : (
        <span className="art">
          <Icon name="headphones" size={26} />
        </span>
      )}
      <div className="info">
        <div className="t">{title || media.alt || 'Audio'}</div>
        <div className="s">
          {subtitle}
          {media.durationSec ? ` · ${formatDuration(media.durationSec)}` : ''}
        </div>
      </div>
      <button
        className="round-play"
        aria-label={isCurrent && playing ? 'Pause' : 'Abspielen'}
        onClick={() => {
          if (isCurrent) setPlaying(!playing);
          else play({ url: media.url, title: title || media.alt || 'Audio', subtitle, artwork, link });
        }}
      >
        <Icon name={isCurrent && playing ? 'pause' : 'play'} size={20} />
      </button>
    </div>
  );
}

function SensitiveCover({ reason, onReveal }: { reason?: string; onReveal: () => void }) {
  return (
    <button
      className="sensitive-cover"
      onClick={(e) => {
        e.stopPropagation();
        onReveal();
      }}
    >
      <Icon name="eye-off" size={26} />
      <span>{reason || 'Sensible Inhalte'}</span>
      <small>Zum Anzeigen tippen</small>
    </button>
  );
}

export function MediaGrid({
  media,
  sensitive,
  reason,
  pixel,
  audioMeta,
}: {
  media: UMedia[];
  sensitive?: boolean;
  reason?: string;
  pixel?: boolean;
  audioMeta?: { title?: string; subtitle?: string; artwork?: string; link?: string };
}) {
  const showSensitive = useSettings((s) => s.showSensitiveMedia);
  const [revealed, setRevealed] = useState(!sensitive || showSensitive);
  const [altOpen, setAltOpen] = useState<number | null>(null);
  const openLightbox = useUi((s) => s.openLightbox);

  const visual = media.filter((m) => m.type === 'image' || m.type === 'video' || m.type === 'gifv' || m.type === 'unknown');
  const audio = media.filter((m) => m.type === 'audio');
  const images = visual.filter((m) => m.type === 'image' || m.type === 'unknown');

  // Ein einzelnes Video/GIF: eigener Player
  if (visual.length === 1 && (visual[0].type === 'video' || visual[0].type === 'gifv')) {
    return (
      <>
        <div style={{ position: 'relative' }}>
          {!revealed && <SensitiveCover reason={reason} onReveal={() => setRevealed(true)} />}
          {revealed ? <VideoPlayer media={visual[0]} /> : <div className="video-wrap" style={{ aspectRatio: '16/9' }} />}
        </div>
        {audio.map((a, i) => (
          <AudioCard key={i} media={a} {...audioMeta} />
        ))}
      </>
    );
  }

  const shown = visual.slice(0, 4);
  const n = shown.length;
  const single = n === 1 ? shown[0] : undefined;
  const singleRatio = single?.width && single?.height ? single.width / single.height : undefined;

  return (
    <>
      {n > 0 && (
        <div
          className={`media-grid n${n}${pixel ? ' pixel' : ''}`}
          style={single && singleRatio ? { aspectRatio: `${Math.max(singleRatio, pixel ? 0.5 : 0.75)}` } : undefined}
        >
          {!revealed && <SensitiveCover reason={reason} onReveal={() => setRevealed(true)} />}
          {revealed && sensitive && (
            <button
              className="hide-media"
              onClick={(e) => {
                e.stopPropagation();
                setRevealed(false);
              }}
            >
              <Icon name="eye-off" size={14} /> Ausblenden
            </button>
          )}
          {shown.map((m, i) => (
            <div
              key={i}
              className="media-item"
              role="button"
              tabIndex={0}
              aria-label={m.alt || 'Bild öffnen'}
              onClick={(e) => {
                e.stopPropagation();
                if (!revealed) return;
                if (m.type === 'image' || m.type === 'unknown') openLightbox(images, images.indexOf(m));
                else openLightbox(visual, i);
              }}
              onKeyDown={(e) => e.key === 'Enter' && revealed && openLightbox(visual, i)}
            >
              {m.type === 'video' || m.type === 'gifv' ? (
                <>
                  {m.previewUrl ? <img src={m.previewUrl} alt={m.alt ?? ''} loading="lazy" referrerPolicy="no-referrer" /> : <video src={m.url} muted preload="metadata" />}
                  <span className="media-more" style={{ background: 'rgba(0,0,0,.25)' }}>
                    <span className="play-circle">
                      <Icon name="play" />
                    </span>
                  </span>
                </>
              ) : (
                <img src={single ? m.url : (m.previewUrl ?? m.url)} alt={m.alt ?? ''} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
              )}
              {m.alt && revealed && (
                <>
                  <button
                    className="alt-badge"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAltOpen(altOpen === i ? null : i);
                    }}
                  >
                    ALT
                  </button>
                  {altOpen === i && <div className="alt-popover">{m.alt}</div>}
                </>
              )}
              {i === 3 && visual.length > 4 && <span className="media-more">+{visual.length - 4}</span>}
            </div>
          ))}
        </div>
      )}
      {audio.map((a, i) => (
        <AudioCard key={i} media={a} {...audioMeta} />
      ))}
    </>
  );
}

/** Kurzlebiger Ref-Hook für Fokus-Steuerung im Lightbox */
export function useLatest<T>(v: T) {
  const r = useRef(v);
  r.current = v;
  return r;
}

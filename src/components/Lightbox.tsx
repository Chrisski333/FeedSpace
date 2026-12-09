import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../icons/Icon';
import { useUi } from '../state/ui';
import { VideoPlayer } from './Media';

/** Vollbild-Medienbetrachter mit Wischgesten, Tastatursteuerung und Zoom */
export function Lightbox() {
  const lb = useUi((s) => s.lightbox);
  const close = useUi((s) => s.closeLightbox);
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (lb) {
      setIndex(lb.index);
      setZoom(false);
    }
  }, [lb]);

  useEffect(() => {
    if (!lb) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(lb.media.length - 1, i + 1));
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [lb, close]);

  if (!lb) return null;
  const m = lb.media[index];
  if (!m) return null;
  const n = lb.media.length;

  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Medienansicht">
      <div className="lightbox-top">
        <button className="icon-btn" onClick={close} aria-label="Schließen">
          <Icon name="close" />
        </button>
        <span className="small">{n > 1 ? `${index + 1} / ${n}` : ''}</span>
        <div className="row">
          {m.type === 'image' && (
            <button className="icon-btn" onClick={() => setZoom(!zoom)} aria-label="Zoomen">
              <Icon name="fullscreen" />
            </button>
          )}
          <a className="icon-btn" href={m.url} target="_blank" rel="noopener noreferrer" aria-label="Original öffnen" style={{ color: '#fff' }}>
            <Icon name="external" />
          </a>
        </div>
      </div>
      <div
        className="lightbox-stage"
        onClick={(e) => e.target === e.currentTarget && close()}
        onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
        onTouchEnd={(e) => {
          if (!touch.current || zoom) return;
          const dx = e.changedTouches[0].clientX - touch.current.x;
          const dy = e.changedTouches[0].clientY - touch.current.y;
          if (Math.abs(dy) > 120 && Math.abs(dy) > Math.abs(dx)) close();
          else if (dx < -50) setIndex((i) => Math.min(n - 1, i + 1));
          else if (dx > 50) setIndex((i) => Math.max(0, i - 1));
          touch.current = null;
        }}
      >
        {m.type === 'video' || m.type === 'gifv' ? (
          <VideoPlayer key={m.url} media={m} inLightbox />
        ) : m.type === 'audio' ? (
          <audio src={m.url} controls autoPlay />
        ) : (
          <img
            src={m.url}
            alt={m.alt ?? ''}
            referrerPolicy="no-referrer"
            onClick={() => setZoom(!zoom)}
            style={{ transform: zoom ? 'scale(2)' : undefined, cursor: zoom ? 'zoom-out' : 'zoom-in' }}
          />
        )}
        {index > 0 && (
          <button className="lightbox-nav prev" onClick={() => setIndex(index - 1)} aria-label="Vorheriges">
            <Icon name="chevron-left" />
          </button>
        )}
        {index < n - 1 && (
          <button className="lightbox-nav next" onClick={() => setIndex(index + 1)} aria-label="Nächstes">
            <Icon name="chevron-right" />
          </button>
        )}
      </div>
      {n > 1 && (
        <div className="lightbox-dots">
          {lb.media.map((_, i) => (
            <span key={i} className={i === index ? 'on' : ''} />
          ))}
        </div>
      )}
      {m.alt && <div className="lightbox-alt">{m.alt}</div>}
    </div>,
    document.body,
  );
}

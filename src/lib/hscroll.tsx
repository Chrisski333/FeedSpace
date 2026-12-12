import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../icons/Icon';

/**
 * Waagerecht überlaufende Leisten (Tabs, Chips) auch mit der Maus erreichbar
 * machen: Das senkrechte Mausrad blättert seitlich, und an den Rändern
 * erscheinen Pfeile, solange es dort noch etwas zu sehen gibt.
 */
export function useHScroll<T extends HTMLElement>(dep?: unknown) {
  const ref = useRef<T>(null);
  const [edges, setEdges] = useState({ canLeft: false, canRight: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const canLeft = el.scrollLeft > 2;
      const canRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setEdges((p) => (p.canLeft === canLeft && p.canRight === canRight ? p : { canLeft, canRight }));
    };
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const before = el.scrollLeft;
      el.scrollLeft += e.deltaY;
      // Nur abfangen, wenn sich wirklich etwas bewegt hat – sonst scrollt die Seite weiter
      if (el.scrollLeft !== before) e.preventDefault();
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const mo = new MutationObserver(update);
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      el.removeEventListener('scroll', update);
      el.removeEventListener('wheel', onWheel);
      ro.disconnect();
      mo.disconnect();
    };
  }, [dep]);
  const by = (dir: -1 | 1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * Math.max(120, el.clientWidth * 0.7), behavior: 'smooth' });
  };
  return { ref, ...edges, by };
}

export function HScrollButtons({ canLeft, canRight, by }: { canLeft: boolean; canRight: boolean; by: (dir: -1 | 1) => void }) {
  return (
    <>
      {canLeft && (
        <button type="button" className="hscroll-btn left" onClick={() => by(-1)} aria-label="Nach links blättern" tabIndex={-1}>
          <Icon name="chevron-left" size={18} />
        </button>
      )}
      {canRight && (
        <button type="button" className="hscroll-btn right" onClick={() => by(1)} aria-label="Nach rechts blättern" tabIndex={-1}>
          <Icon name="chevron-right" size={18} />
        </button>
      )}
    </>
  );
}

/** Seitlich blätterbare Chip-Leiste */
export function ScrollChips({ children, className = '', style }: { children: ReactNode; className?: string; style?: React.CSSProperties }) {
  const h = useHScroll<HTMLDivElement>();
  return (
    <div className="hscroll-wrap">
      <div className={`chips scroll ${className}`} style={style} ref={h.ref}>
        {children}
      </div>
      <HScrollButtons {...h} />
    </div>
  );
}

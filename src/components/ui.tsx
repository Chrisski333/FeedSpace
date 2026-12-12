import { HScrollButtons, useHScroll } from '../lib/hscroll';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useNavigate } from 'react-router-dom';
import { Icon } from '../icons/Icon';
import { useDragSort } from '../lib/dragSort';
import { NETWORK_ICON, type SourceInfo } from '../lib/sources';
import { errorMessage, useUi } from '../state/ui';

// ---------------------------------------------------------------------------
// Avatar
// ---------------------------------------------------------------------------

export function Avatar({
  src,
  name,
  size = 46,
  network,
  square,
  className,
}: {
  src?: string;
  name?: string;
  size?: number;
  network?: SourceInfo['network'];
  square?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const initial = (name ?? '?').replace(/^@/, '').trim().charAt(0).toUpperCase() || '?';
  return (
    <span className={`avatar${square ? ' square' : ''}${className ? ' ' + className : ''}`} style={{ width: size, height: size }}>
      {src && !failed ? (
        <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <span className="fallback" style={{ fontSize: size * 0.42 }}>
          {initial}
        </span>
      )}
      {network && (
        <span className={`net net-${network}`} title={network}>
          <Icon name={NETWORK_ICON[network]} strokeWidth={2.4} />
        </span>
      )}
    </span>
  );
}

/** Rundes Symbol für RSS-Konten (statt eines Profilbilds) */
export function RssAvatar({ size = 46, color }: { size?: number; color?: string }) {
  return (
    <span className="avatar rss-avatar net-rss" style={{ width: size, height: size, ...(color ? { boxShadow: `0 0 0 2px ${color}` } : {}) }}>
      <Icon name="rss" size={Math.round(size * 0.5)} />
    </span>
  );
}

export function NetPill({ network, label }: { network: SourceInfo['network']; label: string }) {
  return (
    <span className={`net-pill net-${network}`}>
      <Icon name={NETWORK_ICON[network]} strokeWidth={2.4} />
      {label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Zustände
// ---------------------------------------------------------------------------

export function Spinner({ small }: { small?: boolean }) {
  return <div className={`spinner${small ? ' sm' : ''}`} role="status" aria-label="Lädt" />;
}

export function Loading() {
  return (
    <div className="center-pad">
      <Spinner />
    </div>
  );
}

export function Empty({ icon = 'inbox', title, children }: { icon?: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = errorMessage(error);
  return (
    <div className="error-box" role="alert">
      <Icon name="warning" size={20} />
      <div className="grow">
        {msg}
        {onRetry && (
          <div className="mt">
            <button className="btn sm outline" onClick={onRetry}>
              <Icon name="refresh" size={16} /> Erneut versuchen
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Seitenkopf & Tabs
// ---------------------------------------------------------------------------

export function PageHeader({
  title,
  subtitle,
  back,
  right,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  back?: boolean;
  right?: ReactNode;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const setDrawer = useUi((s) => s.setDrawer);
  return (
    <header className="page-header">
      <div className="page-header-row">
        {back ? (
          <button className="icon-btn" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/'))} aria-label="Zurück">
            <Icon name="arrow-left" />
          </button>
        ) : (
          <button className="icon-btn mobile-only" onClick={() => setDrawer(true)} aria-label="Menü">
            <Icon name="menu" />
          </button>
        )}
        <h1>
          {title}
          {subtitle && <div className="subtitle">{subtitle}</div>}
        </h1>
        {right}
      </div>
      {children}
    </header>
  );
}

export interface TabDef {
  id: string;
  label: ReactNode;
  to?: string;
  color?: string;
  icon?: string;
  title?: string;
}

export function Tabs({
  tabs,
  active,
  onChange,
  fill,
  onReorder,
}: {
  tabs: TabDef[];
  active: string;
  onChange?: (id: string) => void;
  fill?: boolean;
  /** Reihenfolge per Drag-and-Drop ändern */
  onReorder?: (ids: string[]) => void;
}) {
  const h = useHScroll<HTMLElement>();
  const ref = h.ref;
  const sort = useDragSort(
    tabs.map((t) => t.id),
    (ids) => onReorder?.(ids),
    'x',
  );
  useEffect(() => {
    const el = ref.current?.querySelector('.tab.active') as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <div className="hscroll-wrap">
    <nav className={`tabs${fill ? ' fill' : ''}`} ref={ref} role="tablist">
      {tabs.map((t) => {
        const { className: dnd, ...drag } = onReorder ? sort.itemProps(t.id) : { className: '' };
        const cls = `tab${t.id === active ? ' active' : ''}${dnd ? ' ' + dnd : ''}`;
        const inner = (
          <>
            {t.icon && <Icon name={t.icon} size={16} style={t.color ? { color: t.color } : undefined} />}
            {t.color && !t.icon && <span className="dot" style={{ background: t.color }} />}
            {t.label}
          </>
        );
        return t.to ? (
          <NavLink key={t.id} to={t.to} className={cls} role="tab" aria-selected={t.id === active} title={t.title} end {...drag}>
            {inner}
          </NavLink>
        ) : (
          <button key={t.id} className={cls} role="tab" aria-selected={t.id === active} title={t.title} onClick={() => onChange?.(t.id)} {...drag}>
            {inner}
          </button>
        );
      })}
    </nav>
    <HScrollButtons {...h} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Unendliches Scrollen
// ---------------------------------------------------------------------------

export function LoadMore({ onLoad, loading, done, error }: { onLoad: () => void; loading: boolean; done: boolean; error?: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onLoad);
  cb.current = onLoad;
  useEffect(() => {
    if (done || loading || error) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && cb.current(), { rootMargin: '1200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [done, loading, error]);
  if (error) return <ErrorBox error={error} onRetry={onLoad} />;
  return (
    <div ref={ref} className="load-more">
      {loading ? <Spinner /> : done ? <span className="small">Du bist auf dem neuesten Stand ✦</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

export function Modal({
  title,
  onClose,
  children,
  footer,
  size,
  sheet,
  headerRight,
}: {
  title?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm';
  sheet?: boolean;
  headerRight?: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${size ? ' ' + size : ''}${sheet ? ' sheet' : ''}`} role="dialog" aria-modal="true">
        {title !== undefined && (
          <div className="modal-head">
            <button className="icon-btn" onClick={onClose} aria-label="Schließen">
              <Icon name="close" />
            </button>
            <h2>{title}</h2>
            {headerRight}
          </div>
        )}
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Eingabedialog (Ersatz für window.prompt, das in der Desktop-App nicht existiert) */
export function usePrompt() {
  const [state, setState] = useState<{ title: string; label: string; value: string; resolve: (v: string | null) => void } | null>(null);
  const ask = (title: string, label: string, value = '') => new Promise<string | null>((resolve) => setState({ title, label, value, resolve }));
  const close = (v: string | null) => {
    state?.resolve(v);
    setState(null);
  };
  const node = state ? (
    <Modal
      size="sm"
      title={state.title}
      onClose={() => close(null)}
      footer={
        <>
          <button className="btn ghost" onClick={() => close(null)}>
            Abbrechen
          </button>
          <button className="btn primary" onClick={() => close(state.value)}>
            Speichern
          </button>
        </>
      }
    >
      <form
        className="modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          close(state.value);
        }}
      >
        <div className="field">
          <label htmlFor="prompt-input">{state.label}</label>
          <input id="prompt-input" className="input" autoFocus value={state.value} onChange={(e) => setState({ ...state, value: e.target.value })} />
        </div>
      </form>
    </Modal>
  ) : null;
  return { ask, node };
}

export function useConfirm() {
  const [state, setState] = useState<{ text: string; action: string; danger?: boolean; resolve: (b: boolean) => void } | null>(null);
  const confirm = (text: string, action = 'OK', danger = false) => new Promise<boolean>((resolve) => setState({ text, action, danger, resolve }));
  const node = state ? (
    <Modal
      size="sm"
      title="Bestätigen"
      onClose={() => {
        state.resolve(false);
        setState(null);
      }}
      footer={
        <>
          <button
            className="btn ghost"
            onClick={() => {
              state.resolve(false);
              setState(null);
            }}
          >
            Abbrechen
          </button>
          <button
            className={`btn ${state.danger ? 'danger' : 'primary'}`}
            onClick={() => {
              state.resolve(true);
              setState(null);
            }}
            autoFocus
          >
            {state.action}
          </button>
        </>
      }
    >
      <div className="modal-body">{state.text}</div>
    </Modal>
  ) : null;
  return { confirm, node };
}

// ---------------------------------------------------------------------------
// Menü
// ---------------------------------------------------------------------------

export interface MenuItem {
  icon?: string;
  label: ReactNode;
  onClick?: () => void;
  href?: string;
  danger?: boolean;
  separator?: boolean;
  header?: boolean;
  hidden?: boolean;
}

export function Menu({ anchor, items, onClose }: { anchor: HTMLElement; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: -9999, left: -9999 });
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const m = ref.current!.getBoundingClientRect();
    let top = r.bottom + 4;
    let left = r.right - m.width;
    if (top + m.height > window.innerHeight - 8) top = Math.max(8, r.top - m.height - 4);
    if (left < 8) left = Math.min(r.left, window.innerWidth - m.width - 8);
    setPos({ top, left: Math.max(8, left) });
  }, [anchor]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const onScroll = () => onClose();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div className="menu" ref={ref} style={pos} role="menu" onClick={(e) => e.stopPropagation()}>
      {items
        .filter((i) => !i.hidden)
        .map((item, i) =>
          item.separator ? (
            <div key={i} className="menu-sep" />
          ) : item.header ? (
            <div key={i} className="menu-label">
              {item.label}
            </div>
          ) : item.href ? (
            <a key={i} className={`menu-item${item.danger ? ' danger' : ''}`} href={item.href} target="_blank" rel="noopener noreferrer" onClick={onClose} role="menuitem">
              {item.icon && <Icon name={item.icon} />}
              {item.label}
            </a>
          ) : (
            <button
              key={i}
              className={`menu-item${item.danger ? ' danger' : ''}`}
              role="menuitem"
              onClick={() => {
                onClose();
                item.onClick?.();
              }}
            >
              {item.icon && <Icon name={item.icon} />}
              {item.label}
            </button>
          ),
        )}
    </div>,
    document.body,
  );
}

export function useMenu() {
  const [state, setState] = useState<{ anchor: HTMLElement; items: MenuItem[] } | null>(null);
  const open = (e: React.MouseEvent<HTMLElement>, items: MenuItem[]) => {
    e.stopPropagation();
    e.preventDefault();
    setState({ anchor: e.currentTarget, items });
  };
  const node = state ? <Menu anchor={state.anchor} items={state.items} onClose={() => setState(null)} /> : null;
  return { open, node };
}

// ---------------------------------------------------------------------------
// Sonstiges
// ---------------------------------------------------------------------------

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span />
    </label>
  );
}

export function SettingRow({ title, desc, children, onClick }: { title: ReactNode; desc?: ReactNode; children?: ReactNode; onClick?: () => void }) {
  return (
    <div className="setting-row" onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined}>
      <div className="text">
        <div className="title">{title}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      {children}
    </div>
  );
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismissToast);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} onClick={() => dismiss(t.id)}>
          <Icon name={t.kind === 'error' ? 'warning' : t.kind === 'success' ? 'check-circle' : 'info'} size={20} />
          <span className="grow">{t.text}</span>
        </div>
      ))}
    </div>
  );
}

export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 60},${20 - (v / max) * 18}`).join(' ');
  return (
    <svg className="sparkline" viewBox="0 0 60 22" aria-hidden>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

import { create } from 'zustand';
import type { UMedia, UPost } from '../api/types';

export interface ComposerContext {
  replyTo?: UPost;
  quote?: UPost;
  editOf?: UPost;
  text?: string;
  accountIds?: string[];
  mention?: string;
  visibility?: 'direct';
}

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
}

interface UiStore {
  composer: ComposerContext | null;
  openComposer: (ctx?: ComposerContext) => void;
  closeComposer: () => void;
  lightbox: { media: UMedia[]; index: number } | null;
  openLightbox: (media: UMedia[], index: number) => void;
  closeLightbox: () => void;
  toasts: Toast[];
  toast: (text: string, kind?: Toast['kind']) => void;
  dismissToast: (id: number) => void;
  drawerOpen: boolean;
  setDrawer: (open: boolean) => void;
}

let toastId = 0;

export const useUi = create<UiStore>()((set, get) => ({
  composer: null,
  openComposer: (ctx = {}) => set({ composer: ctx }),
  closeComposer: () => set({ composer: null }),
  lightbox: null,
  openLightbox: (media, index) => set({ lightbox: { media, index } }),
  closeLightbox: () => set({ lightbox: null }),
  toasts: [],
  toast: (text, kind = 'info') => {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, text, kind }] });
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 6000 : 3500);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  drawerOpen: false,
  setDrawer: (open) => set({ drawerOpen: open }),
}));

export const toast = (text: string, kind?: Toast['kind']) => useUi.getState().toast(text, kind);

const KNOWN_ERRORS: [RegExp, string][] = [
  [/invalid response and may be out of date/i, 'Der Server lieferte eine unerwartete Antwort.'],
  [/failed to fetch|networkerror|load failed|network request failed/i, 'Netzwerkfehler – der Server ist nicht erreichbar oder blockiert die Anfrage (CORS).'],
  [/invalid identifier or password/i, 'Handle oder App-Passwort ist falsch.'],
  [/rate ?limit/i, 'Zu viele Anfragen – bitte einen Moment warten.'],
  [/expiredtoken|token has expired|authentication required/i, 'Die Sitzung ist abgelaufen – bitte erneut anmelden.'],
  [/bad token scope/i, 'Dieses App-Passwort hat keinen Zugriff auf Direktnachrichten.'],
  [/aborted|timeout/i, 'Zeitüberschreitung bei der Anfrage.'],
  [/record not found|not found/i, 'Nicht gefunden.'],
];

export function errorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : 'Unbekannter Fehler';
  for (const [re, msg] of KNOWN_ERRORS) if (re.test(raw)) return msg;
  return raw;
}

/**
 * Für diese Sitzung ausgeblendete Fehlermeldungen von Quellen (z. B. nicht
 * erreichbare RSS-Feeds). Bewusst nicht gespeichert: Nach einem Neustart
 * erscheinen die Meldungen wieder, falls die Quelle dann noch nicht erreichbar ist.
 */
export const useDismissedErrors = create<{ keys: Record<string, true>; dismiss: (key: string) => void }>()((set) => ({
  keys: {},
  dismiss: (key) => set((s) => ({ keys: { ...s.keys, [key]: true } })),
}));

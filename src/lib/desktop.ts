/**
 * Anbindung an die Desktop-App (Electron).
 *
 * In der Desktop-App werden alle Anfragen an fremde Server über den
 * Hauptprozess ausgeführt. Dadurch gibt es keine CORS-Beschränkungen –
 * RSS-Feeds, Link-Vorschauen und jeder Fediverse-Server funktionieren direkt,
 * ganz ohne Proxy oder eigenen Server.
 */

interface SerializedBody {
  kind: 'text' | 'bytes' | 'form';
  data?: string | ArrayBuffer;
  type?: string;
  entries?: { name: string; value?: string; file?: { data: ArrayBuffer; name: string; type: string } }[];
}

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  notes?: string;
  /** Windows/AppImage: Update kann direkt installiert werden; macOS/.deb: Download-Link */
  canInstall?: boolean;
  url?: string;
  percent?: number;
  message?: string;
}

interface DesktopBridge {
  isDesktop: true;
  platform: string;
  fetch(req: { url: string; method?: string; headers?: [string, string][]; body?: SerializedBody; timeoutMs?: number }): Promise<{
    status: number;
    statusText: string;
    url: string;
    headers: [string, string][];
    body: ArrayBuffer;
  }>;
  authorize(authUrl: string, redirectUri: string): Promise<string>;
  info(): Promise<{ version: string; platform: string; electron: string }>;
  setBadge(count: number): Promise<void>;
  openExternal(url: string): Promise<void>;
  saveFile(name: string, data: ArrayBuffer): Promise<boolean>;
  focus(): Promise<void>;
  updates?: {
    check(manual?: boolean): Promise<UpdateStatus>;
    status(): Promise<UpdateStatus>;
    download(): Promise<UpdateStatus>;
    install(): Promise<void>;
    onStatus(cb: (s: UpdateStatus) => void): () => void;
  };
  onMenu(cb: (cmd: { type: 'navigate'; path: string } | { type: 'compose' } | { type: 'refresh' }) => void): () => void;
}

declare global {
  interface Window {
    feedspace?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window !== 'undefined' ? window.feedspace : undefined;
export const isDesktop = !!desktop?.isDesktop;

async function serializeBody(body: BodyInit | null | undefined): Promise<SerializedBody | undefined> {
  if (body == null) return undefined;
  if (typeof body === 'string') return { kind: 'text', data: body };
  if (body instanceof URLSearchParams) return { kind: 'text', data: body.toString(), type: 'application/x-www-form-urlencoded;charset=UTF-8' };
  if (body instanceof FormData) {
    const entries: NonNullable<SerializedBody['entries']> = [];
    for (const [name, value] of body.entries()) {
      if (typeof value === 'string') entries.push({ name, value });
      else entries.push({ name, file: { data: await value.arrayBuffer(), name: (value as File).name ?? 'datei', type: value.type } });
    }
    return { kind: 'form', entries };
  }
  if (body instanceof Blob) return { kind: 'bytes', data: await body.arrayBuffer(), type: body.type || undefined };
  if (body instanceof ArrayBuffer) return { kind: 'bytes', data: body };
  if (ArrayBuffer.isView(body)) return { kind: 'bytes', data: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer };
  if (body instanceof ReadableStream) return { kind: 'bytes', data: await new Response(body).arrayBuffer() };
  return { kind: 'text', data: String(body) };
}

/** Ersetzt window.fetch für Anfragen an fremde Server durch den Desktop-Netzwerkzugriff. */
export function installDesktopFetch() {
  if (!desktop) return;
  const original = window.fetch.bind(window);
  const bridge = desktop;
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request ? request.url : input.toString(), location.href);
    if (!/^https?:$/.test(url.protocol) || url.origin === location.origin) return original(input, init);
    const signal = init.signal ?? request?.signal;
    if (signal?.aborted) throw new DOMException('Abgebrochen', 'AbortError');
    const headers = new Headers(request?.headers);
    new Headers(init.headers).forEach((v, k) => headers.set(k, v));
    const method = (init.method ?? request?.method ?? 'GET').toUpperCase();
    let body = init.body;
    if (body == null && request && !['GET', 'HEAD'].includes(method)) body = await request.arrayBuffer();
    const call = bridge.fetch({ url: url.toString(), method, headers: [...headers.entries()], body: await serializeBody(body) });
    const res = await (signal
      ? Promise.race([
          call,
          new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Abgebrochen', 'AbortError')), { once: true })),
        ])
      : call);
    const noBody = res.status === 204 || res.status === 205 || res.status === 304 || method === 'HEAD';
    const response = new Response(noBody ? null : res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
    Object.defineProperty(response, 'url', { value: res.url });
    return response;
  };
}

/** Desktop-Benachrichtigung anzeigen, wenn die App nicht im Vordergrund ist */
export function notify(title: string, body: string, onClick?: () => void) {
  if (typeof Notification === 'undefined' || document.hasFocus()) return;
  const show = () => {
    const n = new Notification(title, { body, icon: '/icons/icon-192.png', silent: false });
    n.onclick = () => {
      desktop?.focus();
      onClick?.();
    };
  };
  if (Notification.permission === 'granted') show();
  else if (Notification.permission !== 'denied') Notification.requestPermission().then((p) => p === 'granted' && show());
}

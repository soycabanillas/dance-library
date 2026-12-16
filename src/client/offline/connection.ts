// Whether the Mac can be reached (OFF-3). Requests report what they saw; while offline the app asks /api/health
// every 15 seconds, and at once when the browser says the network is back.
import { OFFLINE_HEADER } from '../../shared/offline.ts';

export const REQUEST_TIMEOUT_MS = 6000;
const RECHECK_MS = 15_000;

let offline = false;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<(offline: boolean) => void>();

export function isOffline(): boolean {
  return offline;
}

export function onConnection(listener: (offline: boolean) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(next: boolean): void {
  if (next === offline) return;
  offline = next;
  if (offline) timer ??= setInterval(() => void checkConnection(), RECHECK_MS);
  else if (timer) {
    clearInterval(timer);
    timer = null;
  }
  for (const l of listeners) l(offline);
}

/** Called with every answer the page gets from the Mac (or from the worker on its behalf). */
export function reportAnswer(res: Response): void {
  set(res.headers.has(OFFLINE_HEADER));
}

export function reportNoAnswer(): void {
  set(true);
}

/** Asks the Mac whether it's there; true when it answered. */
export async function checkConnection(): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch('/api/health', { cache: 'no-store', signal: ctl.signal });
    const ok = res.ok && !res.headers.has(OFFLINE_HEADER);
    set(!ok);
    return ok;
  } catch {
    set(true);
    return false;
  } finally {
    clearTimeout(t);
  }
}

/**
 * Watches a request: if it hasn't answered after 6 seconds, the app checks whether the Mac is there at all
 * (a slow answer from a reachable Mac is left alone).
 */
export function watchRequest<T>(p: Promise<T>): Promise<T> {
  const t = setTimeout(() => void checkConnection(), REQUEST_TIMEOUT_MS);
  return p.finally(() => clearTimeout(t));
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void checkConnection());
  window.addEventListener('offline', () => set(true));
}

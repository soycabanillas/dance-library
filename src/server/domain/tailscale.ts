// Reads the Tailscale CLI's JSON (PHN-1, ADR 0010). Tailscale marks the format "subject to change", so every
// field is optional and a missing one means "not found", never an exception.
import { normalizePhoneHost } from './access.ts';

export interface TailscaleSelf {
  /** BackendState, e.g. "Running", "Stopped", "NeedsLogin". */
  state: string | null;
  /** This Mac's MagicDNS name, normalised (no trailing dot). */
  dnsName: string | null;
  /** Login name of the account this Mac is signed in with. */
  login: string | null;
}

const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** `tailscale status --json` → state, DNS name and login. */
export function parseTailscaleStatus(json: unknown): TailscaleSelf {
  const root = obj(json) ?? {};
  const self = obj(root.Self) ?? {};
  const dns = str(self.DNSName);
  const userId = self.UserID;
  const users = obj(root.User) ?? {};
  const user =
    typeof userId === 'number' || typeof userId === 'string' ? obj(users[String(userId)]) : null;
  return {
    state: str(root.BackendState),
    dnsName: dns ? normalizePhoneHost(dns) : null,
    login: str(user?.LoginName),
  };
}

export interface ServeTarget {
  /** Served name, e.g. `mac.tail1.ts.net`. */
  host: string;
  port: number;
  /** Proxy target of the `/` handler, e.g. `http://127.0.0.1:4747`. */
  proxy: string | null;
  /** True when this name and port are also open to the internet (Funnel). */
  funnel: boolean;
}

/** `tailscale serve status --json` → what is served where. */
export function parseServeStatus(json: unknown): ServeTarget[] {
  const root = obj(json) ?? {};
  const web = obj(root.Web) ?? {};
  const funnel = obj(root.AllowFunnel) ?? {};
  const out: ServeTarget[] = [];
  for (const [hostPort, conf] of Object.entries(web)) {
    const i = hostPort.lastIndexOf(':');
    const host = normalizePhoneHost(i > 0 ? hostPort.slice(0, i) : hostPort);
    const port = i > 0 ? Number(hostPort.slice(i + 1)) : 443;
    if (!host || !Number.isInteger(port)) continue;
    const handlers = obj(obj(conf)?.Handlers) ?? {};
    const root = obj(handlers['/']);
    out.push({ host, port, proxy: str(root?.Proxy), funnel: funnel[hostPort] === true });
  }
  return out;
}

/** True when a proxy target points at this app's port on this Mac. */
export function proxiesTo(proxy: string | null, port: number): boolean {
  if (!proxy) return false;
  const p = proxy.trim().toLowerCase();
  if (/^\d+$/.test(p)) return Number(p) === port;
  try {
    const u = new URL(p.includes('://') ? p : `http://${p}`);
    return (
      ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) &&
      Number(u.port || (u.protocol === 'https:' ? 443 : 80)) === port
    );
  } catch {
    return false;
  }
}

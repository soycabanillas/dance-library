// Who may use the app (MAC-2, ADR 0005; PHN-1, ADR 0010). Pure: no I/O, unit-tested.

/** Phone access settings (Settings › Phones). */
export interface PhoneAccess {
  enabled: boolean;
  /** The Mac's Tailscale name, e.g. `mac.tail1234.ts.net` (lower case, no scheme, port or trailing dot). */
  host: string | null;
  /** Tailscale login allowed through the phone address; null = any user of the tailnet. */
  login: string | null;
}

export const PHONE_ACCESS_OFF: PhoneAccess = { enabled: false, host: null, login: null };

export interface RequestLike {
  method: string;
  headers: Record<string, string | string[] | undefined>;
}

export type AccessRefusal = 'host' | 'identity' | 'cross-site';
export type AccessDecision =
  { ok: true; via: 'local' | 'phone' } | { ok: false; reason: AccessRefusal };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function header(req: RequestLike, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Host header without port, lower case. */
export function hostName(host: string | undefined): string {
  if (!host) return '';
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1).toLowerCase();
  return host.split(':')[0]!.toLowerCase();
}

/** Port of a Host header, or null. */
function hostPort(host: string): string | null {
  const rest = host.startsWith('[') ? host.slice(host.indexOf(']') + 1) : host;
  const i = rest.lastIndexOf(':');
  return i >= 0 ? rest.slice(i + 1) : null;
}

export function isLocalHostName(name: string): boolean {
  return LOCAL_HOSTS.has(name);
}

const DNS_NAME =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Reads a phone address as typed or detected: `https://Mac.tail1.ts.net/`, `mac.tail1.ts.net.` → `mac.tail1.ts.net`.
 * Returns null for anything that isn't a plain DNS name with at least two labels, or for a local name.
 */
export function normalizePhoneHost(input: string): string | null {
  let s = input.trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '');
  s = s.replace(/\/.*$/, '');
  s = s.replace(/:443$/, '');
  s = s.replace(/\.$/, '');
  if (!DNS_NAME.test(s) || isLocalHostName(s)) return null;
  return s;
}

/** True when the request came through a proxy such as `tailscale serve` (or claims to). */
export function isProxied(req: RequestLike): boolean {
  return (
    header(req, 'x-forwarded-for') !== undefined ||
    header(req, 'x-forwarded-host') !== undefined ||
    header(req, 'forwarded') !== undefined ||
    header(req, 'tailscale-user-login') !== undefined
  );
}

function isPhoneHost(host: string | undefined, access: PhoneAccess): boolean {
  if (!access.enabled || !access.host || !host) return false;
  const port = hostPort(host);
  return hostName(host) === access.host && (port === null || port === '443');
}

/** True for a request made on this Mac without a proxy: only these may change phone access. */
export function isLocalRequest(req: RequestLike): boolean {
  return isLocalHostName(hostName(header(req, 'host'))) && !isProxied(req);
}

/**
 * True for requests that may change data and come from another site (MAC-2). Allowed origins: local ones (any
 * port), and exactly `https://<phone address>` while phone access is on (PHN-1).
 */
export function isCrossSite(req: RequestLike, access: PhoneAccess = PHONE_ACCESS_OFF): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return false;
  if (header(req, 'sec-fetch-site') === 'cross-site') return true;
  const origin = header(req, 'origin');
  if (origin === undefined) return false;
  if (origin === 'null') return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return true;
  }
  if (isLocalHostName(hostName(url.host))) return false;
  if (url.protocol === 'https:' && isPhoneHost(url.host, access)) return false;
  return true;
}

/**
 * The access rule of every request (ADR 0005, ADR 0010):
 * - Host must be local, or the phone address while phone access is on.
 * - Requests for the phone address, and any request that came through a proxy, must carry Tailscale's
 *   `Tailscale-User-Login` (Serve sets it for tailnet users and strips client copies; Funnel traffic has none),
 *   matching the saved login when there is one.
 * - Changes must not come from another site.
 */
export function checkAccess(req: RequestLike, access: PhoneAccess): AccessDecision {
  const host = header(req, 'host');
  const local = isLocalHostName(hostName(host));
  const phone = !local && isPhoneHost(host, access);
  if (!local && !phone) return { ok: false, reason: 'host' };
  if (phone || isProxied(req)) {
    if (!access.enabled || !access.host) return { ok: false, reason: 'host' };
    const login = header(req, 'tailscale-user-login')?.trim().toLowerCase();
    if (!login) return { ok: false, reason: 'identity' };
    if (access.login && login !== access.login.toLowerCase())
      return { ok: false, reason: 'identity' };
  }
  if (isCrossSite(req, access)) return { ok: false, reason: 'cross-site' };
  return { ok: true, via: phone || isProxied(req) ? 'phone' : 'local' };
}

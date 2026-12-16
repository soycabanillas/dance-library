// Phone access through `tailscale serve` (PHN-1, ADR 0010): the switch, the saved address and login, and detection
// with the Tailscale CLI.
import type { AppContext } from '../context.ts';
import { badRequest } from '../errors.ts';
import { normalizePhoneHost, type PhoneAccess } from '../domain/access.ts';
import { parseServeStatus, parseTailscaleStatus, proxiesTo } from '../domain/tailscale.ts';
import type { PhoneAccessStatus, TailscaleDetection } from '../../shared/types.ts';

export function createPhonesService(ctx: AppContext) {
  const settings = () => ctx.services.settings;

  const service = {
    /** Read on every request (three small SELECTs), so a restore or a change applies at once. */
    access(): PhoneAccess {
      return {
        enabled: settings().get('phones.enabled'),
        host: settings().get('phones.host'),
        login: settings().get('phones.login'),
      };
    },

    status(): PhoneAccessStatus {
      const a = service.access();
      return {
        enabled: a.enabled && !!a.host,
        host: a.host,
        login: a.login,
        url: a.host ? `https://${a.host}` : null,
        port: ctx.config.port,
      };
    },

    /** Runs the Tailscale CLI (read only). Never throws: a missing CLI or field is reported as such. */
    async detect(): Promise<TailscaleDetection> {
      let raw: { status: unknown; serve: unknown } | null = null;
      try {
        raw = await ctx.adapters.tailscale.status();
      } catch (e) {
        ctx.log.warn({ err: (e as Error).message }, 'tailscale: status failed');
      }
      if (!raw) {
        return {
          installed: false,
          running: false,
          host: null,
          login: null,
          serving: false,
          funnel: false,
        };
      }
      const self = parseTailscaleStatus(raw.status);
      const targets = parseServeStatus(raw.serve);
      const mine = targets.filter((t) => t.host === self.dnsName && t.port === 443);
      return {
        installed: true,
        running: self.state === 'Running',
        host: self.dnsName,
        login: self.login,
        serving: mine.some((t) => proxiesTo(t.proxy, ctx.config.port)),
        funnel: targets.some((t) => t.funnel && proxiesTo(t.proxy, ctx.config.port)),
      };
    },

    /** Turns phone access on or off; only called for local requests (the route checks). */
    update(p: {
      enabled: boolean;
      host?: string | null;
      login?: string | null;
    }): PhoneAccessStatus {
      if (p.host !== undefined) {
        const host = p.host === null || p.host.trim() === '' ? null : normalizePhoneHost(p.host);
        if (p.host !== null && p.host.trim() !== '' && !host)
          throw badRequest('That is not a valid address, e.g. mac.tail1234.ts.net');
        settings().set('phones.host', host);
      }
      if (p.login !== undefined) {
        const login = p.login?.trim() ? p.login.trim().toLowerCase() : null;
        if (login && (login.length > 200 || /\s/.test(login)))
          throw badRequest('That is not a valid Tailscale account');
        settings().set('phones.login', login);
      }
      if (p.enabled && !settings().get('phones.host'))
        throw badRequest('Find or type the phone address first');
      settings().set('phones.enabled', p.enabled);
      ctx.log.info(
        { enabled: p.enabled, host: settings().get('phones.host') },
        'phone access changed',
      );
      return service.status();
    },
  };
  return service;
}

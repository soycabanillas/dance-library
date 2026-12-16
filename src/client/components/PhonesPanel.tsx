import { useState } from 'react';
import type { TailscaleDetection } from '../../shared/types.ts';
import { api } from '../api.ts';
import { onTheMac } from '../device.ts';
import { useLoad } from '../hooks.ts';
import { useT } from '../i18n.tsx';

/** Settings › Phones: phone access through `tailscale serve` (PHN-1, ADR 0010). Changeable on the Mac only. */
export function PhonesPanel({ toast }: { toast: (m: string) => void }) {
  const t = useT();
  const status = useLoad(() => api.phones(), []);
  const [found, setFound] = useState<TailscaleDetection | null>(null);
  const [host, setHost] = useState<string | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mac = onTheMac();
  const s = status.data;
  if (!s) return null;

  const run = async (p: Promise<unknown>) => {
    setBusy(true);
    try {
      await p;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const detect = () =>
    run(
      api.detectTailscale().then((d) => {
        setFound(d);
        if (d.host) setHost(d.host);
        if (d.login) setLogin(d.login);
      }),
    );
  const save = (enabled: boolean) =>
    run(
      api
        .updatePhones(
          enabled ? { enabled, host: host ?? s.host, login: login ?? s.login } : { enabled },
        )
        .then((next) => {
          status.setData(next);
          toast(t('common.saved'));
        }),
    );

  return (
    <div className="panel" data-testid="phones-panel" data-enabled={s.enabled}>
      <p className="muted">{t('phones.help')}</p>
      {s.enabled && s.url ? (
        <p>
          {t('phones.on')}{' '}
          <strong data-testid="phone-url" style={{ overflowWrap: 'anywhere' }}>
            {s.url}
          </strong>
        </p>
      ) : (
        <p data-testid="phones-off">{t('phones.off')}</p>
      )}
      {!mac ? (
        <p className="muted">{t('phones.macOnly')}</p>
      ) : (
        <>
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={() => void detect()}
              data-testid="detect"
            >
              {t('phones.detect')}
            </button>
          </div>
          {found && (
            <div data-testid="detection" style={{ marginTop: 8 }}>
              {!found.installed ? (
                <p className="warning">{t('phones.notInstalled')}</p>
              ) : !found.running ? (
                <p className="warning">{t('phones.notRunning')}</p>
              ) : found.serving ? (
                <p className="ok" data-testid="serving">
                  {t('phones.serving', { port: s.port })}
                </p>
              ) : (
                <p className="warning" data-testid="not-serving">
                  {t('phones.notServing')} <code>tailscale serve --bg {s.port}</code>
                </p>
              )}
              {found.funnel && <p className="error">{t('phones.funnel')}</p>}
            </div>
          )}
          <label className="field">
            <span>{t('phones.address')}</span>
            <input
              value={host ?? s.host ?? ''}
              placeholder="mac.tail1234.ts.net"
              onChange={(e) => setHost(e.target.value)}
              data-testid="phone-host"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <label className="field">
            <span>{t('phones.account')}</span>
            <input
              value={login ?? s.login ?? ''}
              onChange={(e) => setLogin(e.target.value)}
              data-testid="phone-login"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <div className="row">
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void save(true)}
              data-testid="phones-on"
            >
              {t('phones.turnOn')}
            </button>
            {s.enabled && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void save(false)}
                data-testid="phones-turn-off"
              >
                {t('phones.turnOff')}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

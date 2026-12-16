import { useState } from 'react';
import { formatBytes } from '../../shared/format.ts';
import { formatVersion, versionsDiffer } from '../../shared/version.ts';
import { api } from '../api.ts';
import { DEVICE_BUILD } from '../build.ts';
import { useLoad } from '../hooks.ts';
import { useI18n } from '../i18n.tsx';
import { href } from '../router.ts';

/** Diagnostics: running version (MAC-3), tool versions, queue errors, last backup, recent log lines. */
export function DiagnosticsPage() {
  const { t, locale } = useI18n();
  const { data, reload } = useLoad(() => api.diagnostics(), []);
  const { data: mac } = useLoad(() => api.version(), []);
  const [updating, setUpdating] = useState(false);
  const [output, setOutput] = useState<string | null>(null);
  if (!data) return <p className="muted">{t('common.loading')}</p>;
  const fmt = (iso: string) => new Date(iso).toLocaleString(locale);

  return (
    <div data-testid="diagnostics-page" style={{ maxWidth: 1000 }}>
      <h1>{t('diag.title')}</h1>
      {mac && versionsDiffer(mac, DEVICE_BUILD) && (
        <div className="warning" role="status" data-testid="version-differs">
          <p style={{ margin: 0 }}>
            {t('diag.versionDiffers', {
              device: formatVersion(DEVICE_BUILD),
              mac: formatVersion(mac),
            })}
          </p>
          <button type="button" onClick={() => window.location.reload()}>
            {t('diag.reload')}
          </button>
        </div>
      )}
      <div className="panel">
        <h2 style={{ marginTop: 0 }}>{t('diag.tools')}</h2>
        <table>
          <tbody>
            <tr data-testid="version-mac">
              <th>{t('diag.onMac')}</th>
              <td>
                {mac ? formatVersion(mac) : data.appVersion}
                {mac?.builtAt && (
                  <span className="muted"> · {t('diag.builtAt', { when: fmt(mac.builtAt) })}</span>
                )}
              </td>
            </tr>
            <tr data-testid="version-device">
              <th>{t('diag.onDevice')}</th>
              <td>{formatVersion(DEVICE_BUILD)}</td>
            </tr>
            <tr>
              <th>Node.js</th>
              <td>{data.node}</td>
            </tr>
            <tr>
              <th>SQLite</th>
              <td>{data.sqlite}</td>
            </tr>
            {data.tools.map((tool) => (
              <tr key={tool.name} data-testid="tool-row">
                <th>{tool.name}</th>
                <td>
                  {tool.version ?? (
                    <span className="error">
                      {t('diag.notFound')}
                      {tool.error ? `: ${tool.error}` : ''}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row" style={{ marginTop: 10 }}>
          <button
            type="button"
            disabled={updating}
            onClick={() => {
              setUpdating(true);
              void api
                .updateTools()
                .then((r) => setOutput(r.output))
                .catch((e: unknown) => setOutput(e instanceof Error ? e.message : String(e)))
                .finally(() => {
                  setUpdating(false);
                  void reload();
                });
            }}
          >
            {t('diag.updateTools')}
          </button>
          {data.lastToolUpdate && (
            <span className="muted">
              {t('diag.lastToolUpdate', { when: fmt(data.lastToolUpdate.at) })}{' '}
              {data.lastToolUpdate.ok ? '✓' : '✗'}
            </span>
          )}
        </div>
        {output && <pre className="description">{output}</pre>}
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>{t('diag.library')}</h2>
        <table>
          <tbody>
            <tr>
              <th>{t('settings.libraryRoot')}</th>
              <td>
                <code>{data.libraryRoot}</code>
              </td>
            </tr>
            <tr>
              <th>{t('diag.videos')}</th>
              <td>{data.videoCount}</td>
            </tr>
            <tr>
              <th>{t('diag.diskFree')}</th>
              <td>{data.diskFreeBytes === null ? '—' : formatBytes(data.diskFreeBytes)}</td>
            </tr>
            <tr>
              <th>{t('diag.lastBackup')}</th>
              <td data-testid="diag-last-backup">
                {data.backup.lastSuccessAt
                  ? fmt(data.backup.lastSuccessAt)
                  : t('settings.neverBackedUp')}
                {data.backup.lastRun?.status === 'error' && (
                  <div className="error">{data.backup.lastRun.error}</div>
                )}
              </td>
            </tr>
            <tr>
              <th>{t('diag.logFile')}</th>
              <td>
                <code>{data.logFile}</code>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="panel" data-testid="diag-queue-errors">
        <h2 style={{ marginTop: 0 }}>{t('diag.queueErrors')}</h2>
        {data.queueErrors.length === 0 ? (
          <p className="muted">{t('diag.none')}</p>
        ) : (
          <ul className="list">
            {data.queueErrors.map((j) => (
              <li key={j.id}>
                <span style={{ width: 90 }}>{j.type}</span>
                <span className="grow">
                  {j.videoId ? (
                    <a href={href(`/video/${j.videoId}`)}>{j.videoTitle ?? j.videoId}</a>
                  ) : null}
                  <div className="error">{j.error}</div>
                </span>
                <span className="muted">{fmt(j.updatedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>{t('diag.log')}</h2>
        {data.recentLog.length === 0 ? (
          <p className="muted">{t('diag.none')}</p>
        ) : (
          <table data-testid="diag-log">
            <tbody>
              {data.recentLog.map((l, i) => (
                <tr key={i}>
                  <td className="muted">{fmt(l.time)}</td>
                  <td className={l.level === 'error' || l.level === 'fatal' ? 'error' : ''}>
                    {l.level}
                  </td>
                  <td>{l.msg}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

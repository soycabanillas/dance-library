import { useState } from 'react';
import type { LanguageSetting, Quality, Settings } from '../../shared/types.ts';
import { api } from '../api.ts';
import { useInterval, useLoad, useToast } from '../hooks.ts';
import { useI18n } from '../i18n.tsx';

/** Settings: language (LNG-1), quality (SHR-5), inbox folder (ADD-5), backup (BAK-1..6). */
export function SettingsPage({ onSettings }: { onSettings: (s: Settings) => void }) {
  const { t, locale } = useI18n();
  const settings = useLoad(() => api.settings(), []);
  const backup = useLoad(() => api.backup(), []);
  const volumes = useLoad(() => api.volumes(), []);
  const [toast, showToast] = useToast();
  const [inbox, setInbox] = useState<string | null>(null);
  const [custom, setCustom] = useState('');
  const [restoreFrom, setRestoreFrom] = useState('');
  const [busy, setBusy] = useState(false);
  useInterval(() => void backup.reload(), 2000, backup.data?.running ?? false);

  if (!settings.data || !backup.data) return <p className="muted">{t('common.loading')}</p>;
  const s = settings.data;
  const b = backup.data;
  const fmt = (iso: string) => new Date(iso).toLocaleString(locale);

  const save = async (p: Parameters<typeof api.updateSettings>[0]) => {
    try {
      const next = await api.updateSettings(p);
      settings.setData(next);
      onSettings(next);
      showToast(t('common.saved'));
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    }
  };
  const setTarget = async (path: string | null) => {
    try {
      backup.setData(await api.setBackupTarget(path));
      showToast(t('common.saved'));
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    }
  };
  const runBackup = async () => {
    setBusy(true);
    try {
      const r = await api.runBackup();
      backup.setData(r.status);
      showToast(t('settings.backupResult', r.result));
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      await backup.reload();
    } finally {
      setBusy(false);
    }
  };
  const restore = async () => {
    setBusy(true);
    try {
      const r = await api.restoreBackup(restoreFrom.trim());
      showToast(t('settings.restoreDone', { count: r.count }));
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="settings-page" style={{ maxWidth: 760 }}>
      <h1>{t('settings.title')}</h1>
      <div className="panel">
        <label className="field">
          <span>{t('settings.language')}</span>
          <select
            value={s.language}
            data-testid="language-select"
            onChange={(e) => void save({ language: e.target.value as LanguageSetting })}
          >
            <option value="auto">{t('settings.lang.auto')}</option>
            <option value="en">{t('settings.lang.en')}</option>
            <option value="es">{t('settings.lang.es')}</option>
          </select>
        </label>
        <label className="field">
          <span>{t('settings.quality')}</span>
          <select
            value={s.quality}
            data-testid="quality-select"
            onChange={(e) => void save({ quality: Number(e.target.value) as Quality })}
          >
            <option value={480}>480p</option>
            <option value={720}>720p</option>
            <option value={1080}>1080p</option>
          </select>
          <small>{t('settings.qualityHelp')}</small>
        </label>
        <label className="field">
          <span>{t('settings.inbox')}</span>
          <div className="row">
            <input
              style={{ flex: 1 }}
              value={inbox ?? s.inboxPath}
              onChange={(e) => setInbox(e.target.value)}
              data-testid="inbox-input"
            />
            <button
              type="button"
              disabled={inbox === null}
              onClick={() => void save({ inboxPath: inbox }).then(() => setInbox(null))}
            >
              {t('common.save')}
            </button>
            <button
              type="button"
              disabled={s.inboxPath === s.defaultInboxPath}
              onClick={() => void save({ inboxPath: null })}
            >
              {t('settings.inboxReset')}
            </button>
          </div>
          <small>{t('settings.inboxHelp')}</small>
        </label>
        <label className="field">
          <span>{t('settings.downloadSpacing')}</span>
          <input
            type="number"
            min={0}
            max={600}
            defaultValue={s.downloadSpacingSeconds}
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n) && n !== s.downloadSpacingSeconds)
                void save({ downloadSpacingSeconds: n });
            }}
          />
        </label>
        <div className="field">
          <span>{t('settings.libraryRoot')}</span>
          <code>{s.libraryRoot}</code>
        </div>
      </div>

      <h2>{t('settings.backup')}</h2>
      <div className="panel" data-testid="backup-panel">
        {b.warning && (
          <p className="warning" data-testid="backup-warning">
            {t('settings.backupWarning')}
          </p>
        )}
        <p data-testid="last-backup">
          {b.lastSuccessAt
            ? t('settings.lastBackup', { when: fmt(b.lastSuccessAt) })
            : t('settings.neverBackedUp')}
        </p>
        {b.lastRun?.status === 'error' && <p className="error">{b.lastRun.error}</p>}
        <div className="field">
          <span>{t('settings.backupDrive')}</span>
          {b.backupPath ? (
            <div className="row">
              <code data-testid="backup-path">{b.backupPath}</code>
              {b.driveConnected ? (
                <span className="ok">{t('settings.driveConnected')}</span>
              ) : (
                <span className="error">{t('settings.driveMissing')}</span>
              )}
              <button type="button" onClick={() => void setTarget(null)}>
                {t('common.remove')}
              </button>
            </div>
          ) : (
            <p className="muted">{t('common.none')}</p>
          )}
        </div>
        {volumes.data && volumes.data.length === 0 && (
          <p className="muted">{t('settings.noDrives')}</p>
        )}
        <ul className="list">
          {(volumes.data ?? []).map((v) => (
            <li key={v.path}>
              <span className="grow">
                <strong>{v.name}</strong> <span className="muted">{v.path}</span>
              </span>
              <button
                type="button"
                onClick={() => void setTarget(v.path)}
                data-testid="choose-drive"
              >
                {t('settings.chooseDrive')}
              </button>
            </li>
          ))}
        </ul>
        <div className="row" style={{ marginTop: 8 }}>
          <input
            style={{ flex: 1 }}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder={t('settings.customFolder')}
          />
          <button
            type="button"
            disabled={!custom.trim()}
            onClick={() => void setTarget(custom.trim())}
          >
            {t('common.apply')}
          </button>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="primary"
            disabled={!b.backupPath || !b.driveConnected || b.running || busy}
            onClick={() => void runBackup()}
            data-testid="backup-now"
          >
            {b.running ? t('settings.backupRunning') : t('settings.backupNow')}
          </button>
        </div>
      </div>

      <h2>{t('settings.restore')}</h2>
      <div className="panel">
        <p className="muted">{t('settings.restoreHelp')}</p>
        <div className="row">
          <input
            style={{ flex: 1 }}
            value={restoreFrom}
            onChange={(e) => setRestoreFrom(e.target.value)}
            placeholder={t('settings.restoreFrom')}
            data-testid="restore-from"
          />
          <button
            type="button"
            disabled={!restoreFrom.trim() || busy}
            onClick={() => void restore()}
            data-testid="restore-run"
          >
            {t('settings.restore')}
          </button>
        </div>
      </div>
      {toast && (
        <div className="toast" data-testid="toast">
          {toast}
        </div>
      )}
    </div>
  );
}

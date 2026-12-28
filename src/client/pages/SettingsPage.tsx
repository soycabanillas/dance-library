import { useState } from 'react';
import type {
  BackupRefusal,
  CollectionSettings,
  LanguageSetting,
  NotCopiedFile,
  Quality,
  Settings,
  SignInBrowser,
} from '../../shared/types.ts';
import { BROWSER_LABEL } from '../components/CollectionBits.tsx';
import { PhonesPanel } from '../components/PhonesPanel.tsx';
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
  /** Counts the restores: the page is drawn anew after one, so every field shows its restored value. */
  const [restores, setRestores] = useState(0);
  /** The videos the last restore couldn't read, shown until the page is left (BAK-4.12). */
  const [leftOut, setLeftOut] = useState<string[]>([]);
  /** The files that the drive couldn't read in the last restore, shown as long (BAK-4.15). */
  const [notCopied, setNotCopied] = useState<NotCopiedFile[]>([]);
  /** The older files among them of videos that have a newer one (BAK-4.21). */
  const [olderNotCopied, setOlderNotCopied] = useState<NotCopiedFile[]>([]);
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
  const restore = async (from: string) => {
    setBusy(true);
    try {
      const r = await api.restoreBackup(from);
      showToast(t('settings.restoreDone', { count: r.count }));
      setLeftOut(r.leftOut ?? []);
      setNotCopied(r.notCopied ?? []);
      setOlderNotCopied(r.olderNotCopied ?? []);
      // The restored library brings its own settings (BAK-4.1) and may back up to the chosen drive now (BAK-4.7).
      const next = await api.settings();
      settings.setData(next);
      onSettings(next);
      setInbox(null);
      setRestores((n) => n + 1);
      await backup.reload();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div key={restores} data-testid="settings-page" style={{ maxWidth: 760 }}>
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

      <h2>{t('settings.phones')}</h2>
      <PhonesPanel toast={showToast} />

      <h2>{t('settings.offline')}</h2>
      <div className="panel">
        <label className="field">
          <span>{t('settings.offlineTopN')}</span>
          <input
            type="number"
            min={0}
            max={100}
            defaultValue={s.offlinePracticeTopN}
            data-testid="offline-top-n"
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (Number.isInteger(n) && n >= 0 && n <= 100 && n !== s.offlinePracticeTopN)
                void save({ offlinePracticeTopN: n });
            }}
          />
        </label>
      </div>

      <h2>{t('settings.collections')}</h2>
      <CollectionSettingsPanel c={s.collections} save={(collections) => save({ collections })} />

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
        {b.refused && (
          <BackupRefused
            refused={b.refused}
            busy={busy}
            when={b.refused.createdAt ? fmt(b.refused.createdAt) : null}
            restoredFrom={b.refused.restoredFrom ? fmt(b.refused.restoredFrom) : null}
            onRestore={() => void restore(b.backupPath!)}
          />
        )}
        {leftOut.length > 0 && <LeftOut ids={leftOut} />}
        {notCopied.length > 0 && <NotCopied files={notCopied} />}
        {olderNotCopied.length > 0 && <OlderNotCopied files={olderNotCopied} />}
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
            disabled={!b.backupPath || !b.driveConnected || !!b.refused || b.running || busy}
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
            onClick={() => void restore(restoreFrom.trim())}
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

/** Why nothing is backed up to the chosen drive, and what to do about it (BAK-4.5, BAK-4.6, BAK-6.9). */
function BackupRefused({
  refused,
  when,
  restoredFrom,
  busy,
  onRestore,
}: {
  refused: BackupRefusal;
  when: string | null;
  restoredFrom: string | null;
  busy: boolean;
  onRestore: () => void;
}) {
  const { t } = useI18n();
  const count = refused.videoCount;
  const what = when
    ? t('settings.backupWhat', { count, when })
    : t('settings.backupWhatUndated', { count });
  return (
    <div className="warning backup-notice" data-testid="backup-refused">
      {refused.reason === 'restore-first' && (
        <>
          <strong>{t('settings.existingBackup', { what })}</strong>
          <p>
            {t('settings.emptyKept')} {t('settings.emptyRestore')}
          </p>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={onRestore}
            data-testid="restore-this"
          >
            {t('settings.restoreThis')}
          </button>
        </>
      )}
      {refused.reason === 'cannot-restore' && (
        <>
          <strong>{t('settings.brokenBackup', { count })}</strong>
          <p>
            {t('settings.emptyKept')} {t('settings.chooseOther')}
          </p>
        </>
      )}
      {refused.reason === 'other-library' && (
        <>
          <strong>{t('settings.otherBackup', { what })}</strong>
          <p>
            {t('settings.otherKept')} {t('settings.chooseOther')}
          </p>
          <p>{t('settings.takenOver')}</p>
        </>
      )}
      {refused.reason === 'newer-backup' && (
        <>
          <strong>{t('settings.newerBackup', { what })}</strong>
          <p>
            {restoredFrom
              ? t('settings.newerKept', { when: restoredFrom })
              : t('settings.newerKeptUndated')}
          </p>
          <p>
            {t('settings.chooseOther')} {t('settings.newerRestore')}
          </p>
        </>
      )}
    </div>
  );
}

/** What a restore couldn't bring back, and how to add it again (BAK-4.12). */
function LeftOut({ ids }: { ids: string[] }) {
  const { t } = useI18n();
  return (
    <div className="warning backup-notice" data-testid="restore-left-out">
      <strong>{t('settings.leftOut', { count: ids.length })}</strong>
      <p>{t('settings.leftOutFolders')}</p>
      <ul>
        {ids.map((id) => (
          <li key={id}>
            <code>videos/{id}</code>
          </li>
        ))}
      </ul>
      <p>{t('settings.leftOutHelp')}</p>
    </div>
  );
}

/** The files that the drive couldn't read in a restore, and what to do about them (BAK-4.15). */
function NotCopied({ files }: { files: NotCopiedFile[] }) {
  const { t } = useI18n();
  return (
    <div className="warning backup-notice" data-testid="restore-not-copied">
      <strong>{t('settings.notCopied', { count: files.length })}</strong>
      <p>{t('settings.notCopiedFiles')}</p>
      <BackupFiles files={files} />
      <p>{t('settings.notCopiedHelp')}</p>
    </div>
  );
}

/** The older files that the drive couldn't read of videos with a newer one: the next backup replaces them (BAK-4.21). */
function OlderNotCopied({ files }: { files: NotCopiedFile[] }) {
  const { t } = useI18n();
  return (
    <div className="warning backup-notice" data-testid="restore-older-not-copied">
      <strong>{t('settings.olderNotCopied')}</strong>
      <BackupFiles files={files} />
      <p>{t('settings.olderNotCopiedHelp')}</p>
    </div>
  );
}

/** Files of a backup, each with its video's title. */
function BackupFiles({ files }: { files: NotCopiedFile[] }) {
  return (
    <ul>
      {files.map((f) => (
        <li key={`${f.id}/${f.file}`}>
          {f.title}:{' '}
          <code>
            videos/{f.id}/{f.file}
          </code>
        </li>
      ))}
    </ul>
  );
}

/** Settings › Collections (COL-1, COL-8, COL-10): browser sign-in, Instagram pacing, teacher links. */
function CollectionSettingsPanel({
  c,
  save,
}: {
  c: CollectionSettings;
  save: (p: Partial<CollectionSettings>) => Promise<void>;
}) {
  const { t } = useI18n();
  const links = useLoad(() => api.accountLinks(), []);
  const num = (key: keyof CollectionSettings, value: string) => {
    const n = Number(value);
    if (value.trim() !== '' && Number.isFinite(n) && n !== c[key]) void save({ [key]: n });
  };
  return (
    <div className="panel" data-testid="collection-settings">
      <label className="field">
        <span>{t('settings.signInBrowser')}</span>
        <select
          value={c.signInBrowser}
          onChange={(e) => void save({ signInBrowser: e.target.value as SignInBrowser })}
          data-testid="signin-browser"
        >
          {(Object.keys(BROWSER_LABEL) as SignInBrowser[]).map((b) => (
            <option key={b} value={b}>
              {BROWSER_LABEL[b]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>{t('settings.signInProfile')}</span>
        <input
          defaultValue={c.signInProfile}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== c.signInProfile) void save({ signInProfile: v });
          }}
          data-testid="signin-profile"
        />
        <small>{t('settings.signInProfileHelp')}</small>
      </label>
      <label className="field">
        <span>{t('settings.signInMemory')}</span>
        <input
          type="number"
          min={5}
          max={1440}
          defaultValue={c.signInMemoryMinutes}
          onBlur={(e) => num('signInMemoryMinutes', e.target.value)}
        />
      </label>
      <label className="row">
        <input
          type="checkbox"
          checked={c.instagramLinksUseSignIn}
          onChange={(e) => void save({ instagramLinksUseSignIn: e.target.checked })}
        />
        {t('settings.igLinksSignIn')}
      </label>
      <div className="field">
        <span>{t('settings.igSleep')}</span>
        <div className="row">
          <input
            type="number"
            min={3}
            max={300}
            defaultValue={c.instagramSleepMin}
            aria-label={`${t('settings.igSleep')} (min)`}
            onBlur={(e) => num('instagramSleepMin', e.target.value)}
            style={{ width: 90 }}
          />
          <span>–</span>
          <input
            type="number"
            min={3}
            max={600}
            defaultValue={c.instagramSleepMax}
            aria-label={`${t('settings.igSleep')} (max)`}
            onBlur={(e) => num('instagramSleepMax', e.target.value)}
            style={{ width: 90 }}
          />
        </div>
      </div>
      <label className="field">
        <span>{t('settings.igSpacing')}</span>
        <input
          type="number"
          min={10}
          max={3600}
          defaultValue={c.instagramSpacingSeconds}
          onBlur={(e) => num('instagramSpacingSeconds', e.target.value)}
        />
      </label>
      <h3>{t('settings.accountLinks')}</h3>
      {links.data && links.data.length === 0 && (
        <p className="muted">{t('settings.noAccountLinks')}</p>
      )}
      <ul className="list" data-testid="account-links">
        {links.data?.map((l) => (
          <li key={l.accountKey}>
            <span className="grow">
              {l.accountName} → {l.valuePath}
            </span>
            <button
              type="button"
              onClick={() => void api.unlinkAccount(l.accountKey).then(() => links.reload())}
            >
              {t('common.remove')}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

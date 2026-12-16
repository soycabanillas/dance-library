import { useEffect, useState } from 'react';
import { formatBytes } from '../../shared/format.ts';
import { sortOfflineCopies, type OfflineCopy } from '../../shared/offline.ts';
import { api } from '../api.ts';
import { onTheMac } from '../device.ts';
import { useToast } from '../hooks.ts';
import { useT } from '../i18n.tsx';
import { useOffline } from '../offline/context.tsx';
import { storageInfo, type StorageInfo } from '../offline/store.ts';
import { href } from '../router.ts';

/** Opened from the home screen (nothing left to install). */
function installed(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

/** This device's offline copies: the device switch, storage, sync, removal and installing (OFF-1, OFF-2, OFF-5). */
export function OfflinePage() {
  const t = useT();
  const o = useOffline();
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [topN, setTopN] = useState<number | null>(null);
  const [toast, showToast] = useToast();
  useEffect(() => {
    void storageInfo().then(setInfo);
  }, [o.copies, o.deviceOn]);
  useEffect(() => {
    if (!o.offline)
      void api
        .offline()
        .then((l) => setTopN(l.practiceTopN))
        .catch(() => undefined);
  }, [o.offline]);

  const copies = sortOfflineCopies(o.copies);
  const bytes = copies.reduce((n, c) => n + c.bytes, 0);
  const n = topN ?? 10;

  const remove = async (c: OfflineCopy) => {
    try {
      // The mark is on the Mac; a copy kept for the practice list stays (OFF-5).
      await api.setKeepOffline(c.id, false);
      if (c.reason === 'marked') await o.remove(c);
      o.syncNow();
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div data-testid="offline-page">
      <h1>{t('offline.title')}</h1>
      <p className="muted">{t('offline.help')}</p>
      {!o.supported ? (
        <p className="warning" data-testid="offline-unsupported">
          {t('offline.unsupported')}
        </p>
      ) : (
        <>
          <div className="panel">
            <label className="row">
              <input
                type="checkbox"
                checked={o.deviceOn}
                onChange={(e) => void o.setDeviceOn(e.target.checked)}
                data-testid="offline-device"
              />
              <strong>{t('offline.device')}</strong>
            </label>
            {onTheMac() && <p className="muted">{t('offline.deviceHelp')}</p>}
            <p data-testid="offline-count">
              {t('offline.count', { count: copies.length, size: formatBytes(bytes) })}
            </p>
            {info?.usage != null && info.quota != null && (
              <p className="muted" data-testid="offline-estimate">
                {t('offline.estimate', {
                  usage: formatBytes(info.usage),
                  quota: formatBytes(info.quota),
                })}
              </p>
            )}
            {o.deviceOn && info?.persisted != null && (
              <p data-testid="offline-persist" data-persisted={info.persisted}>
                {info.persisted ? t('offline.persisted') : t('offline.notPersisted')}
              </p>
            )}
            {o.deviceOn && <SyncLine />}
          </div>
          {copies.length === 0 ? (
            <p className="muted" data-testid="offline-empty">
              {t('offline.empty')}
            </p>
          ) : (
            <ul className="list panel" data-testid="offline-copies">
              {copies.map((c) => (
                <li key={c.id} data-testid="offline-copy" data-id={c.id} data-reason={c.reason}>
                  {c.card.thumbUrl ? (
                    <img src={c.card.thumbUrl} alt="" className="offline-thumb" />
                  ) : null}
                  <span className="grow">
                    <a href={href(`/video/${c.id}`)}>{c.card.title}</a>
                    <div className="muted" style={{ fontSize: '0.85rem' }}>
                      {formatBytes(c.bytes)} · {t(`offline.reason.${c.reason}`, { n })}
                    </div>
                    {c.reason !== 'marked' && (
                      <div className="muted" style={{ fontSize: '0.85rem' }}>
                        {t('offline.practiceHint')}{' '}
                        <a href={href('/settings')}>{t('nav.settings')}</a>
                      </div>
                    )}
                  </span>
                  {c.reason !== 'practice' && (
                    <button
                      type="button"
                      disabled={o.offline}
                      title={o.offline ? t('offline.needsConnection') : undefined}
                      onClick={() => void remove(c)}
                      data-testid="offline-remove"
                    >
                      {t('common.remove')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {(copies.length > 0 || o.deviceOn) && (
            <button
              type="button"
              className="danger"
              onClick={() => void o.removeAll()}
              data-testid="offline-remove-all"
            >
              {t('offline.removeAll')}
            </button>
          )}
        </>
      )}
      {!installed() && (
        <div className="panel" data-testid="install-help">
          <h2 style={{ marginTop: 0 }}>{t('offline.install')}</h2>
          <p>{t('offline.installIphone')}</p>
          <p>{t('offline.installAndroid')}</p>
          {o.canInstall && (
            <button
              type="button"
              className="primary"
              onClick={() => void o.install()}
              data-testid="install"
            >
              {t('offline.installButton')}
            </button>
          )}
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/** What the sync is doing, or how the last one ended (OFF-4). */
export function SyncLine() {
  const t = useT();
  const o = useOffline();
  const s = o.sync;
  return (
    <div className="row" data-testid="offline-sync" data-running={s.running}>
      <span className="grow">
        {s.running && s.current ? (
          <>
            {t('offline.downloading', {
              title: s.current.title,
              received: formatBytes(s.current.received),
              size: formatBytes(s.current.size),
            })}
            <progress
              max={Math.max(1, s.current.size)}
              value={s.current.received}
              style={{ width: '100%' }}
            />
          </>
        ) : s.running ? (
          t('offline.syncing', { done: s.done, total: s.total })
        ) : s.error ? (
          <span className="warning" data-testid="offline-sync-error">
            {t(s.error === 'quota' ? 'offline.quota' : 'offline.failed')}
          </span>
        ) : s.lastSync ? (
          <span className="muted">
            {t('offline.lastSync', { time: new Date(s.lastSync).toLocaleTimeString() })}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        disabled={s.running || o.offline}
        onClick={() => o.syncNow()}
        data-testid="offline-sync-now"
      >
        {t('offline.syncNow')}
      </button>
    </div>
  );
}

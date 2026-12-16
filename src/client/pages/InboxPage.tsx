import { formatBytes } from '../../shared/format.ts';
import { api } from '../api.ts';
import { useInterval, useLoad, useToast } from '../hooks.ts';
import { useT } from '../i18n.tsx';
import { href } from '../router.ts';

/** Inbox folder status and "Confirm & remove originals" (ADD-5, ADD-6, ADD-7). */
export function InboxPage() {
  const t = useT();
  const { data, reload } = useLoad(() => api.originals(), []);
  const [toast, showToast] = useToast();
  useInterval(() => void reload(), 2500);
  if (!data) return <p className="muted">{t('common.loading')}</p>;
  const remove = async (ids: number[] | 'all') => {
    const r = await api.removeOriginals(ids);
    showToast(t('inbox.removed', { count: r.removed }));
    await reload();
  };
  return (
    <div data-testid="inbox-page">
      <h1>{t('inbox.title')}</h1>
      <p>
        {t('inbox.help', { path: '' })}
        <code data-testid="inbox-path">{data.inboxPath}</code>
      </p>
      <p className="muted">{t('add.phoneHelp')}</p>
      <div className="panel">
        <div className="row">
          <h2 style={{ margin: 0 }}>{t('inbox.originals')}</h2>
          <span className="spacer" />
          <button
            type="button"
            className="primary"
            disabled={!data.originals.some((o) => o.removable)}
            onClick={() => void remove('all')}
            data-testid="confirm-all"
          >
            {t('inbox.confirmAll')}
          </button>
        </div>
        <p className="muted">{t('inbox.confirmHelp')}</p>
        {data.originals.length === 0 ? (
          <p className="muted">{t('inbox.empty')}</p>
        ) : (
          <ul className="list" data-testid="originals">
            {data.originals.map((o) => (
              <li
                key={o.id}
                data-testid="original"
                data-duplicate={!!o.duplicateOf || (!o.videoId && !!o.duplicateTitle)}
              >
                <span className="grow">
                  <strong>{o.fileName}</strong> <span className="muted">{formatBytes(o.size)}</span>
                  <div style={{ fontSize: '0.85rem' }}>
                    {o.videoId ? (
                      <a href={href(`/video/${o.videoId}`)}>{o.videoTitle ?? o.videoId}</a>
                    ) : o.duplicateOf ? (
                      <span className="warning" data-testid="duplicate-warning">
                        {o.duplicateTitle ? (
                          <a href={href(`/video/${o.duplicateOf}`)}>
                            {t('inbox.duplicate', { title: o.duplicateTitle })}
                          </a>
                        ) : (
                          t('inbox.duplicateGone')
                        )}
                      </span>
                    ) : (
                      <span className="warning" data-testid="duplicate-warning">
                        {t('inbox.duplicateGone')}
                      </span>
                    )}
                    {o.videoStatus && o.videoStatus !== 'ready' && (
                      <span className="muted"> · {t(`status.${o.videoStatus}`)}</span>
                    )}
                  </div>
                </span>
                {o.removable ? (
                  <button
                    type="button"
                    onClick={() => void remove([o.id])}
                    data-testid="confirm-one"
                  >
                    {t('inbox.confirmOne')}
                  </button>
                ) : (
                  <span className="muted">{t('inbox.waiting')}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

import { formatBytes } from '../../shared/format.ts';
import { api } from '../api.ts';
import { useLoad, useToast } from '../hooks.ts';
import { useT } from '../i18n.tsx';

/** App trash with days left, restore and "Empty now" (CLP-4). */
export function TrashPage() {
  const t = useT();
  const { data, reload } = useLoad(() => api.trash(), []);
  const [toast, showToast] = useToast();
  if (!data) return <p className="muted">{t('common.loading')}</p>;
  const reasonKey = (r: string) =>
    r === 'clipped'
      ? 'trash.reason.clipped'
      : r === 'link-only'
        ? 'trash.reason.link-only'
        : 'trash.reason.deleted';
  const onlyInBackup = data.filter((item) => item.untilEmptied).length;
  const emptyQuestion = [
    t('trash.emptyConfirm'),
    ...(onlyInBackup > 0 ? [t('trash.emptyConfirmBackup', { count: onlyInBackup })] : []),
  ].join('\n\n');
  return (
    <div data-testid="trash-page">
      <div className="row">
        <h1>{t('trash.title')}</h1>
        <span className="spacer" />
        <button
          type="button"
          className="danger"
          disabled={!data.length}
          data-testid="empty-trash"
          onClick={() => window.confirm(emptyQuestion) && void api.emptyTrash().then(reload)}
        >
          {t('trash.emptyNow')}
        </button>
      </div>
      <p className="muted">{t('trash.help')}</p>
      {data.length === 0 ? (
        <p className="muted">{t('trash.empty')}</p>
      ) : (
        <ul className="list panel practice-list" data-testid="trash-list">
          {data.map((item) => (
            <li key={item.id} data-testid="trash-item">
              {item.thumbUrl ? <img src={item.thumbUrl} alt="" /> : <span style={{ width: 96 }} />}
              <span className="grow">
                <strong>{item.title}</strong>
                <div className="muted" style={{ fontSize: '0.85rem' }}>
                  {t(reasonKey(item.reason))} · {formatBytes(item.size)}
                </div>
                {item.fileMissing && (
                  <div
                    className="muted"
                    style={{ fontSize: '0.85rem' }}
                    data-testid="trash-file-missing"
                  >
                    {t('trash.fileMissing')}{' '}
                    {item.untilEmptied &&
                      t(item.withDeletedVideo ? 'trash.untilVideoGone' : 'trash.untilEmptied')}
                  </div>
                )}
                {item.videoHasFile && (
                  <div
                    className="muted"
                    style={{ fontSize: '0.85rem' }}
                    data-testid="trash-video-has-file"
                  >
                    {t(item.videoGetsFile ? 'trash.videoGetsFile' : 'trash.videoHasFile')}
                  </div>
                )}
              </span>
              {!item.untilEmptied && (
                <span data-testid="days-left">{t('trash.daysLeft', { days: item.daysLeft })}</span>
              )}
              {!item.fileMissing && !item.videoHasFile && (
                <button
                  type="button"
                  // Also refused when the video got a file since the page loaded: the list then says so too.
                  onClick={() =>
                    void api
                      .restore(item.id)
                      .catch((e: Error) => showToast(e.message))
                      .then(reload)
                  }
                  data-testid="restore"
                >
                  {t('trash.restore')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

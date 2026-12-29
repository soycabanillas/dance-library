import { useState } from 'react';
import type { TrashFile } from '../../shared/types.ts';
import { formatBytes } from '../../shared/format.ts';
import { api, ApiError } from '../api.ts';
import { useLoad, useToast } from '../hooks.ts';
import { useI18n } from '../i18n.tsx';

/** App trash with days left, restore, "Empty now", and the files that no item has (CLP-4). */
export function TrashPage() {
  const { t, locale } = useI18n();
  const { data: loaded, reload } = useLoad(
    () =>
      Promise.all([
        api.trash(),
        // The items show and can be restored also when these can't be listed.
        api.trashFiles().catch(() => ({ files: [], libraryEmpty: false, failed: true })),
      ]),
    [],
  );
  const [toast, showToast] = useToast();
  const [adding, setAdding] = useState(false);
  if (!loaded) return <p className="muted">{t('common.loading')}</p>;
  const [data, left] = loaded;
  const { files, libraryEmpty } = left;
  const listFailed = 'failed' in left;
  const restoreFirst = files.length > 0 && libraryEmpty;
  const date = (f: TrashFile) =>
    new Date(f.date).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  const whyNot = (e: Error): string => {
    const code = e instanceof ApiError ? e.code : null;
    if (code === 'not_a_video') return t('trash.files.notVideo');
    if (code === 'not_read') return t('trash.files.notRead', { reason: e.message });
    if (code === 'not_moved') return t('trash.files.notMoved', { reason: e.message });
    if (code === 'not_found') return t('trash.files.gone');
    return e.message;
  };
  const add = (f: TrashFile) => {
    const question = [t('trash.files.libraryEmpty'), t('trash.files.addConfirm')].join('\n\n');
    if (restoreFirst && !window.confirm(question)) return;
    const title = t('trash.files.newTitle', { date: date(f) });
    setAdding(true);
    void api
      .addTrashFile(f.id, title)
      .then(() => showToast(t('trash.files.added', { title })))
      .catch((e: Error) => showToast(whyNot(e)))
      .then(reload)
      .finally(() => setAdding(false));
  };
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
    ...(files.length > 0 ? [t('trash.emptyConfirmFiles', { count: files.length })] : []),
    ...(restoreFirst ? [t('trash.files.libraryEmpty')] : []),
  ].join('\n\n');
  return (
    <div data-testid="trash-page">
      <div className="row">
        <h1>{t('trash.title')}</h1>
        <span className="spacer" />
        <button
          type="button"
          className="danger"
          disabled={adding || (!data.length && !files.length)}
          data-testid="empty-trash"
          onClick={() =>
            window.confirm(emptyQuestion) &&
            void api.emptyTrash(files.map((f) => f.id)).then(reload)
          }
        >
          {t('trash.emptyNow')}
        </button>
      </div>
      <p className="muted">{t('trash.help')}</p>
      {data.length === 0 ? (
        !files.length && !listFailed && <p className="muted">{t('trash.empty')}</p>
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
      {listFailed && (
        <p className="muted" data-testid="trash-files-failed">
          {t('trash.files.notListed')}
        </p>
      )}
      {files.length > 0 && (
        <section data-testid="trash-files">
          <h2>{t('trash.files.title')}</h2>
          <p className="muted">{t('trash.files.help')}</p>
          {restoreFirst && (
            <p data-testid="trash-library-empty">
              <strong>{t('trash.files.libraryEmpty')}</strong>
            </p>
          )}
          <ul className="list panel practice-list">
            {files.map((f) => (
              <li key={f.id} data-testid="trash-file">
                <span className="grow">
                  <strong>{t('trash.files.name', { date: date(f) })}</strong>
                  <div className="muted" style={{ fontSize: '0.85rem' }}>
                    {formatBytes(f.size)}
                  </div>
                </span>
                <button
                  type="button"
                  disabled={adding}
                  onClick={() => add(f)}
                  data-testid="add-trash-file"
                >
                  {t('trash.files.add')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

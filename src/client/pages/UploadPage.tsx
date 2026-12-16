import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../../shared/format.ts';
import { useT } from '../i18n.tsx';
import { href } from '../router.ts';
import type { ItemState, UploadItem } from '../upload/queue.ts';
import { uploadQueue } from '../upload/session.ts';

const FINAL: ItemState[] = ['added', 'duplicate', 'failed', 'cancelled'];
const CANCELLABLE: ItemState[] = ['checking', 'waiting', 'uploading', 'reconnecting'];

/** Upload videos from the phone (or any browser) to the Mac, resumably (PHN-2). */
export function UploadPage() {
  const t = useT();
  const q = uploadQueue();
  const [items, setItems] = useState<UploadItem[]>(() => q.items());
  useEffect(() => q.subscribe(setItems), [q]);
  const input = useRef<HTMLInputElement>(null);

  const pick = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    q.add([...files].map((f) => ({ name: f.name, size: f.size, type: f.type, blob: f })));
    if (input.current) input.current.value = '';
  };
  const busy = items.some((i) => !FINAL.includes(i.state));
  const done = items.filter((i) => FINAL.includes(i.state)).length;
  const size = items.reduce((n, i) => n + i.size, 0);
  const sent = items.reduce(
    (n, i) => n + (i.state === 'duplicate' ? i.size : Math.min(i.sent, i.size)),
    0,
  );

  return (
    <div data-testid="upload-page">
      <h1>{t('upload.title')}</h1>
      <p className="muted">{t('upload.help')}</p>
      <div className="panel">
        <label className="button primary upload-choose">
          {t('upload.choose')}
          <input
            ref={input}
            type="file"
            accept="video/*"
            multiple
            className="visually-hidden"
            onChange={(e) => pick(e.target.files)}
            data-testid="upload-input"
          />
        </label>
        {busy && (
          <p className="warning" data-testid="upload-keep-open">
            {t('upload.keepOpen')}
          </p>
        )}
        {items.length > 0 && (
          <p data-testid="upload-overall">
            {t('upload.overall', {
              done,
              total: items.length,
              sent: formatBytes(sent),
              size: formatBytes(size),
            })}
          </p>
        )}
      </div>
      {items.length === 0 ? (
        <p className="muted">{t('upload.empty')}</p>
      ) : (
        <ul className="list upload-list" data-testid="uploads">
          {items.map((it) => (
            <UploadRow
              key={it.key}
              item={it}
              onCancel={() => void q.cancel(it.key)}
              onRetry={() => q.retry(it.key)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function UploadRow({
  item: it,
  onCancel,
  onRetry,
}: {
  item: UploadItem;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const t = useT();
  const shown = it.state === 'duplicate' ? it.size : Math.min(it.sent, it.size);
  const percent = it.size > 0 ? Math.floor((shown / it.size) * 100) : 100;
  return (
    <li data-testid="upload-item" data-state={it.state} data-name={it.name}>
      <div className="grow">
        <div className="row">
          <strong className="upload-name">{it.name}</strong>
          <span className="muted">{formatBytes(it.size)}</span>
        </div>
        <progress max={Math.max(it.size, 1)} value={shown} aria-label={it.name} />
        <div className="upload-status">
          <span data-testid="upload-state">{t(`upload.state.${it.state}`)}</span>
          {!FINAL.includes(it.state) && it.state !== 'checking' && (
            <span className="muted" data-testid="upload-progress">
              {' · '}
              {t('upload.progress', {
                percent,
                sent: formatBytes(shown),
                size: formatBytes(it.size),
              })}
            </span>
          )}
          {it.state === 'added' && it.videoId && (
            <>
              {' · '}
              <a href={href(`/video/${it.videoId}`)} data-testid="upload-video">
                {it.videoTitle ?? it.name}
              </a>
            </>
          )}
          {it.state === 'duplicate' && (
            <>
              {it.duplicateOf?.videoId && (
                <>
                  {' · '}
                  <a href={href(`/video/${it.duplicateOf.videoId}`)} data-testid="upload-video">
                    {it.duplicateOf.title ?? it.name}
                  </a>
                </>
              )}
              <div className="muted">{t('upload.duplicateHelp')}</div>
            </>
          )}
          {it.state === 'failed' && it.error && (
            <div className="warning" data-testid="upload-error">
              {it.error}
            </div>
          )}
        </div>
      </div>
      {CANCELLABLE.includes(it.state) && (
        <button type="button" onClick={onCancel} data-testid="upload-cancel">
          {t('common.cancel')}
        </button>
      )}
      {it.state === 'failed' && (
        <button type="button" onClick={onRetry} data-testid="upload-retry">
          {t('common.retry')}
        </button>
      )}
    </li>
  );
}

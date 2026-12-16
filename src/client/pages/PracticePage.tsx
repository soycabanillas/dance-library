import { useState } from 'react';
import { formatDuration } from '../../shared/format.ts';
import type { VideoCard } from '../../shared/types.ts';
import { api } from '../api.ts';
import { OfflineLibrary } from '../components/OfflineLibrary.tsx';
import { useLoad } from '../hooks.ts';
import { useT } from '../i18n.tsx';
import { useOffline } from '../offline/context.tsx';
import { href, navigate } from '../router.ts';

/** The ordered practice list (PRC-1) and "play in order" (PRC-2). */
export function PracticePage() {
  const t = useT();
  const { data: list, setData } = useLoad(() => api.practice(), []);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const { offline } = useOffline();

  // Offline: the videos this device keeps, practice list first (OFF-3).
  if (offline)
    return (
      <div data-testid="practice-page">
        <h1>{t('practice.title')}</h1>
        <OfflineLibrary />
      </div>
    );
  if (!list) return <p className="muted">{t('common.loading')}</p>;
  const ids = list.map((v) => v.id);
  const reorder = (order: string[]) => void api.practiceReorder(order).then(setData);
  const move = (id: string, delta: number) => {
    const i = ids.indexOf(id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j]!, next[i]!];
    reorder(next);
  };
  const drop = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const rest = ids.filter((x) => x !== dragId);
    rest.splice(rest.indexOf(targetId), 0, dragId);
    reorder(rest);
  };

  return (
    <div data-testid="practice-page">
      <div className="row">
        <h1>{t('practice.title')}</h1>
        <span className="spacer" />
        <button
          type="button"
          className="primary"
          disabled={!list.length}
          onClick={() => navigate(`/video/${ids[0]}?practice=1`)}
          data-testid="practice-play"
        >
          ▶ {t('practice.play')}
        </button>
      </div>
      {list.length === 0 ? (
        <p className="muted">{t('practice.empty')}</p>
      ) : (
        <>
          <p className="muted">{t('practice.dragHelp')}</p>
          <ul className="list practice-list panel" data-testid="practice-list">
            {list.map((v: VideoCard, i) => (
              <li
                key={v.id}
                draggable
                data-testid="practice-item"
                data-id={v.id}
                className={overId === v.id ? 'drag-over' : ''}
                onDragStart={() => setDragId(v.id)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverId(v.id);
                }}
                onDragLeave={() => setOverId(null)}
                onDrop={() => {
                  drop(v.id);
                  setOverId(null);
                  setDragId(null);
                }}
              >
                <strong style={{ width: 24 }}>{i + 1}</strong>
                {v.thumbUrl ? <img src={v.thumbUrl} alt="" /> : <span style={{ width: 96 }} />}
                <a className="grow" href={href(`/video/${v.id}?practice=1`)}>
                  {v.title}
                  {v.kind === 'linked' && (
                    <span className="badge link" style={{ marginLeft: 6 }}>
                      {t('badge.link')}
                    </span>
                  )}
                </a>
                <span className="muted">{formatDuration(v.durationMs)}</span>
                <button
                  type="button"
                  onClick={() => move(v.id, -1)}
                  disabled={i === 0}
                  aria-label={t('common.up')}
                >
                  ↑
                </button>
                <button
                  type="button"
                  onClick={() => move(v.id, 1)}
                  disabled={i === list.length - 1}
                  aria-label={t('common.down')}
                  data-testid="practice-down"
                >
                  ↓
                </button>
                <button
                  type="button"
                  onClick={() => void api.practiceTop(v.id).then(setData)}
                  disabled={i === 0}
                  data-testid="practice-top"
                >
                  {t('practice.moveTop')}
                </button>
                <button
                  type="button"
                  className="danger"
                  onClick={() => void api.practiceRemove(v.id).then(setData)}
                  aria-label={t('common.remove')}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

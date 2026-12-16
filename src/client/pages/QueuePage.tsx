import { useState } from 'react';
import type { Job } from '../../shared/types.ts';
import { api } from '../api.ts';
import { useInterval, useLoad } from '../hooks.ts';
import { useT } from '../i18n.tsx';
import { href } from '../router.ts';
import { InstagramStopBanner } from '../components/CollectionBits.tsx';

/** Background queue with progress, pause/resume and retry (ADD-4, SHR-4). */
export function QueuePage() {
  const t = useT();
  const [showDone, setShowDone] = useState(false);
  const { data, reload } = useLoad(() => api.jobs(showDone), [showDone]);
  const ig = useLoad(() => api.instagram(), []);
  useInterval(() => {
    void reload();
    void ig.reload();
  }, 1500);
  if (!data) return <p className="muted">{t('common.loading')}</p>;
  const act = (p: Promise<unknown>) => void p.then(reload);

  const section = (queue: 'network' | 'process') => {
    const jobs = data.jobs.filter((j) => j.queue === queue);
    const paused = data.paused[queue];
    return (
      <div className="panel" data-testid={`queue-${queue}`}>
        <div className="row">
          <h2 style={{ margin: 0 }}>
            {queue === 'network' ? t('queue.network') : t('queue.process')}
          </h2>
          {paused && <span className="badge">{t('queue.paused')}</span>}
          <span className="spacer" />
          <button
            type="button"
            onClick={() => act(api.pauseQueue(queue, !paused))}
            data-testid={`queue-${queue}-toggle`}
          >
            {paused ? t('queue.resume') : t('queue.pause')}
          </button>
        </div>
        {jobs.length === 0 ? (
          <p className="muted">{t('queue.empty')}</p>
        ) : (
          <ul className="list">
            {jobs.map((j) => (
              <JobRow key={j.id} job={j} act={act} />
            ))}
          </ul>
        )}
      </div>
    );
  };

  return (
    <div data-testid="queue-page">
      <div className="row">
        <h1>{t('queue.title')}</h1>
        <span className="spacer" />
        <label className="row">
          <input
            type="checkbox"
            checked={showDone}
            onChange={(e) => setShowDone(e.target.checked)}
          />
          {t('queue.showDone')}
        </label>
        <button type="button" onClick={() => act(api.clearDone())}>
          {t('queue.clearDone')}
        </button>
      </div>
      <InstagramStopBanner
        stop={ig.data?.stop ?? null}
        browser={ig.data?.browser ?? 'chrome'}
        onResumed={() => {
          void ig.reload();
          void reload();
        }}
      />
      {section('network')}
      {section('process')}
    </div>
  );
}

function JobRow({ job, act }: { job: Job; act: (p: Promise<unknown>) => void }) {
  const t = useT();
  const type = (
    [
      'resolve',
      'download',
      'transcode',
      'link-thumb',
      'preview',
      'clip',
      'collection-refresh',
      'collections-discover',
    ] as const
  ).find((x) => x === job.type);
  return (
    <li data-testid="job" data-status={job.status} data-type={job.type}>
      <span style={{ width: 110 }}>{type ? t(`job.type.${type}`) : job.type}</span>
      <span className="grow">
        {job.videoId ? (
          <a href={href(`/video/${job.videoId}`)}>{job.videoTitle ?? job.videoId}</a>
        ) : (
          <span className="muted">{job.result ?? ''}</span>
        )}
        {job.error && (
          <div className="error" style={{ fontSize: '0.85rem' }}>
            {job.error}
          </div>
        )}
      </span>
      {job.status === 'running' && (
        <div className="progress" title={`${Math.round(job.progress * 100)}%`}>
          <div style={{ width: `${Math.round(job.progress * 100)}%` }} />
        </div>
      )}
      <span className="muted">{t(`job.status.${job.status}`)}</span>
      {job.status === 'error' && (
        <button type="button" onClick={() => act(api.retryJob(job.id))} data-testid="retry">
          {t('common.retry')}
        </button>
      )}
      {(job.status === 'queued' || job.status === 'running') && (
        <button type="button" onClick={() => act(api.pauseJob(job.id))}>
          {t('queue.pauseJob')}
        </button>
      )}
      {job.status === 'paused' && (
        <button type="button" onClick={() => act(api.resumeJob(job.id))}>
          {t('queue.resumeJob')}
        </button>
      )}
    </li>
  );
}

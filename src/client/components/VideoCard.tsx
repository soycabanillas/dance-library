import { useState } from 'react';
import { formatDuration } from '../../shared/format.ts';
import type { VideoCard as Card } from '../../shared/types.ts';
import { useT } from '../i18n.tsx';
import { href } from '../router.ts';

/** Grid card (BRW-1) with hover preview (THM-2) and badges (practice, link, status). */
export function VideoCard({
  video,
  selecting,
  selected,
  onToggle,
}: {
  video: Card;
  selecting: boolean;
  selected: boolean;
  onToggle: (id: string) => void;
}) {
  const t = useT();
  const [hover, setHover] = useState(false);
  const body = (
    <>
      <div className="thumb">
        {video.thumbUrl ? (
          <img src={video.thumbUrl} alt="" loading="lazy" />
        ) : (
          <div className="placeholder">{t(`status.${video.status}`)}</div>
        )}
        {hover && video.previewUrl && (
          <video
            data-testid="hover-preview"
            src={video.previewUrl}
            muted
            loop
            autoPlay
            playsInline
          />
        )}
        <div className="badges">
          {video.practicePosition !== null && (
            <span className="badge practice">
              {t('badge.practice', { n: video.practicePosition })}
            </span>
          )}
          {video.kind === 'linked' && <span className="badge link">{t('badge.link')}</span>}
          {video.status !== 'ready' && video.status !== 'linked' && (
            <span className={`badge ${video.status === 'error' ? 'error' : ''}`}>
              {t(`status.${video.status}`)}
            </span>
          )}
        </div>
        {video.durationMs !== null && (
          <span className="duration">{formatDuration(video.durationMs)}</span>
        )}
      </div>
      <div className="meta">
        <span className="title" title={video.title}>
          {video.title}
        </span>
      </div>
    </>
  );
  return (
    <div
      className={`card${selected ? ' selected' : ''}`}
      data-testid="video-card"
      data-id={video.id}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {selecting && (
        <input
          className="select-box"
          type="checkbox"
          checked={selected}
          aria-label={video.title}
          onChange={() => onToggle(video.id)}
        />
      )}
      {selecting ? (
        <div
          role="button"
          tabIndex={0}
          onClick={() => onToggle(video.id)}
          onKeyDown={(e) => e.key === 'Enter' && onToggle(video.id)}
        >
          {body}
        </div>
      ) : (
        <a href={href(`/video/${video.id}`)} style={{ color: 'inherit', textDecoration: 'none' }}>
          {body}
        </a>
      )}
    </div>
  );
}

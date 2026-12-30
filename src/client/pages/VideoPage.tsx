import { useEffect, useRef, useState } from 'react';
import { formatBytes, formatDuration, parseDuration } from '../../shared/format.ts';
import { videoAspectRatio } from '../../shared/player.ts';
import { sourceUrlAt } from '../../shared/source-url.ts';
import {
  FILE_NOT_RESTORED,
  type CategoryGroup,
  type Marker,
  type VideoDetail,
} from '../../shared/types.ts';
import { api, ApiError } from '../api.ts';
import { CategoryPicker } from '../components/CategoryPicker.tsx';
import { Player, type PlayerHandle } from '../components/Player.tsx';
import { TagInput } from '../components/TagInput.tsx';
import { useInterval, useLoad, useToast, withPicturesOf } from '../hooks.ts';
import { useT } from '../i18n.tsx';
import { useOffline } from '../offline/context.tsx';
import { href, navigate } from '../router.ts';

/** Player + practice tools + details for one video. `practice` adds Previous/Next through the practice list (PRC-2). */
export function VideoPage({ id, practice }: { id: string; practice: boolean }) {
  const t = useT();
  const { data: video, error, reload, setData } = useLoad(() => api.video(id), [id]);
  const { data: groups } = useLoad<CategoryGroup[]>(() => api.categories(), [id]);
  const [toast, showToast] = useToast();
  const { offline } = useOffline();
  const player = useRef<PlayerHandle>(null);
  const [nav, setNav] = useState<{
    prev: string | null;
    next: string | null;
    index: number;
    total: number;
  } | null>(null);

  useEffect(() => {
    if (!practice) return;
    api
      .practiceNeighbours(id)
      .then(setNav)
      .catch(() => setNav(null));
  }, [id, practice]);

  const busy = !!video && !['ready', 'linked', 'error'].includes(video.status);
  useInterval(() => void reload(), 2000, busy);
  // It may be playing: only its new pictures are shown (SHR-4.5), and an answer that doesn't come changes nothing.
  useInterval(
    () =>
      void api
        .video(id)
        .then((v) => setData((cur) => (cur?.id === v.id ? withPicturesOf(cur, v) : cur)))
        .catch(() => {}),
    2000,
    !offline && !!video?.picturesComing,
  );

  if (error)
    return (
      <p className="error" data-testid="video-error">
        {offline ? t('offline.notAvailable') : t('video.notFound')}
      </p>
    );
  if (!video) return <p className="muted">{t('common.loading')}</p>;

  const update = (v: VideoDetail) => setData(v);
  const canPlay = video.videoUrl && video.status === 'ready';
  const goPractice = (to: string | null) => to && navigate(`/video/${to}?practice=1`);

  return (
    <div
      className="video-page"
      data-testid="video-page"
      data-kind={video.kind}
      data-status={video.status}
    >
      <section>
        {practice && nav && (
          <div className="row panel" data-testid="practice-nav">
            <button
              type="button"
              disabled={!nav.prev}
              onClick={() => goPractice(nav.prev)}
              data-testid="practice-prev"
            >
              ← {t('player.prev')}
            </button>
            <span className="muted">
              {t('practice.position', { n: nav.index + 1, total: nav.total })}
            </span>
            <button
              type="button"
              disabled={!nav.next}
              onClick={() => goPractice(nav.next)}
              data-testid="practice-next"
            >
              {t('player.next')} →
            </button>
          </div>
        )}
        <h1 data-testid="video-title">{video.title}</h1>
        {offline && (
          <p className="warning" data-testid="offline-readonly">
            {t('offline.needsConnection')}
          </p>
        )}
        {canPlay ? (
          <Player
            key={video.id}
            src={video.videoUrl!}
            fps={video.fps}
            markers={video.markers}
            handleRef={player}
            width={video.width}
            height={video.height}
          />
        ) : video.kind === 'linked' ? (
          <LinkedPanel video={video} />
        ) : (
          <div className="panel">
            {video.thumbUrl && <img src={video.thumbUrl} alt="" style={{ maxWidth: '100%' }} />}
            {video.error === FILE_NOT_RESTORED ? (
              <p className="error" data-testid="not-restored">
                {t('video.fileNotRestored')}
              </p>
            ) : (
              <p className={video.status === 'error' ? 'error' : 'muted'}>
                {t('video.notReady', { status: t(`status.${video.status}`) })} {video.error}
              </p>
            )}
            {/* Not for a clip: its link is the whole original. */}
            {video.error === FILE_NOT_RESTORED &&
              video.sourceUrl &&
              !video.parentId &&
              !offline && (
                <button
                  type="button"
                  className="primary"
                  data-testid="download"
                  onClick={() =>
                    void api
                      .download(video.id)
                      .then(() => reload())
                      .catch((e: Error) => showToast(e.message))
                  }
                >
                  {t('video.download')}
                </button>
              )}
          </div>
        )}
        <Markers
          video={video}
          player={canPlay ? player : null}
          onChange={() => void reload()}
          readOnly={offline}
        />
        {canPlay && (
          <Loops video={video} player={player} onChange={() => void reload()} readOnly={offline} />
        )}
        {canPlay && !offline && (
          <ThumbnailTools video={video} player={player} onChange={update} toast={showToast} />
        )}
      </section>
      <aside>
        <Details
          video={video}
          readOnly={offline}
          onSaved={(v) => {
            update(v);
            showToast(t('common.saved'));
          }}
        />
        {offline ? (
          <div className="panel" data-testid="offline-categories">
            <h2 style={{ marginTop: 0 }}>{t('video.categories')}</h2>
            <p>{video.categories.map((c) => c.path).join(' · ') || t('common.none')}</p>
            <h2>{t('video.tags')}</h2>
            <p>{video.tags.join(', ') || t('common.none')}</p>
          </div>
        ) : (
          <div className="panel">
            <h2 style={{ marginTop: 0 }}>{t('video.categories')}</h2>
            {groups && (
              <CategoryPicker
                groups={groups}
                selected={video.categories.map((c) => c.valueId)}
                onChange={(ids) => void api.setCategories(video.id, ids).then(update)}
              />
            )}
            <h2>{t('video.tags')}</h2>
            <TagInput
              tags={video.tags}
              onChange={(tags) => void api.setTags(video.id, tags).then(update)}
            />
          </div>
        )}
        <KeepOffline video={video} onChange={update} />
        {!offline && <Actions video={video} onChange={() => void reload()} toast={showToast} />}
        <Source video={video} />
      </aside>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function LinkedPanel({ video }: { video: VideoDetail }) {
  const t = useT();
  return (
    <div className="panel" data-testid="linked-panel">
      {video.thumbUrl && (
        <img src={video.thumbUrl} alt="" style={{ maxWidth: '100%', borderRadius: 8 }} />
      )}
      <p className="muted">{t('video.linkedHelp')}</p>
      {video.sourceUrl && (
        <a
          className="button"
          href={video.sourceUrl}
          target="_blank"
          rel="noreferrer"
          data-testid="open-in-browser"
        >
          {t('video.openInBrowser')}
        </a>
      )}
    </div>
  );
}

function Details({
  video,
  readOnly,
  onSaved,
}: {
  video: VideoDetail;
  readOnly: boolean;
  onSaved: (v: VideoDetail) => void;
}) {
  const t = useT();
  const [form, setForm] = useState({
    title: video.title,
    notes: video.notes,
    songTitle: video.songTitle,
    songArtist: video.songArtist,
    recordedAt: video.recordedAt ?? '',
  });
  useEffect(() => {
    setForm({
      title: video.title,
      notes: video.notes,
      songTitle: video.songTitle,
      songArtist: video.songArtist,
      recordedAt: video.recordedAt ?? '',
    });
  }, [video.id, video.title, video.notes, video.songTitle, video.songArtist, video.recordedAt]);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <form
      className="panel"
      data-testid="details-form"
      onSubmit={(e) => {
        e.preventDefault();
        void api
          .updateVideo(video.id, { ...form, recordedAt: form.recordedAt || null })
          .then(onSaved);
      }}
    >
      <h2 style={{ marginTop: 0 }}>{t('video.details')}</h2>
      {/* Offline the details are those of the last sync, and can't be changed (OFF-3). */}
      <fieldset className="plain" disabled={readOnly}>
        <label className="field">
          <span>{t('video.title')}</span>
          <input value={form.title} onChange={set('title')} name="title" required />
        </label>
        <label className="field">
          <span>{t('video.notes')}</span>
          <textarea value={form.notes} onChange={set('notes')} name="notes" />
        </label>
        <div className="row">
          <label className="field" style={{ flex: 1 }}>
            <span>{t('video.songTitle')}</span>
            <input value={form.songTitle} onChange={set('songTitle')} name="songTitle" />
          </label>
          <label className="field" style={{ flex: 1 }}>
            <span>{t('video.songArtist')}</span>
            <input value={form.songArtist} onChange={set('songArtist')} name="songArtist" />
          </label>
        </div>
        <label className="field">
          <span>{t('video.recordedAt')}</span>
          <input
            type="date"
            value={form.recordedAt}
            onChange={set('recordedAt')}
            name="recordedAt"
          />
        </label>
        <p className="muted" style={{ fontSize: '0.85rem' }}>
          {t('video.length')}: {formatDuration(video.durationMs)}
          {video.fileSize ? ` · ${t('video.size')}: ${formatBytes(video.fileSize)}` : ''}
          {video.width ? ` · ${video.width}×${video.height}` : ''}
          {video.fps ? ` · ${Math.round(video.fps)} fps` : ''}
        </p>
        <button type="submit" className="primary" data-testid="save-details">
          {t('common.save')}
        </button>
      </fieldset>
    </form>
  );
}

function Markers({
  video,
  player,
  onChange,
  readOnly,
}: {
  video: VideoDetail;
  player: React.RefObject<PlayerHandle | null> | null;
  onChange: () => void;
  /** Offline: markers can be jumped to, not added or changed (OFF-3). */
  readOnly: boolean;
}) {
  const t = useT();
  const [label, setLabel] = useState('');
  const [time, setTime] = useState('');
  const linked = !player;
  const add = async () => {
    const ms = player?.current ? player.current.currentTime() * 1000 : parseDuration(time);
    if (ms === null) return;
    await api.addMarker(video.id, ms, label);
    setLabel('');
    setTime('');
    onChange();
  };
  const open = (m: Marker) => {
    if (player?.current) player.current.seek(m.timeMs / 1000);
    else if (video.sourceUrl)
      window.open(
        sourceUrlAt({ url: video.sourceUrl, key: video.sourceKey }, m.timeMs / 1000),
        '_blank',
        'noreferrer',
      );
  };
  return (
    <div className="panel" data-testid="markers">
      <h2 style={{ marginTop: 0 }}>{t('player.markers')}</h2>
      {!readOnly && (
        <div className="row">
          {linked && (
            <input
              value={time}
              onChange={(e) => setTime(e.target.value)}
              placeholder="1:23"
              aria-label={t('player.time')}
              style={{ width: 80 }}
            />
          )}
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('player.markerLabel')}
            aria-label={t('player.markerLabel')}
            data-testid="marker-label"
            onKeyDown={(e) => e.key === 'Enter' && void add()}
          />
          <button type="button" onClick={() => void add()} data-testid="add-marker">
            {t('player.addMarker')}
          </button>
        </div>
      )}
      {video.markers.length === 0 ? (
        <p className="muted">{t('player.noMarkers')}</p>
      ) : (
        <ul className="list">
          {video.markers.map((m) => (
            <MarkerRow
              key={m.id}
              marker={m}
              onOpen={() => open(m)}
              onChange={onChange}
              readOnly={readOnly}
              linkedHref={
                linked && video.sourceUrl
                  ? sourceUrlAt({ url: video.sourceUrl, key: video.sourceKey }, m.timeMs / 1000)
                  : null
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function MarkerRow({
  marker,
  onOpen,
  onChange,
  linkedHref,
  readOnly,
}: {
  marker: Marker;
  onOpen: () => void;
  onChange: () => void;
  linkedHref: string | null;
  readOnly: boolean;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(marker.label);
  const [time, setTime] = useState(formatDuration(marker.timeMs, true));
  return (
    <li data-testid="marker-row">
      {linkedHref ? (
        <a
          className="time-chip"
          href={linkedHref}
          target="_blank"
          rel="noreferrer"
          data-testid="marker-link"
        >
          {formatDuration(marker.timeMs, true)}
        </a>
      ) : (
        <button type="button" className="link time-chip" onClick={onOpen} data-testid="marker-jump">
          {formatDuration(marker.timeMs, true)}
        </button>
      )}
      {editing ? (
        <>
          <input
            value={time}
            onChange={(e) => setTime(e.target.value)}
            style={{ width: 80 }}
            aria-label={t('player.time')}
          />
          <input
            className="grow"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            aria-label={t('player.markerLabel')}
          />
          <button
            type="button"
            onClick={() => {
              const ms = parseDuration(time);
              void api
                .updateMarker(marker.id, { label, ...(ms !== null ? { timeMs: ms } : {}) })
                .then(() => {
                  setEditing(false);
                  onChange();
                });
            }}
          >
            {t('common.save')}
          </button>
        </>
      ) : (
        <>
          <span className="grow">{marker.label}</span>
          {!readOnly && (
            <button type="button" className="link" onClick={() => setEditing(true)}>
              {t('common.edit')}
            </button>
          )}
        </>
      )}
      {!readOnly && (
        <button
          type="button"
          className="link"
          onClick={() => void api.deleteMarker(marker.id).then(onChange)}
          aria-label={t('common.delete')}
        >
          ×
        </button>
      )}
    </li>
  );
}

function Loops({
  video,
  player,
  onChange,
  readOnly,
}: {
  video: VideoDetail;
  player: React.RefObject<PlayerHandle | null>;
  onChange: () => void;
  /** Offline: saved loops can be used and A–B set, but nothing saved (OFF-3). */
  readOnly: boolean;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const save = async () => {
    const ab = player.current?.ab();
    if (!ab || ab.a === null || ab.b === null) return;
    await api.addLoop(video.id, name, ab.a * 1000, ab.b * 1000);
    setName('');
    onChange();
  };
  return (
    <div className="panel" data-testid="loops">
      <h2 style={{ marginTop: 0 }}>{t('player.loops')}</h2>
      <div className="row">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('player.loopName')}
          aria-label={t('player.loopName')}
          data-testid="loop-name"
        />
        <button
          type="button"
          onClick={() => void save()}
          disabled={readOnly}
          title={readOnly ? t('offline.needsConnection') : undefined}
          data-testid="save-loop"
        >
          {t('player.saveLoop')}
        </button>
      </div>
      {video.loops.length === 0 ? (
        <p className="muted">{t('player.noLoops')}</p>
      ) : (
        <ul className="list">
          {video.loops.map((l) => (
            <li key={l.id} data-testid="loop-row">
              <button
                type="button"
                className="link time-chip"
                onClick={() => player.current?.setAB({ a: l.startMs / 1000, b: l.endMs / 1000 })}
              >
                {formatDuration(l.startMs, true)}–{formatDuration(l.endMs, true)}
              </button>
              <span className="grow">{l.name}</span>
              {!readOnly && (
                <>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      const n = window.prompt(t('player.loopName'), l.name);
                      if (n) void api.updateLoop(l.id, { name: n }).then(onChange);
                    }}
                  >
                    {t('common.rename')}
                  </button>
                  <button
                    type="button"
                    className="link"
                    onClick={() => void api.deleteLoop(l.id).then(onChange)}
                    aria-label={t('common.delete')}
                  >
                    ×
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ThumbnailTools({
  video,
  player,
  onChange,
  toast,
}: {
  video: VideoDetail;
  player: React.RefObject<PlayerHandle | null>;
  onChange: (v: VideoDetail) => void;
  toast: (m: string) => void;
}) {
  const t = useT();
  const [frames, setFrames] = useState<{ timeMs: number; url: string }[] | null>(null);
  const [length, setLength] = useState(String(Math.round(video.previewDurationMs / 1000)));
  return (
    <div className="panel" data-testid="thumbnail-tools">
      <h2 style={{ marginTop: 0 }}>{t('video.thumbnail')}</h2>
      <div className="row">
        <button
          type="button"
          data-testid="use-frame"
          onClick={() =>
            void api
              .thumbnailAt(video.id, (player.current?.currentTime() ?? 0) * 1000)
              .then((v) => {
                onChange(v);
                toast(t('player.thumbUpdated'));
              })
          }
        >
          {t('player.useFrame')}
        </button>
        <button
          type="button"
          data-testid="choose-frames"
          onClick={() => void api.frames(video.id).then((r) => setFrames(r.frames))}
        >
          {t('player.chooseThumb')}
        </button>
      </div>
      {frames && (
        <div className="frames" data-testid="frames" style={{ marginTop: 8 }}>
          {frames.map((f) => (
            <button
              key={f.timeMs}
              type="button"
              onClick={() =>
                void api.thumbnailAt(video.id, f.timeMs).then((v) => {
                  onChange(v);
                  setFrames(null);
                  toast(t('player.thumbUpdated'));
                })
              }
            >
              <img src={f.url} alt={formatDuration(f.timeMs)} />
            </button>
          ))}
        </div>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        <label className="row" style={{ gap: 4 }}>
          <span className="muted">{t('player.previewLength')}</span>
          <input
            type="number"
            min={2}
            max={8}
            step={1}
            value={length}
            onChange={(e) => setLength(e.target.value)}
            style={{ width: 70 }}
            data-testid="preview-length"
          />
        </label>
        <button
          type="button"
          data-testid="set-preview"
          onClick={() =>
            void api
              .setPreview(
                video.id,
                (player.current?.currentTime() ?? 0) * 1000,
                Number(length) * 1000,
              )
              .then(() => toast(t('player.previewQueued')))
              .catch((e: Error) => toast(e.message))
          }
        >
          {t('player.previewStart')}
        </button>
      </div>
      {video.previewUrl && (
        <video
          src={video.previewUrl}
          muted
          loop
          autoPlay
          playsInline
          style={{
            width: 200,
            marginTop: 8,
            borderRadius: 6,
            aspectRatio: videoAspectRatio(video.width, video.height),
          }}
        />
      )}
    </div>
  );
}

/** Keep offline on phones (OFF-2). The mark is saved on the Mac; this device syncs right away. */
function KeepOffline({
  video,
  onChange,
}: {
  video: VideoDetail;
  onChange: (v: VideoDetail) => void;
}) {
  const t = useT();
  const { offline, stored, syncNow } = useOffline();
  const linked = video.kind !== 'local';
  // Shown at once; put back if the Mac refuses.
  const [on, setOn] = useState(video.keepOffline);
  useEffect(() => setOn(video.keepOffline), [video.keepOffline]);
  const change = (keep: boolean) => {
    setOn(keep);
    api
      .setKeepOffline(video.id, keep)
      .then((v) => {
        onChange(v);
        syncNow();
      })
      .catch(() => setOn(!keep));
  };
  return (
    <div className="panel" data-testid="keep-offline-panel">
      <label className="row">
        <input
          type="checkbox"
          checked={on && !linked}
          disabled={linked || offline || !!video.deletedAt}
          onChange={(e) => change(e.target.checked)}
          data-testid="keep-offline"
        />
        <strong>{t('offline.keep')}</strong>
        {stored.has(video.id) && (
          <span className="badge offline" data-testid="offline-stored">
            {t('offline.onThisDevice')}
          </span>
        )}
      </label>
      <p className="muted" style={{ margin: '4px 0 0' }}>
        {linked
          ? t('offline.linkedOnly')
          : offline
            ? t('offline.needsConnection')
            : t('offline.keepHelp')}
      </p>
    </div>
  );
}

function Actions({
  video,
  onChange,
  toast,
}: {
  video: VideoDetail;
  onChange: () => void;
  toast: (m: string) => void;
}) {
  const t = useT();
  const run = (p: Promise<unknown>) => void p.then(onChange).catch((e: Error) => toast(e.message));
  const keepLinkOnly = () =>
    run(
      api.keepLinkOnly(video.id).catch((e: Error) => {
        const inUse = e instanceof ApiError && e.code === 'file_in_use';
        throw inUse ? new Error(t('video.fileInUse')) : e;
      }),
    );
  const canDownload =
    video.kind === 'linked' &&
    !!video.sourceUrl &&
    video.status !== 'pending' &&
    video.status !== 'downloading';
  return (
    <div className="panel row" data-testid="actions">
      {video.practicePosition !== null ? (
        <>
          <span className="muted">{t('video.inPractice', { n: video.practicePosition })}</span>
          <button
            type="button"
            onClick={() => run(api.practiceRemove(video.id))}
            data-testid="practice-remove"
          >
            {t('video.removeFromPractice')}
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => run(api.practiceAdd([video.id]))}
          data-testid="practice-add"
          disabled={!!video.deletedAt}
        >
          {t('video.addToPractice')}
        </button>
      )}
      {video.kind === 'local' && video.status === 'ready' && (
        <a className="button" href={href(`/video/${video.id}/clips`)} data-testid="cut-clips">
          {t('video.cutClips')}
        </a>
      )}
      {canDownload && (
        <button type="button" onClick={() => run(api.download(video.id))} data-testid="download">
          {t('video.download')}
        </button>
      )}
      {video.kind === 'local' && video.videoUrl && video.sourceUrl && (
        <button
          type="button"
          data-testid="keep-link-only"
          disabled={video.status === 'processing' && video.fileInUse}
          onClick={() => window.confirm(t('video.keepLinkOnlyConfirm')) && keepLinkOnly()}
        >
          {t('video.keepLinkOnly')}
        </button>
      )}
      {!video.deletedAt && (
        <button
          type="button"
          className="danger"
          data-testid="delete-video"
          onClick={() => {
            if (window.confirm(t('video.deleteConfirm')))
              void api.deleteVideo(video.id).then(() => navigate('/'));
          }}
        >
          {t('video.delete')}
        </button>
      )}
      {video.hasTrashedFile && !video.videoUrl && <p className="muted">{t('video.restoreFile')}</p>}
      {video.trashedFileMissing && (
        <p className="muted" data-testid="trashed-file-missing">
          {t('video.trashedFileMissing')}{' '}
          {t(video.deletedAt ? 'trash.untilVideoGone' : 'trash.untilEmptied')}
          {/* A clip's link is the whole original. */}
          {canDownload && !video.parentId && ` ${t('video.trashedFileDownload')}`}
        </p>
      )}
    </div>
  );
}

function Source({ video }: { video: VideoDetail }) {
  const t = useT();
  if (!video.sourceUrl && !video.sourceTitle) return null;
  return (
    <div className="panel" data-testid="source">
      <h2 style={{ marginTop: 0 }}>{t('video.source')}</h2>
      {video.sourceTitle && (
        <p>
          <span className="muted">{t('video.sourceTitle')}:</span> {video.sourceTitle}
        </p>
      )}
      {video.sourceChannel && (
        <p>
          <span className="muted">{t('video.channel')}:</span> {video.sourceChannel}
        </p>
      )}
      {video.sourceUploadDate && (
        <p>
          <span className="muted">{t('video.uploaded')}:</span> {video.sourceUploadDate}
        </p>
      )}
      {video.sourceUrl && (
        <p>
          <a href={video.sourceUrl} target="_blank" rel="noreferrer" data-testid="open-original">
            {video.kind === 'linked' ? t('video.openInBrowser') : t('video.openOriginal')} ↗
          </a>
        </p>
      )}
      {video.sourceDescription && <div className="description">{video.sourceDescription}</div>}
    </div>
  );
}

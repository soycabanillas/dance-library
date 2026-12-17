import { useEffect, useRef, useState } from 'react';
import { formatDuration, parseDuration } from '../../shared/format.ts';
import { frameStep } from '../../shared/player.ts';
import { api } from '../api.ts';
import { Player, type PlayerHandle } from '../components/Player.tsx';
import { useLoad } from '../hooks.ts';
import { useT } from '../i18n.tsx';
import { navigate } from '../router.ts';

interface Part {
  start: number;
  end: number;
  title: string;
}

/** Clip editor (CLP-1): several parts, frame-exact adjust, preview each, then cut. */
export function ClipEditorPage({ id }: { id: string }) {
  const t = useT();
  const { data: video } = useLoad(() => api.video(id), [id]);
  const player = useRef<PlayerHandle>(null);
  const [parts, setParts] = useState<Part[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const stopAt = useRef<number | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      const p = player.current;
      if (p && stopAt.current !== null && p.currentTime() >= stopAt.current) {
        p.pause();
        stopAt.current = null;
      }
    }, 30);
    return () => clearInterval(timer);
  }, []);

  if (!video) return <p className="muted">{t('common.loading')}</p>;
  if (!video.videoUrl || video.kind !== 'local')
    return <p className="error">{t('clips.notLocal')}</p>;
  const duration = (video.durationMs ?? 0) / 1000;
  const now = () => player.current?.currentTime() ?? 0;
  const update = (i: number, p: Partial<Part>) =>
    setParts((ps) => ps.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const nudge = (i: number, key: 'start' | 'end', dir: 1 | -1) => {
    const v = frameStep(parts[i]![key], video.fps, dir, duration);
    update(i, { [key]: v });
    player.current?.seek(v);
  };
  const invalid = parts.findIndex(
    (p) => !(p.end > p.start) || p.start < 0 || p.end > duration + 0.01 || p.end - p.start < 0.5,
  );

  const cut = async () => {
    setError(null);
    if (invalid >= 0) {
      setError(t('clips.invalid', { n: invalid + 1 }));
      return;
    }
    try {
      await api.cutClips(
        id,
        parts.map((p, i) => ({
          startMs: Math.round(p.start * 1000),
          endMs: Math.round(p.end * 1000),
          title: p.title || `${video.title} – part ${i + 1}`,
        })),
      );
      setDone(true);
      setTimeout(() => navigate('/'), 1500);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div data-testid="clip-editor">
      <h1>
        {t('clips.title')}: {video.title}
      </h1>
      <Player
        src={video.videoUrl}
        fps={video.fps}
        markers={video.markers}
        parts={parts}
        handleRef={player}
        width={video.width}
        height={video.height}
      />
      <p className="muted">{t('clips.help')}</p>
      <div className="row" style={{ margin: '10px 0' }}>
        <button
          type="button"
          data-testid="add-part"
          onClick={() => {
            const s = now();
            setParts((ps) => [...ps, { start: s, end: Math.min(duration, s + 5), title: '' }]);
          }}
        >
          {t('clips.addPart')}
        </button>
        <span className="spacer" />
        <button
          type="button"
          className="primary"
          disabled={!parts.length || done}
          onClick={() => void cut()}
          data-testid="cut"
        >
          {t('clips.cut', { count: parts.length })}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {done && <p className="ok">{t('clips.queued')}</p>}
      {parts.map((p, i) => (
        <div className="panel" key={i} data-testid="clip-part">
          <div className="row">
            <strong>{t('clips.part', { n: i + 1 })}</strong>
            <input
              className="grow"
              value={p.title}
              placeholder={`${video.title} – part ${i + 1}`}
              onChange={(e) => update(i, { title: e.target.value })}
              aria-label={t('video.title')}
              style={{ flex: 1 }}
            />
          </div>
          {(['start', 'end'] as const).map((key) => (
            <div className="row" key={key} style={{ marginTop: 6 }}>
              <span className="muted" style={{ width: 50 }}>
                {key === 'start' ? t('clips.start') : t('clips.end')}
              </span>
              <TimeInput
                value={p[key]}
                onChange={(v) => update(i, { [key]: v })}
                testId={`part-${i}-${key}`}
              />
              <button type="button" onClick={() => nudge(i, key, -1)} aria-label="-1 frame">
                −1f
              </button>
              <button type="button" onClick={() => nudge(i, key, 1)} aria-label="+1 frame">
                +1f
              </button>
              <button
                type="button"
                onClick={() => update(i, { [key]: now() })}
                data-testid={`part-${i}-set-${key}`}
              >
                {key === 'start' ? t('clips.setStart') : t('clips.setEnd')}
              </button>
            </div>
          ))}
          <div className="row" style={{ marginTop: 6 }}>
            <button
              type="button"
              onClick={() => {
                player.current?.seek(p.start);
                stopAt.current = p.end;
                player.current?.play();
              }}
            >
              {t('clips.preview')}
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => setParts((ps) => ps.filter((_, j) => j !== i))}
            >
              {t('clips.removePart')}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function TimeInput({
  value,
  onChange,
  testId,
}: {
  value: number;
  onChange: (v: number) => void;
  testId: string;
}) {
  const [text, setText] = useState(formatDuration(value * 1000, true));
  useEffect(() => setText(formatDuration(value * 1000, true)), [value]);
  return (
    <input
      value={text}
      style={{ width: 90 }}
      data-testid={testId}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const ms = parseDuration(text);
        if (ms !== null) onChange(ms / 1000);
        else setText(formatDuration(value * 1000, true));
      }}
    />
  );
}

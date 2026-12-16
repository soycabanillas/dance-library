import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { formatDuration } from '../../shared/format.ts';
import {
  frameStep,
  keyAction,
  loopJump,
  setPoint,
  SPEEDS,
  stepSpeed,
  clampSpeed,
  type AB,
} from '../../shared/player.ts';
import type { Marker } from '../../shared/types.ts';
import { useT } from '../i18n.tsx';
import { Timeline } from './Timeline.tsx';

export interface PlayerHandle {
  currentTime(): number;
  duration(): number;
  seek(t: number): void;
  play(): void;
  pause(): void;
  ab(): AB;
  setAB(ab: AB, loop?: boolean): void;
}

/**
 * Video player with the practice tools: mirror (PLY-1), speed with pitch kept (PLY-2), A/B loop (PLY-3),
 * markers on the timeline (PLY-4), frame step and full screen (PLY-5), keyboard shortcuts (PLY-6).
 */
export function Player({
  src,
  fps,
  markers,
  parts,
  handleRef,
  onEnded,
}: {
  src: string;
  fps: number | null;
  markers: Marker[];
  parts?: { start: number; end: number }[];
  handleRef?: Ref<PlayerHandle>;
  onEnded?: () => void;
}) {
  const t = useT();
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [mirror, setMirror] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [ab, setAb] = useState<AB>({ a: null, b: null });
  const [loopOn, setLoopOn] = useState(false);
  const abRef = useRef(ab);
  abRef.current = ab;
  const loopRef = useRef(loopOn);
  loopRef.current = loopOn;

  const v = () => videoRef.current;

  const seek = useCallback((to: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, Math.min(to, el.duration || to));
    setTime(el.currentTime);
  }, []);

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => undefined);
    else el.pause();
  }, []);

  const changeSpeed = useCallback((s: number) => {
    const c = clampSpeed(s);
    setSpeed(c);
    const el = videoRef.current;
    if (el) {
      el.playbackRate = c;
      el.preservesPitch = true;
    }
  }, []);

  const step = useCallback(
    (dir: 1 | -1) => {
      const el = videoRef.current;
      if (!el) return;
      el.pause();
      seek(frameStep(el.currentTime, fps, dir, el.duration || 0));
    },
    [fps, seek],
  );

  const fullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void boxRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);

  const setA = useCallback(() => setAb((cur) => setPoint(cur, 'a', v()?.currentTime ?? 0)), []);
  const setB = useCallback(() => {
    setAb((cur) => setPoint(cur, 'b', v()?.currentTime ?? 0));
    setLoopOn(true);
  }, []);

  useImperativeHandle(
    handleRef,
    () => ({
      currentTime: () => videoRef.current?.currentTime ?? 0,
      duration: () => videoRef.current?.duration ?? 0,
      seek,
      play: () => void videoRef.current?.play().catch(() => undefined),
      pause: () => videoRef.current?.pause(),
      ab: () => abRef.current,
      setAB: (next, loop = true) => {
        setAb(next);
        setLoopOn(loop);
        if (next.a !== null) seek(next.a);
      },
    }),
    [seek],
  );

  // A/B loop check on every animation frame while playing (timeupdate is too coarse).
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const el = videoRef.current;
      if (el) {
        const jump = loopJump(el.currentTime, abRef.current, loopRef.current);
        if (jump !== null) el.currentTime = jump;
        setTime(el.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // Keyboard shortcuts (PLY-6).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inTextField =
        !!target &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      const action = keyAction({
        key: e.key,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        inTextField,
      });
      if (!action) return;
      e.preventDefault();
      const el = videoRef.current;
      switch (action) {
        case 'togglePlay':
          togglePlay();
          break;
        case 'back5':
          seek((el?.currentTime ?? 0) - 5);
          break;
        case 'fwd5':
          seek((el?.currentTime ?? 0) + 5);
          break;
        case 'frameBack':
          step(-1);
          break;
        case 'frameFwd':
          step(1);
          break;
        case 'mirror':
          setMirror((m) => !m);
          break;
        case 'slower':
          changeSpeed(stepSpeed(el?.playbackRate ?? 1, -1));
          break;
        case 'faster':
          changeSpeed(stepSpeed(el?.playbackRate ?? 1, 1));
          break;
        case 'setA':
          setA();
          break;
        case 'setB':
          setB();
          break;
        case 'toggleLoop':
          setLoopOn((l) => !l);
          break;
        case 'fullscreen':
          fullscreen();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, seek, step, changeSpeed, setA, setB, fullscreen]);

  return (
    <div
      ref={boxRef}
      className={`player${mirror ? ' mirrored' : ''}`}
      data-testid="player"
      data-mirrored={mirror}
    >
      <video
        ref={videoRef}
        src={src}
        playsInline
        preload="auto"
        data-testid="player-video"
        onClick={togglePlay}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          onEnded?.();
        }}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration);
          e.currentTarget.playbackRate = speed;
          e.currentTarget.preservesPitch = true;
        }}
      />
      <Timeline
        duration={duration}
        current={time}
        markers={markers}
        a={ab.a}
        b={ab.b}
        parts={parts ?? []}
        onSeek={seek}
      />
      <div className="controls">
        <button type="button" className="primary" onClick={togglePlay} data-testid="play">
          {playing ? t('player.pause') : t('player.play')}
        </button>
        <span className="time" data-testid="time">
          {formatDuration(time * 1000, true)} / {formatDuration(duration * 1000)}
        </span>
        <button type="button" onClick={() => seek(time - 5)}>
          {t('player.back5')}
        </button>
        <button type="button" onClick={() => seek(time + 5)}>
          {t('player.fwd5')}
        </button>
        <button type="button" onClick={() => step(-1)} data-testid="frame-back">
          {t('player.frameBack')}
        </button>
        <button type="button" onClick={() => step(1)} data-testid="frame-fwd">
          {t('player.frameFwd')}
        </button>
        <label className="row" style={{ gap: 4 }}>
          <span className="muted">{t('player.speed')}</span>
          <select
            value={String(speed)}
            data-testid="speed"
            aria-label={t('player.speed')}
            onChange={(e) => changeSpeed(Number(e.target.value))}
          >
            {SPEEDS.map((s) => (
              <option key={s} value={String(s)}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-pressed={mirror}
          onClick={() => setMirror((m) => !m)}
          data-testid="mirror"
        >
          {t('player.mirror')}
        </button>
        <button type="button" onClick={setA} data-testid="set-a">
          {t('player.setA')}
          {ab.a !== null ? ` ${formatDuration(ab.a * 1000, true)}` : ''}
        </button>
        <button type="button" onClick={setB} data-testid="set-b">
          {t('player.setB')}
          {ab.b !== null ? ` ${formatDuration(ab.b * 1000, true)}` : ''}
        </button>
        <button
          type="button"
          aria-pressed={loopOn}
          disabled={ab.a === null || ab.b === null}
          onClick={() => setLoopOn((l) => !l)}
          data-testid="loop"
        >
          {t('player.loop')}
        </button>
        {(ab.a !== null || ab.b !== null) && (
          <button
            type="button"
            onClick={() => {
              setAb({ a: null, b: null });
              setLoopOn(false);
            }}
          >
            {t('player.clearLoop')}
          </button>
        )}
        <button type="button" onClick={fullscreen}>
          {t('player.fullscreen')}
        </button>
      </div>
    </div>
  );
}

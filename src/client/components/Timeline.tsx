import { useRef } from 'react';
import type { Marker } from '../../shared/types.ts';

/** Seek bar with markers (PLY-4), the A/B range (PLY-3) and clip parts (CLP-1). Times in seconds. */
export function Timeline({
  duration,
  current,
  markers = [],
  a = null,
  b = null,
  parts = [],
  onSeek,
}: {
  duration: number;
  current: number;
  markers?: Marker[];
  a?: number | null;
  b?: number | null;
  parts?: { start: number; end: number }[];
  onSeek: (t: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pct = (t: number) =>
    `${duration > 0 ? Math.min(100, Math.max(0, (t / duration) * 100)) : 0}%`;
  const seekFrom = (clientX: number) => {
    const el = ref.current;
    if (!el || duration <= 0) return;
    const r = el.getBoundingClientRect();
    onSeek(Math.min(duration, Math.max(0, ((clientX - r.left) / r.width) * duration)));
  };
  return (
    <div
      ref={ref}
      className="timeline"
      data-testid="timeline"
      role="slider"
      tabIndex={-1}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={current}
      onPointerDown={(e) => {
        // Capture on the bar itself, so a finger dragging over markers or past the ends keeps seeking (PHN-3).
        e.currentTarget.setPointerCapture?.(e.pointerId);
        seekFrom(e.clientX);
      }}
      onPointerMove={(e) => e.buttons === 1 && seekFrom(e.clientX)}
    >
      <div className="track" />
      <div className="played" style={{ width: pct(current) }} />
      {parts.map((p, i) => (
        <div
          key={i}
          className="part-range"
          style={{ left: pct(p.start), width: `calc(${pct(p.end)} - ${pct(p.start)})` }}
        />
      ))}
      {a !== null && b !== null && (
        <div
          className="loop-range"
          data-testid="loop-range"
          style={{ left: pct(a), width: `calc(${pct(b)} - ${pct(a)})` }}
        />
      )}
      {markers.map((m) => (
        <div
          key={m.id}
          className="marker-tick"
          title={m.label}
          data-testid="marker-tick"
          style={{ left: pct(m.timeMs / 1000) }}
        />
      ))}
    </div>
  );
}

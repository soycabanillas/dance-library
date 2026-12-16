// Markers (PLY-4, ADD-3 chapters) and saved A/B loops (PLY-3).
import type { AppContext } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import type { Loop, Marker } from '../../shared/types.ts';

export function createAnnotationsService(ctx: AppContext) {
  const now = () => ctx.adapters.clock.now().toISOString();
  const touch = (videoId: string) => ctx.services.videos.touch([videoId]);
  const checkTime = (ms: number) => {
    if (!Number.isFinite(ms) || ms < 0) throw badRequest('Time must be a positive number');
    return Math.round(ms);
  };

  const service = {
    addMarker(
      videoId: string,
      timeMs: number,
      label: string,
      kind: 'user' | 'chapter' = 'user',
    ): Marker {
      ctx.services.videos.require(videoId);
      const id = ctx.db.run(
        'INSERT INTO markers (video_id, time_ms, label, kind, created_at) VALUES (?, ?, ?, ?, ?)',
        videoId,
        checkTime(timeMs),
        label.trim(),
        kind,
        now(),
      ).lastInsertRowid;
      touch(videoId);
      return service.marker(id);
    },

    marker(id: number): Marker {
      const m = ctx.db.get<Marker>(
        'SELECT id, video_id AS videoId, time_ms AS timeMs, label, kind FROM markers WHERE id = ?',
        id,
      );
      if (!m) throw notFound('Marker');
      return m;
    },

    updateMarker(id: number, patch: { timeMs?: number; label?: string }): Marker {
      const m = service.marker(id);
      if (patch.timeMs !== undefined)
        ctx.db.run('UPDATE markers SET time_ms = ? WHERE id = ?', checkTime(patch.timeMs), id);
      if (patch.label !== undefined)
        ctx.db.run('UPDATE markers SET label = ? WHERE id = ?', patch.label.trim(), id);
      touch(m.videoId);
      return service.marker(id);
    },

    deleteMarker(id: number): void {
      const m = service.marker(id);
      ctx.db.run('DELETE FROM markers WHERE id = ?', id);
      touch(m.videoId);
    },

    addLoop(videoId: string, name: string, startMs: number, endMs: number): Loop {
      ctx.services.videos.require(videoId);
      let a = checkTime(startMs);
      let b = checkTime(endMs);
      if (b < a) [a, b] = [b, a];
      if (b === a) throw badRequest('A loop needs B after A');
      const id = ctx.db.run(
        'INSERT INTO loops (video_id, name, start_ms, end_ms, created_at) VALUES (?, ?, ?, ?, ?)',
        videoId,
        name.trim() || 'Loop',
        a,
        b,
        now(),
      ).lastInsertRowid;
      touch(videoId);
      return service.loop(id);
    },

    loop(id: number): Loop {
      const l = ctx.db.get<Loop>(
        'SELECT id, video_id AS videoId, name, start_ms AS startMs, end_ms AS endMs FROM loops WHERE id = ?',
        id,
      );
      if (!l) throw notFound('Loop');
      return l;
    },

    updateLoop(id: number, patch: { name?: string; startMs?: number; endMs?: number }): Loop {
      const l = service.loop(id);
      let a = patch.startMs !== undefined ? checkTime(patch.startMs) : l.startMs;
      let b = patch.endMs !== undefined ? checkTime(patch.endMs) : l.endMs;
      if (b < a) [a, b] = [b, a];
      if (b === a) throw badRequest('A loop needs B after A');
      ctx.db.run(
        'UPDATE loops SET name = ?, start_ms = ?, end_ms = ? WHERE id = ?',
        patch.name !== undefined ? patch.name.trim() || l.name : l.name,
        a,
        b,
        id,
      );
      touch(l.videoId);
      return service.loop(id);
    },

    deleteLoop(id: number): void {
      const l = service.loop(id);
      ctx.db.run('DELETE FROM loops WHERE id = ?', id);
      touch(l.videoId);
    },
  };
  return service;
}

export type AnnotationsService = ReturnType<typeof createAnnotationsService>;

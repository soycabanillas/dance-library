// One ordered practice list (PRC-1, PRC-2), stored as videos.practice_position 1..N.
import type { AppContext } from '../context.ts';
import * as order from '../domain/practice.ts';
import type { VideoCard } from '../../shared/types.ts';
import { toCard, type VideoRow } from './video-rows.ts';

export function createPracticeService(ctx: AppContext) {
  const service = {
    ids(): string[] {
      return ctx.db
        .all<{ id: string }>(
          'SELECT id FROM videos WHERE practice_position IS NOT NULL AND deleted_at IS NULL ORDER BY practice_position, id',
        )
        .map((r) => r.id);
    },

    list(): VideoCard[] {
      return ctx.db
        .all<VideoRow>(
          'SELECT * FROM videos WHERE practice_position IS NOT NULL AND deleted_at IS NULL ORDER BY practice_position, id',
        )
        .map(toCard);
    },

    /** Writes the whole order; only rows whose position changed are touched. */
    write(ids: string[]): void {
      const current = new Map(
        ctx.db
          .all<{ id: string; p: number }>(
            'SELECT id, practice_position AS p FROM videos WHERE practice_position IS NOT NULL',
          )
          .map((r) => [r.id, r.p]),
      );
      const changed: string[] = [];
      ctx.db.tx(() => {
        const keep = new Set(ids);
        for (const id of current.keys()) {
          if (!keep.has(id)) {
            ctx.db.run('UPDATE videos SET practice_position = NULL WHERE id = ?', id);
            changed.push(id);
          }
        }
        ids.forEach((id, i) => {
          if (current.get(id) !== i + 1) {
            ctx.db.run('UPDATE videos SET practice_position = ? WHERE id = ?', i + 1, id);
            changed.push(id);
          }
        });
      });
      ctx.services.videos.touch(changed);
    },

    add(ids: string[]): void {
      const valid = ids.filter((id) => {
        const v = ctx.services.videos.get(id);
        return v && !v.deleted_at;
      });
      service.write(order.addToEnd(service.ids(), valid));
    },

    reorder(ids: string[]): void {
      service.write(order.reorder(service.ids(), ids));
    },

    moveToTop(id: string): void {
      service.write(order.moveToTop(service.ids(), id));
    },

    moveTo(id: string, index: number): void {
      service.write(order.moveTo(service.ids(), id, index));
    },

    remove(ids: string[]): void {
      service.write(order.remove(service.ids(), ids));
    },

    /** Clips take the original's place (CLP-3). */
    replace(id: string, replacements: string[]): void {
      service.write(order.replaceWith(service.ids(), id, replacements));
    },

    neighbours(id: string) {
      const ids = service.ids();
      return { ...order.neighbours(ids, id), total: ids.length };
    },
  };
  return service;
}

export type PracticeService = ReturnType<typeof createPracticeService>;

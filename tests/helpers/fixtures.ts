// Quick library rows for tests that don't need media files.
import type { Harness } from './harness.ts';
import type { NewVideo } from '../../src/server/services/video-rows.ts';

export function makeVideo(h: Harness, title: string, fields: Partial<NewVideo> = {}): string {
  return h.ctx.services.videos.create({ kind: 'linked', status: 'linked', title, ...fields });
}

/** Seeded value IDs (migration 0002). */
export const V = {
  solo: 1,
  couple: 2,
  swing: 3,
  lindy: 4,
  balboa: 5,
  shag: 6,
  jazz: 7,
  class: 8,
  social: 9,
  performance: 10,
  practice: 11,
  tutorial: 12,
  competition: 13,
} as const;

/** Seeded group IDs. */
export const G = { soloCouple: 1, style: 2, type: 3, teacher: 4 } as const;

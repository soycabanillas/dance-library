// Where an imported file belongs, by the earlier imports of the same content (ADD-5.4, ADD-5.7, ADD-7.1), and when its
// original may be removed (ADD-6.2, ADD-6.3).

/** What the library knows about a file's content. */
export interface KnownFile<V> {
  /** The IDs of every video it was imported into or was a duplicate of, in no particular order. Empty: never imported. */
  ids: string[];
  /** The one of them that still exists, also in the trash. */
  video: V | null;
  /** That video has a job waiting, paused or running. */
  hasJob: boolean;
  /** A clip without its file, cut from one of them. */
  clip: V | null;
}

export type Destination<V> =
  | { kind: 'new' }
  /** Its video has no file, and no job: the file goes back into it (ADD-5.4). */
  | { kind: 'back'; video: V }
  /** The longer video of a clip without its file, itself deleted for good: a new video again (ADD-5.7). */
  | { kind: 'again'; clip: V }
  /** `video` is null when it was deleted for good; `id` is then all that's left of it (ADD-7.1). */
  | { kind: 'duplicate'; video: V | null; id: string | null };

interface VideoFile {
  id: string;
  kind: 'local' | 'linked';
  has_file: number;
}

export function destination<V extends VideoFile>(known: KnownFile<V>): Destination<V> {
  const { ids, video, hasJob, clip } = known;
  if (!ids.length) return { kind: 'new' };
  if (video) {
    if (video.kind === 'local' && !video.has_file && !hasJob) return { kind: 'back', video };
    return { kind: 'duplicate', video, id: video.id };
  }
  if (clip) return { kind: 'again', clip };
  return { kind: 'duplicate', video: null, id: ids[0]! };
}

/** An original can go once its video has its file or was deleted for good, and no clip needs it (ADD-6.2, ADD-6.3). */
export function isRemovable(to: Destination<VideoFile>): boolean {
  return to.kind === 'duplicate' && (to.video === null || !!to.video.has_file);
}

/** The video an original is kept for because its file is missing; null if there's none (ADD-6.4). */
export function missingFor<V>(to: Destination<V>): V | null {
  return to.kind === 'back' ? to.video : to.kind === 'again' ? to.clip : null;
}

/** Whether two paths are one place on the Mac's disk, where capitals and how an accent is stored don't count (ADD-6.5). */
export function samePlace(a: string, b: string): boolean {
  const key = (path: string) => path.normalize('NFC').toLowerCase();
  return key(a) === key(b);
}

import { join } from 'node:path';

export interface LibraryPaths {
  root: string;
  db: string;
  videos: string;
  defaultInbox: string;
  originals: string;
  trash: string;
  work: string;
  logs: string;
  logFile: string;
  videoDir(id: string): string;
  videoFile(id: string): string;
  sidecar(id: string): string;
  thumb(id: string): string;
  preview(id: string): string;
  framesDir(id: string): string;
  frame(id: string, n: number): string;
  trashItemDir(itemId: number): string;
  workDir(id: string): string;
  /** Unfinished phone uploads (PHN-2). */
  uploads: string;
  uploadPart(id: string): string;
}

/** Folder layout of a library (see docs/architecture.md). */
export function libraryPaths(root: string): LibraryPaths {
  const videos = join(root, 'videos');
  const trash = join(root, '.trash');
  const work = join(root, '.work');
  const logs = join(root, 'logs');
  return {
    root,
    db: join(root, 'library.sqlite'),
    videos,
    defaultInbox: join(root, 'Inbox'),
    originals: join(root, 'Originals'),
    trash,
    work,
    logs,
    logFile: join(logs, 'app.log'),
    videoDir: (id) => join(videos, id),
    videoFile: (id) => join(videos, id, 'video.mp4'),
    sidecar: (id) => join(videos, id, 'video.json'),
    thumb: (id) => join(videos, id, 'thumb.jpg'),
    preview: (id) => join(videos, id, 'preview.mp4'),
    framesDir: (id) => join(videos, id, 'frames'),
    frame: (id, n) => join(videos, id, 'frames', `frame-${String(n).padStart(2, '0')}.jpg`),
    trashItemDir: (itemId) => join(trash, String(itemId)),
    workDir: (id) => join(work, id),
    uploads: join(work, 'uploads'),
    uploadPart: (id) => join(work, 'uploads', `${id}.part`),
  };
}

/** Video IDs: 12 lowercase base-36 characters. Validated before use in paths. */
export const VIDEO_ID = /^[a-z0-9]{12}$/;

export function newVideoId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

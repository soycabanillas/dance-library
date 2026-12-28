// Copies a file of a backup into the library, and tells a file the drive can't read from any other problem (BAK-4.14).
import {
  closeSync,
  copyFileSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';

const PART = 1024 * 1024;

/** Copies `src` in parts; false when reading it fails. A problem writing the copy is thrown: it's the Mac's. */
function copyInParts(src: string, dest: string): boolean {
  let from: number;
  try {
    from = openSync(src, 'r');
  } catch {
    return false;
  }
  try {
    const to = openSync(dest, 'w');
    try {
      const part = Buffer.alloc(PART);
      for (;;) {
        let size: number;
        try {
          size = readSync(from, part, 0, PART, null);
        } catch {
          return false;
        }
        if (size === 0) break;
        for (let at = 0; at < size;) at += writeSync(to, part, at, size - at);
      }
    } finally {
      closeSync(to);
    }
    return true;
  } finally {
    closeSync(from);
  }
}

/**
 * Copies a file from the backup drive, in two tries. False when only this file can't be read: the drive still answers
 * after each try (`answers`). Throws when it doesn't, or when the copy can't be written. The copy takes its place in one
 * step, so a file that was already there is replaced by a whole one or stays as it was. `mode` is `copyFileSync`'s.
 */
export function copyFromDrive(
  src: string,
  dest: string,
  answers: () => boolean,
  mode = 0,
): boolean {
  const tmp = `${dest}.partial`;
  try {
    try {
      copyFileSync(src, tmp, mode);
    } catch (e) {
      if (!answers()) throw e;
      if (!copyInParts(src, tmp)) {
        if (!answers()) throw e;
        return false;
      }
    }
    renameSync(tmp, dest);
    return true;
  } finally {
    rmSync(tmp, { force: true });
  }
}

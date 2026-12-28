// Copies a file of a backup into the library, and tells a file the drive can't read from any other problem (BAK-4.14).
import {
  closeSync,
  copyFileSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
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
 * step, so a file that was already there is replaced by a whole one or stays as it was.
 */
export function copyFromDrive(src: string, dest: string, answers: () => boolean): boolean {
  const tmp = `${dest}.partial`;
  try {
    try {
      copyFileSync(src, tmp);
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

/** Whether two files of the library's disk have the same content. Not when one can't be read: both are kept. */
export function sameContent(a: string, b: string): boolean {
  return statSync(a).size === statSync(b).size && compare(a, b) === true;
}

/** Whether two files can be read and have different content. */
export function differentContent(a: string, b: string): boolean {
  return compare(a, b) === false;
}

/** Whether two files have the same content; null when one can't be read. */
function compare(a: string, b: string): boolean | null {
  const files: number[] = [];
  try {
    for (const path of [a, b]) files.push(openSync(path, 'r'));
    const [one, two] = [Buffer.alloc(PART), Buffer.alloc(PART)];
    for (;;) {
      const [n, m] = [
        readSync(files[0]!, one, 0, PART, null),
        readSync(files[1]!, two, 0, PART, null),
      ];
      if (n !== m || !one.subarray(0, n).equals(two.subarray(0, m))) return false;
      if (n === 0) return true;
    }
  } catch {
    return null;
  } finally {
    for (const fd of files) closeSync(fd);
  }
}

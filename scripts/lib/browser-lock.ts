// The lock browser test runs take, so runs of parallel sessions wait their turn (scripts/e2e.ts, docs/testing.md ›
// Browser test runs take turns). It lives in the main repository's git folder, which every worktree shares.
//
// The lock itself is SQLite's exclusive lock on an empty database file: the operating system drops it when the
// process that holds it ends, however it ends (a crash, `kill -9`), so there is never a stale lock to clean up. Who
// holds it is a record in a second file, only for the message: a record left by a killed run locks nothing.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

export const LOCK_FILE = 'browser-tests.lock';
export const RECORD_FILE = 'browser-tests.json';

const SQLITE_BUSY = 5;

/** The run that holds the lock. */
export interface Holder {
  branch: string;
  /** The session's worktree. */
  folder: string;
  pid: number;
  /** When it took the lock (ISO). */
  since: string;
}

/** Takes the lock in `dir` and returns its release; null when another run holds it. */
export function tryLock(dir: string, me: Holder): (() => void) | null {
  const db = new DatabaseSync(join(dir, LOCK_FILE));
  try {
    // In memory: nothing is ever written, so no journal file next to the lock.
    db.exec('PRAGMA journal_mode = MEMORY; BEGIN EXCLUSIVE');
  } catch (e) {
    db.close();
    if ((e as { errcode?: number }).errcode === SQLITE_BUSY) return null;
    throw e;
  }
  const record = join(dir, RECORD_FILE);
  writeFileSync(record, JSON.stringify(me));
  return () => {
    // The record first: once the lock is free, the record is the next run's.
    rmSync(record, { force: true });
    db.close();
  };
}

/** Who holds the lock in `dir`, or null when the record can't be read (its holder is just starting or ending). */
function readHolder(dir: string): Holder | null {
  try {
    return JSON.parse(readFileSync(join(dir, RECORD_FILE), 'utf8')) as Holder;
  } catch {
    return null;
  }
}

export function describeHolder(holder: Holder | null): string {
  if (!holder) return 'another session';
  const since = new Date(holder.since).toLocaleTimeString('en-GB');
  return `the session on ${holder.branch} (${holder.folder}, process ${holder.pid}, since ${since})`;
}

/** Waits until the lock in `dir` is free and takes it, saying who holds it: at once, on a change, and now and then. */
export async function waitForLock(
  dir: string,
  me: Holder,
  opts: { say: (line: string) => void; pollMs?: number; remindMs?: number },
): Promise<() => void> {
  const { say, pollMs = 1000, remindMs = 60_000 } = opts;
  let said = '';
  let saidAt = 0;
  for (;;) {
    const release = tryLock(dir, { ...me, since: new Date().toISOString() });
    if (release) {
      if (said) say('The browser tests are free: starting.');
      return release;
    }
    const line = `Waiting: the browser tests are in use by ${describeHolder(readHolder(dir))}.`;
    if (line !== said || Date.now() - saidAt >= remindMs) {
      say(line);
      said = line;
      saidAt = Date.now();
    }
    await sleep(pollMs);
  }
}

// The lock browser test runs take, so runs of parallel sessions wait their turn (scripts/e2e.ts, docs/testing.md ›
// Browser test runs take turns). It lives in the main repository's git folder, which every worktree shares.
//
// The lock itself is SQLite's exclusive lock on an empty database file: the operating system drops it when the
// process that holds it ends, however it ends (a crash, `kill -9`), so there is never a stale lock to clean up. Who
// holds it is a record in a second file, only for the message: a record left by a killed run locks nothing.
import { spawnSync } from 'node:child_process';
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

/** The processes above `pid` (its parent, the parent's parent, …); null when `ps` can't say. */
export function ancestors(pid: number): number[] | null {
  const ps = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' });
  if (ps.status !== 0) return null;
  const parents = new Map<number, number>();
  for (const line of ps.stdout.trim().split('\n')) {
    const [child = 0, parent = 0] = line.trim().split(/\s+/).map(Number);
    parents.set(child, parent);
  }
  const chain: number[] = [];
  for (let up = parents.get(pid); up && up > 1; up = parents.get(up)) chain.push(up);
  return chain;
}

/**
 * Tells whether any process that led to this run has ended: the session, its shell or npm. The system gives the
 * children of an ended process another parent, so it is no longer above this one, also when the direct parent (npm's
 * shell) lives on. `recorded` is what `verify` noted before its first check (scripts/started-by.ts): a session that
 * ended before this process started shows only there.
 */
export function startersGone(recorded = ''): () => boolean {
  const starters = [
    ...recorded
      .split(' ')
      .filter((pid) => /^\d+$/.test(pid))
      .map(Number),
    ...(ancestors(process.pid) ?? []),
  ];
  return () => {
    const now = ancestors(process.pid);
    return now !== null && starters.some((pid) => !now.includes(pid));
  };
}

/** The lock was not taken: whoever started the run is gone. */
export class Abandoned extends Error {
  override name = 'Abandoned';
}

/**
 * Waits until the lock in `dir` is free and takes it, saying who holds it: at once, on a change, and now and then.
 * Throws Abandoned, without taking it, when `gone` says that nobody waits for the result any more.
 */
export async function waitForLock(
  dir: string,
  me: Holder,
  opts: { say: (line: string) => void; gone?: () => boolean; pollMs?: number; remindMs?: number },
): Promise<() => void> {
  const { say, gone = () => false, pollMs = 1000, remindMs = 60_000 } = opts;
  let said = '';
  let saidAt = 0;
  for (;;) {
    if (gone()) throw new Abandoned('No browser tests: the session that started this run is gone.');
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

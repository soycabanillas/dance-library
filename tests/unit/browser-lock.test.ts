// The lock that makes browser test runs of parallel sessions take turns (scripts/e2e.ts, docs/testing.md › Browser
// test runs take turns). Tooling, so no requirement ID.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Abandoned,
  describeHolder,
  RECORD_FILE,
  tryLock,
  waitForLock,
  type Holder,
} from '../../scripts/lib/browser-lock.ts';

const holder = (branch: string): Holder => ({
  branch,
  folder: `/projects/${branch}`,
  pid: 123,
  since: '2026-01-02T10:00:00.000Z',
});

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

let dir = '';
let child: ChildProcess | null = null;
let waiter = 0;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dl-lock-'));
});
afterEach(() => {
  child?.kill('SIGKILL');
  child = null;
  if (waiter && running(waiter)) process.kill(waiter, 'SIGKILL');
  waiter = 0;
  rmSync(dir, { recursive: true, force: true });
});

describe('browser test lock', () => {
  it('one run holds it at a time, and the next gets it after the release', () => {
    const release = tryLock(dir, holder('one'));
    expect(release).not.toBeNull();
    expect(tryLock(dir, holder('two'))).toBeNull();
    release?.();
    expect(existsSync(join(dir, RECORD_FILE))).toBe(false);
    const next = tryLock(dir, holder('two'));
    expect(next).not.toBeNull();
    next?.();
  });

  it('waits its turn, says which session holds it, and repeats it now and then', async () => {
    const release = tryLock(dir, holder('change/one'));
    const said: string[] = [];
    const waiting = waitForLock(dir, holder('change/two'), {
      say: (line) => said.push(line),
      pollMs: 5,
      remindMs: 40,
    });
    await expect.poll(() => said.length).toBeGreaterThan(1);
    expect(said[0]).toContain('change/one');
    expect(said[0]).toContain('/projects/change/one');
    expect(said[0]).toContain('process 123');
    release?.();
    const mine = await waiting;
    expect(said.at(-1)).toMatch(/starting/i);
    expect(JSON.parse(readFileSync(join(dir, RECORD_FILE), 'utf8'))).toMatchObject({
      branch: 'change/two',
    });
    mine();
  });

  it('says nothing when it is free', async () => {
    const said: string[] = [];
    const release = await waitForLock(dir, holder('one'), { say: (line) => said.push(line) });
    expect(said).toEqual([]);
    release();
  });

  it('is free again after its holder is killed, whatever record it left', async () => {
    const lib = join(import.meta.dirname, '../../scripts/lib/browser-lock.ts');
    const run = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { tryLock } = await import(${JSON.stringify(lib)});
         const release = tryLock(${JSON.stringify(dir)}, ${JSON.stringify(holder('killed'))});
         console.log(release ? 'locked' : 'busy');
         setInterval(() => release, 1000);`,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    child = run;
    const [output] = (await once(run.stdout, 'data')) as [Buffer];
    expect(output.toString().trim()).toBe('locked');
    expect(tryLock(dir, holder('next'))).toBeNull();
    run.kill('SIGKILL');
    await once(run, 'exit');
    expect(existsSync(join(dir, RECORD_FILE))).toBe(true);
    const release = tryLock(dir, holder('next'));
    expect(release).not.toBeNull();
    release?.();
  });

  it('stops waiting when its session is gone, and leaves the lock alone', async () => {
    const release = tryLock(dir, holder('one'));
    let gone = false;
    const waiting = waitForLock(dir, holder('two'), {
      say: () => (gone = true),
      gone: () => gone,
      pollMs: 5,
    });
    await expect(waiting).rejects.toThrow(Abandoned);
    release?.();
    const next = tryLock(dir, holder('three'));
    expect(next).not.toBeNull();
    next?.();
  });

  // The session's shell is killed; the shell inside it (npm's place) lives on, so the waiting run's own parent does too.
  it('notices that a process further up is gone, not only its parent', async () => {
    const release = tryLock(dir, holder('one'));
    const lib = join(import.meta.dirname, '../../scripts/lib/browser-lock.ts');
    const script = join(dir, 'wait.mjs');
    writeFileSync(
      script,
      `const { startersGone, waitForLock } = await import(${JSON.stringify(lib)});
       const gone = startersGone();
       console.log('pid ' + process.pid);
       await waitForLock(${JSON.stringify(dir)}, ${JSON.stringify(holder('two'))}, {
         say: (line) => console.log(line), gone, pollMs: 50,
       }).catch((e) => console.log(e.name));`,
    );
    // The `; true` keeps each shell from replacing itself with its only command.
    const inner = `"${process.execPath}" "${script}"; true`;
    const shell = spawn('sh', ['-c', `sh -c '${inner}'; true`], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    child = shell;
    let output = '';
    shell.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    await expect.poll(() => output, { timeout: 10_000 }).toContain('Waiting:');
    waiter = Number(/pid (\d+)/.exec(output)?.[1]);
    await new Promise((r) => setTimeout(r, 300)); // several of its checks
    expect(running(waiter)).toBe(true);
    shell.kill('SIGKILL');
    await expect.poll(() => running(waiter), { timeout: 5000 }).toBe(false);
    expect(output).toContain('Abandoned');
    release?.();
  });

  it('a holder whose record is missing is still described', () => {
    expect(describeHolder(null)).toMatch(/another session/i);
  });

  // CI runs every check of verify (checks-in-step.test.ts), so this one too.
  it('verify runs the browser tests through the lock', () => {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(pkg.scripts['test:e2e']).toBe('node scripts/e2e.ts');
    expect(pkg.scripts.verify).toContain('npm run test:e2e');
  });
});

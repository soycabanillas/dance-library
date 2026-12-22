// The lock that makes browser test runs of parallel sessions take turns (scripts/e2e.ts, docs/testing.md › Browser
// test runs take turns). Tooling, so no requirement ID.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Abandoned,
  describeHolder,
  RECORD_FILE,
  startersGone,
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
/** The process group of the shells a test started: whatever is left of them ends with the test, also when it fails. */
let group = 0;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dl-lock-'));
});
afterEach(() => {
  child?.kill('SIGKILL');
  child = null;
  if (group && running(-group)) process.kill(-group, 'SIGKILL');
  group = 0;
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

  const scripts = join(import.meta.dirname, '../../scripts');

  /** Two shells, one inside the other (npm's place), that run `inner`; `wait.mjs` in it waits for the lock. */
  function startShells(inner: string) {
    writeFileSync(
      join(dir, 'wait.mjs'),
      `const { startersGone, waitForLock } = await import(${JSON.stringify(join(scripts, 'lib/browser-lock.ts'))});
       const gone = startersGone(process.env.DL_STARTED_BY);
       console.log('pid ' + process.pid);
       await waitForLock(${JSON.stringify(dir)}, ${JSON.stringify(holder('two'))}, {
         say: (line) => console.log(line), gone, pollMs: 50,
       }).then(() => console.log('Locked'), (e) => console.log(e.name));`,
    );
    writeFileSync(join(dir, 'inner.sh'), inner);
    // The `; true` keeps the outer shell from replacing itself with its only command.
    const shell = spawn('sh', ['-c', 'sh inner.sh; true'], {
      cwd: dir,
      env: { ...process.env, DL_STARTED_BY: '', NODE: process.execPath },
      stdio: ['ignore', 'pipe', 'inherit'],
      detached: true, // its own process group
    });
    group = shell.pid ?? 0;
    const run = { shell, output: '' };
    shell.stdout.on('data', (chunk: Buffer) => (run.output += chunk.toString()));
    return run;
  }

  // These start several processes, slow on a busy Mac: longer than their polls together.
  const timeout = 40_000;

  // The session's shell is killed; the shell inside it lives on, so the waiting run's own parent does too.
  it('notices that a process further up is gone, not only its parent', { timeout }, async () => {
    const release = tryLock(dir, holder('one'));
    const run = startShells('"$NODE" wait.mjs; true');
    await expect.poll(() => run.output, { timeout: 10_000 }).toContain('Waiting:');
    const waiter = Number(/pid (\d+)/.exec(run.output)?.[1]);
    await new Promise((r) => setTimeout(r, 300)); // several of its checks
    expect(running(waiter)).toBe(true);
    run.shell.kill('SIGKILL');
    await expect.poll(() => run.output, { timeout: 10_000 }).toContain('Abandoned');
    await expect.poll(() => running(waiter), { timeout: 10_000 }).toBe(false);
    release?.();
  });

  // As in `verify`, whose other checks run first: what started it is recorded before them.
  it.each([
    { killed: true, ends: 'Abandoned' },
    { killed: false, ends: 'Locked' },
  ])(
    'a session killed ($killed) before the browser tests: $ends',
    { timeout },
    async ({ killed, ends }) => {
      const run = startShells(
        `export DL_STARTED_BY="$("$NODE" "${join(scripts, 'started-by.ts')}" $$)"
       echo recorded
       i=0; until [ -f go ] || [ $((i += 1)) -gt 400 ]; do sleep 0.05; done
       "$NODE" wait.mjs; true`,
      );
      await expect.poll(() => run.output, { timeout: 10_000 }).toContain('recorded');
      if (killed) {
        const exited = once(run.shell, 'exit');
        run.shell.kill('SIGKILL');
        await exited;
      }
      writeFileSync(join(dir, 'go'), '');
      await expect.poll(() => run.output, { timeout: 10_000 }).toMatch(/Abandoned|Locked/);
      expect(run.output).toContain(ends);
    },
  );

  it('a record that is not process IDs says nothing about the session', () => {
    expect(startersGone('NaN session')()).toBe(false);
    const run = spawnSync(process.execPath, [join(scripts, 'started-by.ts')], { encoding: 'utf8' });
    expect(run.status).not.toBe(0);
    expect(run.stdout).toBe('');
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
    // Before the first check: the session can end during any of them. Not `export X="$(…)"`, which hides a failure.
    expect(pkg.scripts.verify).toMatch(
      /^DL_STARTED_BY="\$\(node scripts\/started-by\.ts \$\$\)" && export DL_STARTED_BY && npm run/,
    );
  });
});

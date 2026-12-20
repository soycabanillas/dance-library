// npm run health (scripts/health-report.ts) and its launchd and ps helpers, run for real against a fake launchctl
// and ps first on PATH, a temp home and library, and a port nobody listens on. Tooling, so the tests carry no requirement ID. The
// rules behind the report are unit-tested in tests/unit/health.test.ts.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { renderPlist } from '../../scripts/launchd/render-plist.ts';
import type { LaunchctlPrint } from '../../scripts/lib/health.ts';
import { printService, processElapsed } from '../../scripts/lib/ops.ts';
import { EXIT_78_FIELDS, launchctlPrint, RUNNING } from '../helpers/launchctl.ts';

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
});

/**
 * A fake launchctl in a temp folder. It logs its arguments to `<dir>/calls` and answers what `answer()` set: the
 * text of `print` (exit 0), launchd's answer for an unknown service (exit 113), or another error (exit 5 unless
 * `answer()` names the code). Beside it
 * a fake ps logs to `<dir>/ps-calls` and prints `<dir>/etime.txt` (exit 1 without it, as for a gone process), so the
 * real ps is never asked about a made-up pid.
 */
function fakeLaunchctl(): { home: string; library: string; bin: string } {
  dir = mkdtempSync(join(tmpdir(), 'dl-health-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'launchctl'),
    [
      '#!/bin/sh',
      `echo "$*" >> "${dir}/calls"`,
      `if [ -f "${dir}/error.txt" ]; then cat "${dir}/error.txt" >&2; exit "$(cat "${dir}/status.txt")"; fi`,
      `[ -f "${dir}/print.txt" ] || { echo "Bad request." >&2; echo "Could not find service" >&2; exit 113; }`,
      `cat "${dir}/print.txt"`,
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'ps'),
    [
      '#!/bin/sh',
      `echo "$*" >> "${dir}/ps-calls"`,
      `[ -f "${dir}/etime.txt" ] || exit 1`,
      `cat "${dir}/etime.txt"`,
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  return { home: join(dir, 'home'), library: join(dir, 'library'), bin };
}

function answer(print: LaunchctlPrint, status = 5): void {
  if (typeof print === 'string') writeFileSync(join(dir, 'print.txt'), print);
  else if (print) {
    writeFileSync(join(dir, 'error.txt'), `${print.error}\n`);
    writeFileSync(join(dir, 'status.txt'), `${status}\n`);
  }
}

const service = `gui/${process.getuid?.() ?? 501}/com.dancelibrary.app`;

describe('npm run health: the login item', () => {
  it('asks launchctl print only, and tells an unknown service from another failure, whatever its exit code', () => {
    const { bin } = fakeLaunchctl();
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path ?? ''}`;
    try {
      answer(RUNNING);
      expect(printService()).toBe(RUNNING.trim());
      rmSync(join(dir, 'print.txt'));
      expect(printService()).toBeNull();
      answer({ error: 'Operation not permitted' });
      expect(printService()).toEqual({ error: 'Operation not permitted' });
      // Exit 113 is not enough to call it unknown: only launchd's "Could not find service" is. The error skips
      // launchd's bare "Bad request." line, so it says what went wrong.
      answer({ error: 'Bad request.\nSomething else went wrong' }, 113);
      expect(printService()).toEqual({ error: 'Something else went wrong' });
      answer({ error: 'Bad request.\nCould not find domain for user gui: 99999' }, 112);
      expect(printService()).toEqual({ error: 'Could not find domain for user gui: 99999' });
    } finally {
      process.env.PATH = path;
    }
    expect(readFileSync(join(dir, 'calls'), 'utf8')).toBe(`print ${service}\n`.repeat(5));
  });

  it('asks ps how long a process has been up, and gets null when ps cannot tell', () => {
    const { bin } = fakeLaunchctl();
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path ?? ''}`;
    try {
      writeFileSync(join(dir, 'etime.txt'), '  3-04:05:06\n');
      expect(processElapsed(4321)).toBe('3-04:05:06');
      rmSync(join(dir, 'etime.txt'));
      expect(processElapsed(4321)).toBeNull();
    } finally {
      process.env.PATH = path;
    }
    expect(readFileSync(join(dir, 'ps-calls'), 'utf8')).toBe('-o etime= -p 4321\n'.repeat(2));
  });

  /**
   * Runs the real script with the fake launchctl first on PATH, a temp home and library, and a port nobody listens
   * on. The real launchd service, the real logs and the running app are never touched.
   */
  function runHealth(setup: (home: string, library: string) => LaunchctlPrint) {
    const { home, library, bin } = fakeLaunchctl();
    mkdirSync(home);
    answer(setup(home, library));
    const run = spawnSync(process.execPath, ['scripts/health-report.ts'], {
      encoding: 'utf8',
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, DL_LIBRARY_ROOT: library, DL_PORT: '9' },
      timeout: 30_000,
    });
    expect(run.status, run.stderr).toBe(0);
    expect(readFileSync(join(dir, 'calls'), 'utf8')).toBe(`print ${service}\n`);
    return run.stdout;
  }

  it('npm run health asks launchd (print only) and reads the error log where launchd says it is', () => {
    const stdout = runHealth((home) => {
      const logs = join(home, 'Library', 'Logs', 'Dance Library');
      mkdirSync(logs, { recursive: true });
      writeFileSync(
        join(logs, 'service.err.log'),
        Array.from({ length: 15 }, (_, i) => `err ${i + 1}`).join('\n') + '\n',
      );
      return launchctlPrint(EXIT_78_FIELDS, logs);
    });
    expect(stdout).toContain('DOES NOT ANSWER');
    expect(stdout).toContain(
      'Login item:    loaded, spawn scheduled, 52 run(s); last exit code 78: EX_CONFIG',
    );
    expect(stdout).toContain(
      'Service log:   ~/Library/Logs/Dance Library/service.err.log, 96 B, last changed ',
    );
    expect(stdout).toContain('its last 10 line(s):\n    | err 6\n');
    expect(stdout).toContain('    | err 15\n');
    expect(stdout).not.toContain('| err 5\n');
    expect(stdout).toContain('The login item last exited with code 78');
  });

  it('when launchd does not know the login item, npm run health reads the error log its plist names', () => {
    // A release before 1.2.0, booted out: its plist still says the library's logs folder.
    const stdout = runHealth((home, library) => {
      const agents = join(home, 'Library', 'LaunchAgents');
      mkdirSync(agents, { recursive: true });
      mkdirSync(join(library, 'logs'), { recursive: true });
      writeFileSync(join(library, 'logs', 'service.err.log'), 'Error: listen EADDRINUSE\n');
      writeFileSync(
        join(agents, 'com.dancelibrary.app.plist'),
        renderPlist({
          node: '/opt/homebrew/bin/node',
          projectDir: '/Users/someone/Dance Videos',
          logDir: join(library, 'logs'),
          path: '/usr/bin',
        }),
      );
      return null; // launchd doesn't know the service
    });
    expect(stdout).toContain('Login item:    NOT LOADED');
    expect(stdout).toContain(
      `Service log:   ${join(dir, 'library', 'logs', 'service.err.log')}, 25 B,`,
    );
    expect(stdout).toContain('    | Error: listen EADDRINUSE\n');
    expect(stdout).toContain('The login item com.dancelibrary.app is not loaded');
    // At the next login launchd loads that plist, and after a restart it can't open those files.
    expect(stdout).toContain('The login item writes its own output into the library');
  });

  it('npm run health tells an old crash loop by how long the running process has been up', () => {
    const stdout = runHealth(() => {
      writeFileSync(join(dir, 'etime.txt'), '2-01:00:00\n');
      return launchctlPrint('\tstate = running\n\tpid = 4321\n\truns = 9\n\tlast exit code = 1');
    });
    expect(stdout).toContain(
      'Login item:    loaded, running, pid 4321, 9 run(s); last exit code 1',
    );
    expect(stdout).toContain(
      'The login item runs, and an old run exited with code 1: launchd has started it 9 times, but this run has ' +
        'been up for 2 day(s)',
    );
    expect(readFileSync(join(dir, 'ps-calls'), 'utf8')).toBe('-o etime= -p 4321\n');
  });

  it('a plist it cannot read does not stop npm run health: the error log is looked for where 1.2.0 puts it', () => {
    const stdout = runHealth((home) => {
      mkdirSync(join(home, 'Library', 'LaunchAgents', 'com.dancelibrary.app.plist'), {
        recursive: true,
      });
      return null;
    });
    expect(stdout).toContain('Login item:    NOT LOADED');
    expect(stdout).toContain(
      'Service log:   ~/Library/Logs/Dance Library/service.err.log: none yet',
    );
    expect(stdout).not.toContain('writes its own output into the library');
  });
});

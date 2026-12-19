// Health report rules (docs/runbook.md › Monthly health check). Tooling, so the tests carry no requirement ID.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  healthFindings,
  loginItemFindings,
  loginItemSummary,
  parseLaunchctlPrint,
  plistStderrPath,
  serviceLogReport,
  summarizeLog,
  type HealthInput,
} from '../../scripts/lib/health.ts';
import { renderPlist } from '../../scripts/launchd/render-plist.ts';
import { readTail } from '../../scripts/lib/ops.ts';

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
});

/**
 * What `launchctl print gui/<uid>/com.dancelibrary.app` prints (synthetic, shortened). The service's own fields have
 * one tab; nested blocks, which have their own `state` and the like, have two.
 */
function launchctlPrint(
  fields: string,
  logDir = '/Users/someone/Library/Logs/Dance Library',
): string {
  return [
    'gui/501/com.dancelibrary.app = {',
    '\tactive count = 1',
    '\tpath = /Users/someone/Library/LaunchAgents/com.dancelibrary.app.plist',
    '\tresource coalition = {',
    '\t\tID = 1234',
    '\t\tstate = active',
    '\t\tlast exit code = 0',
    '\t}',
    '\ttype = LaunchAgent',
    fields,
    '',
    '\targuments = {',
    '\t\t/opt/homebrew/bin/node',
    '\t}',
    `\tstdout path = ${logDir}/service.out.log`,
    `\tstderr path = ${logDir}/service.err.log`,
    '\tenvironment = {',
    '\t\tNODE_ENV => production',
    '\t}',
    '\tproperties = keepalive | runatload | inferred program',
    '}',
    '',
  ].join('\n');
}
const RUNNING = launchctlPrint(
  '\tstate = running\n\truns = 1\n\tpid = 4321\n\tlast exit code = (never exited)',
);
const EXIT_78_FIELDS = '\tstate = spawn scheduled\n\truns = 52\n\tlast exit code = 78: EX_CONFIG';
const EXIT_78 = launchctlPrint(EXIT_78_FIELDS);
const LIBRARY = '/Users/someone/Movies/Dance Library';

const now = new Date('2027-01-01T10:00:00Z');
const healthy: HealthInput = {
  now,
  running: { version: '1.1.0', commit: 'abc1234' },
  latestTag: 'v1.1.0',
  diskFreeBytes: 200 * 1024 ** 3,
  backup: { lastSuccessAt: '2026-12-30T10:00:00Z', warning: false, error: null },
  tools: [{ name: 'yt-dlp', version: '2026.12.01', error: null }],
  lastToolUpdate: { at: '2026-12-28T10:00:00Z', ok: true },
  queueErrors: 0,
  log: { errors: 0, warnings: 3, lastError: null },
  loginItem: parseLaunchctlPrint(RUNNING),
  libraryRoot: LIBRARY,
};

describe('health report', () => {
  it('counts errors and warnings in the last 30 days of the app log', () => {
    const line = (level: number, time: string, msg: string) => JSON.stringify({ level, time, msg });
    const log = [
      line(50, '2026-11-01T00:00:00.000Z', 'too old'),
      line(40, '2026-12-20T00:00:00.000Z', 'slow'),
      line(50, '2026-12-21T00:00:00.000Z', 'first'),
      line(60, '2026-12-22T00:00:00.000Z', 'last'),
      'not json',
    ].join('\n');
    expect(summarizeLog(log, new Date('2026-12-02T10:00:00Z'))).toEqual({
      errors: 2,
      warnings: 1,
      lastError: { time: '2026-12-22T00:00:00.000Z', msg: 'last' },
    });
  });

  it('says nothing when everything is fine', () => {
    expect(healthFindings(healthy)).toEqual([]);
  });

  it('names what needs attention in plain words', () => {
    const findings = healthFindings({
      ...healthy,
      running: { version: '1.0.0', commit: null },
      diskFreeBytes: 5 * 1024 ** 3,
      backup: { lastSuccessAt: '2026-12-20T10:00:00Z', warning: true, error: null },
      tools: [{ name: 'gallery-dl', version: null, error: 'not found' }],
      lastToolUpdate: { at: '2026-12-01T10:00:00Z', ok: true },
      queueErrors: 2,
      log: { errors: 1, warnings: 0, lastError: { time: '2026-12-31T00:00:00Z', msg: 'boom' } },
    });
    expect(findings).toEqual([
      'The app runs 1.0.0, but the latest release is v1.1.0.',
      "Only 5.0 GB free on the library's disk.",
      'The last backup finished 12 days ago.',
      "gallery-dl doesn't run: not found",
      'The download tools were last updated more than two weeks ago.',
      '2 job(s) failed and are waiting for a retry (Jobs).',
      '1 error(s) in the app log in the last 30 days; the last: boom',
    ]);
  });

  it('reports an app that does not answer, and nothing else', () => {
    expect(healthFindings({ ...healthy, running: null })).toEqual([
      'The app does not answer on this Mac (see docs/runbook.md › Troubleshooting).',
    ]);
  });

  it('an app that does not answer also gets what launchd says about the login item', () => {
    expect(
      healthFindings({ ...healthy, running: null, loginItem: parseLaunchctlPrint(EXIT_78) }),
    ).toEqual([
      'The app does not answer on this Mac (see docs/runbook.md › Troubleshooting).',
      'The login item last exited with code 78: launchd could not set it up, usually because it could not open ' +
        'its output files (service.out.log, service.err.log), so the app never started ' +
        '(docs/runbook.md › Troubleshooting).',
    ]);
  });
});

describe('health report: the login item', () => {
  it('reads the state, pid, runs, last exit and output paths of the service, not of its nested blocks', () => {
    expect(parseLaunchctlPrint(RUNNING)).toEqual({
      loaded: true,
      state: 'running',
      pid: 4321,
      runs: 1,
      lastExitCode: null,
      lastExit: '(never exited)',
      lastSignal: null,
      stdoutPath: '/Users/someone/Library/Logs/Dance Library/service.out.log',
      stderrPath: '/Users/someone/Library/Logs/Dance Library/service.err.log',
    });
    expect(parseLaunchctlPrint(EXIT_78)).toMatchObject({
      loaded: true,
      state: 'spawn scheduled',
      pid: null,
      runs: 52,
      lastExitCode: 78,
      lastExit: '78: EX_CONFIG',
    });
    expect(
      parseLaunchctlPrint(
        launchctlPrint('\tstate = not running\n\truns = 3\n\tlast terminating signal = Killed: 9'),
      ),
    ).toMatchObject({ state: 'not running', lastExitCode: null, lastSignal: 'Killed: 9' });
  });

  it('launchd not knowing the service means it is not loaded', () => {
    const item = parseLaunchctlPrint(null);
    expect(item).toMatchObject({ loaded: false, state: null, lastExitCode: null });
    expect(loginItemSummary(item)).toBe('NOT LOADED (launchd does not know com.dancelibrary.app)');
    expect(loginItemFindings(item, LIBRARY)).toEqual([
      'The login item com.dancelibrary.app is not loaded, so nothing starts the app at login ' +
        '(docs/runbook.md › Troubleshooting).',
    ]);
  });

  it('sums the login item up in one line', () => {
    expect(loginItemSummary(parseLaunchctlPrint(RUNNING))).toBe(
      'loaded, running, pid 4321, 1 run(s); never exited',
    );
    expect(loginItemSummary(parseLaunchctlPrint(EXIT_78))).toBe(
      'loaded, spawn scheduled, 52 run(s); last exit code 78: EX_CONFIG',
    );
    expect(
      loginItemSummary(
        parseLaunchctlPrint(
          launchctlPrint('\tstate = not running\n\tlast terminating signal = Terminated: 15'),
        ),
      ),
    ).toBe('loaded, not running; last stopped by a signal (Terminated: 15)');
    // A text this script doesn't know is shown as launchd wrote it, not as "never exited".
    expect(
      loginItemSummary(
        parseLaunchctlPrint(launchctlPrint('\tstate = not running\n\tlast exit code = (unknown)')),
      ),
    ).toBe('loaded, not running; last exit code: (unknown)');
  });

  it('flags a non-zero last exit code, with 78 explained, and output written into the library', () => {
    expect(loginItemFindings(parseLaunchctlPrint(RUNNING), LIBRARY)).toEqual([]);
    expect(
      loginItemFindings(
        parseLaunchctlPrint(
          launchctlPrint('\tstate = not running\n\truns = 4\n\tlast exit code = 1'),
        ),
        LIBRARY,
      ),
    ).toEqual([
      'The login item last exited with code 1 (launchd has started it 4 times): the last lines of ' +
        'service.err.log say why.',
    ]);
    // launchd keeps the last exit code until the service is reloaded: once it runs again, that is a past run.
    expect(
      loginItemFindings(
        parseLaunchctlPrint(
          launchctlPrint('\tstate = running\n\tpid = 7\n\truns = 2\n\tlast exit code = 1'),
        ),
        LIBRARY,
      ),
    ).toEqual([
      'The login item runs, but an earlier run exited with code 1 and launchd started it again (the code stays ' +
        'until the service is reloaded): the last lines of service.err.log may say why.',
    ]);
    expect(
      loginItemFindings(
        parseLaunchctlPrint(
          launchctlPrint('\tstate = running\n\tpid = 7\n\tlast exit code = 78: EX_CONFIG'),
        ),
        LIBRARY,
      ),
    ).toEqual([
      'The login item runs, but an earlier run exited with code 78 and launchd started it again (the code stays ' +
        'until the service is reloaded).',
    ]);
    // A release before 1.2.0: launchd writes into <library>/logs, and after a restart it can't open those files.
    expect(
      loginItemFindings(
        parseLaunchctlPrint(launchctlPrint(EXIT_78_FIELDS, `${LIBRARY}/logs`)),
        `${LIBRARY}/`,
      ),
    ).toEqual([
      expect.stringMatching(
        /^The login item last exited with code 78: launchd could not set it up/,
      ),
      'The login item writes its own output into the library, as releases before 1.2.0 did: after the next Mac ' +
        'restart it may not start (exit code 78). Running 1.2.0 or later fixes it (docs/runbook.md › Troubleshooting).',
    ]);
    // A folder whose name only starts like the library's is not inside it.
    expect(
      loginItemFindings(
        parseLaunchctlPrint(launchctlPrint('\tstate = running', `${LIBRARY} logs`)),
        LIBRARY,
      ),
    ).toEqual([]);
  });

  it('shows where the error log is, its size, and its last lines', () => {
    const home = '/Users/someone';
    const path = `${home}/Library/Logs/Dance Library/service.err.log`;
    expect(serviceLogReport(path, null, home)).toEqual([
      '~/Library/Logs/Dance Library/service.err.log: none yet',
    ]);
    expect(serviceLogReport(path, 'EACCES', home)).toEqual([
      "~/Library/Logs/Dance Library/service.err.log: can't be read (EACCES)",
    ]);
    expect(
      serviceLogReport(path, { bytes: 0, modifiedAt: '2027-01-01T09:00:00.000Z', tail: '' }, home),
    ).toEqual([
      '~/Library/Logs/Dance Library/service.err.log, 0 B, last changed 2027-01-01T09:00:00.000Z; empty',
    ]);
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`);
    lines[11] = 'x'.repeat(250);
    const tail = `${lines.join('\n')}\n\n`;
    expect(
      serviceLogReport(
        '/elsewhere/service.err.log',
        { bytes: 3000, modifiedAt: 'then', tail },
        home,
      ),
    ).toEqual([
      '/elsewhere/service.err.log, 2.9 KB, last changed then; its last 10 line(s):',
      ...lines.slice(2, 11),
      `${'x'.repeat(200)}…`,
    ]);
  });

  it('reads the error log path from a login item plist', () => {
    const xml = renderPlist({
      node: '/opt/homebrew/bin/node',
      projectDir: '/Users/someone/Dance Videos',
      logDir: '/Users/someone/Movies/Dance & <Library>/logs',
      path: '/usr/bin',
    });
    expect(plistStderrPath(xml)).toBe(
      '/Users/someone/Movies/Dance & <Library>/logs/service.err.log',
    );
    expect(plistStderrPath('<plist version="1.0"><dict/></plist>')).toBeNull();
    expect(plistStderrPath(null)).toBeNull();
  });

  it('reads the end of the error log from the start of a line, without a character the cut split', () => {
    dir = mkdtempSync(join(tmpdir(), 'dl-health-'));
    const file = join(dir, 'service.err.log');
    expect(readTail(file)).toBeNull();
    writeFileSync(file, 'one\ntwo\n');
    expect(readTail(file)).toMatchObject({ bytes: 8, tail: 'one\ntwo\n' });
    // The last 12 bytes start in the middle of "second line": that part is dropped.
    writeFileSync(file, 'first line\nsecond line\nthird\n');
    expect(readTail(file, 12)).toMatchObject({ bytes: 29, tail: 'third\n' });
    // No line break in the part read, and the cut falls inside a two-byte character: it is dropped, not shown as �.
    writeFileSync(file, `x${'é'.repeat(20)}`);
    expect(readTail(file, 9)).toMatchObject({ bytes: 41, tail: 'éééé' });
    expect(readTail(dir)).toBe('EISDIR');
  });

  /**
   * Runs the real script with a fake launchctl first on PATH (it prints `print`, or exits 113 like launchd for an
   * unknown service when `print` is null), a temp home and library, and a port nobody listens on. The real launchd
   * service, the real logs and the running app are never touched.
   */
  function runHealth(setup: (home: string, library: string) => string | null) {
    dir = mkdtempSync(join(tmpdir(), 'dl-health-'));
    const home = join(dir, 'home');
    const library = join(dir, 'library');
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    mkdirSync(home);
    const print = setup(home, library);
    if (print !== null) writeFileSync(join(dir, 'print.txt'), print);
    writeFileSync(
      join(bin, 'launchctl'),
      `#!/bin/sh\necho "$*" >> "${dir}/calls"\n` +
        `[ -f "${dir}/print.txt" ] || { echo "Could not find service" >&2; exit 113; }\n` +
        `cat "${dir}/print.txt"\n`,
      { mode: 0o755 },
    );
    const run = spawnSync(process.execPath, ['scripts/health-report.ts'], {
      encoding: 'utf8',
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, DL_LIBRARY_ROOT: library, DL_PORT: '9' },
      timeout: 30_000,
    });
    expect(run.status, run.stderr).toBe(0);
    expect(readFileSync(join(dir, 'calls'), 'utf8')).toBe(
      `print gui/${process.getuid?.() ?? 501}/com.dancelibrary.app\n`,
    );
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
      return null;
    });
    expect(stdout).toContain('Login item:    NOT LOADED');
    expect(stdout).toContain(
      `Service log:   ${join(dir, 'library', 'logs', 'service.err.log')}, 25 B,`,
    );
    expect(stdout).toContain('    | Error: listen EADDRINUSE\n');
    expect(stdout).toContain('The login item com.dancelibrary.app is not loaded');
  });
});

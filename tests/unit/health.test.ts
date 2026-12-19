// Health report rules (docs/runbook.md › Monthly health check). Tooling, so the tests carry no requirement ID.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  healthFindings,
  loginItemFindings,
  loginItemSummary,
  parseElapsed,
  parseLaunchctlPrint,
  plistOutput,
  serviceLogReport,
  summarizeLog,
  type HealthInput,
  type LoginItemContext,
} from '../../scripts/lib/health.ts';
import { renderPlist } from '../../scripts/launchd/render-plist.ts';
import { readTail } from '../../scripts/lib/ops.ts';
import { EXIT_78, EXIT_78_FIELDS, launchctlPrint, RUNNING } from '../helpers/launchctl.ts';

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
});

const LIBRARY = '/Users/someone/Movies/Dance Library';

const now = new Date('2027-01-01T10:00:00Z');
/** A plist that names no paths, and no uptime. */
const CTX: LoginItemContext = {
  libraryRoot: LIBRARY,
  plist: { stdout: null, stderr: null },
  uptimeSeconds: null,
};
const HOUR = 60 * 60;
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
  plist: { stdout: null, stderr: null },
  uptimeSeconds: null,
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
        'its output files, service.out.log and service.err.log, so the app never started ' +
        '(docs/runbook.md › Troubleshooting).',
    ]);
  });
});

describe('health report: the login item', () => {
  it('a value that only ends in "{" opens no block', () => {
    const item = parseLaunchctlPrint(
      launchctlPrint('\tprogram = /bin/echo {\n\tstate = running\n\tpid = 7\n\truns = 1'),
    );
    expect(item).toMatchObject({ state: 'running', pid: 7, runs: 1 });
    expect(item.stderrPath).toBe('/Users/someone/Library/Logs/Dance Library/service.err.log');
  });

  it('reads the state, pid, runs, last exit and output paths of the service, not of its nested blocks', () => {
    expect(parseLaunchctlPrint(RUNNING)).toEqual({
      loaded: true,
      error: null,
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
    expect(loginItemFindings(item, CTX)).toEqual([
      'The login item com.dancelibrary.app is not loaded, so nothing starts the app at login ' +
        '(docs/runbook.md › Troubleshooting).',
    ]);
  });

  it('a launchctl that fails otherwise is not read as "not loaded"', () => {
    const item = parseLaunchctlPrint({ error: 'Operation not permitted' });
    expect(item).toMatchObject({ loaded: null, error: 'Operation not permitted', state: null });
    expect(loginItemSummary(item)).toBe(
      'UNKNOWN (launchctl print failed: Operation not permitted)',
    );
    expect(loginItemFindings(item, CTX)).toEqual([
      'launchd could not be asked about the login item (launchctl print: Operation not permitted), so this ' +
        "report can't tell whether it is loaded: try `launchctl print gui/$(id -u)/com.dancelibrary.app` " +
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
    // A signal next to "last exit code = 0" is how that run ended.
    expect(
      loginItemSummary(
        parseLaunchctlPrint(
          launchctlPrint(
            '\tstate = not running\n\tlast exit code = 0\n\tlast terminating signal = Killed: 9',
          ),
        ),
      ),
    ).toBe('loaded, not running; last stopped by a signal (Killed: 9)');
    expect(
      loginItemSummary(
        parseLaunchctlPrint(launchctlPrint('\tstate = not running\n\tlast exit code = 0')),
      ),
    ).toBe('loaded, not running; last exit code 0');
    // A text this script doesn't know is shown as launchd wrote it, not as "never exited".
    expect(
      loginItemSummary(
        parseLaunchctlPrint(launchctlPrint('\tstate = not running\n\tlast exit code = (unknown)')),
      ),
    ).toBe('loaded, not running; last exit code: (unknown)');
  });

  it('flags a last run that ended badly: while it is down, a crash loop, and an earlier run once it runs', () => {
    const findings = (fields: string) =>
      loginItemFindings(parseLaunchctlPrint(launchctlPrint(fields)), CTX);
    expect(loginItemFindings(parseLaunchctlPrint(RUNNING), CTX)).toEqual([]);
    // Not running: an exit code, or a signal with no exit code.
    expect(findings('\tstate = not running\n\truns = 4\n\tlast exit code = 1')).toEqual([
      "The login item's last run exited with code 1 and it is not running (launchd has started it 4 times): the " +
        'last lines of service.err.log may say why (docs/runbook.md › Troubleshooting).',
    ]);
    expect(
      findings('\tstate = spawn scheduled\n\truns = 40\n\tlast terminating signal = Abort trap: 6'),
    ).toEqual([
      "The login item's last run was stopped by a signal (Abort trap: 6) and it is not running (launchd has " +
        'started it 40 times): the last lines of service.err.log may say why (docs/runbook.md › Troubleshooting).',
    ]);
    // Running after launchd restarted it more than once: maybe a crash loop caught while it was up.
    expect(findings('\tstate = running\n\tpid = 7\n\truns = 9\n\tlast exit code = 1')).toEqual([
      'The login item runs right now, but launchd has started it 9 times and its last run exited with code 1: it ' +
        'may keep stopping and starting again. The last lines of service.err.log may say why ' +
        '(docs/runbook.md › Troubleshooting).',
    ]);
    expect(
      findings('\tstate = running\n\tpid = 7\n\truns = 5\n\tlast terminating signal = Killed: 9'),
    ).toEqual([
      expect.stringMatching(/^The login item runs right now, but launchd has started it 5 times/),
    ]);
    // The same, but this run has been up for a day or more: an old crash loop (launchd keeps the count), however
    // quiet or busy the error log.
    const loop = parseLaunchctlPrint(
      launchctlPrint('\tstate = running\n\tpid = 7\n\truns = 9\n\tlast exit code = 1'),
    );
    expect(loginItemFindings(loop, { ...CTX, uptimeSeconds: 3 * 24 * HOUR + 5 })).toEqual([
      'The login item runs, and an old run exited with code 1: launchd has started it 9 times, but this run has ' +
        'been up for 3 day(s), so that was probably an old crash loop (the count and code stay until the service ' +
        'is reloaded; docs/runbook.md › Troubleshooting).',
    ]);
    expect(loginItemFindings(loop, { ...CTX, uptimeSeconds: 23 * HOUR })).toEqual([
      expect.stringMatching(/^The login item runs right now, but launchd has started it 9 times/),
    ]);
    // Killed again and again long ago: an old run too.
    expect(
      loginItemFindings(
        parseLaunchctlPrint(
          launchctlPrint(
            '\tstate = running\n\tpid = 7\n\truns = 4\n\tlast terminating signal = Killed: 9',
          ),
        ),
        { ...CTX, uptimeSeconds: 24 * HOUR },
      ),
    ).toEqual([
      expect.stringMatching(
        /^The login item runs, and an old run was stopped by a signal \(Killed: 9\)/,
      ),
    ]);
    // Restarts by hand (launchctl kickstart -k sends SIGTERM), however many and however recent: once it runs
    // again, not flagged.
    expect(
      loginItemFindings(
        parseLaunchctlPrint(
          launchctlPrint(
            '\tstate = running\n\tpid = 7\n\truns = 4\n\tlast terminating signal = Terminated: 15',
          ),
        ),
        { ...CTX, uptimeSeconds: 5 * 60 },
      ),
    ).toEqual([]);
    // Stopped by SIGTERM and not running again: the app is down, so it is flagged.
    expect(
      findings('\tstate = not running\n\truns = 2\n\tlast terminating signal = Terminated: 15'),
    ).toEqual([
      expect.stringMatching(
        /^The login item's last run was stopped by a signal \(Terminated: 15\) and it is not running/,
      ),
    ]);
    // Running after one restart: launchd keeps the last exit code until the service is reloaded, so it is a past run.
    expect(findings('\tstate = running\n\tpid = 7\n\truns = 2\n\tlast exit code = 1')).toEqual([
      'The login item runs, but an earlier run exited with code 1 and launchd started it again (the code stays ' +
        'until the service is reloaded; docs/runbook.md › Troubleshooting).',
    ]);
    expect(
      findings('\tstate = running\n\tpid = 7\n\truns = 2\n\tlast exit code = 78: EX_CONFIG'),
    ).toEqual([
      'The login item runs, but an earlier run exited with code 78 (launchd could not set it up, usually because ' +
        'it could not open its output files, service.out.log and service.err.log) and launchd started it again (the ' +
        'code stays until the service is reloaded; docs/runbook.md › Troubleshooting).',
    ]);
    // Another signal while it runs after at most one restart is not flagged either.
    expect(
      findings('\tstate = running\n\tpid = 7\n\truns = 2\n\tlast terminating signal = Killed: 9'),
    ).toEqual([]);
    // Loaded but not running, although its last run ended well.
    expect(findings('\tstate = not running\n\truns = 1\n\tlast exit code = 0')).toEqual([
      'The login item is loaded but not running (launchd says "not running"), although its last run ended well: ' +
        'the last lines of service.err.log may say why (docs/runbook.md › Troubleshooting).',
    ]);
    // A signal next to "last exit code = 0" is a bad ending.
    expect(
      findings(
        '\tstate = not running\n\truns = 3\n\tlast exit code = 0\n\tlast terminating signal = Killed: 9',
      ),
    ).toEqual([
      "The login item's last run was stopped by a signal (Killed: 9) and it is not running (launchd has started " +
        'it 3 times): the last lines of service.err.log may say why (docs/runbook.md › Troubleshooting).',
    ]);
    // launchd answered, but its state can't be read: said so, rather than guessed.
    expect(findings('\truns = 3\n\tlast exit code = 1')).toEqual([
      'launchd knows the login item, but this report could not read its state from launchctl print: try ' +
        '`launchctl print gui/$(id -u)/com.dancelibrary.app` (docs/runbook.md › Troubleshooting).',
    ]);
  });

  it('reads how long the running process has been up from ps', () => {
    expect(parseElapsed('   00:07')).toBe(7);
    expect(parseElapsed('12:34')).toBe(12 * 60 + 34);
    expect(parseElapsed('05:12:34\n')).toBe((5 * 60 + 12) * 60 + 34);
    expect(parseElapsed('3-04:05:06')).toBe(((3 * 24 + 4) * 60 + 5) * 60 + 6);
    expect(parseElapsed('')).toBeNull();
    expect(parseElapsed(null)).toBeNull();
    expect(parseElapsed('ELAPSED')).toBeNull();
  });

  it('flags a login item that will write its output into the library after the next login', () => {
    const LIBRARY_PATHS = {
      stdout: `${LIBRARY}/logs/service.out.log`,
      stderr: `${LIBRARY}/logs/service.err.log`,
    };
    const intoLibrary =
      'The login item writes its own output into the library, as releases before 1.2.0 did: after the next Mac ' +
      'restart it may not start (exit code 78). Running 1.2.0 or later fixes it (docs/runbook.md › Troubleshooting).';
    // A release before 1.2.0: launchd writes into <library>/logs, and after a restart it can't open those files.
    // With a plist that names no paths (or can't be read), launchd's own paths count.
    expect(
      loginItemFindings(parseLaunchctlPrint(launchctlPrint(EXIT_78_FIELDS, `${LIBRARY}/logs`)), {
        ...CTX,
        libraryRoot: `${LIBRARY}/`,
      }),
    ).toEqual([
      expect.stringMatching(
        /^The login item last exited with code 78: launchd could not set it up/,
      ),
      intoLibrary,
    ]);
    // Not loaded: its plist on disk, which launchd loads at the next login, still says the library.
    expect(loginItemFindings(parseLaunchctlPrint(null), { ...CTX, plist: LIBRARY_PATHS })).toEqual([
      expect.stringMatching(/^The login item com.dancelibrary.app is not loaded/),
      intoLibrary,
    ]);
    // The plist on disk is what launchd loads at the next login, so it counts over the paths loaded now: a plist
    // that says the library is flagged while the loaded paths are fine...
    expect(
      loginItemFindings(parseLaunchctlPrint(RUNNING), { ...CTX, plist: LIBRARY_PATHS }),
    ).toEqual([intoLibrary]);
    // ...and loaded paths in the library are not, once the plist on disk says elsewhere.
    expect(
      loginItemFindings(
        parseLaunchctlPrint(launchctlPrint('\tstate = running', `${LIBRARY}/logs`)),
        {
          ...CTX,
          plist: {
            stdout: '/Users/someone/Library/Logs/Dance Library/service.out.log',
            stderr: '/Users/someone/Library/Logs/Dance Library/service.err.log',
          },
        },
      ),
    ).toEqual([]);
    // When launchd can't be asked, the plist is still checked.
    expect(
      loginItemFindings(parseLaunchctlPrint({ error: 'Operation not permitted' }), {
        ...CTX,
        plist: LIBRARY_PATHS,
      }),
    ).toEqual([expect.stringMatching(/^launchd could not be asked/), intoLibrary]);
    // A folder whose name only starts like the library's is not inside it.
    expect(
      loginItemFindings(
        parseLaunchctlPrint(launchctlPrint('\tstate = running', `${LIBRARY} logs`)),
        CTX,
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

  it('reads the output paths from a login item plist', () => {
    const xml = renderPlist({
      node: '/opt/homebrew/bin/node',
      projectDir: '/Users/someone/Dance Videos',
      logDir: '/Users/someone/Movies/Dance & <Library>/logs',
      path: '/usr/bin',
    });
    expect(plistOutput(xml)).toEqual({
      stdout: '/Users/someone/Movies/Dance & <Library>/logs/service.out.log',
      stderr: '/Users/someone/Movies/Dance & <Library>/logs/service.err.log',
    });
    expect(plistOutput('<plist version="1.0"><dict/></plist>')).toEqual({
      stdout: null,
      stderr: null,
    });
    expect(plistOutput(null)).toEqual({ stdout: null, stderr: null });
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
    // The last 18 bytes start exactly at the start of "second line": the whole line is kept.
    expect(readTail(file, 18)).toMatchObject({ bytes: 29, tail: 'second line\nthird\n' });
    // No line break in the part read, and the cut falls inside a two-byte character: it is dropped, not shown as �,
    // and the line is marked as cut.
    writeFileSync(file, `x${'é'.repeat(20)}`);
    expect(readTail(file, 9)).toMatchObject({ bytes: 41, tail: '…éééé' });
    // The window holds only the end of one long last line: kept, marked as cut, rather than shown as empty.
    writeFileSync(file, `first\n${'y'.repeat(30)}\n`);
    expect(readTail(file, 12)).toMatchObject({ bytes: 37, tail: `…${'y'.repeat(11)}\n` });
    // Only blank lines after the cut line: the cut line is kept too, so the report shows it rather than "empty".
    writeFileSync(file, `first\n${'y'.repeat(30)}\n \n\n`);
    expect(readTail(file, 12)).toMatchObject({ bytes: 40, tail: `…${'y'.repeat(8)}\n \n\n` });
    expect(serviceLogReport(file, readTail(file, 12), '').slice(1)).toEqual([`…${'y'.repeat(8)}`]);
    expect(readTail(dir)).toBe('EISDIR');
  });
});

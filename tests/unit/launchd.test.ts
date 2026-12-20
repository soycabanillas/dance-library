import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LABEL, renderPlist, servicePath, stableNode } from '../../scripts/launchd/render-plist.ts';
import { libraryPaths } from '../../src/server/paths.ts';

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('login item', () => {
  it('MAC-1.1: the login item plist is valid and runs the app at login, kept alive, with Homebrew on PATH', (ctx) => {
    // plutil exists only on macOS. CI runs on Linux and reports this test as skipped; `npm run verify` on the Mac
    // runs it before every merge (docs/testing.md › CI).
    ctx.skip(
      process.platform !== 'darwin',
      'plutil is macOS-only; runs in npm run verify on the Mac',
    );
    dir = mkdtempSync(join(tmpdir(), 'dl-plist-'));
    const xml = renderPlist({
      node: '/opt/homebrew/bin/node',
      projectDir: '/Users/someone/Dance & Videos',
      logDir: '/Users/someone/Library/Logs/Dance Library',
      path: servicePath('/opt/homebrew/bin'),
    });
    const file = join(dir, `${LABEL}.plist`);
    writeFileSync(file, xml);
    expect(execFileSync('plutil', ['-lint', file], { encoding: 'utf8' })).toMatch(/OK/);
    const json = JSON.parse(
      execFileSync('plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }),
    ) as Record<string, unknown>;
    expect(json).toMatchObject({
      Label: 'com.dancelibrary.app',
      ProgramArguments: [
        '/opt/homebrew/bin/node',
        '/Users/someone/Dance & Videos/src/server/main.ts',
      ],
      WorkingDirectory: '/Users/someone/Dance & Videos',
      RunAtLoad: true,
      KeepAlive: true,
      StandardOutPath: '/Users/someone/Library/Logs/Dance Library/service.out.log',
      StandardErrorPath: '/Users/someone/Library/Logs/Dance Library/service.err.log',
      EnvironmentVariables: { NODE_ENV: 'production' },
    });
    const env = json.EnvironmentVariables as { PATH: string };
    expect(env.PATH.split(':').slice(0, 3)).toEqual([
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
    ]);
  });

  it('MAC-1.2: it starts again after a restart: launchd writes its own output to ~/Library/Logs/Dance Library, never into the library', () => {
    // launchd opens these two files itself, before the app runs. Files it creates in ~/Movies get a macOS access label
    // (com.apple.macl), and after a restart it can't open them again: the service fails with exit code 78.
    dir = mkdtempSync(join(tmpdir(), 'dl-plist-'));
    const home = join(dir, 'home');
    const library = join(dir, 'library');
    const run = spawnSync(process.execPath, ['scripts/launchd/render-plist.ts'], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, DL_LIBRARY_ROOT: library },
    });
    expect(run.status, run.stderr).toBe(0);
    const value = (key: string) =>
      new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(run.stdout)?.[1];
    const logs = join(home, 'Library', 'Logs', 'Dance Library');
    expect(value('StandardOutPath')).toBe(join(logs, 'service.out.log'));
    expect(value('StandardErrorPath')).toBe(join(logs, 'service.err.log'));
    expect(run.stdout).not.toContain(library);
    // The install script creates the folder those paths name before it loads the service.
    const install = readFileSync('scripts/launchd/install-login-item.sh', 'utf8');
    expect(install).toMatch(/LOG_DIR=.*StandardOutPath/);
    const mkdir = install.indexOf('mkdir -p "$LOG_DIR"');
    expect(mkdir).toBeGreaterThan(-1);
    expect(mkdir).toBeLessThan(install.indexOf('sh scripts/launchd/reload-service.sh'));
  });

  it('launchd: the plist points at the Homebrew node symlink so upgrades keep working', () => {
    expect(stableNode(['/nonexistent/node', process.execPath])).toBe(process.execPath);
    expect(stableNode(['/nonexistent/node'])).toBe(process.execPath);
  });

  it('MAC-1.1, MAC-1.3: the install script renders, lints and loads the plist; uninstall removes it', () => {
    const install = readFileSync('scripts/launchd/install-login-item.sh', 'utf8');
    expect(install).toMatch(/render-plist\.ts > "\$PLIST\.new"/);
    expect(install).toMatch(/plutil -lint/);
    // Loading goes through reload-service.sh, which waits for the old service to be gone (tested below).
    expect(install).toMatch(/sh scripts\/launchd\/reload-service\.sh "\$PLIST"/);
    expect(install).not.toMatch(/launchctl (bootout|bootstrap)/);
    const reload = readFileSync('scripts/launchd/reload-service.sh', 'utf8');
    expect(reload).toMatch(/DOMAIN="gui\/\$\(id -u\)"/);
    expect(reload).toMatch(/launchctl bootstrap "\$DOMAIN" "\$PLIST"/);
    const uninstall = readFileSync('scripts/launchd/uninstall-login-item.sh', 'utf8');
    expect(uninstall).toMatch(/launchctl bootout/);
    expect(uninstall).toMatch(/rm -f "\$PLIST"/);
    for (const f of ['install-login-item.sh', 'uninstall-login-item.sh', 'reload-service.sh'])
      execFileSync('sh', ['-n', join('scripts/launchd', f)]); // syntax check only; never run
  });

  it('MAC-1.1: the install script writes the plist into ~/Library/LaunchAgents, and uninstall removes that same file', () => {
    const install = readFileSync('scripts/launchd/install-login-item.sh', 'utf8');
    expect(install).toContain('LABEL=com.dancelibrary.app');
    expect(install).toContain('AGENTS="$HOME/Library/LaunchAgents"');
    expect(install).toContain('PLIST="$AGENTS/$LABEL.plist"');
    expect(install).toContain('mv "$PLIST.new" "$PLIST"');
    const uninstall = readFileSync('scripts/launchd/uninstall-login-item.sh', 'utf8');
    expect(uninstall).toContain('LABEL=com.dancelibrary.app');
    expect(uninstall).toContain('PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"');
  });

  it("MAC-1.2: the app's own log stays in the library, at <library>/logs/app.log", () => {
    // The app writes this one itself (src/server/context.ts creates its logger on paths.logFile), so it reopens
    // normally after a restart; only launchd's own output moved to ~/Library/Logs.
    expect(libraryPaths('/lib/Dance Library').logFile).toBe(
      join('/lib/Dance Library', 'logs', 'app.log'),
    );
  });

  it('MAC-1.5: the app is a normal web page with a title and an icon', () => {
    const page = readFileSync('src/client/index.html', 'utf8');
    expect(page).toContain('<title>Dance Library</title>');
    expect(page).toContain('<link rel="icon" href="/icon.svg" type="image/svg+xml" />');
    expect(existsSync('src/client/public/icon.svg')).toBe(true);
  });
});

// reload-service.sh runs here against a fake launchctl and a fake curl, first on PATH, with a test label and a
// health URL nobody listens on. The real launchd service is never touched.
// The fake launchd keeps its state in files: after `bootout`, the service stays loaded for `linger` more `print`
// calls, and `bootstrap` fails with error 5 while it's still loaded, like the real race.
const FAKE_LAUNCHCTL = `#!/bin/sh
S="$FAKE_LAUNCHD"
echo "launchctl $*" >> "$S/calls"
num() { cat "$S/$1" 2>/dev/null || echo 0; }
case "$1" in
  print)
    [ -f "$S/loaded" ] || { echo "Could not find service" >&2; exit 113; }
    if [ -f "$S/unloading" ]; then
      left=$(num unloading)
      if [ "$left" -le 0 ]; then rm -f "$S/loaded" "$S/unloading"; echo "Could not find service" >&2; exit 113; fi
      echo $((left - 1)) > "$S/unloading"
    fi
    echo "$2 = { state = running }"; exit 0 ;;
  bootout)
    [ -f "$S/loaded" ] || exit 3
    num linger > "$S/unloading"; exit 0 ;;
  bootstrap)
    if [ -f "$S/loaded" ]; then echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; fi
    refuse=$(num refuse)
    if [ "$refuse" -gt 0 ]; then
      echo $((refuse - 1)) > "$S/refuse"; echo "Bootstrap failed: 5: Input/output error" >&2; exit 5
    fi
    touch "$S/loaded"; exit 0 ;;
esac
exit 1
`;
const FAKE_CURL = `#!/bin/sh
S="$FAKE_LAUNCHD"
echo "curl $*" >> "$S/calls"
[ -f "$S/loaded" ] || exit 7
n=$(cat "$S/health" 2>/dev/null || echo 0)
echo $((n + 1)) > "$S/health"
[ "$n" -ge "$(cat "$S/ready_after" 2>/dev/null || echo 0)" ] || exit 7
exit 0
`;
const TEST_LABEL = 'com.dancelibrary.test';

interface FakeLaunchd {
  loaded?: boolean;
  /** `print` calls that still find the service after `bootout`. */
  linger?: number;
  /** `bootstrap` calls refused even once the service is gone. */
  refuse?: number;
  /** Health checks that fail before the app answers. */
  readyAfter?: number;
}

function fakeLaunchd(state: FakeLaunchd): { bin: string; stateDir: string; plist: string } {
  dir = mkdtempSync(join(tmpdir(), 'dl-launchd-'));
  const bin = join(dir, 'bin');
  const stateDir = join(dir, 'state');
  mkdirSync(bin);
  mkdirSync(stateDir);
  writeFileSync(join(bin, 'launchctl'), FAKE_LAUNCHCTL, { mode: 0o755 });
  writeFileSync(join(bin, 'curl'), FAKE_CURL, { mode: 0o755 });
  if (state.loaded) writeFileSync(join(stateDir, 'loaded'), '');
  writeFileSync(join(stateDir, 'linger'), String(state.linger ?? 0));
  writeFileSync(join(stateDir, 'refuse'), String(state.refuse ?? 0));
  writeFileSync(join(stateDir, 'ready_after'), String(state.readyAfter ?? 0));
  writeFileSync(join(stateDir, 'calls'), '');
  const plist = join(dir, `${TEST_LABEL}.plist`);
  writeFileSync(plist, '<plist version="1.0"><dict/></plist>');
  return { bin, stateDir, plist };
}

function runWithFakes(
  state: FakeLaunchd,
  command: string[],
): { status: number | null; out: string; calls: string[] } {
  const f = fakeLaunchd(state);
  const r = spawnSync(command[0]!, [...command.slice(1), f.plist], {
    encoding: 'utf8',
    env: {
      PATH: `${f.bin}:/usr/bin:/bin`,
      HOME: dir,
      FAKE_LAUNCHD: f.stateDir,
      DL_SERVICE_LABEL: TEST_LABEL,
      DL_HEALTH_URL: 'http://127.0.0.1:9/api/health',
      DL_POLL_SECONDS: '0',
      DL_RETRY_SECONDS: '0',
      DL_GONE_POLLS: '20',
      DL_READY_POLLS: '20',
    },
    timeout: 20_000,
  });
  const calls = readFileSync(join(f.stateDir, 'calls'), 'utf8').trim().split('\n').filter(Boolean);
  return { status: r.status, out: `${r.stdout}${r.stderr}`, calls };
}

const reload = (state: FakeLaunchd) =>
  runWithFakes(state, ['sh', 'scripts/launchd/reload-service.sh']);
const uid = String(process.getuid?.() ?? '');
const service = `gui/${uid}/${TEST_LABEL}`;
const verbs = (calls: string[]) => calls.map((c) => c.split(' ').slice(0, 2).join(' '));

describe('restarting the login item (reload-service.sh)', () => {
  it('launchd: the fake launchd reproduces the bug: bootstrap right after bootout fails with error 5', () => {
    const r = runWithFakes({ loaded: true, linger: 2 }, [
      'sh',
      '-c',
      `launchctl bootout ${service}; launchctl bootstrap gui/${uid} "$0"`,
    ]);
    expect(r.status).toBe(5);
    expect(r.out).toContain('Bootstrap failed: 5: Input/output error');
  });

  it('MAC-1.3: reinstalling waits until the old service is really gone before loading it, then waits until the app answers', () => {
    const r = reload({ loaded: true, linger: 3, readyAfter: 2 });
    expect(r.out).toContain('Dance Library is running.');
    expect(r.status).toBe(0);
    expect(verbs(r.calls)).toEqual([
      'launchctl print',
      'launchctl bootout',
      'launchctl print',
      'launchctl print',
      'launchctl print',
      'launchctl print', // gone
      'launchctl bootstrap',
      'curl -fsS',
      'curl -fsS',
      'curl -fsS',
    ]);
    expect(r.calls).toContain(`launchctl print ${service}`);
    expect(r.calls).toContain(`launchctl bootout ${service}`);
    expect(r.calls.find((c) => c.includes('bootstrap'))).toMatch(
      new RegExp(`^launchctl bootstrap gui/${uid} .*${TEST_LABEL}\\.plist$`),
    );
    expect(r.calls.at(-1)).toContain('http://127.0.0.1:9/api/health');
  });

  it('MAC-1.3: a first install loads the service without stopping anything', () => {
    const r = reload({ loaded: false });
    expect(r.status).toBe(0);
    expect(verbs(r.calls)).toEqual(['launchctl print', 'launchctl bootstrap', 'curl -fsS']);
  });

  it('MAC-1.3: bootstrap is retried while launchd still refuses, and gives up with an error after 5 tries', () => {
    const ok = reload({ loaded: true, linger: 0, refuse: 2 });
    expect(ok.status).toBe(0);
    expect(verbs(ok.calls).filter((c) => c === 'launchctl bootstrap')).toHaveLength(3);

    const bad = reload({ loaded: false, refuse: 99 });
    expect(bad.status).toBe(1);
    expect(verbs(bad.calls).filter((c) => c === 'launchctl bootstrap')).toHaveLength(5);
    expect(bad.out).toContain('launchctl bootstrap failed 5 times');
    expect(bad.calls.some((c) => c.startsWith('curl'))).toBe(false);
  });

  it('MAC-1.3: gives up with an error when the old service does not go away, or when the app never answers', () => {
    const stuck = reload({ loaded: true, linger: 1000 });
    expect(stuck.status).toBe(1);
    expect(stuck.out).toContain('The old service is still loaded');
    expect(verbs(stuck.calls)).not.toContain('launchctl bootstrap');

    const silent = reload({ loaded: false, readyAfter: 1000 });
    expect(silent.status).toBe(1);
    expect(silent.out).toContain("doesn't answer at http://127.0.0.1:9/api/health");
    expect(verbs(silent.calls).filter((c) => c === 'curl -fsS')).toHaveLength(20);
  });

  it('MAC-1.3: the fakes are the only launchctl and curl the script can reach in these tests', () => {
    const f = fakeLaunchd({});
    expect(existsSync(join(f.bin, 'launchctl'))).toBe(true);
    const which = execFileSync('sh', ['-c', 'command -v launchctl; command -v curl'], {
      encoding: 'utf8',
      env: { PATH: `${f.bin}:/usr/bin:/bin` },
    });
    expect(which.trim().split('\n')).toEqual([join(f.bin, 'launchctl'), join(f.bin, 'curl')]);
  });

  it('MAC-1.3: by default it waits up to 30 s for the old service, retries bootstrap 1 s apart, and waits up to 60 s for http://localhost:4747/api/health', () => {
    // The script's own defaults: no DL_POLL_SECONDS, DL_*_POLLS, DL_RETRY_SECONDS or DL_HEALTH_URL. A fake sleep, first
    // on PATH like the fake launchctl and curl, records each wait and returns at once.
    const run = (state: FakeLaunchd) => {
      const f = fakeLaunchd(state);
      writeFileSync(join(f.bin, 'sleep'), '#!/bin/sh\necho "sleep $*" >> "$FAKE_LAUNCHD/calls"\n', {
        mode: 0o755,
      });
      const r = spawnSync('sh', ['scripts/launchd/reload-service.sh', f.plist], {
        encoding: 'utf8',
        env: {
          PATH: `${f.bin}:/usr/bin:/bin`,
          HOME: dir,
          FAKE_LAUNCHD: f.stateDir,
          DL_SERVICE_LABEL: TEST_LABEL,
        },
        timeout: 20_000,
      });
      const calls = readFileSync(join(f.stateDir, 'calls'), 'utf8').trim().split('\n');
      return { status: r.status, calls, waits: calls.filter((c) => c.startsWith('sleep ')) };
    };
    const waits = (n: number, s: string) => Array.from({ length: n }, () => `sleep ${s}`);

    const stuck = run({ loaded: true, linger: 1000 });
    expect(stuck.status).toBe(1);
    expect(stuck.waits).toEqual(waits(59, '0.5')); // 60 checks, 0.5 s apart
    const refused = run({ loaded: false, refuse: 99 });
    expect(refused.status).toBe(1);
    expect(refused.waits).toEqual(waits(4, '1')); // 5 tries, 1 s apart
    const silent = run({ loaded: false, readyAfter: 1000 });
    expect(silent.status).toBe(1);
    expect(silent.waits).toEqual(waits(119, '0.5')); // 120 checks, 0.5 s apart
    expect(silent.calls.filter((c) => c.startsWith('curl')).at(-1)).toMatch(
      / http:\/\/localhost:4747\/api\/health$/,
    );
  }, 30_000);
});

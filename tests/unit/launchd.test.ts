import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LABEL, renderPlist, servicePath, stableNode } from '../../scripts/launchd/render-plist.ts';

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('login item', () => {
  it('MAC-1: the login item plist is valid and runs the app at login, kept alive, with Homebrew on PATH', () => {
    dir = mkdtempSync(join(tmpdir(), 'dl-plist-'));
    const xml = renderPlist({
      node: '/opt/homebrew/bin/node',
      projectDir: '/Users/someone/Dance & Videos',
      logDir: '/Users/someone/Movies/Dance Library/logs',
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
      StandardOutPath: '/Users/someone/Movies/Dance Library/logs/service.out.log',
      EnvironmentVariables: { NODE_ENV: 'production' },
    });
    const env = json.EnvironmentVariables as { PATH: string };
    expect(env.PATH.split(':').slice(0, 3)).toEqual([
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
    ]);
  });

  it('MAC-1: the plist points at the Homebrew node symlink so upgrades keep working', () => {
    expect(stableNode(['/nonexistent/node', process.execPath])).toBe(process.execPath);
    expect(stableNode(['/nonexistent/node'])).toBe(process.execPath);
  });

  it('MAC-1: the install script renders, lints and loads the plist; uninstall removes it', () => {
    const install = readFileSync('scripts/launchd/install-login-item.sh', 'utf8');
    expect(install).toMatch(/render-plist\.ts > "\$PLIST\.new"/);
    expect(install).toMatch(/plutil -lint/);
    expect(install).toMatch(/launchctl bootstrap "gui\/\$\(id -u\)" "\$PLIST"/);
    const uninstall = readFileSync('scripts/launchd/uninstall-login-item.sh', 'utf8');
    expect(uninstall).toMatch(/launchctl bootout/);
    expect(uninstall).toMatch(/rm -f "\$PLIST"/);
    for (const f of ['install-login-item.sh', 'uninstall-login-item.sh'])
      execFileSync('sh', ['-n', join('scripts/launchd', f)]); // syntax check only; never run
  });
});

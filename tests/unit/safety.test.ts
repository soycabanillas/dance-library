import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertSafeLibraryRoot,
  isInsideTempDir,
  loadConfig,
  PROJECT_ROOT,
} from '../../src/server/config.ts';
import { BrewToolUpdater, MacTrash } from '../../src/server/adapters/system.ts';

describe('test safety guards', () => {
  it('tests run with DL_TEST=1', () => {
    expect(process.env.DL_TEST).toBe('1');
    expect(process.env.DL_LIBRARY_ROOT).toBeUndefined();
  });

  it('refuses library folders outside the temp dir while testing', () => {
    expect(() => assertSafeLibraryRoot(join(homedir(), 'Movies', 'Dance Library'))).toThrow(
      /Refusing/,
    );
    expect(() => assertSafeLibraryRoot('relative/path')).toThrow(/Refusing/);
    expect(() => assertSafeLibraryRoot(join(tmpdir(), 'dl-x'))).not.toThrow();
    expect(isInsideTempDir(join(homedir(), 'Downloads'))).toBe(false);
    expect(() => loadConfig({ DL_TEST: '1' })).toThrow(/DL_LIBRARY_ROOT/);
    expect(() => loadConfig({ DL_TEST: '1', DL_LIBRARY_ROOT: join(homedir(), 'Movies') })).toThrow(
      /Refusing/,
    );
  });

  it('the real Mac Trash and the tool updater refuse to run in tests', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dl-safety-'));
    const f = join(dir, 'x.txt');
    writeFileSync(f, 'x');
    await expect(new MacTrash().trash([f])).rejects.toThrow(/disabled/);
    await expect(new BrewToolUpdater().update()).rejects.toThrow(/disabled/);
    rmSync(dir, { recursive: true });
  });

  it('MAC-1.4, MAC-2.1: per-environment defaults: production uses ~/Movies/Dance Library on port 4747, dev a repo folder', () => {
    const prod = loadConfig({ NODE_ENV: 'production', HOME: homedir() });
    expect(prod.libraryRoot).toBe(join(homedir(), 'Movies', 'Dance Library'));
    expect(prod.port).toBe(4747);
    expect(prod.host).toBe('127.0.0.1');
    expect(prod.autoUpdateTools).toBe(true);
    const dev = loadConfig({ NODE_ENV: 'development' });
    expect(dev.libraryRoot).toBe(join(PROJECT_ROOT, 'dev-library'));
    expect(dev.port).toBe(4748);
    expect(dev.autoUpdateTools).toBe(false);
    const test = loadConfig({
      DL_TEST: '1',
      DL_LIBRARY_ROOT: join(tmpdir(), 'lib'),
      DL_PORT: '4800',
    });
    expect(test).toMatchObject({ env: 'test', port: 4800, autoUpdateTools: false });
  });
});

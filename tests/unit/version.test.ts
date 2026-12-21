import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitShortCommit, makeBuildInfo } from '../../scripts/lib/build-info.ts';
import { formatVersion, parseBuildInfo, versionsDiffer } from '../../src/shared/version.ts';

describe('running version', () => {
  it('MAC-3.1: a build records the package version, its 7-character commit and the build time', () => {
    const info = makeBuildInfo({
      version: '1.1.0',
      commit: () => 'abc1234',
      now: () => new Date('2026-12-16T18:40:00Z'),
    });
    expect(info).toEqual({
      version: '1.1.0',
      commit: 'abc1234',
      builtAt: '2026-12-16T18:40:00.000Z',
    });

    // This checkout's commit, as the build reads it; outside a repository it's unknown.
    expect(gitShortCommit(process.cwd())).toMatch(/^[0-9a-f]{7}$/);
    const dir = mkdtempSync(join(tmpdir(), 'dl-nogit-'));
    try {
      expect(gitShortCommit(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('MAC-3.5: a missing or malformed build-info.json reads as unknown, never as an error', () => {
    expect(
      parseBuildInfo({ version: '1.1.0', commit: 'abc1234', builtAt: '2026-12-16T18:40:00.000Z' }),
    ).toEqual({ version: '1.1.0', commit: 'abc1234', builtAt: '2026-12-16T18:40:00.000Z' });
    for (const raw of [null, 'text', 42, [], {}, { commit: 'ABC1234' }, { commit: 'abc12345' }])
      expect(parseBuildInfo(raw)).toEqual({ version: null, commit: null, builtAt: null });
    expect(parseBuildInfo({ builtAt: 'yesterday' }).builtAt).toBeNull();
  });

  it('MAC-3.8, MAC-3.9: the device differs from the Mac when the version or the commit differs', () => {
    const mac = { version: '1.1.0', commit: 'abc1234' };
    expect(versionsDiffer(mac, { version: '1.1.0', commit: 'abc1234' })).toBe(false);
    expect(versionsDiffer(mac, { version: '1.0.0', commit: 'abc1234' })).toBe(true);
    expect(versionsDiffer(mac, { version: '1.1.0', commit: 'def5678' })).toBe(true);
    // An unknown commit on either side compares by version only.
    expect(versionsDiffer(mac, { version: '1.1.0', commit: null })).toBe(false);
    expect(versionsDiffer({ version: '1.1.0', commit: null }, mac)).toBe(false);
    expect(
      versionsDiffer({ version: '1.1.0', commit: null }, { version: '1.2.0', commit: null }),
    ).toBe(true);
    expect(formatVersion(mac)).toBe('1.1.0 (abc1234)');
    expect(formatVersion({ version: '1.1.0', commit: null })).toBe('1.1.0');
  });
});

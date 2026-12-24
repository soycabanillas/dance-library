// Release rules (docs/process.md § 7–8): version checks, changelog, deploy copies, rollback. Tooling, so the tests
// carry no requirement ID; MAC-3 (the running version) is tested in version.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addedMigrations,
  backupName,
  backupsToDelete,
  changelogSection,
  changelogVersions,
  checkRelease,
  compareSemver,
  isRuntimePath,
  latestBackupFor,
  logErrorsSince,
  packageJsonRuntimeChanged,
  previousTag,
  releasedIssues,
  closeReleasedIssues,
} from '../../scripts/lib/release.ts';

const CHANGELOG = `# Changelog

## [1.1.0] - 2026-12-16

### Added

- Diagnostics shows the running version (MAC-3).

## [1.0.0] - 2026-12-15

### Added

- Everything from phases 1–3.
`;

const pkg = (version: string, extra: object = {}) =>
  JSON.stringify({
    name: 'dance-library',
    version,
    scripts: { a: 'x' },
    dependencies: { a: '1' },
    ...extra,
  });

describe('versions and tags', () => {
  it('compares semantic versions numerically and finds the previous release tag', () => {
    expect(compareSemver('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareSemver('v1.1.0', '1.1.0')).toBe(0);
    expect(compareSemver('0.1.0', '1.0.0')).toBeLessThan(0);
    expect(previousTag(['v1.0.0', 'v1.2.0', 'v1.1.0', 'other'], '1.2.0')).toBe('v1.1.0');
    expect(previousTag(['v1.0.0'], '1.0.0')).toBeNull();
  });

  it('reads changelog sections', () => {
    expect(changelogVersions(CHANGELOG)).toEqual(['1.1.0', '1.0.0']);
    expect(changelogSection(CHANGELOG, '1.1.0')).toBe(
      '### Added\n\n- Diagnostics shows the running version (MAC-3).',
    );
    expect(changelogSection(CHANGELOG, '1.0.0')).toContain('phases 1–3');
    expect(changelogSection(CHANGELOG, '2.0.0')).toBeNull();
  });

  it('the repository itself: package.json has a version with a changelog section, newest first', () => {
    const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string })
      .version;
    const changelog = readFileSync('CHANGELOG.md', 'utf8');
    expect(changelogVersions(changelog)[0]).toBe(version);
    expect(changelogSection(changelog, version)).not.toBe('');
  });
});

describe('check:release', () => {
  it('knows which files change the app', () => {
    expect(isRuntimePath('src/server/main.ts')).toBe(true);
    expect(isRuntimePath('src/client/pages/DiagnosticsPage.tsx')).toBe(true);
    expect(isRuntimePath('package-lock.json')).toBe(true);
    expect(isRuntimePath('scripts/launchd/install-login-item.sh')).toBe(true);
    expect(isRuntimePath('docs/runbook.md')).toBe(false);
    expect(isRuntimePath('tests/unit/x.test.ts')).toBe(false);
    expect(isRuntimePath('.claude/skills/dl-deploy/SKILL.md')).toBe(false);
    expect(isRuntimePath('scripts/deploy.ts')).toBe(false);
  });

  it('ignores package.json changes to scripts, version and description only', () => {
    expect(packageJsonRuntimeChanged(pkg('1.0.0'), pkg('1.0.1', { scripts: { b: 'y' } }))).toBe(
      false,
    );
    expect(
      packageJsonRuntimeChanged(pkg('1.0.0'), pkg('1.0.0', { dependencies: { a: '2' } })),
    ).toBe(true);
  });

  it('an app change needs a higher version and its changelog section', () => {
    const input = { changedFiles: ['src/server/x.ts'], changelog: CHANGELOG };
    expect(
      checkRelease({ ...input, basePackageJson: pkg('1.0.0'), headPackageJson: pkg('1.1.0') })
        .errors,
    ).toEqual([]);
    expect(
      checkRelease({ ...input, basePackageJson: pkg('1.1.0'), headPackageJson: pkg('1.1.0') })
        .errors[0],
    ).toContain('higher version');
    const noEntry = checkRelease({
      ...input,
      basePackageJson: pkg('1.1.0'),
      headPackageJson: pkg('1.2.0'),
    });
    expect(noEntry.errors.join(' ')).toContain('## [1.2.0]');
  });

  it('a change to docs, tests or tooling needs no version', () => {
    const r = checkRelease({
      changedFiles: ['docs/runbook.md', 'tests/unit/a.test.ts', 'package.json'],
      basePackageJson: pkg('1.1.0'),
      headPackageJson: pkg('1.1.0', { scripts: { new: 'x' } }),
      changelog: CHANGELOG,
    });
    expect(r).toEqual({ appChanged: false, errors: [] });
  });

  it('refuses a version that goes down', () => {
    const r = checkRelease({
      changedFiles: ['docs/a.md'],
      basePackageJson: pkg('1.1.0'),
      headPackageJson: pkg('1.0.0'),
      changelog: CHANGELOG,
    });
    expect(r.errors.join(' ')).toContain('went down');
  });
});

describe('deploy and rollback helpers', () => {
  it('names database copies so they sort by time, and keeps the newest five', () => {
    const name = backupName(new Date('2026-12-16T19:05:07.123Z'), '1.0.0', '1.1.0');
    expect(name).toBe('library_2026-12-16_19-05-07_from-1.0.0_to-1.1.0.sqlite');
    const names = [1, 2, 3, 4, 5, 6, 7].map((d) =>
      backupName(new Date(Date.UTC(2026, 0, d)), '1.0.0', '1.1.0'),
    );
    expect(backupsToDelete([...names, 'notes.txt'].reverse())).toEqual(names.slice(0, 2));
    expect(backupsToDelete(names.slice(0, 3))).toEqual([]);
  });

  it('finds the copy made before a version was deployed', () => {
    const names = [
      'library_2026-12-16_10-00-00_from-1.0.0_to-1.1.0.sqlite',
      'library_2026-12-17_10-00-00_from-1.1.0_to-1.0.0.sqlite',
      'library_2026-12-18_10-00-00_from-1.0.0_to-1.1.0.sqlite',
    ];
    expect(latestBackupFor(names, '1.1.0')).toBe(names[2]);
    expect(latestBackupFor(names, '1.2.0')).toBeNull();
  });

  it('reads errors from the app log since the restart', () => {
    const log = [
      JSON.stringify({ level: 50, time: '2026-12-16T10:00:00.000Z', msg: 'old error' }),
      JSON.stringify({ level: 30, time: '2026-12-16T11:00:00.000Z', msg: 'started' }),
      JSON.stringify({ level: 50, time: '2026-12-16T11:00:01.000Z', msg: 'new error' }),
      'not json',
    ].join('\n');
    expect(logErrorsSince(log, new Date('2026-12-16T10:59:59Z'))).toEqual(['new error']);
  });

  it('lists the migrations a rollback would leave behind', () => {
    expect(addedMigrations(['0001_init.sql'], ['0001_init.sql', '0002_x.sql'])).toEqual([
      '0002_x.sql',
    ]);
    expect(addedMigrations(['0001_init.sql'], ['0001_init.sql'])).toEqual([]);
  });

  it('finds the issues a release closes', () => {
    expect(
      releasedIssues(
        'feat: x (MAC-3)\n\nIssue: #12\n\nfix: y\n\nIssues: #15, #3\nnot an Issue: #99',
      ),
    ).toEqual([3, 12, 15]);
  });

  it('counts only the numbers listed right after "Issue:", not those in the text after them', () => {
    expect(releasedIssues('Issue: #75 (the two app points; the other two are #80)')).toEqual([75]);
    expect(releasedIssues('Issues: #1, #2 (follow-up to #3), #4')).toEqual([1, 2]);
    expect(releasedIssues('Issue: #5. Left: #6')).toEqual([5]);
    expect(releasedIssues('Issue: none (what the reviews of #66 and #70 left)')).toEqual([]);
    expect(releasedIssues('Issue: see #7')).toEqual([]);
    expect(releasedIssues('Issue:\n#8 is a note on the next line')).toEqual([]);
    expect(releasedIssues('Issues:#9,#10\r\nmore about #11')).toEqual([9, 10]);
  });

  it('closes the open issues of a release, never a pull request', () => {
    const github: Record<string, string> = {
      '1': '{"state":"OPEN","url":"https://github.com/o/r/issues/1"}',
      '2': '{"state":"OPEN","url":"https://github.com/o/r/pull/2"}',
      '3': '{"state":"CLOSED","url":"https://github.com/o/r/issues/3"}',
    };
    const closed: string[][] = [];
    const lines = closeReleasedIssues([1, 2, 3, 4], 'v1.2.3', (...args) => {
      if (args[1] === 'view') return github[args[2]!] ?? null;
      closed.push(args);
      return '';
    });
    expect(closed).toEqual([['issue', 'close', '1', '--comment', 'Released in v1.2.3.']]);
    expect(lines).toEqual([
      'closed #1',
      '! #2 is a pull request: left as it is',
      '! could not read #4: not closed',
    ]);
  });

  it('goes on to the next issue when gh answers with something that is not JSON', () => {
    const lines = closeReleasedIssues([1, 2], 'v1.2.3', (...args) => {
      if (args[1] !== 'view') return '';
      return args[2] === '1' ? '' : '{"state":"OPEN","url":"https://github.com/o/r/issues/2"}';
    });
    expect(lines).toEqual(['! could not read #1: not closed', 'closed #2']);
  });

  it('says so when an issue could not be closed', () => {
    const lines = closeReleasedIssues([1], 'v1.2.3', (...args) =>
      args[1] === 'view' ? '{"state":"OPEN","url":"https://github.com/o/r/issues/1"}' : null,
    );
    expect(lines).toEqual(['! could not close #1']);
  });
});

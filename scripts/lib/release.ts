// Pure release rules (docs/process.md § 7–8), used by scripts/check-release.ts, scripts/deploy.ts and
// scripts/rollback.ts. No I/O here; tests in tests/unit/release.test.ts.

export type Semver = [number, number, number];

export function parseSemver(v: string): Semver | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Negative when a < b, 0 when equal, positive when a > b. Unparseable versions sort first. */
export function compareSemver(a: string, b: string): number {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Release tags (`vX.Y.Z`), oldest first. Other tags are ignored. */
export function releaseTags(tags: readonly string[]): string[] {
  return tags.filter((t) => /^v\d+\.\d+\.\d+$/.test(t)).sort(compareSemver);
}

/** The newest release tag older than `version`, or null. */
export function previousTag(tags: readonly string[], version: string): string | null {
  const older = releaseTags(tags).filter((t) => compareSemver(t, version) < 0);
  return older.at(-1) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// CHANGELOG.md

const SECTION = /^## \[(\d+\.\d+\.\d+)\](?: - (\d{4}-\d{2}-\d{2}))?\s*$/;

/** Versions that have a section, newest first as written. */
export function changelogVersions(md: string): string[] {
  return md
    .split('\n')
    .map((l) => SECTION.exec(l)?.[1])
    .filter((v): v is string => v !== undefined);
}

/** The body of a version's section (without its heading), or null when there is none. */
export function changelogSection(md: string, version: string): string | null {
  const lines = md.split('\n');
  const start = lines.findIndex((l) => SECTION.exec(l)?.[1] === version);
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  if (end < 0) end = lines.length;
  return lines
    .slice(start + 1, end)
    .join('\n')
    .trim();
}

// ---------------------------------------------------------------------------------------------------------------
// What counts as a change to the app (docs/process.md § 2, note 2)

/** Files whose change changes what the app runs or how it is installed. Docs, tests, tooling and skills don't. */
export function isRuntimePath(path: string): boolean {
  return (
    path.startsWith('src/') ||
    path.startsWith('scripts/launchd/') ||
    path === 'scripts/restore.ts' ||
    path === 'package-lock.json' ||
    path === 'vite.config.ts'
  );
}

/** Whether a package.json change matters to the app: anything except its scripts, version and description. */
export function packageJsonRuntimeChanged(before: string, after: string): boolean {
  const strip = (s: string) => {
    const {
      scripts: _s,
      version: _v,
      description: _d,
      ...rest
    } = JSON.parse(s) as Record<string, unknown>;
    return JSON.stringify(rest);
  };
  return strip(before) !== strip(after);
}

/** Whether these changes (file list plus both package.json texts) change what the app runs. */
export function changesApp(
  changedFiles: readonly string[],
  basePackageJson: string,
  headPackageJson: string,
): boolean {
  return (
    changedFiles.some(isRuntimePath) ||
    (changedFiles.includes('package.json') &&
      packageJsonRuntimeChanged(basePackageJson, headPackageJson))
  );
}

export interface ReleaseCheckInput {
  changedFiles: readonly string[];
  basePackageJson: string;
  headPackageJson: string;
  changelog: string;
}

/** check:release (CI on every PR): an app change needs a higher version and its changelog section. */
export function checkRelease(input: ReleaseCheckInput): { appChanged: boolean; errors: string[] } {
  const baseVersion = (JSON.parse(input.basePackageJson) as { version: string }).version;
  const headVersion = (JSON.parse(input.headPackageJson) as { version: string }).version;
  const appChanged = changesApp(input.changedFiles, input.basePackageJson, input.headPackageJson);
  const bumped = compareSemver(headVersion, baseVersion) > 0;
  const errors: string[] = [];
  if (!parseSemver(headVersion)) errors.push(`package.json version "${headVersion}" is not X.Y.Z.`);
  if (appChanged && !bumped)
    errors.push(
      `This changes the app, so package.json needs a higher version than ${baseVersion} (docs/process.md § 7).`,
    );
  if (compareSemver(headVersion, baseVersion) < 0)
    errors.push(`The version went down: ${baseVersion} → ${headVersion}.`);
  if ((appChanged || bumped) && changelogSection(input.changelog, headVersion) === null)
    errors.push(`CHANGELOG.md has no "## [${headVersion}] - YYYY-MM-DD" section.`);
  if (bumped && changelogVersions(input.changelog)[0] !== headVersion)
    errors.push(`The newest section of CHANGELOG.md should be ${headVersion}.`);
  return { appChanged, errors };
}

// ---------------------------------------------------------------------------------------------------------------
// Deploy and rollback helpers

/** Name of a pre-deploy database copy. Sorting the names sorts them by time. */
export function backupName(now: Date, from: string, to: string): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
  return `library_${stamp}_from-${from}_to-${to}.sqlite`;
}

/** The database copies to delete so that only the newest `keep` remain. */
export function backupsToDelete(names: readonly string[], keep = 5): string[] {
  const ours = names.filter((n) => /^library_\d{4}-\d{2}-\d{2}_.+\.sqlite$/.test(n)).sort();
  return ours.slice(0, Math.max(0, ours.length - keep));
}

/** The newest copy made by the deploy to `version`, or null. */
export function latestBackupFor(names: readonly string[], version: string): string | null {
  return (
    names
      .filter((n) => n.endsWith(`_to-${version}.sqlite`))
      .sort()
      .at(-1) ?? null
  );
}

/** Error and fatal lines (pino level ≥ 50) logged at or after `since`. Lines that aren't JSON are skipped. */
export function logErrorsSince(log: string, since: Date): string[] {
  const out: string[] = [];
  for (const line of log.split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const entry = JSON.parse(line) as { level?: number; time?: string | number; msg?: string };
      const t = typeof entry.time === 'number' ? entry.time : Date.parse(entry.time ?? '');
      if ((entry.level ?? 0) >= 50 && t >= since.getTime()) out.push(entry.msg ?? line);
    } catch {
      // not a log entry
    }
  }
  return out;
}

/** Migration files in `after` that `before` doesn't have. */
export function addedMigrations(before: readonly string[], after: readonly string[]): string[] {
  const had = new Set(before);
  return after.filter((f) => /\.sql$/.test(f) && !had.has(f)).sort();
}

/**
 * Issue numbers listed right after `Issue:` / `Issues:` at the start of a line of commit or PR messages
 * (`Issue: #12`, `Issues: #12, #15`). The list ends at the first thing that isn't a comma or another number, so a
 * number in the text after it (`Issue: #12 (the rest is #15)`) doesn't count.
 */
export function releasedIssues(messages: string): number[] {
  const found = new Set<number>();
  for (const m of messages.matchAll(/^[ \t]*Issues?:[ \t]*(#\d+(?:[ \t]*,[ \t]*#\d+)*)/gim))
    for (const n of m[1]!.matchAll(/\d+/g)) found.add(Number(n[0]));
  return [...found].sort((a, b) => a - b);
}

/** What `gh issue view --json state,url` answered; null when it failed or isn't that. */
function issueView(json: string | null): { state: string; url: string } | null {
  try {
    const view = JSON.parse(json ?? 'null') as { state?: unknown; url?: unknown } | null;
    return typeof view?.state === 'string' && typeof view.url === 'string'
      ? { state: view.state, url: view.url }
      : null;
  } catch {
    return null;
  }
}

/**
 * Closes the open issues among `numbers` as released in `tag`, and says what it did. `gh` runs the GitHub CLI and
 * returns its output, or null when it fails. GitHub numbers issues and pull requests together and
 * `gh issue close` closes either, so only a number whose address is an issue's is closed.
 */
export function closeReleasedIssues(
  numbers: readonly number[],
  tag: string,
  gh: (...args: string[]) => string | null,
): string[] {
  const lines: string[] = [];
  for (const n of numbers) {
    const view = issueView(gh('issue', 'view', String(n), '--json', 'state,url'));
    if (view === null) {
      lines.push(`! could not read #${n}: not closed`);
      continue;
    }
    const { state, url } = view;
    if (!url.includes('/issues/')) lines.push(`! #${n} is a pull request: left as it is`);
    else if (state === 'OPEN') {
      const closed = gh('issue', 'close', String(n), '--comment', `Released in ${tag}.`);
      lines.push(closed === null ? `! could not close #${n}` : `closed #${n}`);
    }
  }
  return lines;
}

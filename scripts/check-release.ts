// CI check on every PR (docs/process.md § 7): when the change touches what the app runs, package.json has a higher
// version than the base and CHANGELOG.md has that version's section.
//   npm run check:release -- --base origin/main
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { checkRelease } from './lib/release.ts';

const i = process.argv.indexOf('--base');
const base = i >= 0 ? process.argv[i + 1]! : 'origin/main';
const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8' });

const mergeBase = git(['merge-base', base, 'HEAD']).trim();
const changedFiles = git(['diff', '--name-only', mergeBase, 'HEAD']).split('\n').filter(Boolean);
const result = checkRelease({
  changedFiles,
  basePackageJson: git(['show', `${mergeBase}:package.json`]),
  headPackageJson: readFileSync('package.json', 'utf8'),
  changelog: readFileSync('CHANGELOG.md', 'utf8'),
});
const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
if (result.errors.length) {
  console.error(`Release check against ${base} failed:`);
  for (const e of result.errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  result.appChanged
    ? `Release check passed: the app changes, and ${version} has its changelog entry.`
    : 'Release check passed: nothing the app runs changes (no version needed).',
);

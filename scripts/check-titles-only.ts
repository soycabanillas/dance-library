// Proves that this branch changed existing tests only in their titles (docs/process.md § 5 › Numbered criteria):
// compares every file under tests/ at HEAD with where the branch left the base. A test file may get new titles,
// new tests and new imports; nothing else in tests/ may change or go. New files are listed.
// Usage: node scripts/check-titles-only.ts [--base <ref>] [--verbose]   (base: origin/main)
import { execFileSync } from 'node:child_process';
import { titlesOnly } from './lib/titles-only.ts';

const at = process.argv.indexOf('--base');
const base = (at > 0 ? process.argv[at + 1] : undefined) ?? 'origin/main';
const verbose = process.argv.includes('--verbose');
const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const from = git('merge-base', base, 'HEAD').trim();

const problems: string[] = [];
const retitled: string[] = [];
const added: string[] = [];
const newFiles: string[] = [];
const renamed: string[] = [];
const isTest = (f: string) => /\.(?:test|spec)\.tsx?$/.test(f);

for (const row of git('diff', '--name-status', '-M', from, 'HEAD', '--', 'tests').split('\n')) {
  if (!row.trim()) continue;
  const [status = '', first = '', second] = row.split('\t');
  const file = second ?? first;
  if (status === 'A') newFiles.push(file);
  else if (status === 'D') problems.push(`${file}: deleted`);
  else if (!isTest(file)) problems.push(`${file}: changed, and it isn't a test file`);
  else {
    const r = titlesOnly(file, git('show', `${from}:${first}`), git('show', `HEAD:${file}`));
    if (status.startsWith('R')) renamed.push(`${first} → ${file}`);
    problems.push(...r.problems);
    retitled.push(...r.retitled.map((t) => `${file}: ${t}`));
    added.push(...r.added.map((t) => `${file}: ${t}`));
  }
}

console.log(
  `Since ${from.slice(0, 7)}: ${retitled.length} tests retitled, ${added.length} tests added to existing files, ${newFiles.length} new files under tests/${renamed.length ? `, ${renamed.length} renamed` : ''}.`,
);
if (verbose) {
  for (const t of retitled) console.log(`  retitled ${t}`);
  for (const t of added) console.log(`  added    ${t}`);
  for (const f of newFiles) console.log(`  new file ${f}`);
  for (const f of renamed) console.log(`  renamed  ${f}`);
}
if (problems.length) {
  console.error('Titles-only check FAILED: these changed more than test titles:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('Titles-only check passed: existing tests changed only their titles.');

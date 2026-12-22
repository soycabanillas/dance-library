// The drift audit (docs/runbook.md › Monthly health check): where the guides, the specs and the code stopped matching.
//   npm run audit:drift                      the whole report (about 15 s)
//   npm run audit:drift -- --quick           without the three checks the commit hook also runs
//   npm run audit:drift -- --since <date>    what changed since then (default: a month ago)
// It reads and reports; it changes nothing and doesn't fail on what it finds. /dl-maintenance runs it, then has a
// fresh reviewer compare the changed specs with the code. Rules in scripts/lib/drift.ts.
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readArgs, valueOptions } from './lib/cli-args.ts';
import {
  changedAreas,
  isRecord,
  LONG_FILE,
  longFiles,
  missingNames,
  pagesWithoutPicture,
  skillsNotIn,
  unlistedScripts,
} from './lib/drift.ts';
import { GUIDE, guideHash, pagesFile, readPages } from './lib/pages.ts';

const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const git = (...args: string[]) =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 ** 2 });
const lines = (text: string) => text.split('\n').filter(Boolean);

const args = readArgs(process.argv.slice(2), valueOptions('--since'));
const unknown = [
  ...args.options.filter((o) => !['--quick', '--since'].includes(o.name)).map((o) => o.name),
  ...args.positionals.map((p) => p.value),
];
const since = args.options.find((o) => o.name === '--since')?.value ?? '1 month ago';
if (unknown.length || !since) {
  console.error('Usage: npm run audit:drift [-- --quick] [-- --since <date>]');
  process.exit(2);
}

/** Runs an npm script; its output when it fails, else null. */
const check = (name: string) =>
  new Promise<string | null>((resolve) =>
    execFile('npm', ['run', '-s', name], { cwd: root, encoding: 'utf8' }, (error, out, err) =>
      resolve(error ? `${out}${err}`.trim() || error.message : null),
    ),
  );
const CHECKS = { trace: 'Traceability', lint: 'Layers, lint', 'check:design': 'Design' };
const quick = args.options.some((o) => o.name === '--quick');
const checks = quick
  ? []
  : await Promise.all(
      Object.entries(CHECKS).map(async ([script, label]) => ({
        script,
        label,
        failure: await check(script),
      })),
    );

// The guides and what they name.
// New files count before they're added; deleted ones don't.
const files = lines(git('ls-files', '--cached', '--others', '--exclude-standard')).filter((f) =>
  existsSync(join(root, f)),
);
const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
const skills = readdirSync(join(root, '.claude/skills')).filter((d) =>
  existsSync(join(root, '.claude/skills', d, 'SKILL.md')),
);
const guides = files
  .filter((f) => f.endsWith('.md') && !isRecord(f))
  .map((file) => ({ file, content: read(file) }));
const missing = missingNames(guides, {
  files,
  scripts: Object.keys(scripts),
  skills,
  ignored: (path) => spawnSync('git', ['-C', root, 'check-ignore', '-q', path]).status === 0,
});
const unlisted = unlistedScripts(read('CLAUDE.md'), scripts);
const unnamed = skillsNotIn(read(GUIDE), skills);
const unpictured = pagesWithoutPicture(
  read('src/client/App.tsx'),
  read('tests/visual/screens.spec.ts'),
);
const page = readPages(pagesFile(root)).guide;
const stalePage = page !== undefined && page.sourceHash !== guideHash(root);

// What changed: from the last commit before that date, or from nothing when the project is younger.
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const base = git('rev-list', '-1', `--before=${since}`, 'HEAD').trim() || EMPTY_TREE;
const changed = lines(
  git('diff', '--name-only', '--diff-filter=d', base, 'HEAD', '--', 'src', 'docs/specs'),
)
  .filter((f) => existsSync(join(root, f)))
  .map((file) => ({ file, content: read(file) }));
const areas = changedAreas(
  guides.filter((g) => g.file.startsWith('docs/specs/')),
  changed,
);
const before = new Map<string, number>();
const count = (text: string) => text.split('\n').length - 1;
const sources = files.filter((f) => /^(?:src|scripts)\/.*\.(?:tsx?|css)$/.test(f));
const known = new Set(lines(git('ls-tree', '-r', '--name-only', base)));
const long = longFiles(
  sources.map((file) => {
    const now = count(read(file));
    if (now > LONG_FILE && known.has(file)) before.set(file, count(git('show', `${base}:${file}`)));
    return { file, lines: now, before: before.get(file) ?? null };
  }),
);

const drift = [
  ...checks.filter((c) => c.failure).map((c) => `npm run ${c.script} fails:\n${c.failure}`),
  ...missing,
  ...unlisted.map((s) => `CLAUDE.md's table of commands leaves out npm run ${s}`),
  ...unnamed.map((s) => `${GUIDE} doesn't name /${s}`),
  ...unpictured.map((p) => `the page /${p} has no picture in tests/visual/screens.spec.ts`),
  ...(stalePage ? ["the guide's private page is older than the guide (/dl-deploy step 3)"] : []),
];
const row = (label: string, text: string) => console.log(`  ${`${label}:`.padEnd(15)}${text}`);
const found = (list: readonly string[], fine: string) =>
  list.length ? `${list.length} to look at` : fine;

console.log(`Drift audit of ${git('log', '-1', '--format=%h, %cs').trim()} (reads only)`);
for (const c of checks) row(c.label, c.failure ? 'FAILS' : 'passes');
row(
  'Guides',
  found(missing, `${guides.length} read; every file, command and skill they name exists`),
);
row('Commands', found(unlisted, "CLAUDE.md's table has them all"));
row('Skills', found(unnamed, `the guide names all ${skills.length}`));
row('Pictures', found(unpictured, 'every page has one'));
row('Guide page', page ? (stalePage ? 'STALE' : 'up to date') : 'not recorded on this Mac');
console.log(drift.length ? '\nDrift found:' : '\nNo drift found.');
for (const d of drift) console.log(`  - ${d.replaceAll('\n', '\n    ')}`);
console.log(`\nLong files, only to know (growth since ${since}):`);
for (const l of long) console.log(`  ${l}`);
console.log(`\nSpecs to compare with the code (changed since ${since}):`);
for (const a of areas)
  console.log(`  ${a.spec} (${a.files.length}): ${a.files.join(', ') || 'only the spec changed'}`);
if (!areas.length) console.log('  none');

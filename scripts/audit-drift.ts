// The drift audit (docs/runbook.md › Monthly health check): where the guides, the specs and the code stopped matching.
//   npm run audit:drift                                   the whole report (about 10 s)
//   npm run audit:drift -- --quick                        without the three checks the commit hook also runs
//   npm run audit:drift -- --compared <commit> <spec>…    remember that these were compared with the code at <commit>
// The report changes nothing and doesn't fail on what it finds. /dl-maintenance runs it, has a fresh reviewer compare
// the specs it lists with the code, then remembers them in <git common dir>/info/drift-audit.json. Rules in
// scripts/lib/drift.ts.
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readArgs, valueOptions } from './lib/cli-args.ts';
import {
  AT_ONCE,
  type Change,
  type Compared,
  dueAreas,
  isRecord,
  LONG_FILE,
  longFiles,
  lostLines,
  missingNames,
  NO_ID,
  pagesWithoutPicture,
  parseCompared,
  skillsNotIn,
  unlistedScripts,
} from './lib/drift.ts';
import { GUIDE, guideHash, infoFile, pagesFile, readPages } from './lib/pages.ts';

const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const git = (...args: string[]) =>
  // Names with accents as they are, not quoted and escaped.
  execFileSync('git', ['-C', root, '-c', 'core.quotepath=off', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 ** 2,
  });
const lines = (text: string) => text.split('\n').filter(Boolean);

// New files count before they're added; deleted ones don't.
const files = lines(git('ls-files', '--cached', '--others', '--exclude-standard')).filter((f) =>
  existsSync(join(root, f)),
);
const specs = files
  .filter((f) => /^docs\/specs\/[^/]+\.md$/.test(f))
  .map((file) => ({ file, content: read(file) }));

const comparedFile = infoFile(root, 'drift-audit.json');
const remembered = parseCompared(
  existsSync(comparedFile) ? readFileSync(comparedFile, 'utf8') : '{}',
);
const compared: Record<string, Compared> = remembered ?? {};
const commitOf = (name: string) =>
  spawnSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`], {
    encoding: 'utf8',
  }).stdout.trim();

const args = readArgs(process.argv.slice(2), valueOptions('--compared'));
const names = args.positionals.map((p) => p.value);
const asked = args.options.find((o) => o.name === '--compared');
const quick = args.options.some((o) => o.name === '--quick');
const usage = (problem: string): never => {
  console.error(
    `${problem}\nUsage: npm run audit:drift [-- --quick | -- --compared <commit> <spec>…]`,
  );
  process.exit(2);
};
const unknown = args.options.find((o) => !['--quick', '--compared'].includes(o.name));
if (unknown) usage(`Unknown option ${unknown.name}`);
if (asked) {
  const commit = asked.value ? commitOf(asked.value) : '';
  if (!commit) usage(`No commit "${asked.value}"`);
  const wrong = names.find((n) => n !== NO_ID && !specs.some((s) => s.file === n));
  if (wrong || !names.length) usage(wrong ? `No spec ${wrong}` : 'Which specs were compared?');
  // One time for all of them: which goes first next time doesn't depend on their order here.
  const at = new Date().toISOString();
  for (const n of names) compared[n] = { commit, at };
  writeFileSync(`${comparedFile}.new`, `${JSON.stringify(compared, null, 2)}\n`);
  renameSync(`${comparedFile}.new`, comparedFile);
  console.log(`Remembered as compared at ${commit.slice(0, 7)}: ${names.join(', ')}`);
  process.exit(0);
}
if (names.length) usage(`Unknown argument ${names[0]}`);

/** Runs an npm script; its output when it fails, else null. */
const check = (name: string) =>
  new Promise<string | null>((resolve) =>
    execFile('npm', ['run', '-s', name], { cwd: root, encoding: 'utf8' }, (error, out, err) =>
      resolve(error ? `${out}${err}`.trim() || error.message : null),
    ),
  );
const CHECKS = { trace: 'Traceability', lint: 'Layers, lint', 'check:design': 'Design' };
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

// What changed since a commit, with the lines it lost; since null: every file.
const seen = new Map<string | null, Change[]>();
const changesSince = (commit: string | null): Change[] => {
  const known = seen.get(commit);
  if (known) return known;
  const paths = ['src', 'docs/specs'];
  const lost =
    commit === null
      ? new Map(files.filter((f) => paths.some((p) => f.startsWith(`${p}/`))).map((f) => [f, '']))
      : lostLines(
          git(
            'diff',
            '-U0',
            '--no-renames',
            '--no-color',
            // Whatever diff.* settings this Mac's Git has.
            '--no-ext-diff',
            '--src-prefix=a/',
            '--dst-prefix=b/',
            commit,
            'HEAD',
            '--',
            ...paths,
          ),
        );
  const changes = [...lost].map(([file, gone]) => {
    const deleted = !existsSync(join(root, file));
    return { file, deleted, text: deleted ? gone : `${read(file)}\n${gone}` };
  });
  seen.set(commit, changes);
  return changes;
};
// A commit this clone no longer has counts as never compared.
const due = dueAreas(
  specs,
  Object.fromEntries(Object.entries(compared).filter(([, c]) => commitOf(c.commit))),
  changesSince,
);

// Long files, and their length a month ago (none in a younger project).
const monthAgo = git('rev-list', '-1', '--before=1 month ago', 'HEAD').trim();
const then = new Set(monthAgo ? lines(git('ls-tree', '-r', '--name-only', monthAgo)) : []);
const count = (text: string) => text.split('\n').length - 1;
const long = longFiles(
  files
    .filter((f) => /^(?:src|scripts)\/.*\.(?:tsx?|css)$/.test(f))
    .map((file) => {
      const now = count(read(file));
      const known = now > LONG_FILE && then.has(file);
      return { file, lines: now, before: known ? count(git('show', `${monthAgo}:${file}`)) : null };
    }),
);

const drift = [
  ...checks.filter((c) => c.failure).map((c) => `npm run ${c.script} fails:\n${c.failure}`),
  ...missing,
  ...unlisted.map((s) => `CLAUDE.md's table of commands leaves out npm run ${s}`),
  ...unnamed.map((s) => `${GUIDE} doesn't name /${s}`),
  ...unpictured.map((p) => `the page /${p} has no picture in tests/visual/screens.spec.ts`),
  ...(remembered
    ? []
    : [
        `${comparedFile} is damaged: every spec counts as never compared until the next --compared`,
      ]),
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
console.log('\nLong files, only to know (growth in a month):');
for (const l of long) console.log(`  ${l}`);
const now = due.slice(0, AT_ONCE);
console.log(
  due.length
    ? `\nTo compare with the code now (${now.length} of ${due.length} due):`
    : '\nNo spec to compare with the code: nothing changed since they were compared.',
);
for (const a of now) {
  const last = a.compared
    ? `compared at ${a.compared.commit.slice(0, 7)} on ${a.compared.at.slice(0, 10)}`
    : 'never compared';
  const name = a.name === NO_ID ? `${NO_ID}, source files that cite no ID` : a.name;
  const spec = a.specChanged ? '; the spec changed since' : '';
  console.log(`  ${name} (${last}${spec}): ${a.files.join(', ') || 'no source file changed'}`);
}
if (due.length > now.length)
  console.log(
    `Next time: ${due
      .slice(AT_ONCE)
      .map((a) => a.name)
      .join(', ')}`,
  );

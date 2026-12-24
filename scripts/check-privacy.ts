// Looks for personal data (docs/process.md § 10). Every mode also reads addresses decoded (`%20`, a query's `+`).
//   npm run check:privacy                 every tracked file, with its name (CI runs this); a private term in a name is
//                                         only noted
//   npm run check:privacy -- --staged     only the lines being committed, and the names of new and renamed files (the
//                                         pre-commit hook); a private term that the names in the last commit, or in a
//                                         commit being merged, picked or reverted, hold already is only noted
//   npm run check:privacy -- --history    the added lines and the names of new and renamed files of every commit
//                                         reachable from the given refs (default: HEAD), with messages; a private term
//                                         in a name is always a finding
//   npm run check:privacy -- --file <f>…  the given files, tracked or not (a rendered page before it is published),
//                                         also as a browser shows them (tags removed, `&amp;` and `%20`
//                                         decoded, a line break read as a space, and as nothing in an address);
//                                         `--file=<f>` works too. Another option, two modes, or a file name
//                                         without --file stops it (exit 2).
//   npm run check:privacy -- --guide <f>  the guide's private page: as --file, but a link may point to a file or folder
//                                         of this repository on GitHub, whose address holds the account's name. Only
//                                         there: the name anywhere else on the page is still a finding, and
//                                         so is every such link when the page has markup the guide never writes.
//                                         `--guide=<f>` works too.
// The private denylist (<git common dir>/info/privacy-denylist) is used when it exists.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  formatFindings,
  formatNotes,
  parseDenylist,
  PRIVATE,
  scanDiff,
  scanNames,
  scanPage,
  scanText,
  type Finding,
} from './lib/privacy.ts';
import { onlyGuideMarkup, repositoryUrl, withoutRepositoryLinks } from './lib/repo-links.ts';

const git = (args: string[]) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    stdio: ['ignore', 'pipe', 'inherit'],
  });

/** How a diff is asked for. The paths in it start with `a/` and `b/`, whatever the user's git settings say. */
const DIFF = ['-U0', '--no-color', '--no-ext-diff', '--text', '--src-prefix=a/', '--dst-prefix=b/'];
/** The names a change adds: new files, also empty or binary ones, and a renamed file's new name. */
const NEW_NAMES = ['--name-only', '-z', '--no-renames', '--diff-filter=A'];
/** The paths in the output of a git command with `-z`, which quotes none. */
const paths = (output: string) => output.split('\0').filter(Boolean);
const isTerm = (f: Finding) => f.rule === PRIVATE;
/**
 * The names the repository has before the commit being made: the last commit's, and those of the commits it brings in.
 * Git names these in a file while a merge (a line for each branch), a pick or a revert waits to be committed by hand; a
 * revert brings back what was there before its commit. Not the index's names: it also has files only announced
 * (`git add -N`). None before the first commit.
 */
function namesBefore(): string[] {
  const file = git(['rev-parse', '--git-path', 'MERGE_HEAD']).trim();
  const merged = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
  return ['HEAD', ...merged, 'CHERRY_PICK_HEAD', 'REVERT_HEAD^']
    .filter((c) => spawnSync('git', ['rev-parse', '-q', '--verify', c]).status === 0)
    .flatMap((c) => paths(git(['ls-tree', '-r', '-z', '--name-only', '--full-tree', c])));
}

const OPTIONS = ['--staged', '--history', '--file', '--guide'];
// `--file=<f>` is `--file <f>`, and so for `--guide`.
// An option it doesn't know stops it, rather than checking something else and passing.
const args = process.argv.slice(2).flatMap((a) => {
  const [, option, file] = /^(--file|--guide)=(.*)$/s.exec(a) ?? [];
  return option ? [option, file!] : [a];
});
const USAGE =
  'Use: npm run check:privacy [-- --staged | --history [<ref>…] | --file <f>… | --guide <f>]';
const refuse = (why: string) => {
  console.error(`${why}. ${USAGE}`);
  process.exit(2);
};
const unknown = args.filter((a) => a.startsWith('-') && !OPTIONS.includes(a));
if (unknown.length) refuse(`Unknown option ${unknown.join(' ')}`);
const given = OPTIONS.filter((o) => args.includes(o));
if (given.length > 1) refuse(`Give one of ${given.join(', ')}, not both`);
const mode =
  given[0] === '--staged'
    ? 'staged'
    : given[0] === '--history'
      ? 'history'
      : given[0] === '--file'
        ? 'file'
        : given[0] === '--guide'
          ? 'guide'
          : 'tree';
const refs = args.filter((a) => !a.startsWith('--'));
if (refs.includes('')) refuse('A file name is empty');
// A file name without --file would otherwise be ignored while the tracked files pass.
if (refs.length && (mode === 'tree' || mode === 'staged'))
  refuse(`${refs.join(' ')}: file names go after --file`);

const denylistFile = join(
  resolve(git(['rev-parse', '--git-common-dir']).trim()),
  'info',
  'privacy-denylist',
);
const denylist = existsSync(denylistFile) ? parseDenylist(readFileSync(denylistFile, 'utf8')) : [];

let findings: Finding[] = [];
/** Private terms in files' names that are only noted. */
let notes: Finding[] = [];
let scanned: string;
if (mode === 'staged') {
  const added = paths(git(['diff', '--cached', ...NEW_NAMES]));
  const before = namesBefore();
  // A term that the repository's names hold already isn't refused: every new file in such a folder would be.
  const held = new Set(
    scanNames(before, denylist)
      .filter(isTerm)
      .map((f) => f.hint),
  );
  const names = scanNames(added, denylist);
  const isNote = (f: Finding) => isTerm(f) && held.has(f.hint);
  notes = names.filter(isNote);
  findings = [
    ...names.filter((f) => !isNote(f)),
    ...scanDiff(git(['diff', '--cached', ...DIFF]), denylist),
  ];
  scanned = 'staged changes';
} else if (mode === 'history') {
  const revs = refs.length ? refs : ['HEAD'];
  const commits = git(['rev-list', ...revs])
    .split('\n')
    .filter(Boolean);
  for (const c of commits) {
    const short = c.slice(0, 7);
    const message = git(['log', '-1', '--format=%B', c]);
    findings.push(...scanText(`${short} (message)`, message, denylist));
    const names = paths(git(['show', '--format=', ...NEW_NAMES, c]));
    findings.push(...scanNames(names, denylist, `${short}:`));
    const patch = git(['show', '--format=', ...DIFF, c]);
    findings.push(...scanDiff(patch, denylist, `${short}:`));
  }
  const people = new Set(
    git(['log', '--format=%ae%n%ce', ...revs])
      .split('\n')
      .filter(Boolean),
  );
  console.log(`Author and committer emails in these commits: ${[...people].join(', ')}`);
  scanned = `${commits.length} commits`;
} else if (mode === 'file') {
  if (refs.length === 0) {
    console.error('Usage: npm run check:privacy -- --file <file>…');
    process.exit(2);
  }
  // `npm run` starts scripts in the project folder; a relative name is read from where it was typed (INIT_CWD).
  const from = process.env.INIT_CWD ?? process.cwd();
  for (const f of refs)
    findings.push(...scanPage(f, readFileSync(resolve(from, f), 'utf8'), denylist));
  scanned = refs.join(', ');
} else if (mode === 'guide') {
  if (refs.length !== 1) refuse('Give the one page of the guide');
  const page = refs[0]!;
  const html = readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), page), 'utf8');
  const repository = repositoryUrl(git(['remote', 'get-url', 'origin']));
  const tracked = paths(git(['ls-files', '-z']));
  const checked = repository ? withoutRepositoryLinks(html, repository, tracked) : html;
  findings = scanPage(page, checked, denylist);
  scanned = page;
  if (findings.length && !onlyGuideMarkup(html))
    console.error(
      "The page has markup the guide never writes (GUIDE_MARKUP in scripts/lib/repo-links.ts), so its links to the repository aren't let through.",
    );
} else {
  const files = paths(git(['ls-files', '-z']));
  // A term can be an ordinary name here (a collection called like one of the app's parts), so it doesn't stop the check.
  const names = scanNames(files, denylist);
  notes = names.filter(isTerm);
  findings = names.filter((f) => !isTerm(f));
  for (const f of files) {
    if (!existsSync(f)) continue;
    const buf = readFileSync(f);
    if (buf.includes(0)) continue; // binary
    findings.push(...scanText(f, buf.toString('utf8'), denylist));
  }
  scanned = `${files.length} files`;
}

const where = denylist.length ? ` (with ${denylist.length} private terms)` : '';
if (notes.length) {
  console.log(
    "Private terms in names the repository has already. Fine if ordinary; if it's a leak, rename it:",
  );
  console.log(formatNotes(notes));
}
// Where to look up a masked name. The path of a page given by hand isn't masked.
const LISTS: Partial<Record<typeof mode, string>> = {
  staged: 'git status',
  history: 'git show --name-only <commit>',
  tree: 'git ls-files',
};
const masked = [...findings, ...notes].some((f) => /…\(\d+\)/.test(f.file));
if (masked && LISTS[mode])
  console.log(
    `In a path, …(n) stands for a name of n characters that holds a finding; \`${LISTS[mode]}\` lists the names.`,
  );
if (findings.length) {
  console.error(`Personal data check: ${findings.length} finding(s) in ${scanned}${where}:`);
  console.error(formatFindings(findings));
  console.error(
    'Remove them (docs/process.md § 10). Placeholders: mac.tail1234.ts.net, someone@example.test.',
  );
  process.exit(1);
}
console.log(`Personal data check passed: ${scanned}${where}.`);

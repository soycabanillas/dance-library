// Looks for personal data (docs/process.md § 10). Every mode also reads addresses decoded (`%20`, a query's `+`).
//   npm run check:privacy                 every tracked file, with its name (CI runs this); a private term in a name is
//                                         only noted
//   npm run check:privacy -- --staged     only the lines being committed, and the names of new and renamed files (the
//                                         pre-commit hook); a private term that a name in the last commit, or in a
//                                         commit being merged, picked, reverted or rebased, holds is only noted. Git
//                                         doesn't say which commit `merge --squash` and `cherry-pick -n` bring in, so
//                                         after those its names count as new
//   npm run check:privacy -- --history    the added lines, new names and message of every commit reachable from the
//                                         given refs (default: HEAD)
//   npm run check:privacy -- --file <f>…  the given files, tracked or not (a rendered page before it is published),
//                                         also as a browser shows them (tags removed, `&amp;` and `%20`
//                                         decoded, a line break read as a space, and as nothing in an address);
//                                         `--file=<f>` works too. Another option, two modes, or a file name
//                                         without --file stops it (exit 2).
//   npm run check:privacy -- --guide <f>  the guide's private page: as --file, but a link may point to a file or folder
//                                         of this repository on GitHub, whose address holds the account's name. Only
//                                         there: the name anywhere else on the page is still a finding, and
//                                         so is any markup the guide never writes (a comment, `<xmp>`, a broken tag),
//                                         with every such link on that page.
//                                         `--guide=<f>` works too.
// The private denylist (<git common dir>/info/privacy-denylist) is used when it exists.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  formatFindings,
  parseDenylist,
  PRIVATE,
  scanDiff,
  scanMessage,
  scanNames,
  scanPage,
  scanText,
  type Finding,
} from './lib/privacy.ts';
import { foreignMarkup, repositoryUrl, withoutRepositoryLinks } from './lib/repo-links.ts';

const git = (args: string[]) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    stdio: ['ignore', 'pipe', 'inherit'],
  });

/** How a diff is asked for; accents in its paths as they are (otherwise `"Canci\\303\\263n"`). */
const diff = (command: string[]) =>
  git(['-c', 'core.quotePath=false', ...command, '-U0', '--no-color', '--no-ext-diff', '--text']);
/** The paths a git command lists. */
const paths = (args: string[]) =>
  git([...args, '-z'])
    .split('\0')
    .filter(Boolean);
/** The names a change adds: new files, also empty or binary ones, and a renamed file's new name. */
const newNames = (command: string[]) =>
  paths([...command, '--name-only', '--no-renames', '--diff-filter=A']);
/** A file in git's folder, such as its note of what a merge or a rebase is doing. */
const gitFile = (name: string) => git(['rev-parse', '--git-path', name]).trim();
/** The commits a name stands for: none for one that doesn't exist. */
const commitsOf = (name: string) =>
  spawnSync('git', ['rev-parse', '-q', '--revs-only', name], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter(Boolean);
/**
 * The names the repository has before the commit being made: the last commit's (none before the first one), and those
 * of what waits to be committed by hand. That is each branch being merged (git lists them in a file), a commit being
 * picked, what was there before one being reverted (every parent of a merge), and a commit being rebased: only during
 * the rebase, as git keeps `REBASE_HEAD` after it, and `rebase-apply` alone can also be `git am`.
 */
function namesBefore(): string[] {
  const merged = gitFile('MERGE_HEAD');
  const rebasing = ['rebase-merge', 'rebase-apply/rebasing'].some((f) => existsSync(gitFile(f)));
  const commits = new Set([
    ...commitsOf('HEAD'),
    ...(existsSync(merged) ? readFileSync(merged, 'utf8').split('\n').filter(Boolean) : []),
    ...commitsOf('CHERRY_PICK_HEAD'),
    ...commitsOf('REVERT_HEAD^@'),
    ...(rebasing ? commitsOf('REBASE_HEAD') : []),
  ]);
  return [...commits].flatMap((c) => paths(['ls-tree', '-r', '--name-only', '--full-tree', c]));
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
/** How many names hold each private term that is only noted. */
const notes = new Map<string, number>();
/** Takes the private terms that `isKnown` out of the findings in names: a term can also be an ordinary name. */
const noteTerms = (names: Finding[], isKnown: (term: string) => boolean) =>
  names.filter((f) => {
    if (f.rule !== PRIVATE || !isKnown(f.hint)) return true;
    notes.set(f.hint, (notes.get(f.hint) ?? 0) + 1);
    return false;
  });
let scanned: string;
if (mode === 'staged') {
  const known = new Set(scanNames(namesBefore(), denylist).map((f) => f.hint));
  const added = scanNames(newNames(['diff', '--cached']), denylist);
  findings = [
    ...noteTerms(added, (term) => known.has(term)),
    ...scanDiff(diff(['diff', '--cached']), denylist),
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
    findings.push(...scanMessage(short, message, denylist));
    findings.push(
      ...scanNames(newNames(['show', '--format=', c]), denylist, `${short}:`),
      ...scanDiff(diff(['show', '--format=', c]), denylist, `${short}:`),
    );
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
  const tracked = paths(['ls-files']);
  const checked = repository ? withoutRepositoryLinks(html, repository, tracked) : html;
  findings = scanPage(page, checked, denylist);
  const foreign = foreignMarkup(html);
  if (foreign)
    findings.unshift({
      file: page,
      rule: 'markup the guide never writes: take it out, or add it to GUIDE_MARKUP (scripts/lib/repo-links.ts); until then no link to the repository is let through',
      ...foreign,
    });
  scanned = page;
} else {
  const files = paths(['ls-files']);
  findings = noteTerms(scanNames(files, denylist), () => true);
  for (const f of files) {
    if (!existsSync(f)) continue;
    const buf = readFileSync(f);
    if (buf.includes(0)) continue; // binary
    findings.push(...scanText(f, buf.toString('utf8'), denylist));
  }
  scanned = `${files.length} files`;
}

const where = denylist.length ? ` (with ${denylist.length} private terms)` : '';
if (notes.size)
  console.log(
    `Private terms in files' names, not refused because they can be ordinary names; rename a real leak: ${[
      ...notes,
    ]
      .map(([term, names]) => `${term} (${names})`)
      .join(', ')}.`,
  );
if (findings.length) {
  console.error(`Personal data check: ${findings.length} finding(s) in ${scanned}${where}:`);
  console.error(formatFindings(findings));
  if (findings.some((f) => f.file.includes('…(')))
    console.error(
      '…(n) is a path of n characters that holds a finding: look in `git status`, `git ls-files` or `git show --name-only <commit>`.',
    );
  console.error(
    'Remove them (docs/process.md § 10). Placeholders: mac.tail1234.ts.net, someone@example.test.',
  );
  process.exit(1);
}
console.log(`Personal data check passed: ${scanned}${where}.`);

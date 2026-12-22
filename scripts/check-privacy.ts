// Looks for personal data (docs/process.md § 10).
//   npm run check:privacy                 every tracked file (CI runs this)
//   npm run check:privacy -- --staged     only the lines being committed (the pre-commit hook)
//   npm run check:privacy -- --history    every commit reachable from the given refs (default: HEAD), with messages
//   npm run check:privacy -- --file <f>…  the given files, tracked or not (a rendered page before it is published),
//                                         also as a browser shows them (tags removed, `&amp;` decoded, a line
//                                         break read as a space), and its addresses as a browser reads them (`%20` and
//                                         `+` decoded, also twice, line breaks dropped);
//                                         `--file=<f>` works too. Another option, two modes, or a file name
//                                         without --file stops it (exit 2).
//   npm run check:privacy -- --guide <f>  the guide's private page: as --file, but a link may point to a file or folder
//                                         of this repository on GitHub, whose address holds the account's name. Only
//                                         there: the name anywhere else on the page is still a finding, and
//                                         so is any markup the guide never writes (a comment, `<xmp>`, a broken tag),
//                                         with every such link on that page.
//                                         `--guide=<f>` works too.
// The private denylist (<git common dir>/info/privacy-denylist) is used when it exists.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  formatFindings,
  parseDenylist,
  scanDiff,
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
let scanned: string;
if (mode === 'staged') {
  findings = scanDiff(
    git(['diff', '--cached', '-U0', '--no-color', '--no-ext-diff', '--text']),
    denylist,
  );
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
    const patch = git(['show', '--format=', '-U0', '--no-color', '--no-ext-diff', '--text', c]);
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
  const tracked = git(['ls-files', '-z']).split('\0').filter(Boolean);
  const checked = repository ? withoutRepositoryLinks(html, repository, tracked) : html;
  findings = scanPage(page, checked, denylist);
  const foreign = foreignMarkup(html);
  if (foreign)
    findings.unshift({
      file: page,
      rule: "markup the guide never writes, so its links to the repository aren't let through (GUIDE_MARKUP in scripts/lib/repo-links.ts)",
      ...foreign,
    });
  scanned = page;
} else {
  const files = git(['ls-files', '-z']).split('\0').filter(Boolean);
  for (const f of files) {
    if (!existsSync(f)) continue;
    const buf = readFileSync(f);
    if (buf.includes(0)) continue; // binary
    findings.push(...scanText(f, buf.toString('utf8'), denylist));
  }
  scanned = `${files.length} files`;
}

const where = denylist.length ? ` (with ${denylist.length} private terms)` : '';
if (findings.length) {
  console.error(`Personal data check: ${findings.length} finding(s) in ${scanned}${where}:`);
  console.error(formatFindings(findings));
  console.error(
    'Remove them (docs/process.md § 10). Placeholders: mac.tail1234.ts.net, someone@example.test.',
  );
  process.exit(1);
}
console.log(`Personal data check passed: ${scanned}${where}.`);

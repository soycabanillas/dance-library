// Refreshes the private denylist that the privacy check uses (docs/process.md § 10), from what only this Mac knows:
// collection names, owners and links, account names (read from the running app's API, GET only), the phone-access
// address and sign-in, and the Mac's and devices' Tailscale names (`tailscale status --json`, read only).
//   npm run privacy:refresh            writes <git common dir>/info/privacy-denylist; prints counts, never the terms
//   npm run privacy:refresh -- --show  also prints the terms it has something to say about: those skipped because
//                                      the repository already contains them, and the others it counts
// The file stays outside the repository. Terms already in the tracked files, as the check would find them, are not
// added (they would block every commit touching those lines): they are listed for a person to check, since they may
// be generic words or a leak.
// When the app or Tailscale doesn't answer, the terms the file had stay, with what the other one says, and it ends
// with exit code 1: run it again once both answer. While one is off for good (Tailscale signed out), every run ends
// so and only adds: names that are gone are taken out by hand, between the BEGIN and END lines of the file.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { refreshedDenylist, SELF_FILES, termsIn, type RefreshSources } from './lib/privacy.ts';
import { getJson, production, ROOT } from './lib/ops.ts';

const SHOW = process.argv.includes('--show');
const git = (args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

function tailscale(): RefreshSources['tailscale'] {
  for (const bin of [
    'tailscale',
    '/usr/local/bin/tailscale',
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  ]) {
    try {
      return JSON.parse(
        execFileSync(bin, ['status', '--json'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }),
      ) as RefreshSources['tailscale'];
    } catch {
      // try the next place
    }
  }
  return null;
}

/**
 * Which of some terms the tracked files hold, read as the check reads a text: in the files the check reads, and in
 * its own two, which it skips. Binary files aren't read, as in the check: a short term is in one by chance. Nor are
 * the files' names, on purpose: a term in one stays in the list, and the check notes that name.
 */
function held(terms: string[]): { checked: string[]; self: string[] } {
  const checked = new Set<string>();
  const self = new Set<string>();
  if (terms.length)
    for (const f of git(['ls-files', '-z']).split('\0').filter(Boolean)) {
      if (!existsSync(join(ROOT, f))) continue;
      const buf = readFileSync(join(ROOT, f));
      if (buf.includes(0)) continue;
      const into = SELF_FILES.includes(f) ? self : checked;
      for (const term of termsIn(buf.toString('utf8'), terms)) into.add(term);
    }
  return { checked: [...checked], self: [...self] };
}

const { port } = production();
const base = `http://127.0.0.1:${port}`;
const [overview, accounts, phones] = await Promise.all([
  getJson<RefreshSources['overview']>(`${base}/api/collections`),
  getJson<RefreshSources['accounts']>(`${base}/api/accounts`),
  getJson<RefreshSources['phones']>(`${base}/api/phones`),
]);

const file = join(
  resolve(ROOT, git(['rev-parse', '--git-common-dir'])),
  'info',
  'privacy-denylist',
);
const { text, terms, skipped, inOwnFiles, ownHeld, keptHeld, unanswered } = refreshedDenylist(
  existsSync(file) ? readFileSync(file, 'utf8') : '',
  { overview, accounts, phones, tailscale: tailscale() },
  held,
);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, text, { mode: 0o600 });
console.log(`Privacy denylist refreshed: ${terms.length} term(s) in ${file}.`);
/** A count with what to do about it; the terms themselves only with --show. */
const note = (list: string[], what: string) => {
  if (!list.length) return;
  console.log(`${list.length} term(s) ${what}`);
  if (SHOW) for (const t of list) console.log(`  - ${t}`);
};
note(
  skipped,
  'already appear in the repository and were not added. Check each one: a generic word is fine; a real name, ' +
    'account or address is a leak to remove (docs/process.md § 10).',
);
note(
  inOwnFiles,
  `appear only in the check's own files (${SELF_FILES.join(', ')}), which it does not read. They were added; ` +
    'check each one there: a made-up word is fine, a real name is a leak to remove.',
);
note(
  ownHeld,
  'you wrote in the list yourself appear in the repository (capitals and the accents of Latin letters make no difference): the check ' +
    'refuses those lines. Take a generic word out of the list; remove a real leak.',
);
note(
  keptHeld,
  'kept from the last refresh appear in the repository: the check refuses those lines until a refresh that the ' +
    'app and Tailscale both answer sorts them out.',
);
if (!SHOW && skipped.length + inOwnFiles.length + ownHeld.length + keptHeld.length)
  console.log('  Run with --show to list them (on this Mac only; never paste them into GitHub).');
if (unanswered.includes('the app'))
  console.error(
    `! The app on port ${port} did not answer in full: some collection or account names may be missing.`,
  );
if (unanswered.includes('Tailscale'))
  console.error(
    '! tailscale status did not answer, or Tailscale is not running or signed in: its names may be missing.',
  );
if (unanswered.length) {
  console.error(
    'The terms the list had were kept, so nothing is missing from it, but new names may be. Run it again once ' +
      `${unanswered.join(' and ')} answer${unanswered.length > 1 ? '' : 's'}.`,
  );
  console.error(
    'If one of them is off for good, names that are gone stay in the list: take them out by hand, between the ' +
      'BEGIN and END lines of the file (docs/process.md § 10).',
  );
  process.exit(1);
}

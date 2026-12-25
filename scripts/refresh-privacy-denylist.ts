// Refreshes the private denylist that the privacy check uses (docs/process.md § 10), from what only this Mac knows:
// collection names, owners and links, account names (read from the running app's API, GET only), the phone-access
// address and sign-in, and the Mac's and devices' Tailscale names (`tailscale status --json`, read only).
//   npm run privacy:refresh            writes <git common dir>/info/privacy-denylist; prints counts, never the terms
//   npm run privacy:refresh -- --show  also prints the terms skipped because the repository already contains them
// The file stays outside the repository. Terms already in the tracked files, as the check would find them, are not
// added (they would block every commit touching those lines): they are listed for a person to check, since they may
// be generic words or a leak.
// When the app or Tailscale doesn't answer, the terms the file had stay, with what the other one says, and it ends
// with exit code 1: run it again once both answer.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { refreshedDenylist, termsIn, type RefreshSources } from './lib/privacy.ts';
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

/** The terms that the tracked files hold, read as the check reads a text; every file, also those the check skips. */
function inRepository(terms: string[]): string[] {
  const found = new Set<string>();
  for (const f of git(['ls-files', '-z']).split('\0').filter(Boolean)) {
    if (!existsSync(join(ROOT, f))) continue;
    for (const term of termsIn(readFileSync(join(ROOT, f)).toString('utf8'), terms))
      found.add(term);
  }
  return terms.filter((t) => found.has(t));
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
const { text, terms, skipped, ownHeld, unanswered } = refreshedDenylist(
  existsSync(file) ? readFileSync(file, 'utf8') : '',
  { overview, accounts, phones, tailscale: tailscale() },
  inRepository,
);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, text, { mode: 0o600 });
console.log(`Privacy denylist refreshed: ${terms.length} term(s) in ${file}.`);
if (skipped.length) {
  console.log(
    `${skipped.length} term(s) already appear in the repository and were not added. Check each one: a generic word ` +
      'is fine; a real name, account or address is a leak to remove (docs/process.md § 10).',
  );
  if (SHOW) for (const t of skipped) console.log(`  - ${t}`);
  else
    console.log('  Run with --show to list them (on this Mac only; never paste them into GitHub).');
}
if (ownHeld.length) {
  console.log(
    `${ownHeld.length} term(s) you wrote in the list yourself appear in the repository (capitals and accents make ` +
      'no difference): the check refuses those lines. Take a generic word out of the list; remove a real leak.',
  );
  if (SHOW) for (const t of ownHeld) console.log(`  - ${t}`);
}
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
  process.exit(1);
}

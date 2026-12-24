// Refreshes the private denylist that the privacy check uses (docs/process.md § 10), from what only this Mac knows:
// collection names, owners and links, account names (read from the running app's API, GET only), the phone-access
// address and sign-in, and the Mac's and devices' Tailscale names (`tailscale status --json`, read only).
//   npm run privacy:refresh            writes <git common dir>/info/privacy-denylist; prints counts, never the terms
//   npm run privacy:refresh -- --show  also prints the terms that the repository already contains
// The file stays outside the repository. Terms already in the tracked files are not added (they would block every
// commit touching those lines): they are listed for a person to check, since they may be generic words or a leak. Terms
// that only the name of a tracked file holds are added as `text only: …` and listed too: the check still looks for them
// in every text, but not in files' names, where it would refuse the repository.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { denylistTerms, mergeDenylist, TEXT_ONLY, termsInNames } from './lib/privacy.ts';
import { getJson, production, ROOT } from './lib/ops.ts';

const SHOW = process.argv.includes('--show');
const git = (args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

interface Overview {
  collections: {
    name: string;
    owner: string | null;
    url: string;
    webUrl: string;
    origin: string;
  }[];
}
interface Account {
  accountKey: string;
  accountName: string;
}
interface Phones {
  host: string | null;
  login: string | null;
}
interface TailscaleNode {
  HostName?: string;
  DNSName?: string;
}
interface TailscaleStatus {
  Self?: TailscaleNode;
  Peer?: Record<string, TailscaleNode>;
  MagicDNSSuffix?: string;
  User?: Record<string, { LoginName?: string; DisplayName?: string }>;
}

function tailscale(): TailscaleStatus | null {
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
      ) as TailscaleStatus;
    } catch {
      // try the next place
    }
  }
  return null;
}

const { port } = production();
const base = `http://127.0.0.1:${port}`;
const [overview, accounts, phones] = await Promise.all([
  getJson<Overview>(`${base}/api/collections`),
  getJson<Account[]>(`${base}/api/accounts`),
  getJson<Phones>(`${base}/api/phones`),
]);
const ts = tailscale();
if (!overview)
  console.warn(
    `! The app on port ${port} did not answer: collection and account names are not included.`,
  );
if (!ts) console.warn('! tailscale status did not answer: Tailscale names are not included.');

const candidates: (string | null | undefined)[] = [];
for (const c of overview?.collections ?? []) {
  if (c.origin === 'account' && !c.owner) continue; // the built-in lists (Liked videos, Watch later, Saved)
  candidates.push(c.name, c.owner, c.url, c.webUrl);
}
for (const a of accounts ?? []) candidates.push(a.accountName, a.accountKey);
candidates.push(phones?.host, phones?.login);
if (ts) {
  for (const node of [ts.Self, ...Object.values(ts.Peer ?? {})])
    candidates.push(node?.HostName, node?.DNSName);
  candidates.push(ts.MagicDNSSuffix);
  for (const u of Object.values(ts.User ?? {})) candidates.push(u.LoginName, u.DisplayName);
}
const terms = denylistTerms(candidates);

// Terms the tracked files already contain go to the review list instead.
const tracked = git(['ls-files', '-z']).split('\0').filter(Boolean);
const texts = tracked
  .map((f) => join(ROOT, f))
  .filter((f) => existsSync(f))
  .map((f) => readFileSync(f).toString('utf8').toLowerCase());
const inRepo = terms.filter((t) => texts.some((text) => text.includes(t.toLowerCase())));
const fresh = terms.filter((t) => !inRepo.includes(t));
const inNames = termsInNames(tracked, fresh);
const lines = fresh.map((t) => (inNames.includes(t) ? TEXT_ONLY + t : t));

const file = join(
  resolve(ROOT, git(['rev-parse', '--git-common-dir'])),
  'info',
  'privacy-denylist',
);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, mergeDenylist(existsSync(file) ? readFileSync(file, 'utf8') : '', lines), {
  mode: 0o600,
});
console.log(`Privacy denylist refreshed: ${fresh.length} term(s) in ${file}.`);
if (inRepo.length) {
  console.log(
    `${inRepo.length} term(s) already appear in the repository and were not added. Check each one: a generic word ` +
      'is fine; a real name, account or address is a leak to remove (docs/process.md § 10).',
  );
  if (SHOW) for (const t of inRepo) console.log(`  - ${t}`);
  else
    console.log('  Run with --show to list them (on this Mac only; never paste them into GitHub).');
}
if (inNames.length) {
  console.log(
    `${inNames.length} term(s) are in the name of a tracked file: the check looks for them in texts only. Check each ` +
      'one: a generic name is fine; a real one is a leak to remove (docs/process.md § 10).',
  );
  if (SHOW) for (const t of inNames) console.log(`  - ${t}`);
  else
    console.log('  Run with --show to list them (on this Mac only; never paste them into GitHub).');
}

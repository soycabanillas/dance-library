// Personal-data patterns (docs/process.md § 10). Used by the pre-commit hook on staged lines, by
// `npm run check:privacy` on the whole tree (CI) and by `--history` before a first push. No I/O here.
//
// Two kinds of rules:
// - generic patterns that are never right in this repository (tokens, cookie values, real-looking Tailscale names,
//   email addresses outside test domains);
// - a private denylist of your own terms (collection names, usernames, the Mac's name), kept outside the repository
//   in `<git common dir>/info/privacy-denylist`, one term per line, `#` for comments.
//
// Reports never print the matched text in full, so CI logs don't repeat what they found.

export interface Finding {
  file: string;
  line: number;
  rule: string;
  /** The match with most of it masked: `ghp_…(40)`. */
  hint: string;
}

interface Rule {
  name: string;
  re: RegExp;
  /** Returns true when this particular match is fine (a placeholder, a test domain). */
  allow?: (m: RegExpExecArray) => boolean;
}

/** Placeholder tailnet labels used in docs and tests (`mac.tail1234.ts.net`). */
const PLACEHOLDER_TAILNETS = new Set([
  'tail1',
  'tail1234',
  'tailnet-example',
  'other-tailnet',
  'example',
  'tailnet',
]);

/** Email domains that are never anyone's: RFC 2606/6761 names and GitHub's no-reply addresses. */
function isSafeEmail(local: string, domain: string): boolean {
  const d = domain.toLowerCase();
  if (/(^|\.)(test|invalid|example|localhost)$/.test(d)) return true;
  if (/^example\.(com|org|net)$/.test(d)) return true;
  if (d === 'users.noreply.github.com') return true;
  if (d === 'anthropic.com' && local.toLowerCase() === 'noreply') return true;
  if (d === 'github.com' && local === 'git') return true;
  return false;
}

export const RULES: readonly Rule[] = [
  {
    name: 'Tailscale name',
    re: /\b[a-z0-9-]+\.([a-z0-9-]+)\.ts\.net\b/gi,
    allow: (m) => PLACEHOLDER_TAILNETS.has(m[1]!.toLowerCase()),
  },
  { name: 'Tailscale tailnet', re: /\btail[0-9a-f]{5,}\b/gi },
  {
    name: 'email address',
    re: /\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g,
    allow: (m) => isSafeEmail(m[1]!, m[2]!),
  },
  { name: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g },
  { name: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: 'AWS key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Google key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  {
    name: 'cookie value',
    re: /\b(?:sessionid|ds_user_id|csrftoken|SAPISID|APISID|LOGIN_INFO|__Secure-[0-9A-Za-z]*PSID[A-Za-z]*)\b["']?\s*[=:\t,]\s*["']?[A-Za-z0-9%._:/+-]{20,}/g,
  },
  {
    name: 'cookie file line',
    re: /^\S*\.(?:instagram|youtube|google|facebook|tiktok)\.com\t(?:TRUE|FALSE)\t/gim,
  },
];

/** Files allowed to contain the patterns themselves. */
export const SELF_FILES: readonly string[] = [
  'scripts/lib/privacy.ts',
  'tests/unit/privacy.test.ts',
];

function mask(s: string): string {
  return s.length <= 4 ? '…' : `${s.slice(0, 3)}…(${s.length})`;
}

/** Reads the private denylist: one term per line, `#` comments, blank lines ignored, terms of 3+ characters. */
export function parseDenylist(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 3 && !l.startsWith('#'));
}

/** Scans lines of one file. `lines` pairs each line's text with its number in the file. */
export function scanLines(
  file: string,
  lines: Iterable<{ n: number; text: string }>,
  denylist: readonly string[] = [],
): Finding[] {
  if (SELF_FILES.includes(file)) return [];
  const findings: Finding[] = [];
  const terms = denylist.map((t) => t.toLowerCase());
  for (const { n, text } of lines) {
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.re.exec(text)) !== null) {
        if (!rule.allow?.(m)) findings.push({ file, line: n, rule: rule.name, hint: mask(m[0]) });
        if (m[0].length === 0) rule.re.lastIndex++;
      }
    }
    const lower = text.toLowerCase();
    for (let i = 0; i < terms.length; i++)
      if (lower.includes(terms[i]!))
        findings.push({ file, line: n, rule: 'private denylist', hint: `term #${i + 1}` });
  }
  return findings;
}

/** Scans a whole file's text. */
export function scanText(file: string, text: string, denylist: readonly string[] = []): Finding[] {
  return scanLines(
    file,
    text.split('\n').map((t, i) => ({ n: i + 1, text: t })),
    denylist,
  );
}

/**
 * Scans the added lines of a unified diff (`git diff -U0`, `git log -p`). Lines of files in `SELF_FILES` are skipped.
 * `label` prefixes the file name, for example with the commit it came from.
 */
export function scanDiff(diff: string, denylist: readonly string[] = [], label = ''): Finding[] {
  const findings: Finding[] = [];
  let file = '';
  let n = 0;
  let batch: { n: number; text: string }[] = [];
  const flush = () => {
    if (file && batch.length)
      findings.push(
        ...scanLines(file, batch, denylist).map((f) => ({ ...f, file: label + f.file })),
      );
    batch = [];
  };
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      flush();
      file = line === '+++ /dev/null' ? '' : line.slice(4).replace(/^b\//, '');
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      n = Number(hunk[1]);
      continue;
    }
    if (line.startsWith('+') && file) batch.push({ n: n++, text: line.slice(1) });
    else if (line.startsWith(' ')) n++;
  }
  flush();
  return findings;
}

export function formatFindings(findings: readonly Finding[]): string {
  return findings.map((f) => `  ${f.file}:${f.line}  ${f.rule}  ${f.hint}`).join('\n');
}

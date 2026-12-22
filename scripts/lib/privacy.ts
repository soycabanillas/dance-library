// Personal-data patterns (docs/process.md § 10). Used by the pre-commit hook on staged lines, by
// `npm run check:privacy` on the whole tree (CI) and by `--history` before a first push. No I/O here.
//
// Two kinds of rules:
// - generic patterns that are never right in this repository (tokens, cookie values, real-looking Tailscale names,
//   email addresses outside test domains);
// - a private denylist of your own terms (collection names, usernames, the Mac's name), kept outside the repository
//   in `<git common dir>/info/privacy-denylist`, one term per line, `#` for comments.
//
// Each line is read as written and with its addresses decoded (`%C3%B3`, a query's `+`); a page also as shown.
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

/**
 * Text as it's compared: without the characters nobody sees (soft hyphens, zero-width spaces, direction marks, emoji
 * selectors), each accent on its letter, and typographic spaces, dashes, apostrophes and quotes as the plain ones.
 */
const plain = (text: string) =>
  text
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(/[‘’‛ʼ´′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .normalize('NFKC')
    .replace(/[\p{Pd}\u2212]/gu, '-');

/** A term, or the text it's looked for in: also any run of spaces or tabs as one space, and small letters. */
const comparable = (text: string) => plain(text).replace(/\s+/g, ' ').toLowerCase();

/** The `%XX` of a text decoded as UTF-8. A `%` that isn't one stays, and bytes that aren't text don't hide the rest. */
const percentDecoded = (text: string) =>
  text.replace(/(?:%[0-9a-f]{2})+/gi, (bytes) =>
    new TextDecoder().decode(Buffer.from(bytes.replaceAll('%', ''), 'hex')),
  );

/** A text with each `+` in an address's query (after its `?`) as the space it stands for. */
const spacedQueries = (text: string) =>
  text.replace(/\?\S+/g, (query) => query.replaceAll('+', ' '));

/**
 * A text, and the other ways to read the addresses in it: its `%XX` decoded as a browser does, and again while there
 * are more, for an address inside another one (`%25C3`); then the same with the `+` of a query as a space. That is read
 * before each decoding (which can put a space in the query, its end here) and after it (the `+` of an address inside
 * another one is written `%2B`), so a real plus in a query is also read as a space: one finding too many, not one less.
 */
function addressReadings(text: string): string[] {
  const found = new Set([text]);
  for (const read of [(t: string) => t, spacedQueries]) {
    let now = text;
    let last: string;
    do {
      last = now;
      found.add(read(now));
      now = percentDecoded(read(now));
    } while (now !== last);
  }
  return [...found];
}

/** A match masked as it reads decoded, so it has one mask in every reading of its line. */
const hintOf = (match: string) => mask(addressReadings(match).at(-1)!);

/** Scans lines of one file. `lines` pairs each line's text with its number in the file. */
export function scanLines(
  file: string,
  lines: Iterable<{ n: number; text: string }>,
  denylist: readonly string[] = [],
): Finding[] {
  if (SELF_FILES.includes(file)) return [];
  const findings: Finding[] = [];
  const terms = denylist.map(comparable);
  for (const { n, text: written } of lines) {
    const text = plain(written);
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.re.exec(text)) !== null) {
        if (!rule.allow?.(m)) findings.push({ file, line: n, rule: rule.name, hint: hintOf(m[0]) });
        if (m[0].length === 0) rule.re.lastIndex++;
      }
    }
    const lower = comparable(text);
    for (let i = 0; i < terms.length; i++)
      if (lower.includes(terms[i]!))
        findings.push({ file, line: n, rule: 'private denylist', hint: `term #${i + 1}` });
  }
  return findings;
}

/** The findings in lines given in several readings: what more than one of them shows on a line is reported once. */
function scanReadings(
  file: string,
  lines: Iterable<{ n: number; text: string }>,
  denylist: readonly string[],
): Finding[] {
  const seen = new Set<string>();
  return scanLines(file, lines, denylist).filter((f) => {
    const key = JSON.stringify([f.line, f.rule, f.hint]);
    return !seen.has(key) && seen.add(key);
  });
}

/** A line of a file, a diff or a commit message, as written and with its addresses decoded. */
const lineReadings = (n: number, line: string) =>
  addressReadings(line).map((text) => ({ n, text }));

/** Scans a whole file's text. */
export function scanText(file: string, text: string, denylist: readonly string[] = []): Finding[] {
  return scanReadings(
    file,
    text.split('\n').flatMap((t, i) => lineReadings(i + 1, t)),
    denylist,
  );
}

/** HTML's names are case-sensitive: `&rarr;` is →, `&Rarr;` is ↠. */
const ENTITIES = new Map(
  Object.entries({
    amp: '&',
    AMP: '&',
    lt: '<',
    LT: '<',
    gt: '>',
    GT: '>',
    quot: '"',
    QUOT: '"',
    apos: "'",
    commat: '@',
    period: '.',
    plus: '+',
    percnt: '%',
    quest: '?',
    equals: '=',
    Tab: '\t',
    NewLine: '\n',
    lowbar: '_',
    hyphen: '\u2010',
    colon: ':',
    sol: '/',
    nbsp: ' ',
    ensp: ' ',
    emsp: ' ',
    thinsp: ' ',
    shy: '\u00ad',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    ndash: '–',
    mdash: '—',
    hellip: '…',
    middot: '·',
    bull: '•',
    times: '×',
    larr: '←',
    rarr: '→',
    szlig: 'ß',
    aelig: 'æ',
    AElig: 'Æ',
    oelig: 'œ',
    OElig: 'Œ',
    oslash: 'ø',
    Oslash: 'Ø',
    lstrok: 'ł',
    Lstrok: 'Ł',
  }),
);
/** `eacute`, `Ntilde`: each accent as a combining character, and the letters HTML has a name with it for. */
const ACCENTS = new Map<string, [accent: string, letters: string]>(
  Object.entries({
    grave: ['\u0300', 'AaEeIiOoUu'],
    acute: ['\u0301', 'AaCcEegIiLlNnOoRrSsUuYyZz'],
    circ: ['\u0302', 'AaCcEeGgHhIiJjOoSsUuWwYy'],
    tilde: ['\u0303', 'AaIiNnOoUu'],
    macr: ['\u0304', 'AaEeIiOoUu'],
    breve: ['\u0306', 'AaGgUu'],
    dot: ['\u0307', 'CcEeGgIZz'],
    uml: ['\u0308', 'AaEeIiOoUuYy'],
    ring: ['\u030a', 'AaUu'],
    dblac: ['\u030b', 'OoUu'],
    caron: ['\u030c', 'CcDdEeLlNnRrSsTtZz'],
    cedil: ['\u0327', 'CcGKkLlNnRrSsTt'],
    ogon: ['\u0328', 'AaEeIiUu'],
  }),
);

/** The character a reference names, or undefined for a name it doesn't know. */
function namedCharacter(name: string): string | undefined {
  const [accent, letters] = ACCENTS.get(name.slice(1)) ?? [];
  if (accent && letters?.includes(name[0]!)) return (name[0]! + accent).normalize('NFC');
  return ENTITIES.get(name);
}

/** The rest of a tag after its name, as a browser reads it: a `>` in quotes doesn't end it. */
const REST = `(?:(?:"[^"]*"|'[^']*'|[^'">])*|[^>]*)>`;
const TAG = new RegExp(`<!--[\\s\\S]*?-->|<${REST}`, 'g');
/** Tags that separate what they hold from its neighbours (cells, paragraphs, items). */
const BLOCK_TAG = new RegExp(
  `</?(?:p|div|li|ul|ol|tr|td|th|table|thead|tbody|h[1-6]|br|pre|blockquote|nav|header|main|button)\\b${REST}`,
  'gi',
);

/** A numeric reference's character: as in a browser, 128 to 159 are Windows' (`&#146;` is ’). */
function numberedCharacter(code: number): string | undefined {
  if (code >= 0x80 && code <= 0x9f)
    return new TextDecoder('windows-1252').decode(Uint8Array.of(code));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : undefined;
}

/**
 * HTML's character references as text: numeric ones with or without their `;`, accented letters and the common named
 * ones. A name it doesn't know stays as written.
 */
export function decodeEntities(html: string): string {
  return html.replace(
    /&(?:#x([0-9a-f]+);?|#(\d+);?|([a-z]+);)/gi,
    (m, hex?: string, dec?: string, name?: string) => {
      if (name !== undefined) return namedCharacter(name) ?? m;
      return numberedCharacter(hex !== undefined ? Number.parseInt(hex, 16) : Number(dec)) ?? m;
    },
  );
}

/**
 * HTML as the browser shows it: tags removed and references decoded. A mark keeps blocks (cells, paragraphs) apart, so
 * the end of one and the start of the next don't make a term; a line break and a button sit in a line of text.
 */
const shownText = (html: string) =>
  decodeEntities(
    html
      .replace(BLOCK_TAG, (tag) => (/^<\/?(?:br|button)\b/i.test(tag) ? ' ' : ' \0 '))
      .replace(TAG, ''),
  );

/**
 * A text as written, with its references decoded (a tag's attributes: `alt`, `title`), and as shown; the last two also
 * with their addresses decoded (`%XX`, a query's `+`).
 */
const readings = (html: string) => {
  const read = [decodeEntities(html), shownText(html)];
  return [html, ...read.flatMap(addressReadings)];
};

/**
 * The start of an attribute that holds an address, with its value. The value is only looked at, not taken, so an
 * unclosed quote before a link doesn't hide it; it may lack its end, as in a page read up to a line.
 */
const ADDRESS =
  /\b(?:href|src|action|formaction|poster|cite|data)\s*=\s*(?=(?:"([^"]*)|'([^']*)|([^\s"'>]+)))/gi;

/** A page's addresses as a browser reads them: it drops the line breaks and tabs in them. */
const addresses = (html: string) =>
  [...html.matchAll(ADDRESS)]
    .map((m) => decodeEntities(m[1] ?? m[2] ?? m[3]!).replace(/[\t\n\r]/g, ''))
    .flatMap(addressReadings);

/** The same readings of a whole page on one line, a line break read as a space; and its addresses. */
const onOneLine = (html: string) =>
  [...readings(html), ...addresses(html)].map((text) => ({
    n: 1,
    text: text.replace(/\s+/g, ' '),
  }));

/**
 * Scans a rendered HTML page (`check:privacy --file`) as written, decoded, and as the browser shows it, so a term
 * split by escaping (`&amp;`, `&#39;`), also in an attribute, or by inline markup (`<strong>`) is still found; then
 * the whole page on one line, for a term wrapped over two, and its addresses without their line breaks. Those are
 * reported at the line they end on.
 */
export function scanPage(file: string, html: string, denylist: readonly string[] = []): Finding[] {
  const lines = html.split('\n');
  const same = (a: Finding) => (b: Finding) => a.rule === b.rule && a.hint === b.hint;
  const found = scanReadings(
    file,
    lines.flatMap((t, i) => readings(t).map((text) => ({ n: i + 1, text }))),
    denylist,
  );
  for (const f of scanLines(file, onOneLine(html), denylist)) {
    if (found.some(same(f))) continue;
    const end = lines.findIndex((_l, i) =>
      scanLines(file, onOneLine(lines.slice(0, i + 1).join('\n')), denylist).some(same(f)),
    );
    found.push({ ...f, line: end + 1 });
  }
  return found.sort((a, b) => a.line - b.line);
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
        ...scanReadings(file, batch, denylist).map((f) => ({ ...f, file: label + f.file })),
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
    if (line.startsWith('+') && file) batch.push(...lineReadings(n++, line.slice(1)));
    else if (line.startsWith(' ')) n++;
  }
  flush();
  return findings;
}

export function formatFindings(findings: readonly Finding[]): string {
  return findings.map((f) => `  ${f.file}:${f.line}  ${f.rule}  ${f.hint}`).join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Refreshing the private denylist (npm run privacy:refresh, scripts/refresh-privacy-denylist.ts)

export const DENYLIST_BEGIN =
  '# BEGIN refreshed by npm run privacy:refresh (lines up to END are rewritten)';
export const DENYLIST_END = '# END refreshed';

/** Words that are in any URL or name and identify nobody. Shorter than 4 characters is dropped too. */
const GENERIC = new Set(
  [
    'https',
    'http',
    'www',
    'instagram',
    'youtube',
    'youtu',
    'tiktok',
    'facebook',
    'saved',
    'playlist',
    'watch',
    'channel',
    'videos',
    'shorts',
    'reels',
    'reel',
    'liked',
    'later',
    'list',
    'user',
    'ts.net',
    'net',
    'com',
    'all-posts',
    'all posts',
    'liked videos',
    'watch later',
    'iphone',
    'android',
    'macbook',
    'localhost',
  ].map((w) => w.toLowerCase()),
);

/**
 * Cleans candidate terms: trims, splits URLs into their identifying parts, drops generic words, numbers under six
 * digits and anything shorter than 4 characters, and removes duplicates (case ignored).
 */
export function denylistTerms(candidates: readonly (string | null | undefined)[]): string[] {
  const out = new Map<string, string>();
  const add = (raw: string) => {
    const t = raw.trim().replace(/^@/, '');
    const key = t.toLowerCase();
    if (t.length < 4 || GENERIC.has(key) || /^\d{1,5}$/.test(t)) return;
    if (!out.has(key)) out.set(key, t);
  };
  for (const c of candidates) {
    if (!c) continue;
    if (/^https?:\/\//.test(c)) {
      try {
        const u = new URL(c);
        for (const part of u.pathname.split('/')) if (part) add(decodeURIComponent(part));
        for (const [, v] of u.searchParams) add(v);
        const host = u.hostname.replace(/^www\./, '');
        if (host.endsWith('.ts.net')) for (const label of host.split('.').slice(0, -2)) add(label);
      } catch {
        add(c);
      }
    } else if (/^[a-z0-9-]+(\.[a-z0-9-]+)+\.ts\.net\.?$/i.test(c)) {
      for (const label of c.replace(/\.$/, '').split('.').slice(0, -2)) add(label);
    } else add(c);
  }
  return [...out.values()].sort((a, b) => a.localeCompare(b));
}

/** Replaces the refreshed block of the denylist file with `terms`, keeping every line you wrote yourself. */
export function mergeDenylist(existing: string, terms: readonly string[]): string {
  const lines = existing.split('\n');
  const begin = lines.indexOf(DENYLIST_BEGIN);
  const end = lines.indexOf(DENYLIST_END);
  const own =
    begin >= 0 && end > begin ? [...lines.slice(0, begin), ...lines.slice(end + 1)] : lines;
  const kept = own.join('\n').trim();
  const header = kept
    ? kept
    : '# Private terms the privacy check refuses (docs/process.md § 10). One per line; # for comments.\n' +
      '# Add your own above the BEGIN line; never commit this file (it lives in .git/info).';
  return `${header}\n\n${DENYLIST_BEGIN}\n${terms.join('\n')}${terms.length ? '\n' : ''}${DENYLIST_END}\n`;
}

// Personal-data patterns (docs/process.md § 10). Used by the pre-commit hook on staged lines, by
// `npm run check:privacy` on the whole tree (CI) and by `--history` before a first push. No I/O here.
//
// Two kinds of rules:
// - generic patterns that are never right in this repository (tokens, cookie values, real-looking Tailscale names,
//   email addresses outside test domains);
// - a private denylist of your own terms (collection names, usernames, the Mac's name), kept outside the repository
//   in `<git common dir>/info/privacy-denylist`, one term per line, `#` for comments.
//
// Each line is read as written and with its addresses decoded (`%C3%B3`, a query's `+`); a page also as shown. The
// names of the repository's files are checked too.
//
// Reports never print the matched text in full, nor a path of the repository that holds some, so CI logs don't repeat
// what they found. The path of a page given by hand (`--file`, `--guide`) is printed as given.

export interface Finding {
  file: string;
  /** 0 for the file's name. */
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

// Most start and end at anything that isn't a letter or a digit, not at a `\b`: for that a `_` is a letter too, and
// `backup_tail…` would hide the name.
export const RULES: readonly Rule[] = [
  {
    name: 'Tailscale name',
    re: /(?<![a-z0-9])[a-z0-9-]+\.([a-z0-9-]+)\.ts\.net(?![a-z0-9])/gi,
    allow: (m) => PLACEHOLDER_TAILNETS.has(m[1]!.toLowerCase()),
  },
  { name: 'Tailscale tailnet', re: /(?<![a-z0-9])tail[0-9a-f]{5,}(?![a-z0-9])/gi },
  {
    name: 'email address',
    re: /\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})(?![A-Za-z0-9])/g,
    allow: (m) => isSafeEmail(m[1]!, m[2]!),
  },
  {
    name: 'GitHub token',
    re: /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g,
  },
  { name: 'Anthropic key', re: /(?<![A-Za-z0-9])sk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: 'AWS key', re: /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/g },
  { name: 'Google key', re: /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9])/g },
  { name: 'Slack token', re: /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  {
    name: 'cookie value',
    re: /(?<![A-Za-z0-9])(?:sessionid|ds_user_id|csrftoken|SAPISID|APISID|LOGIN_INFO|__Secure-[0-9A-Za-z]*PSID[A-Za-z]*)\b["']?\s*[=:\t,]\s*["']?[A-Za-z0-9%._:/+-]{20,}/g,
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

/** Before a term of the private denylist that isn't looked for in files' names: an ordinary one of the repository has it. */
export const TEXT_ONLY = 'text only: ';

const denylistLines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.replace(TEXT_ONLY, '').length >= 3 && !l.startsWith('#'));

/** Reads the private denylist: one term per line, `#` comments, blank lines ignored, terms of 3+ characters. */
export const parseDenylist = (text: string): string[] =>
  denylistLines(text).map((l) => (l.startsWith(TEXT_ONLY) ? l.slice(TEXT_ONLY.length).trim() : l));

/** The same for files' names (`scanNames`): with '' for each `TEXT_ONLY` term, so the others keep their numbers. */
export const parseNameDenylist = (text: string): string[] =>
  denylistLines(text).map((l) => (l.startsWith(TEXT_ONLY) ? '' : l));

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

/** Bytes as text: UTF-8, where those that aren't become a mark. */
const utf8 = (bytes: Buffer) => new TextDecoder().decode(bytes);

/** A character of several bytes in UTF-8, or one byte that is part of none, in bytes read as Latin-1. */
const WIDE =
  /[\xc2-\xdf][\x80-\xbf]|(?:\xe0[\xa0-\xbf]|[\xe1-\xec\xee\xef][\x80-\xbf]|\xed[\x80-\x9f])[\x80-\xbf]|(?:\xf0[\x90-\xbf]|[\xf1-\xf3][\x80-\xbf]|\xf4[\x80-\x8f])[\x80-\xbf]{2}|[\x80-\xff]/g;

/** Bytes as text: UTF-8, where those that aren't are windows-1252, as in older addresses (`Canci%F3n`). */
const utf8OrWindows = (bytes: Buffer) =>
  bytes
    .toString('latin1')
    .replace(WIDE, (c) =>
      c.length > 1 ? utf8(Buffer.from(c, 'latin1')) : numberedCharacter(c.charCodeAt(0))!,
    );

/** The `%XX` of a text decoded. A `%` that isn't one stays, and bytes that aren't text don't hide the rest. */
const percentDecoded = (text: string, decode = utf8) =>
  text.replace(/(?:%[0-9a-f]{2})+/gi, (bytes) =>
    decode(Buffer.from(bytes.replaceAll('%', ''), 'hex')),
  );

/**
 * A text with each `+` in an address's query as the space it stands for: every one after the first `?`, because where
 * a query ends can't be told once a `%20` in it is a space.
 */
const spacedQueries = (text: string) =>
  text.replace(/\?[^]*/, (query) => query.replaceAll('+', ' '));

/**
 * A text, and the other ways to read the addresses in it: its `%XX` decoded as a browser does, and again while there
 * are more, for an address inside another one (`%25C3`); then the same with the `+` of a query as a space. After
 * each decoding it is read with its pluses (`%2B` is a real one) and without (it can be the `+` of an address inside
 * another one). All of it with the bytes that aren't UTF-8 as a mark and as windows-1252: `%AA` is then an ª, which is
 * compared as an "a" and would hide a token right after it.
 */
function addressReadings(text: string): string[] {
  const found = new Set([text]);
  for (const decode of [utf8, utf8OrWindows])
    for (const read of [(t: string) => t, spacedQueries]) {
      let now = text;
      let last: string;
      do {
        last = now;
        found.add(now).add(read(now));
        now = percentDecoded(read(now), decode);
      } while (now !== last);
    }
  return [...found];
}

/** A match with all its `%XX` decoded: the same in every reading of its line. */
function decodedMatch(match: string): string {
  let now = match;
  for (let last = ''; now !== last; now = percentDecoded(now)) last = now;
  return now;
}

/**
 * Scans lines of one file. `lines` pairs each line's text with its number in the file; a line can come in several
 * readings, and what more than one of them shows is reported once.
 */
export function scanLines(
  file: string,
  lines: Iterable<{ n: number; text: string }>,
  denylist: readonly string[] = [],
): Finding[] {
  if (SELF_FILES.includes(file)) return [];
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const add = (line: number, rule: string, match: string, hint: string) => {
    const key = `${line}\0${rule}\0${match}`;
    if (!seen.has(key)) findings.push({ file, line, rule, hint });
    seen.add(key);
  };
  const terms = denylist.map(comparable);
  for (const { n, text: written } of lines) {
    const text = plain(written);
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = rule.re.exec(text)) !== null) {
        const match = decodedMatch(m[0]);
        if (!rule.allow?.(m)) add(n, rule.name, match, mask(match));
        if (m[0].length === 0) rule.re.lastIndex++;
      }
    }
    const lower = comparable(text);
    terms.forEach((term, i) => {
      if (term && lower.includes(term)) add(n, 'private denylist', `${i}`, `term #${i + 1}`);
    });
  }
  return findings;
}

/** A line of a file, a diff or a commit message, as written and with its addresses decoded. */
const lineReadings = (n: number, line: string) =>
  addressReadings(line).map((text) => ({ n, text }));

/** A term or a file's name with each run of spaces, `-` and `_` as one space: names often have those for a space. */
const spaced = (text: string) => comparable(text).replace(/[ _-]+/g, ' ');

/** The ends of ordinary files' names, which look like an address's with an `@` before them: `icon@2x.min.js`. */
const FILE_ENDS =
  /(?:\.(?:avif|css|d|gif|html|ico|jpe?g|js|json|map|md|min|mjs|mp4|pdf|png|spec|svg|test|ts|tsx|txt|webp|xml))+(?=\/|$)/gi;

/**
 * What a file's name holds: the whole path, as line 0. The private terms are looked for as written and `spaced`, and
 * email addresses without the file's ending.
 */
function nameFindings(path: string, denylist: readonly string[]): Finding[] {
  if (SELF_FILES.includes(path)) return [];
  const isEmail = (f: Finding) => f.rule === 'email address';
  const scan = (text: string) => scanLines(path, lineReadings(0, text), denylist);
  const hasEmail = scan(path.replace(FILE_ENDS, '')).some(isEmail);
  const found = scan(path).filter((f) => hasEmail || !isEmail(f));
  const readings = addressReadings(path).map((text) => spaced(` ${text} `));
  denylist.forEach((term, i) => {
    const hint = `term #${i + 1}`;
    const words = spaced(term);
    // A term of nothing but dashes would be in every name.
    if (words.trim() === '' || found.some((f) => f.hint === hint)) return;
    if (readings.some((text) => text.includes(words)))
      found.push({ file: path, line: 0, rule: 'private denylist', hint });
  });
  return found;
}

/**
 * A path as a report shows it: a folder's or file's name that holds a finding is masked (`docs/…(16)`), and the whole
 * path when it holds one that no single name does (one that goes over a `/`).
 */
function shownPath(path: string, denylist: readonly string[]): string {
  const kinds = (text: string) => nameFindings(text, denylist).map((f) => `${f.rule} ${f.hint}`);
  const all = kinds(path);
  if (all.length === 0) return path;
  // Each name also as if a `?` came before it: after one, a `+` in the path is read as a space.
  const names = path
    .split('/')
    .map((name) => ({ name, found: [...kinds(name), ...kinds(`?${name}`)] }));
  const inNames = new Set(names.flatMap((n) => n.found));
  const masked = names.map((n) => (n.found.length ? `…(${n.name.length})` : n.name)).join('/');
  const whole = all.some((kind) => !inNames.has(kind)) || kinds(masked).length > 0;
  return whole ? `…(${path.length})` : masked;
}

/** Findings with their file as a report shows it, after `label`. */
function shown(findings: Finding[], denylist: readonly string[], label = ''): Finding[] {
  return findings.map((f) => ({ ...f, file: label + shownPath(f.file, denylist) }));
}

/** Scans the names of files (whole paths). `label` as in `scanDiff`. */
export function scanNames(
  paths: readonly string[],
  denylist: readonly string[] = [],
  label = '',
): Finding[] {
  return shown(
    paths.flatMap((path) => nameFindings(path, denylist)),
    denylist,
    label,
  );
}

/** Scans a whole file's text. */
export function scanText(file: string, text: string, denylist: readonly string[] = []): Finding[] {
  const lines = text.split('\n').flatMap((t, i) => lineReadings(i + 1, t));
  return shown(scanLines(file, lines, denylist), denylist);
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
 * The start of an attribute that can hold an address (`content`: a page that sends to another), with its value. The value is only looked at, not taken, so an
 * unclosed quote before a link doesn't hide it; it may lack its end, as in a page read up to a line.
 */
const ADDRESS =
  /\b(?:href|src|action|formaction|poster|cite|data|background|content|srcset|ping)\s*=\s*(?=(?:"([^"]*)|'([^']*)|([^\s"'>]+)))/gi;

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
  const found = scanLines(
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
 * The path in a `+++ ` line, or '' for a deleted file. Git ends one that has spaces with a tab, and quotes one with
 * accents, quotes or control characters (`"b/Canci\303\263n.md"`, `core.quotePath`).
 */
function headerPath(line: string): string {
  let path = line.slice(4).replace(/\t$/, '');
  if (path === '/dev/null') return '';
  if (/^".*"$/.test(path)) {
    const bytes = Buffer.from(path.slice(1, -1)).toString('latin1');
    const written = bytes.replace(/\\(?:([0-7]{3})|(.))/g, (_m, octal?: string, c?: string) =>
      octal ? String.fromCharCode(Number.parseInt(octal, 8)) : (ESCAPES[c!] ?? c!),
    );
    path = Buffer.from(written, 'latin1').toString('utf8');
  }
  return path.replace(/^b\//, '');
}
const ESCAPES: Record<string, string> = {
  a: '\x07',
  b: '\b',
  t: '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
};

/** A hunk's header: `@@ -3,2 +4 @@`; in a merge, one `@` more and one old range for each parent after the first. */
const HUNK = /^@(@+)(?: -\d+(?:,\d+)?)+ \+(\d+)(?:,\d+)? @\1/;

/**
 * Scans the added lines of git's unified diff (`git diff -U0`, `git show`, also of a merge). Lines of `SELF_FILES` are
 * skipped. Every line of a hunk starts with `+`, `-`, a space or `\`, and git writes a `diff …` line before each
 * file's header, so a hunk goes on until a line that starts otherwise: until then `+++ …` is an added line. The counts
 * in its header aren't used: for some merges git writes a wrong one (`+3,18446744073709551615`). `label` prefixes the
 * file name, for example with the commit it came from.
 */
export function scanDiff(diff: string, denylist: readonly string[] = [], label = ''): Finding[] {
  const findings: Finding[] = [];
  let file = '';
  let n = 0;
  /** In a hunk, the columns before each line's text: one for each parent. 0 outside a hunk. */
  let columns = 0;
  let batch: { n: number; text: string }[] = [];
  const flush = () => {
    if (file && batch.length)
      findings.push(...shown(scanLines(file, batch, denylist), denylist, label));
    batch = [];
  };
  for (const line of diff.split('\n')) {
    // An empty line is one of context (`diff.suppressBlankEmpty`).
    if (columns > 0 && /^(?:[-+ \\]|$)/.test(line)) {
      const marks = line.slice(0, columns);
      // `-` is a line the new file lacks; "\ No newline at end of file" is no line.
      if (marks.includes('-') || marks.startsWith('\\')) continue;
      if (marks.includes('+')) batch.push(...lineReadings(n, line.slice(columns)));
      n++;
      continue;
    }
    const hunk = HUNK.exec(line);
    columns = hunk ? hunk[1]!.length : 0;
    if (hunk) n = Number(hunk[2]);
    else if (line.startsWith('+++ ')) {
      flush();
      file = headerPath(line);
    }
  }
  flush();
  return findings;
}

export function formatFindings(findings: readonly Finding[]): string {
  const place = (f: Finding) => (f.line === 0 ? `${f.file} (file name)` : `${f.file}:${f.line}`);
  return findings.map((f) => `  ${place(f)}  ${f.rule}  ${f.hint}`).join('\n');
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

/** The terms that the names of these files hold, as the check reads them: with these it would refuse the repository. */
export const termsInNames = (paths: readonly string[], terms: readonly string[]): string[] =>
  terms.filter((term) =>
    paths.some((path) => nameFindings(path, [term]).some((f) => f.rule === 'private denylist')),
  );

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

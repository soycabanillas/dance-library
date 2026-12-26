// Personal-data patterns (docs/process.md § 10). Used by the pre-commit hook on staged lines and new names, by
// `npm run check:privacy` on the whole tree (CI) and by `--history` before a first push. No I/O here.
//
// Two kinds of rules:
// - generic patterns that are never right in this repository (tokens, cookie values, real-looking Tailscale names,
//   email addresses outside test domains);
// - a private denylist of your own terms (collection names, usernames, the Mac's name), kept outside the repository
//   in `<git common dir>/info/privacy-denylist`, one term per line, `#` for comments. A term is looked for whatever
//   its capitals and, in Latin letters, with or without its accents (`Canción` and `cancion` are the same).
//
// Each line is read as written and with its addresses decoded (`%C3%B3`, a query's `+`); a page also as shown. The
// names of the repository's files are checked too.
//
// Reports never print the matched text in full, nor a path of the repository that holds some, so CI logs don't repeat
// what they found.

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

/** The rule of a term of the private denylist. */
export const PRIVATE = 'private denylist';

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

/** Any run of spaces or tabs as one space, and small letters. */
const comparable = (text: string) => plain(text).replace(/\s+/g, ' ').toLowerCase();

/** Letters that aren't a letter with an accent, as they are typed on a keyboard that lacks them. */
const UNACCENTED: Record<string, string> = {
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  ħ: 'h',
  ı: 'i',
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  þ: 'th',
};

const typed = (text: string) => text.replace(/[øłđðħıßæœþ]/g, (letter) => UNACCENTED[letter]!);

/**
 * A private term, or the text it's looked for in: as `comparable`, and without the accents of Latin letters, which
 * names are often typed without (`Canción` as `cancion`, in a link, a folder or a command). So a term that without
 * its accents is an ordinary word is found where that word is. In other scripts nothing is taken off, and a letter
 * with its mark is one letter where the script has such a letter (`パ` isn't `ハ`, `й` isn't `и`); where it has
 * none (a Devanagari vowel sign) the mark is a character after its letter. A term is looked for as a part of the
 * text, so it is also found inside a longer word, in any script.
 */
const unaccented = (text: string) =>
  typed(
    comparable(text)
      .normalize('NFD')
      .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
      .normalize('NFC'),
  );

/**
 * A private term, or the file's name it's looked for in, for `namePatterns`: without any mark, in every script, as
 * names were always compared. A name is short and typed by hand, with other marks than the term's or none (`ΜΑΡΙΑ`
 * for `Μαρία`, a Hebrew name without its points), and a text isn't: there this would find unrelated words.
 */
const unmarked = (text: string) => typed(comparable(text).normalize('NFD').replace(/\p{M}/gu, ''));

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
  // A term that is next to nothing once compared (only accents, or signs nobody sees) would be in every line.
  const terms = denylist.map(unaccented).map((term) => (term.length < 3 ? undefined : term));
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
    const lower = unaccented(text);
    terms.forEach((term, i) => {
      if (term !== undefined && lower.includes(term)) add(n, PRIVATE, `${i}`, `term #${i + 1}`);
    });
  }
  return findings;
}

/** A line of a file, a diff or a commit message, as written and with its addresses decoded. */
const lineReadings = (n: number, line: string) =>
  addressReadings(line).map((text) => ({ n, text }));

const textReadings = (text: string) =>
  text.split('\n').flatMap((line, i) => lineReadings(i + 1, line));

/**
 * The `@` of a picture's scale (`icon@2x.png`) or of a version (`pkg@1.2.3.tgz`) in a file's name, which with the
 * ending looks like an email address: one before a digit. An address at such a domain (`me@163.com`) is still found
 * when it ends as most do; with another ending it isn't.
 */
const NOT_ADDRESS = /@(?=\d)(?![^/]*\.(?:com|net|org|io)(?![a-z0-9]))/gi;

/**
 * Each private term as it can be in a file's name: without marks (`unmarked`), and with any signs, or none, between
 * its words (`lindy-friends`, `LindyFriends`). A word is letters and digits. Undefined for a term with fewer than 3
 * of them (`C++`, or two letters with their marks): almost only signs, it would be in too many names, and is found
 * in a name only as a text finds it (`scanLines`).
 */
const namePatterns = (denylist: readonly string[]) =>
  denylist.map((term) => {
    const words = unmarked(term).match(/[\p{L}\p{N}]+/gu) ?? [];
    if (words.join('').length < 3) return undefined;
    return new RegExp(words.join('[^\\p{L}\\p{N}/]*'), 'u');
  });

/** What the names of files (whole paths) hold, as line 0. Reports mask them: `shown`. */
function nameFindings(paths: readonly string[], denylist: readonly string[]): Finding[] {
  const patterns = namePatterns(denylist);
  return paths.flatMap((path) => {
    if (SELF_FILES.includes(path)) return [];
    const texts = addressReadings(path).map((text) => text.replace(NOT_ADDRESS, ' '));
    const found = scanLines(
      path,
      texts.map((text) => ({ n: 0, text })),
      denylist,
    );
    const names = texts.map(unmarked);
    patterns.forEach((pattern, i) => {
      const hint = `term #${i + 1}`;
      if (pattern && !found.some((f) => f.hint === hint) && names.some((t) => pattern.test(t)))
        found.push({ file: path, line: 0, rule: PRIVATE, hint });
    });
    return found;
  });
}

/** Findings as a report shows them: a path that holds a finding itself only as its length; `label` goes before it. */
function shown(findings: Finding[], denylist: readonly string[], label = ''): Finding[] {
  const paths = [...new Set(findings.map((f) => f.file))];
  const masked = new Set(nameFindings(paths, denylist).map((f) => f.file));
  return findings.map((f) => ({
    ...f,
    file: label + (masked.has(f.file) ? `…(${f.file.length})` : f.file),
  }));
}

/** Scans the names of files (whole paths). `label` as in `scanDiff`. */
export const scanNames = (paths: readonly string[], denylist: readonly string[] = [], label = '') =>
  shown(nameFindings(paths, denylist), denylist, label);

/** Scans a whole file's text. */
export const scanText = (file: string, text: string, denylist: readonly string[] = []) =>
  shown(scanLines(file, textReadings(text), denylist), denylist);

/**
 * The terms of `denylist` that a text holds, as the check finds them in a file: whatever their capitals and the
 * accents of their Latin letters, also in an address. Of any file: the check's own two (`SELF_FILES`) are read like
 * the others.
 */
export const termsIn = (text: string, denylist: readonly string[]) => [
  ...new Set(
    scanLines('', textReadings(text), denylist)
      .filter((f) => f.rule === PRIVATE)
      .map((f) => denylist[Number(f.hint.replace('term #', '')) - 1]!),
  ),
];

/** Scans a commit's message. */
export const scanMessage = (commit: string, text: string, denylist: readonly string[] = []) =>
  scanLines(`${commit} (message)`, textReadings(text), denylist);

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
 * The path in a `+++ ` line. Git ends one that has spaces with a tab, and quotes one with quotes, backslashes or
 * characters nobody sees; these last ones (`\t` and `\001` in `"b/a\tb\001.md"`) are read as a space.
 */
function headerPath(line: string): string {
  const path = line.slice(4).replace(/\t$/, '');
  const quoted = /^"(.*)"$/.exec(path)?.[1];
  return (
    quoted?.replace(/\\(?:[abfnrtv]|[0-7]{3}|(.))/g, (_m, sign?: string) => sign ?? ' ') ?? path
  );
}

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
      const path = headerPath(line);
      file = path === '/dev/null' ? '' : path.replace(/^b\//, '');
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
 * A term as a line of the private list: on one line, and without the `#` that would make it a comment (nor the `@` of
 * an account), so `parseDenylist` reads it back. The check then finds it with or without that sign.
 */
const listed = (term: string) =>
  term
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[@#\s]+/, '');

/**
 * Cleans candidate terms: one line each without a leading `#` or `@`, splits URLs into their identifying parts, drops
 * generic words, numbers under six digits and anything shorter than 4 characters, and removes duplicates (capitals
 * and the accents of Latin letters ignored).
 */
export function denylistTerms(candidates: readonly (string | null | undefined)[]): string[] {
  const out = new Map<string, string>();
  const add = (raw: string) => {
    const t = listed(raw);
    if (t.length < 4 || GENERIC.has(t.toLowerCase()) || /^\d{1,5}$/.test(t)) return;
    // One term for the check is one term here: capitals and the accents of Latin letters apart.
    const key = unaccented(t);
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

/** The lines of the denylist file: those of its refreshed block, and the ones you wrote yourself. */
function denylistParts(existing: string): { block: string[]; own: string[] } {
  const lines = existing.split('\n');
  const begin = lines.indexOf(DENYLIST_BEGIN);
  const end = lines.indexOf(DENYLIST_END);
  return begin >= 0 && end > begin
    ? {
        block: lines.slice(begin + 1, end),
        own: [...lines.slice(0, begin), ...lines.slice(end + 1)],
      }
    : { block: [], own: lines };
}

/**
 * Replaces the refreshed block of the denylist file with `terms`, keeping every line you wrote yourself. Each term is
 * written as a line the check reads back (`listed`).
 */
export function mergeDenylist(existing: string, terms: readonly string[]): string {
  const kept = denylistParts(existing).own.join('\n').trim();
  const header = kept
    ? kept
    : '# Private terms the privacy check refuses (docs/process.md § 10). One per line; # for comments, so write a\n' +
      '# term that starts with # without it. Capitals make no difference, nor do the accents of Latin letters.\n' +
      '# Add your own above the BEGIN line; never commit this file (it lives in .git/info).';
  const block = terms.map(listed).filter(Boolean);
  return `${header}\n\n${DENYLIST_BEGIN}\n${block.join('\n')}${block.length ? '\n' : ''}${DENYLIST_END}\n`;
}

/** What `npm run privacy:refresh` reads: null for a source that didn't answer. */
export interface RefreshSources {
  /** `GET /api/collections` */
  overview: {
    collections: {
      name: string;
      owner: string | null;
      url: string;
      webUrl: string;
      origin: string;
    }[];
  } | null;
  /** `GET /api/accounts` */
  accounts: { accountKey: string; accountName: string }[] | null;
  /** `GET /api/phones` */
  phones: { host: string | null; login: string | null } | null;
  /** `tailscale status --json` */
  tailscale: {
    BackendState?: string;
    Self?: TailscaleNode;
    Peer?: Record<string, TailscaleNode>;
    MagicDNSSuffix?: string;
    User?: Record<string, { LoginName?: string; DisplayName?: string }>;
  } | null;
}
interface TailscaleNode {
  HostName?: string;
  DNSName?: string;
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

/**
 * The private list after a refresh. Its block is replaced by what the app and Tailscale say.
 *
 * `held` says which of some terms the tracked files hold: `checked`, in the files the check reads; `self`, in the
 * check's own two (`SELF_FILES`), which it doesn't read. In their text, not in their names: a term in a name refuses
 * no commit of a line, so it goes into the list, and the check notes the name for a person (`term #3 (1)`).
 * - `skipped`: new terms the checked files hold. They stay out of the list (they would refuse every commit that
 *   touches those lines) and a person checks them: a generic word, or a leak.
 * - `inOwnFiles`: new terms only the check's own files hold. They go into the list, since the check would find them
 *   anywhere else, and are named because nothing else reports a real name in those files.
 * - `ownHeld`: lines you wrote yourself that the checked files hold. They stay; the check refuses those lines.
 *
 * When the app or Tailscale doesn't answer (also: answers something else, or Tailscale isn't running or knows no name
 * of this Mac: stopped or signed out it may still print some names, not all), nothing leaves the block: the terms it
 * had stay, because the block doesn't say which term came from where, and what a source did say is added, also one
 * of the app's three answers without the others. `unanswered` names the sources. `keptHeld` are the kept terms the
 * checked files hold: they stay too, and the check refuses those lines until a refresh that both answer.
 *
 * A term is one term whatever its capitals and its Latin letters' accents, as for the check: the one the block had
 * stays as written, the first one when it had it twice.
 */
export function refreshedDenylist(
  existing: string,
  sources: RefreshSources,
  held: (terms: string[]) => { checked: string[]; self: string[] } = () => ({
    checked: [],
    self: [],
  }),
): {
  text: string;
  terms: string[];
  skipped: string[];
  inOwnFiles: string[];
  ownHeld: string[];
  keptHeld: string[];
  unanswered: string[];
} {
  const { overview, accounts, phones, tailscale: ts } = sources;
  // Each of the app's three answers is used when it is what the app sends; one missing makes the app unanswered.
  const collections = isObject(overview) && Array.isArray(overview.collections);
  const app = collections && Array.isArray(accounts) && isObject(phones);
  const named =
    isObject(ts) &&
    ts.BackendState === 'Running' &&
    isObject(ts.Self) &&
    !!(ts.Self.HostName || ts.Self.DNSName);
  const candidates: unknown[] = [];
  if (collections)
    for (const c of overview.collections) {
      if (!isObject(c) || (c.origin === 'account' && !c.owner)) continue; // the built-in lists (Liked videos, Saved)
      candidates.push(c.name, c.owner, c.url, c.webUrl);
    }
  if (Array.isArray(accounts))
    for (const a of accounts) if (isObject(a)) candidates.push(a.accountName, a.accountKey);
  if (isObject(phones)) candidates.push(phones.host, phones.login);
  if (named) {
    for (const node of [ts.Self, ...Object.values(ts.Peer ?? {})])
      candidates.push(node?.HostName, node?.DNSName);
    candidates.push(ts.MagicDNSSuffix);
    for (const u of Object.values(ts.User ?? {})) candidates.push(u?.LoginName, u?.DisplayName);
  }
  const unanswered = [...(app ? [] : ['the app']), ...(named ? [] : ['Tailscale'])];
  const found = denylistTerms(candidates.filter((c): c is string => typeof c === 'string'));
  // The block's lines as terms, as `mergeDenylist` writes them: what is kept is what is written. A `#` line was
  // never a term for the check, whatever it was meant as (a note, or a name an earlier version wrote with its sign,
  // `#name` or `# name`): it goes, and a refresh that both sources answer writes such a name properly.
  const block = unanswered.length ? denylistParts(existing).block.map((l) => l.trim()) : [];
  const kept = block
    .filter((l) => !l.startsWith('#'))
    .map(listed)
    .filter((t) => t.length >= 3);
  // One term for the check is one term here: compared as the check compares.
  const terms = new Map<string, string>();
  for (const t of kept) if (!terms.has(unaccented(t))) terms.set(unaccented(t), t);
  const keptOnce = [...terms.values()];
  const fresh = new Map<string, string>();
  for (const t of found)
    if (!terms.has(unaccented(t)) && !fresh.has(unaccented(t))) fresh.set(unaccented(t), t);
  const news = [...fresh.values()];
  const among = (list: readonly string[], of: readonly string[]) =>
    of.filter((t) => list.includes(t));
  const heldNews = held(news);
  const skipped = among(heldNews.checked, news);
  const inOwnFiles = among(heldNews.self, news).filter((t) => !skipped.includes(t));
  for (const [key, t] of fresh) if (!skipped.includes(t)) terms.set(key, t);
  const sorted = [...terms.values()].sort((a, b) => a.localeCompare(b));
  const own = parseDenylist(denylistParts(existing).own.join('\n'));
  return {
    text: mergeDenylist(existing, sorted),
    terms: sorted,
    skipped,
    inOwnFiles,
    ownHeld: among(held(own).checked, own),
    keptHeld: keptOnce.length ? among(held(keptOnce).checked, keptOnce) : [],
    unanswered,
  };
}

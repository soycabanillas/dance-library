// Personal-data check (docs/process.md § 10). Tooling, so the tests carry no requirement ID.
// Real-looking values here are made up; this file is allowed to contain them (SELF_FILES).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeEntities,
  DENYLIST_BEGIN,
  DENYLIST_END,
  denylistTerms,
  mergeDenylist,
  parseDenylist,
  scanDiff,
  scanPage,
  scanText,
  SELF_FILES,
} from '../../scripts/lib/privacy.ts';

const rules = (text: string, denylist: string[] = []) =>
  scanText('x.md', text, denylist).map((f) => f.rule);

describe('privacy patterns', () => {
  it('flags real-looking Tailscale names and lets the placeholders through', () => {
    expect(rules('open https://studio-mac.tail9f3c2a.ts.net')).toEqual([
      'Tailscale name',
      'Tailscale tailnet',
    ]);
    expect(rules('open https://studio-mac.cat-crocodile.ts.net')).toEqual(['Tailscale name']);
    expect(
      rules(
        'mac.tail1234.ts.net, dance-mac.tailnet-example.ts.net, https://<mac>.<tailnet>.ts.net',
      ),
    ).toEqual([]);
    expect(rules('not `*.ts.net`, any https://…ts.net address')).toEqual([]);
  });

  it('flags email addresses except test domains, no-reply addresses and git@github.com', () => {
    expect(rules('write to someone.real@gmail.com')).toEqual(['email address']);
    expect(
      rules('me@example.test, a@b.example, x@example.com, 1+me@users.noreply.github.com'),
    ).toEqual([]);
    expect(rules('Co-Authored-By: Claude <noreply@anthropic.com>; git@github.com:o/r.git')).toEqual(
      [],
    );
    expect(rules('"vite@8.4.4", @types/node, user@localhost')).toEqual([]);
  });

  it('flags tokens, keys and cookie values but not cookie names alone', () => {
    expect(rules(`token ghp_${'a1B2'.repeat(9)}`)).toEqual(['GitHub token']);
    expect(rules(`sk-ant-api03-${'x'.repeat(30)}`)).toEqual(['Anthropic key']);
    expect(rules('-----BEGIN OPENSSH PRIVATE KEY-----')).toEqual(['private key']);
    expect(rules('sessionid=12345678%3AabcdefGHIJKLmnop%3A12')).toEqual(['cookie value']);
    expect(rules('.instagram.com\tTRUE\t/\tTRUE\t1790000000\tcsrftoken\tabc')).toContain(
      'cookie file line',
    );
    expect(rules('Instagram counts as signed in when `sessionid` is present.')).toEqual([]);
    expect(rules("name: 'sessionid', value: 'ig-value'")).toEqual([]);
  });

  it('matches private denylist terms case-insensitively, without printing them', () => {
    const findings = scanText(
      'docs/a.md',
      'My Lindy Shag Faves are here',
      parseDenylist('# mine\nlindy shag faves\nab\n'),
    );
    expect(findings).toEqual([
      { file: 'docs/a.md', line: 1, rule: 'private denylist', hint: 'term #1' },
    ]);
  });

  it('checks a rendered page as the browser shows it: escaping and inline markup hide nothing', () => {
    const terms = parseDenylist("lindy & friends\nana's studio\n");
    const page =
      '<p>Join Lindy &amp; Friends at <strong>Ana</strong>&#39;s Studio</p>\n<p>mail me&#64;gmail.com</p>';
    expect(scanText('page.html', page, terms)).toEqual([]);
    expect(scanPage('page.html', page, terms)).toEqual([
      { file: 'page.html', line: 1, rule: 'private denylist', hint: 'term #1' },
      { file: 'page.html', line: 1, rule: 'private denylist', hint: 'term #2' },
      { file: 'page.html', line: 2, rule: 'email address', hint: 'me@…(12)' },
    ]);
    expect(scanPage('page.html', '<p>Lindy &amp; Friends</p>', terms)).toHaveLength(1);
    expect(scanPage('page.html', '<p>mail me&#64gmail.com</p>').map((f) => f.rule)).toEqual([
      'email address',
    ]);
    // A term wrapped over two lines, in the text or in an attribute, at the line it ends on.
    const wrapped = '<h1\n  >Lindy &amp;\n  Friends</h1\n>\n<p title="Ana\'s\n  Studio">x</p>';
    expect(scanPage('page.html', wrapped, terms)).toEqual([
      { file: 'page.html', line: 3, rule: 'private denylist', hint: 'term #1' },
      { file: 'page.html', line: 6, rule: 'private denylist', hint: 'term #2' },
    ]);
    // In a tag's attributes, and with accented letters written by name.
    const found = (html: string, term: string) => scanPage('page.html', html, [term]).length;
    expect(found('<img alt="Lindy &amp; Friends">', 'lindy & friends')).toBe(1);
    expect(found('<p title="Ana&#39;s\n  Studio">x</p>', "ana's studio")).toBe(1);
    expect(found('<p>Jos&eacute; Mu&ntilde;oz &Aring;s</p>', 'josé muñoz ås')).toBe(1);
    // Whatever is invisible or only looks different, typed or by number.
    for (const text of ['Lin&shy;dy', 'Lin&#173;dy', 'Lin\u00addy', 'Lin&#x200B;dy', 'Lin\u200bdy'])
      expect(found(`<p>${text} Club</p>`, 'lindy club'), text).toBe(1);
    expect(found('<p>Jose\u0301 Swing</p>', 'josé swing')).toBe(1);
    expect(found('<p>José Swing</p>', 'jose\u0301 swing')).toBe(1);
    expect(found('<p>Ana’s\u00a0Lindy&hyphen;Club</p>', "ana's lindy-club")).toBe(1);
    expect(
      found('<p>Ana&#146;s Lin\u200edy&#8206; &ndash; Club ❤</p>', "ana's lindy - club ❤\ufe0f"),
    ).toBe(1);
    expect(found('<p>&ldquo;Lindy&rdquo; Club</p>', '"lindy"\t club')).toBe(1);
    expect(scanText('a.md', 'Lin\u00addy Club', ['lindy club'])).toHaveLength(1);
    expect(scanText('a.md', 'Lindy  Club', ['lindy club'])).toHaveLength(1);
    // A `>` in quotes doesn't end a tag; a name every object has isn't a character's.
    expect(found('<p>Lin<b title="c > d">dy</b> Club</p>', 'lindy club')).toBe(1);
    expect(found('<td>Lindy</td><td title="a > b">Club</td>', 'lindy club')).toBe(0);
    expect(decodeEntities('&constructor; &xconstructor; &#146;')).toBe(
      '&constructor; &xconstructor; ’',
    );
    expect(found('<p>Lindy <button>Club</button></p>', 'lindy club')).toBe(1);
    // Cells and paragraphs stay apart, so neighbours don't make a false match, on one line or several.
    expect(scanPage('page.html', '<tr><td>tail</td><td>abcdef1</td></tr>')).toEqual([]);
    expect(found('<td>Lindy &amp;</td><td>Friends</td>', 'lindy & friends')).toBe(0);
    expect(found('<p>Lindy &amp;</p>\n<p>Friends</p>', 'lindy & friends')).toBe(0);
    expect(found('<p>Lindy &amp;<br>\nFriends</p>', 'lindy & friends')).toBe(1);
  });

  it('reads a percent-encoded address as a browser does (--file, --guide)', () => {
    const found = (html: string) => scanPage('page.html', html, ['Canción', 'Lindy Friends']);
    for (const path of [
      'Canci%C3%B3n',
      'canci%c3%b3n',
      'Cancio%CC%81n',
      'Canci&#37;C3%B3n',
      '%43anci%C3%B3n%',
      '%zz/%C3/%FFCanci%C3%B3n%F',
      'Lindy%20Friends',
      'Lindy%0AFriends',
      // An address inside another one is encoded twice.
      '?to=https%3A%2F%2Fexample.test%2FCanci%25C3%25B3n',
    ])
      expect(found(`<a href="https://example.test/${path}">x</a>`), path).toMatchObject([
        { line: 1, rule: 'private denylist' },
      ]);
    expect(found('<p>Canci%C3%<strong>B3</strong>n</p>')).toHaveLength(1);
    expect(found('<a href="mailto:me%40gmail.com">x</a>').map((f) => f.rule)).toEqual([
      'email address',
    ]);
    // Each decoding is read, so a term that looks encoded isn't lost.
    expect(scanPage('page.html', '<a href="/Lindy%252041">x</a>', ['Lindy%2041'])).toHaveLength(1);
    expect(found('<p>100% %zz %C3 %E0%A4%A</p>')).toEqual([]);
  });

  it('reads %XX, + and line breaks in an address as a browser does, wherever the address is', () => {
    const found = (html: string, term: string) => scanPage('page.html', html, [term]).length;
    for (const address of [
      'https://example.test/Canci%C3%B3n%20Club',
      'https://example.test/canci%c3%b3n%20club?x=1',
      'https://example.test/?q=Cancio%CC%81n%20Club',
      'https://example.test/#Canci&#37;C3&percnt;B3n%20Club',
      // Not UTF-8, as older sites write it, also when it looks like it; and beside a % that isn't one.
      'https://example.test/Canci%F3n%20Club',
      'https://example.test/100%/%FF%zz/Canci%C3%B3n%20Club',
      // An address inside another's query, encoded again; and a space as a search writes it.
      'https://example.test/?u=https%3A%2F%2Fa.test%2FCanci%25C3%25B3n%2520Club',
      'https://example.test/?q=Canci%C3%B3n+Club',
      'https://example.test/?u=https%3A%2F%2Fa.test%2F%3Fq%3DCanci%25C3%25B3n%2BClub',
    ]) {
      expect(found(`<a href="${address}">x</a>`, 'canción club'), address).toBe(1);
      expect(found(`<a href='${address}'>x</a>`, 'canción club'), address).toBe(1);
      expect(found(`<img src=${address}>`, 'canción club'), address).toBe(1);
      expect(found(`<p>${address}</p>`, 'canción club'), address).toBe(1);
    }
    expect(found('<p>https://example.test/Lindy%20<b>Club</b></p>', 'lindy club')).toBe(1);
    // A browser drops a line break or a tab in a link's address, also one written by name.
    for (const gap of ['\n', '\r\n', '\t', '&#10;', '&NewLine;', '&Tab;'])
      for (const href of [`Lindy%2${gap}0Club`, `Lindy%20Cl${gap}ub`]) {
        expect(found(`<a\nhref="https://example.test/${href}">x</a>`, 'lindy club'), href).toBe(1);
        expect(found(`<img src = 'https://example.test/${href}'>`, 'lindy club'), href).toBe(1);
        expect(found(`<form action="/${href}">`, 'lindy club'), href).toBe(1);
        expect(found(`<img srcset="/a.png 1x, /${href} 2x">`, 'lindy club'), href).toBe(1);
      }
    expect(found('<a href=/Lindy%2&#10;0Club>x</a>', 'lindy club')).toBe(1);
    // A `+` is a space in a search, also by name; a `%2B` beside it is a real one; so is one between two words.
    expect(found('<a href="/?q=Lindy&plus;Club">x</a>', 'lindy club')).toBe(1);
    expect(found('<a href="/?q=C%2B%2B+Club">x</a>', 'c++ club')).toBe(1);
    expect(found('<p>Lindy + Club</p>', 'lindy club')).toBe(0);
    expect(scanPage('p', '<p>x</p>\n<a href="Lindy%20Cl\nub">x</a>\n', ['lindy club'])).toEqual([
      { file: 'p', line: 3, rule: 'private denylist', hint: 'term #1' },
    ]);
    expect(found('<p>Lindy Cl\nub</p>', 'lindy club')).toBe(0);
    expect(found('<a href="https://example.test/%C1%A1Lindy">x</a>', 'á¡lindy')).toBe(1);
    expect(scanPage('p', '<a href="mailto:someone.real%40gmail.com">x</a>')).toHaveLength(1);
    expect(found('<a href="https://example.test/Canci%C3%B3n">x</a>', 'canción club')).toBe(0);
    expect(scanPage('p', '<p style="width:50%">100% of 3%, %C3 %zz %E0%A4</p>')).toEqual([]);
  });

  // Ten runs of the script, slow on a busy Mac: time to spare.
  it('--file checks files outside the repository, and fails on a finding', () => {
    const d = mkdtempSync(join(tmpdir(), 'dl-privacy-'));
    try {
      const run = (name: string, text: string) => {
        writeFileSync(join(d, name), text);
        return spawnSync(process.execPath, ['scripts/check-privacy.ts', '--file', join(d, name)], {
          encoding: 'utf8',
        }).status;
      };
      const withArgs = (...a: string[]) =>
        spawnSync(process.execPath, ['scripts/check-privacy.ts', ...a], { encoding: 'utf8' })
          .status;
      // Made-up words, so this Mac's private list (read when it exists) can't hold them.
      expect(run('clean.html', '<p>Qzx vlorp 7310.</p>\n')).toBe(0);
      expect(run('link.html', '<a href="mailto:someone.real%40gmail.com">x</a>\n')).toBe(1);
      expect(run('mail.html', '<p>mail someone.real&#64;gmail.com</p>\n')).toBe(1);
      // `--file=<f>` checks that file; an option it doesn't know stops it instead of checking something else.
      expect(withArgs(`--file=${join(d, 'mail.html')}`)).toBe(1);
      expect(withArgs(`--file=${join(d, 'clean.html')}`)).toBe(0);
      expect(withArgs('--fil', join(d, 'mail.html'))).toBe(2);
      // One mode at a time, and file names only after --file: otherwise it would check something else and pass.
      expect(withArgs(join(d, 'mail.html'))).toBe(2);
      expect(withArgs('--file', join(d, 'mail.html'), '--staged')).toBe(2);
      // A relative name is read from the folder `npm run` was typed in (INIT_CWD), not the project's.
      const fromD = (name: string) =>
        spawnSync(process.execPath, ['scripts/check-privacy.ts', '--file', name], {
          encoding: 'utf8',
          env: { ...process.env, INIT_CWD: d },
        }).status;
      expect(fromD('clean.html')).toBe(0);
      expect(fromD('mail.html')).toBe(1);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 30_000);

  it('never prints a match in full', () => {
    const [f] = scanText('a', 'mail someone.real@gmail.com');
    expect(f!.hint).not.toContain('gmail');
    expect(f!.hint).toMatch(/^som…\(\d+\)$/);
  });

  it('scans only the added lines of a diff, with their line numbers', () => {
    const diff = [
      'diff --git a/docs/a.md b/docs/a.md',
      '--- a/docs/a.md',
      '+++ b/docs/a.md',
      '@@ -10,0 +11,2 @@',
      '+fine line',
      '+mail someone.real@gmail.com',
      '@@ -20 +21 @@',
      '-removed someone.else@gmail.com',
      '+also fine',
      'diff --git a/scripts/lib/privacy.ts b/scripts/lib/privacy.ts',
      '--- a/scripts/lib/privacy.ts',
      '+++ b/scripts/lib/privacy.ts',
      '@@ -1 +1 @@',
      '+// someone.real@gmail.com is how a pattern is described',
    ].join('\n');
    expect(scanDiff(diff, [], 'abc1234:')).toEqual([
      {
        file: 'abc1234:docs/a.md',
        line: 12,
        rule: 'email address',
        hint: expect.any(String) as string,
      },
    ]);
    expect(SELF_FILES).toContain('scripts/lib/privacy.ts');
  });
});

describe('refreshing the private denylist', () => {
  it('keeps the identifying parts of names, links and Tailscale names and drops generic words', () => {
    expect(
      denylistTerms([
        'Shag Drills',
        'shag drills',
        'https://www.instagram.com/fake.teacher/saved/aerials-2025/17890000000000001/',
        'https://www.youtube.com/playlist?list=PLfakeFAKEfake01',
        'studio-mac.tail9f3c2a.ts.net.',
        'https://studio-mac.tail9f3c2a.ts.net',
        'Liked videos',
        'Saved',
        'abc',
        '1234',
        null,
      ]),
    ).toEqual([
      '17890000000000001',
      'aerials-2025',
      'fake.teacher',
      'PLfakeFAKEfake01',
      'Shag Drills',
      'studio-mac',
      'tail9f3c2a',
    ]);
  });

  it('rewrites only its own block and keeps the lines you wrote', () => {
    const first = mergeDenylist('', ['alpha-term']);
    expect(first).toContain(`${DENYLIST_BEGIN}\nalpha-term\n${DENYLIST_END}\n`);
    const mine = first.replace('# Add your own', 'my-own-term\n# Add your own');
    const second = mergeDenylist(mine, ['beta-term']);
    expect(second).toContain('my-own-term');
    expect(second).toContain('beta-term');
    expect(second).not.toContain('alpha-term');
    expect(parseDenylist(second)).toEqual(['my-own-term', 'beta-term']);
  });
});

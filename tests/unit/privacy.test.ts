// Personal-data check (docs/process.md § 10). Tooling, so the tests carry no requirement ID.
// Real-looking values here are made up; this file is allowed to contain them (SELF_FILES).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeEntities,
  DENYLIST_BEGIN,
  DENYLIST_END,
  denylistTerms,
  formatFindings,
  formatNotes,
  mergeDenylist,
  parseDenylist,
  scanDiff,
  scanNames,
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

  it('finds a name or a token next to a low line, in a text and in the name of a file', () => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    for (const [text, rule] of [
      ['status_tail9f3c2a.json', 'Tailscale tailnet'],
      ['tail9f3c2a_status', 'Tailscale tailnet'],
      ['my_studio-mac.cat-crocodile.ts.net_x', 'Tailscale name'],
      [`token_${token}.txt`, 'GitHub token'],
      [`x_sk-ant-api03-${'x'.repeat(30)}`, 'Anthropic key'],
      [`x_AKIA${'A1'.repeat(8)}_y`, 'AWS key'],
      [`x_AIza${'a1B2c'.repeat(7)}_y`, 'Google key'],
      ['x_xoxb-1234567890ab', 'Slack token'],
      ['x_sessionid=12345678%3AabcdefGHIJKLmnop', 'cookie value'],
      ['someone.real@gmail.com_x', 'email address'],
    ] as const) {
      expect(rules(text), text).toEqual([rule]);
      expect(
        scanNames([`docs/${text}`]).map((f) => f.rule),
        text,
      ).toEqual([rule]);
    }
    expect(rules('my_mac.tail1234.ts.net_x, detail12345, x_git@github.com')).toEqual([
      'email address',
    ]);
    // Other text around an address that is let through doesn't make it one.
    expect(rules('...git@github.com, -noreply@anthropic.com')).toEqual([]);
  });

  it("doesn't take the name of a picture or a script with an @ for an email address", () => {
    for (const path of ['public/icon@2x.png', 'a/home@pixel.png', 'a/icon@2x.min.js', 'a@b.d.ts'])
      expect(scanNames([path]), path).toEqual([]);
    // `.md` is also a country's.
    for (const path of [
      'someone.real@gmail.com',
      'someone.real@gmail.com.txt',
      'someone.real@mail.md',
    ])
      expect(scanNames([`a/${path}`]), path).toMatchObject([
        { file: `a/…(${path.length})`, rule: 'email address' },
      ]);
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

  it('reads a percent-encoded address on a line of a file, a diff or a commit message', () => {
    const terms = ['Canción', 'Lindy Friends'];
    const term = (line: number, n = 1) => ({
      file: 'docs/a.md',
      line,
      rule: 'private denylist',
      hint: `term #${n}`,
    });
    const pasted = 'See https://example.test/saved/Canci%C3%B3n/ for more';
    expect(scanText('docs/a.md', `fine\n${pasted}`, terms)).toEqual([term(2)]);
    expect(scanText('docs/a.md', '/Canci%25C3%25B3n', terms)).toEqual([term(1)]);
    expect(rules('mailto:me%40gmail.com')).toEqual(['email address']);
    expect(rules('mailto:me%40example.test, 100% %zz %C3')).toEqual([]);
    // Written both ways on one line, it is one finding; on two lines, two.
    expect(scanText('docs/a.md', `Canción: ${pasted}\n${pasted}`, terms)).toEqual([
      term(1),
      term(2),
    ]);
    // Two addresses whose masks are the same are two findings, however they are written.
    expect(rules('some.one@gmail.com, some.two%40gmail.com')).toHaveLength(2);
    expect(rules('some.one@gmail.com, some.one%40gmail.com')).toHaveLength(1);
    // A term that looks encoded is still found as written.
    expect(scanText('docs/a.md', '/Lindy%2041', ['Lindy%2041'])).toHaveLength(1);
    const diff = (file: string) =>
      [`--- a/${file}`, `+++ b/${file}`, '@@ -4,0 +5,2 @@', '+fine', `+${pasted}`].join('\n');
    expect(scanDiff(diff('docs/a.md'), terms)).toEqual([term(6)]);
    for (const file of SELF_FILES) {
      expect(scanText(file, pasted, terms)).toEqual([]);
      expect(scanDiff(diff(file), terms)).toEqual([]);
    }
  });

  it('reads an address whose bytes are Latin-1, without losing what it found before', () => {
    const found = (text: string, term = 'Canción') => {
      const diff = `+++ b/a.md\n@@ -0,0 +1 @@\n+${text}`;
      return [
        scanText('a.md', text, [term]).length,
        scanDiff(diff, [term]).length,
        scanPage('a.html', `<a href="${text}">x</a>`, [term]).length,
      ];
    };
    for (const address of [
      '/Canci%F3n',
      '/canci%f3n/',
      '/%43anci%F3%6E',
      '/Canci%25F3n',
      '?q=the+Canci%F3n',
      // Next to other bytes, in Latin-1 and in UTF-8.
      '/%E1%F3Canci%F3n',
      '/%C3%B3%F3Canci%F3n',
      '/%F3Canci%C3%B3n',
    ])
      expect(found(address), address).toEqual([1, 1, 1]);
    expect(found('/Ana%92s', 'Ana’s')).toEqual([1, 1, 1]);
    // `%AA` is ª, which is compared as an "a": the token after it is still one.
    expect(rules(`/%AAghp_${'a1B2'.repeat(9)}`)).toContain('GitHub token');
    expect(found('/Canci%C3%B3n', 'CanciÃ³n')).toEqual([0, 0, 0]);
  });

  it("reads a + in an address's query as a space", () => {
    const found = (text: string, term = 'Lindy Friends') => [
      scanText('a.md', text, [term]).length,
      scanPage('a.html', `<a href="${text}">x</a>`, [term]).length,
    ];
    for (const address of [
      'https://example.test/?q=Lindy+Friends',
      '?a=1&q=the+Lindy+Friends#top',
      '?q=the%20best+Lindy+Friends',
      // In an address inside another one, and with other characters encoded.
      '?to=https%3A%2F%2Fexample.test%2F%3Fq%3DLindy%2BFriends',
    ])
      expect(found(address), address).toEqual([1, 1]);
    // A space in the query, as written or once decoded, doesn't end it.
    for (const address of [
      '?q=the best+Lindy+Friends',
      '?to=https%3A%2F%2Fexample.test%2F%3Fq%3Dthe%20best%2BLindy%2BFriends',
      '?to=https%3A%2F%2Fexample.test%2F%3Fq%3Dthe+best%2BLindy%2BFriends',
    ])
      expect(found(address), address).toEqual([1, 1]);
    expect(found('?q=Canci%C3%B3n+Lindy', 'Canción Lindy')).toEqual([1, 1]);
    expect(found("?q=Ana's+Studio", "ana's studio")).toEqual([1, 1]);
    // Decoded, a real plus looks like the one of an address inside another one: found too, to be safe.
    expect(found('?q=Lindy%2BFriends')).toEqual([1, 1]);
    // A term with a plus is still found.
    expect(found('?q=Lindy+Friends', 'Lindy+Friends')).toEqual([1, 1]);
    expect(found('?q=%C3%B3+Lindy+Friends', 'ó+Lindy+Friends')).toEqual([1, 1]);
    // As a browser writes a term with both: its plus encoded, its space as a plus.
    expect(found('?q=A%2BB+Friends', 'A+B Friends')).toEqual([1, 1]);
    expect(found('?q=C%2B%2B+Friends', 'C++ Friends')).toEqual([1, 1]);
    // Only in a query: elsewhere a plus is a plus.
    expect(found('/Lindy+Friends')).toEqual([0, 0]);
    expect(
      scanPage('a.html', '<a href="?q=Lindy&plus;Friends">x</a>', ['Lindy Friends']),
    ).toHaveLength(1);
  });

  it('reads an address broken over lines as a browser does: without its line breaks and tabs', () => {
    const lines = (html: string) =>
      scanPage('page.html', html, ['Canción', 'Lindy Friends']).map((f) => f.line);
    expect(lines('<p>x</p>\n<a href="/Canci%C3%\nB3n/">x</a>\n<p>y</p>')).toEqual([3]);
    expect(lines('<p>x</p>\n<a href="/Can\nción/">x</a>')).toEqual([3]);
    expect(lines('<a\n  href="/Can\r\nci\n\tón/"\n>x</a>')).toEqual([4]);
    for (const attribute of [
      "href='/Can\nción'",
      'HREF = "/Can\nción"',
      'title="x" href="/Can\nción"',
      'href="?q=Lin\ndy+Friends"',
    ])
      expect(lines(`<a ${attribute}>x</a>`), attribute).toEqual([2]);
    expect(lines('<img src="/Can\nción.jpg">')).toEqual([2]);
    expect(lines('<body background="/Can\nción.jpg">')).toEqual([2]);
    expect(lines('<img srcset="/a.jpg 1x, /Can\nción.jpg 2x">')).toEqual([2]);
    expect(lines('<meta http-equiv="refresh" content="0;url=/Can\nción">')).toEqual([2]);
    expect(lines('<a href="/Can\tción">x</a>')).toEqual([1]);
    expect(lines('<a href="/Can&#10;ción">x</a>')).toEqual([1]);
    expect(lines('<a href="/Can&NewLine;ci&Tab;ón">x</a>')).toEqual([1]);
    // An unclosed quote in the text before it hides nothing.
    expect(lines('<p>href="</p><a href="/Can\nción">x</a>')).toEqual([2]);
    // Text isn't an address: there a line break is a space.
    expect(lines('<p>Can\nción</p>')).toEqual([]);
    expect(lines('<p title="Can\nción">x</p>')).toEqual([]);
  });

  // Nine runs of the script, slow on a busy Mac: time to spare.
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

  it('takes +++ for a file header only outside a hunk', () => {
    const terms = ['Lindy Friends'];
    const found = (...diff: string[]) =>
      scanDiff(diff.join('\n'), terms).map((f) => `${f.file}:${f.line}`);
    const header = ['--- a/docs/a.md', '+++ b/docs/a.md'];
    // An added line `++ …`, and what follows it.
    expect(
      found(...header, '@@ -3,0 +4,3 @@', '+++ Lindy Friends', '+++ /dev/null', '+Lindy Friends'),
    ).toEqual(['docs/a.md:4', 'docs/a.md:6']);
    // Without counts (one line), and with a removed `-- …`.
    expect(
      found(...header, '@@ -3 +4 @@', '--- a/x', '+++ Lindy Friends', '@@ -8 +9 @@', '-x', '+++ y'),
    ).toEqual(['docs/a.md:4']);
    // The next file's header right after a hunk; a file that is deleted; one that ends without a line break.
    expect(
      found(
        ...header,
        '@@ -1 +1 @@',
        '-Lindy Friends',
        '\\ No newline at end of file',
        '+++ x',
        '\\ No newline at end of file',
        'diff --git a/docs/gone.md b/docs/gone.md',
        '--- a/docs/gone.md',
        '+++ /dev/null',
        '@@ -1,2 +0,0 @@',
        '-Lindy Friends',
        '-++ b/docs/x.md',
        'diff --git a/docs/b.md b/docs/b.md',
        '--- a/docs/b.md',
        '+++ b/docs/b.md',
        '@@ -1,0 +2 @@',
        '+Lindy Friends',
      ),
    ).toEqual(['docs/b.md:2']);
    // Lines of context, an empty one also without its space (diff.suppressBlankEmpty).
    expect(
      found(
        ...header,
        '@@ -1,3 +1,5 @@',
        ' a',
        '',
        '+++ b',
        ' c',
        '+Lindy Friends',
        '+++ b/docs/c.md',
      ),
    ).toEqual(['docs/a.md:5']);
    // A merge, as `git show` writes it: a column for each parent.
    expect(
      found(
        'diff --cc docs/a.md',
        ...header,
        '@@@ -2,1 -2,2 +2,3 @@@',
        '- old',
        ' -b',
        '++++ Lindy Friends',
        '+ x',
        '++Lindy Friends',
        'diff --cc docs/b.md',
        '--- a/docs/b.md',
        '+++ b/docs/b.md',
        '@@@ -1,0 -1,0 +1,1 @@@',
        '++Lindy Friends',
      ),
    ).toEqual(['docs/a.md:2', 'docs/a.md:4', 'docs/b.md:1']);
    // A count git got wrong in a merge (-1, written without its sign) hides nothing after it.
    expect(
      found(
        'diff --cc docs/a.md',
        ...header,
        '@@@ -3,0 -2,4 +3,18446744073709551615 @@@',
        ' -old',
        '@@@ -9,0 -9,0 +9,1 @@@',
        '++Lindy Friends',
        'diff --cc docs/b.md',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/docs/b.md',
        '@@@ -0,0 -0,0 +1,1 @@@',
        '++Lindy Friends',
      ),
    ).toEqual(['docs/a.md:9', 'docs/b.md:1']);
  });

  it("checks files' names, and masks the part of a path that holds what it found", () => {
    const terms = ['Lindy Friends', 'Canción', 'one/two'];
    const names = (...paths: string[]) =>
      formatFindings(scanNames(paths, terms, 'abc1234:')).split('\n');
    expect(scanNames(['docs/a.md', 'src/x y.ts'], terms)).toEqual([]);
    expect(names('docs/a.md', 'docs/Lindy Friends.md')).toEqual([
      '  abc1234:docs/…(16) (file name)  private denylist  term #1',
    ]);
    expect(names('docs/lindy friends/Canci%F3n/a.md')).toEqual([
      '  abc1234:docs/…(13)/…(9)/a.md (file name)  private denylist  term #1',
      '  abc1234:docs/…(13)/…(9)/a.md (file name)  private denylist  term #2',
    ]);
    // Over two folders, the whole path.
    expect(names('docs/one/two.md')).toEqual([
      '  abc1234:…(15) (file name)  private denylist  term #3',
    ]);
    // The same when masking one part would leave the rest of a match, or another one, in sight.
    const masked = (path: string, ...more: string[]) =>
      new Set(scanNames([path], [...terms, ...more]).map((f) => f.file));
    expect(masked('docs/sessionid=abcdefghij0123456789/klmnopqrst.txt')).toEqual(
      new Set(['…(50)']),
    );
    expect(masked('Lindy Friends/Ana Secret.md', 'Lindy Friends/Ana Secret')).toEqual(
      new Set(['…(27)']),
    );
    expect(masked('Canción?/Lindy+Friends.md')).toEqual(new Set(['…(8)/…(16)']));
    expect(masked('Lindy Friends?/Lindy+Friends.md')).toEqual(new Set(['…(14)/…(16)']));
    // A name often has a dash or a low line for a space.
    for (const file of ['lindy-friends.md', 'the_lindy_friends.md', 'lindy_-_friends'])
      expect(scanNames([`docs/${file}`], terms), file).toMatchObject([
        { file: `docs/…(${file.length})`, rule: 'private denylist', hint: 'term #1' },
      ]);
    expect(scanNames(['docs/some_one@gmail.com'])).toHaveLength(1);
    // Also when the term has them, or the name has them encoded or as another dash.
    const holds = (path: string, term: string) => scanNames([path], [term]).length;
    for (const [path, term] of [
      ['dance_club.md', 'dance-club'],
      ['dance club.md', 'dance-club'],
      ['foo-bar-baz', 'foo_bar_baz'],
      ['lindy-friends.md', 'Lindy - Friends'],
      ['Lindy%5FFriends', 'Lindy Friends'],
      ['Lindy%2DFriends', 'Lindy Friends'],
      ['Lindy–Friends.md', 'Lindy Friends'],
    ] as const)
      expect(holds(path, term), `${path}: ${term}`).toBe(1);
    // The files the check doesn't read, as they hold its patterns.
    expect(holds(SELF_FILES[0]!, 'lib/privacy')).toBe(0);
    // A term of nothing but dashes isn't every name's.
    expect(holds('docs/a b.md', '---')).toBe(0);
    expect(names('docs/some.one@gmail.com.txt')).toEqual([
      '  abc1234:docs/…(22) (file name)  email address  som…(22)',
    ]);
    // What is found inside such a file names it masked too, also when git quotes the path or ends it with a tab.
    expect(scanText('docs/Canción.md', 'Lindy Friends', terms)).toMatchObject([
      { file: 'docs/…(10)', line: 1 },
    ]);
    const inDiff = (path: string) =>
      scanDiff(`+++ ${path}\n@@ -0,0 +7 @@\n+Lindy Friends`, terms).map((f) => f.file);
    expect(inDiff('b/docs/Lindy Friends.md\t')).toEqual(['docs/…(16)']);
    expect(inDiff('"b/docs/Canci\\303\\263n \\"x\\".md"')).toEqual(['docs/…(14)']);
    expect(inDiff('"b/docs/a\\\\\\303\\261 b.md"\t')).toEqual(['docs/a\\ñ b.md']);
  });

  // Runs git and the script many times: time to spare.
  it('takes the names of a commit being merged, picked or reverted as names the repository has', () => {
    const d = mkdtempSync(join(tmpdir(), 'dl-privacy-'));
    try {
      const git = (...a: string[]) => spawnSync('git', a, { cwd: d, encoding: 'utf8' });
      const commit = (path: string) => {
        mkdirSync(join(d, path, '..'), { recursive: true });
        writeFileSync(join(d, path), path);
        git('add', '-A');
        expect(git('commit', '-q', '-m', 'x').status).toBe(0);
      };
      const staged = () => {
        const script = resolve('scripts/check-privacy.ts');
        const r = spawnSync(process.execPath, [script, '--staged'], { cwd: d, encoding: 'utf8' });
        return { status: r.status, noted: /term #\d+/g.exec(r.stdout)?.[0] };
      };
      git('init', '-q', '-b', 'main');
      git('config', 'user.name', 'x');
      git('config', 'user.email', 'x@example.test');
      commit('a.md');
      git('branch', 'work');
      git('branch', 'other');
      commit('test-media/x.ts');
      git('checkout', '-q', 'other');
      commit('lindy-friends/x.ts');
      git('checkout', '-q', 'work');
      commit('b.md');
      mkdirSync(join(d, '.git/info'), { recursive: true });
      writeFileSync(join(d, '.git/info/privacy-denylist'), 'Test Media\nLindy Friends\nCanción\n');

      git('merge', '-q', '--no-commit', '--no-ff', 'main');
      expect(staged()).toEqual({ status: 0, noted: 'term #1' });
      // A name added by hand in the merge is still new.
      writeFileSync(join(d, 'Canción.md'), '');
      git('add', '-A');
      expect(staged().status).toBe(1);
      git('rm', '-q', '-f', 'Canción.md');
      git('merge', '--abort');

      // Two branches at once.
      git('merge', '-q', '--no-commit', '--no-ff', 'main', 'other');
      expect(git('ls-files').stdout).toContain('lindy-friends/x.ts');
      expect(staged().status).toBe(0);
      git('reset', '-q', '--hard');

      // A pick (or a rebase) that stops at a conflict and is committed by hand.
      writeFileSync(join(d, 'c.md'), 'work');
      git('add', '-A');
      git('commit', '-q', '-m', 'x');
      git('checkout', '-q', 'main');
      writeFileSync(join(d, 'c.md'), 'main');
      commit('test-media/y.ts');
      git('checkout', '-q', 'work');
      expect(git('cherry-pick', 'main').status).toBe(1);
      writeFileSync(join(d, 'c.md'), 'both');
      git('add', '-A');
      expect(staged()).toEqual({ status: 0, noted: 'term #1' });
      git('cherry-pick', '--abort');

      // The same of a revert, which brings back what its commit took away.
      git('checkout', '-q', 'main');
      git('rm', '-q', '-r', 'test-media');
      commit('c.md');
      writeFileSync(join(d, 'c.md'), 'later');
      git('commit', '-q', '-a', '-m', 'x');
      expect(git('revert', '--no-edit', 'HEAD~1').status).toBe(1);
      git('add', '-A');
      expect(git('ls-files').stdout).toContain('test-media/x.ts');
      expect(staged()).toEqual({ status: 0, noted: 'term #1' });
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 30_000);

  it('notes each private term once, with how many more names hold it', () => {
    const names = ['src/test-media/a.ts', 'src/test-media/b.ts', 'src/lab.ts', 'src/lab/c.ts'];
    expect(formatNotes(scanNames(names, ['Test Media', 'lab', 'other'])).split('\n')).toEqual([
      '  src/…(10)/a.ts (file name)  private denylist  term #1, and 1 more with this term',
      '  src/…(6) (file name)  private denylist  term #2, and 1 more with this term',
    ]);
  });

  // Runs git and the script many times: time to spare.
  it('checks the names of the staged, committed and tracked files', () => {
    const d = mkdtempSync(join(tmpdir(), 'dl-privacy-'));
    try {
      const git = (...a: string[]) => {
        const r = spawnSync('git', a, { cwd: d, encoding: 'utf8' });
        expect(r.status, r.stderr).toBe(0);
      };
      const commit = () => git('commit', '-q', '-m', 'x');
      const script = resolve('scripts/check-privacy.ts');
      /** What a mode refuses, and what it only notes, without the commit they came from. */
      const run = (...a: string[]) => {
        const r = spawnSync(process.execPath, [script, ...a], { cwd: d, encoding: 'utf8' });
        const output = r.stdout + r.stderr;
        expect(output).not.toMatch(/lindy friends|canci/i);
        const lines = (text: string) =>
          text
            .split('\n')
            .filter((l) => l.startsWith('  '))
            .map((l) => l.trim().replace(/^[0-9a-f]{7}:/, ''))
            .sort();
        const [refused, notes] = [lines(r.stderr), lines(r.stdout)];
        expect(r.status, output).toBe(refused.length ? 1 : 0);
        // What a mask stands for, and where to look the name up.
        const masked = /…\(\d+\)[/ :]/.test(output.replace(/^In a path.*$/m, ''));
        const where = { '--history': 'git show --name-only', '--staged': 'git status' }[a[0] ?? ''];
        expect(output.includes('In a path')).toBe(masked);
        if (masked) expect(output).toContain(where ?? 'git ls-files');
        return { refused, notes };
      };
      const check = (...a: string[]) => {
        const { refused, notes } = run(...a);
        expect(notes).toEqual([]);
        return refused;
      };
      const name = (path: string, n = 1) => `${path} (file name)  private denylist  term #${n}`;

      git('init', '-q');
      git('config', 'user.name', 'x');
      git('config', 'user.email', 'x@example.test');
      // Settings of the user's git that change how a diff names its files.
      git('config', 'diff.mnemonicPrefix', 'true');
      mkdirSync(join(d, '.git/info'), { recursive: true });
      writeFileSync(join(d, '.git/info/privacy-denylist'), 'Lindy Friends\nCanción\nTest Media\n');
      mkdirSync(join(d, 'docs'));
      writeFileSync(join(d, 'docs/a.md'), 'fine\nand more\n');
      git('add', '-A');
      expect(check('--staged')).toEqual([]);
      // Before the first commit the repository has no names.
      writeFileSync(join(d, 'Lindy Friends'), '');
      git('add', '-A');
      expect(check('--staged')).toEqual([name('…(13)')]);
      git('rm', '-q', '-f', 'Lindy Friends');
      commit();

      // A file only announced to git isn't a name the repository has.
      writeFileSync(join(d, 'lindy friends 1'), '');
      writeFileSync(join(d, 'lindy friends 2'), '');
      git('add', '-N', 'lindy friends 1');
      git('add', 'lindy friends 2');
      expect(check('--staged')).toEqual([name('…(15)')]);
      git('rm', '-q', '-f', 'lindy friends 1', 'lindy friends 2');

      // An empty file, a binary one and a renamed one, whose name git quotes.
      writeFileSync(join(d, 'docs/Lindy Friends.md'), '');
      writeFileSync(join(d, 'docs/lindy friends.bin'), Buffer.from([0, 1, 2, 255]));
      renameSync(join(d, 'docs/a.md'), join(d, 'docs/Canción.md'));
      git('add', '-A');
      const three = [name('docs/…(16)'), name('docs/…(17)'), name('docs/…(10)', 2)].sort();
      expect(check('--staged')).toEqual(three);
      commit();
      expect(check('--history')).toEqual(three);
      // In the whole tree a private term in a name is a note, so an ordinary name doesn't stop every check.
      expect(run()).toEqual({
        refused: [],
        notes: [name('docs/…(10)', 2), `${name('docs/…(16)')}, and 1 more with this term`],
      });

      // A line in such a file: the path is masked, and the name, not new, isn't reported again.
      writeFileSync(join(d, 'docs/Canción.md'), 'fine\nLindy Friends\nand more\n');
      git('add', '-A');
      expect(check('--staged')).toEqual(['docs/…(10):2  private denylist  term #1']);
      git('reset', '-q', '--hard');

      // Taking the names away is fine to commit; the history keeps them.
      git('rm', '-q', '-r', 'docs');
      expect(check('--staged')).toEqual([]);
      commit();
      expect(check()).toEqual([]);
      expect(check('--history')).toHaveLength(3);

      // A term the repository's names already hold is a note in a new name too: a file in such a folder, or one moved.
      mkdirSync(join(d, 'test-media'));
      writeFileSync(join(d, 'test-media/a.ts'), 'fine\n');
      git('add', '-A');
      expect(check('--staged')).toEqual([name('…(10)/a.ts', 3)]);
      commit();
      writeFileSync(join(d, 'test-media/b.ts'), 'fine\n');
      git('add', '-A');
      expect(run('--staged')).toEqual({ refused: [], notes: [name('…(10)/b.ts', 3)] });
      commit();
      git('mv', 'test-media', 'test_media');
      expect(run('--staged')).toEqual({
        refused: [],
        notes: [`${name('…(10)/a.ts', 3)}, and 1 more with this term`],
      });
      // Another term in such a path is refused, and so is a term in a text of the whole tree.
      writeFileSync(join(d, 'test_media/Canción.ts'), 'fine\n');
      git('add', '-A');
      expect(run('--staged').refused).toEqual([name('…(10)/…(10)', 2)]);
      git('rm', '-q', '-f', 'test_media/Canción.ts');
      writeFileSync(join(d, 'test_media/a.ts'), 'my test media\n');
      git('add', '-A');
      expect(run().refused).toEqual(['…(10)/a.ts:1  private denylist  term #3']);
      writeFileSync(join(d, 'test_media/a.ts'), 'fine\n');
      // An email address or a token in a name is refused in the whole tree too.
      writeFileSync(join(d, 'some.one@gmail.com'), '');
      git('add', '-A');
      expect(run().refused).toEqual(['…(18) (file name)  email address  som…(18)']);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 30_000);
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

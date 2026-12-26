// Personal-data check (docs/process.md § 10). Tooling, so the tests carry no requirement ID.
// Real-looking values here are made up; this file is allowed to contain them (SELF_FILES).
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeEntities,
  DENYLIST_BEGIN,
  DENYLIST_END,
  denylistTerms,
  formatFindings,
  mergeDenylist,
  parseDenylist,
  refreshedDenylist,
  scanDiff,
  scanMessage,
  scanNames,
  scanPage,
  scanText,
  SELF_FILES,
  termsIn,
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
      const inName = scanNames([`docs/${text}`]).map((f) => f.rule);
      expect(inName, text).toEqual([rule]);
    }
    expect(rules('my_mac.tail1234.ts.net_x, detail12345')).toEqual([]);
  });

  it("finds a private term in a file's name, however its words are joined", () => {
    const holds = (path: string, term: string) => scanNames([path], [term]).length === 1;
    for (const name of [
      'Lindy Friends.md',
      'lindy-friends.md',
      'the_lindy_friends.md',
      'lindy_-_friends',
      'lindy.friends.md',
      'lindy+friends.md',
      'LindyFriends.md',
      'Lindy–Friends.md',
      'Lindy%20Friends.md',
      'Lindy%5FFriends/a.md',
    ])
      expect(holds(`docs/${name}`, 'Lindy Friends'), name).toBe(true);
    expect(holds('docs/Canci%F3n.md', 'Canción')).toBe(true);
    expect(holds('dance club.md', 'dance-club')).toBe(true);
    // Names are often typed without their accents, or with an accent as a character of its own.
    expect(holds('docs/cancion-swing.md', 'Canción Swing')).toBe(true);
    expect(holds('docs/CANCIÓN.md'.normalize('NFD'), 'cancion')).toBe(true);
    expect(scanText('docs/Cancion.md', 'my message', ['Canción', 'message'])[0]!.file).toBe(
      '…(15)',
    );
    expect(holds('docs/lindy-friends.md', 'Lindy - Friends')).toBe(true);
    expect(holds('docs/one/two.md', 'one/two')).toBe(true);
    // Only between the words of the term, and not over two folders.
    expect(holds('docs/start-api-notes.md', 'Tap In')).toBe(false);
    expect(holds('lindy/friends.md', 'Lindy Friends')).toBe(false);
    // A term that is almost only signs isn't in every name.
    expect(holds('docs/a b.md', '---')).toBe(false);
    expect(holds('docs/cab.md', 'A & B')).toBe(false);
    expect(holds('docs/abc.md', 'C++')).toBe(false);
    // The files the check doesn't read, as they hold its patterns.
    expect(holds(SELF_FILES[0]!, 'lib/privacy')).toBe(false);
  });

  it("tells a picture's scale or a version in a file's name from an email address", () => {
    for (const name of [
      'icon@2x.png',
      'icon@2x.webm',
      'icon@2x.svg.gz',
      'a@1.5x.min.js',
      'a%402x.md',
      'react@19.0.0.patch',
      'pkg@1.2.3-beta.1.tgz',
    ])
      expect(scanNames([`public/${name}`]), name).toEqual([]);
    for (const name of [
      'some_one@gmail.com',
      'someone.real@gmail.com.txt',
      'someone.real@mail.md',
      'me@2x.com',
      'me@2x.gmail.com.txt',
      'me@3x.io',
      'me@163.com',
    ])
      expect(
        scanNames([`docs/${name}`]).map((f) => f.rule),
        name,
      ).toEqual(['email address']);
  });

  it('never prints a path that holds a finding, and keeps the commit it is in', () => {
    const terms = ['Lindy Friends', 'message'];
    expect(
      formatFindings(scanNames(['docs/a.md', 'docs/Lindy Friends.md'], terms, 'abc1234:')),
    ).toBe('  abc1234:…(21) (file name)  private denylist  term #1');
    expect(scanText('docs/Lindy Friends.md', 'my message', terms)).toMatchObject([
      { file: '…(21)', line: 1 },
    ]);
    expect(scanText('docs/a.md', 'my message', terms)).toMatchObject([{ file: 'docs/a.md' }]);
    // As git writes it: a tab after a path with spaces, quotes around one with quotes in it.
    const inDiff = (path: string) =>
      scanDiff(`+++ ${path}\n@@ -0,0 +7 @@\n+my message`, terms, 'abc1234:').map((f) => f.file);
    expect(inDiff('b/docs/Lindy Friends.md\t')).toEqual(['abc1234:…(21)']);
    expect(inDiff('"b/docs/Lindy \\"Friends\\".md"\t')).toEqual(['abc1234:…(23)']);
    expect(inDiff('"b/docs/Lindy\\tFriends\\001.md"')).toEqual(['abc1234:…(22)']);
    expect(inDiff('"b/docs/a\\\\b.md"')).toEqual(['abc1234:docs/a\\b.md']);
    expect(inDiff('b/docs/a b.md\t')).toEqual(['abc1234:docs/a b.md']);
    // A commit's message isn't a file: its label stays.
    expect(scanMessage('abc1234', 'x\nLindy Friends', terms)).toMatchObject([
      { file: 'abc1234 (message)', line: 2 },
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

  it('finds a private term typed without its accents, and one listed without them, in any text', () => {
    const term = ['Canción Ñandú'];
    expect(rules('my Cancion Nandu list', term)).toEqual(['private denylist']);
    expect(rules('my CANCION NANDU list', term)).toEqual(['private denylist']);
    // The other way round: the list has it as it was typed, the text as it is called.
    expect(rules('my Canción Ñandú list', ['cancion nandu'])).toEqual(['private denylist']);
    // An accent written after its letter, as a Mac writes a file's name.
    expect(rules('my Cancio\u0301n N\u0303andu\u0301 list', ['cancion nandu'])).toEqual([
      'private denylist',
    ]);
    // Letters that aren't a letter with an accent, as they are typed on a keyboard without them.
    expect(rules('Smorrebrod Strasse', ['Smørrebrød Straße'])).toEqual(['private denylist']);
    expect(rules('Lodz Coeur AEther', ['Łódź Cœur Æther'])).toEqual(['private denylist']);
    expect(rules('ISTANBUL Dogru', ['İstanbul Doğru'])).toEqual(['private denylist']);
    // Wherever a text is read: an address, a diff, a commit's message, a page.
    expect(rules('https://x.example/Cancion%20Nandu', term)).toEqual(['private denylist']);
    expect(rules('https://x.example/?q=cancion+nandu', term)).toEqual(['private denylist']);
    const diff = ['+++ b/docs/a.md', '@@ -0,0 +1 @@', '+see cancion nandu'].join('\n');
    expect(scanDiff(diff, term)).toMatchObject([{ file: 'docs/a.md', line: 1 }]);
    expect(scanMessage('abc1234', 'x\ncancion nandu', term)).toMatchObject([{ line: 2 }]);
    expect(scanPage('p.html', '<p>Can<b>cion</b> Nandu</p>', term)).toMatchObject([{ line: 1 }]);
    // Reported once, whichever way it was written.
    expect(rules('Canción Ñandú, cancion nandu', term)).toEqual(['private denylist']);
    // Another word stays another word.
    expect(rules('my Cancan Nandu list', term)).toEqual([]);
    // Only the accents of Latin letters go: where a script has a letter with its mark on it, that is another letter.
    expect(rules('कल ハハハ', ['किला', 'パパパ'])).toEqual([]);
    // Where a script has no letter with the mark on it, a term is found inside a longer word, as any term is, in a
    // text and in a name.
    expect(rules('नई किताबें', ['नई किताब'])).toEqual(['private denylist']);
    expect(scanNames(['docs/नई-किताबें.md'], ['नई किताब'])).toHaveLength(1);
    expect(scanNames(['docs/किताबें.md'], ['किताब'])).toHaveLength(1);
    // In a name any signs can be between a term's words: an emoji's are signs too.
    expect(scanNames(['docs/fave-moves.md'], ['Fave #\ufe0f\u20e3 moves'])).toHaveLength(1);
    expect(scanNames(['docs/1-fave-moves.md'], ['1\ufe0f\u20e3 Fave moves'])).toHaveLength(1);
    // In a name such a mark is a sign, also inside a word: a term is found with other such marks or none, which it
    // isn't in a text; not the other way round.
    for (const name of ['docs/कुतुब.md', 'docs/कतब.md', 'docs/कताब.md']) {
      expect(scanNames([name], ['किताब']), name).toHaveLength(1);
      expect(rules(name, ['किताब']), name).toEqual([]);
    }
    expect(scanNames(['docs/किताब.md'], ['कतब'])).toEqual([]);
    // Both ways round, for a letter the script has with its mark: a term without the mark isn't in a text that has it.
    expect(rules('ハハパ мой Μαρία 스윙한', ['ハハハ', 'мои', 'Μαρι', '스윙하'])).toEqual([]);
    expect(rules('ハハパ мой Μαρία 스윙한', ['ハハパ', 'мой', 'Μαρία', '스윙한'])).toHaveLength(4);
    // The same in a file's name.
    expect(scanNames(['docs/ハハハ.md', 'docs/мои.md'], ['パパパ', 'мой'])).toEqual([]);
    expect(scanNames(['docs/パパパ.md', 'docs/Мой.md'], ['パパパ', 'мой'])).toHaveLength(2);
    expect(scanNames(['docs/cancion-nandu.md'], term)).toHaveLength(1);
    expect(rules('किला パパパ', ['किला', 'パパパ'])).toEqual([
      'private denylist',
      'private denylist',
    ]);
    // A term that is nothing once compared (only accents, signs nobody sees) is in no line, not in every one.
    const nothing = [
      '\u0301\u0300\u0302',
      '\u20e3\u20e3\u20e3',
      '\u200b\u200b\u200b',
      'e\u0301\u0301\u0301',
    ];
    expect(rules('hello world, e', nothing)).toEqual([]);
    expect(termsIn('hello world', nothing)).toEqual([]);
    expect(scanNames(['docs/hello.md'], nothing)).toEqual([]);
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
});

/** A repository in a temporary folder with a private list, and the check run in it. */
function repository(terms: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'dl-privacy-'));
  const tryGit = (...a: string[]) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  const git = (...a: string[]) => {
    const r = tryGit(...a);
    expect(r.status, `git ${a.join(' ')}: ${r.stderr}`).toBe(0);
    return r.stdout;
  };
  const write = (path: string, text: string | Buffer = '') => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    git('add', '-A');
  };
  const commit = () => git('commit', '-q', '-m', 'x');
  /** What a mode refuses, without the commits it came from, and the terms it only notes. */
  const check = (...a: string[]) => {
    const script = resolve('scripts/check-privacy.ts');
    const r = spawnSync(process.execPath, [script, ...a], { cwd: dir, encoding: 'utf8' });
    const refused = r.stderr
      .split('\n')
      .filter((l) => l.startsWith('  '))
      .map((l) => l.trim().replace(/^[0-9a-f]{7}:/, ''))
      .sort();
    expect(r.status, r.stderr).toBe(refused.length ? 1 : 0);
    for (const term of terms)
      expect((r.stdout + r.stderr).toLowerCase()).not.toContain(term.toLowerCase());
    return { refused, noted: (r.stdout.match(/term #\d+ \(\d+\)/g) ?? []).sort() };
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'x');
  git('config', 'user.email', 'x@example.test');
  mkdirSync(join(dir, '.git/info'), { recursive: true });
  writeFileSync(join(dir, '.git/info/privacy-denylist'), terms.join('\n'));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  return { dir, git, tryGit, write, commit, check, remove };
}

// They run git and the script many times: time to spare.
describe("the names of a repository's files", { timeout: 30_000 }, () => {
  const name = (length: number, n: number) =>
    `…(${length}) (file name)  private denylist  term #${n}`;

  it('refuses a private term in a new name in the hook and in the history, and notes it in the tree', () => {
    const { dir, git, write, commit, check, remove } = repository(['Lindy Friends', 'Canción']);
    try {
      // Before the first commit the repository has no names.
      write('Lindy Friends');
      expect(check('--staged')).toEqual({ refused: [name(13, 1)], noted: [] });
      git('rm', '-q', '-f', 'Lindy Friends');
      write('docs/a.md', 'fine\nand more\n');
      expect(check('--staged')).toEqual({ refused: [], noted: [] });
      commit();
      // A file only announced to git isn't a name the repository has.
      writeFileSync(join(dir, 'lindy friends 1'), '');
      git('add', '-N', 'lindy friends 1');
      writeFileSync(join(dir, 'lindy friends 22'), '');
      git('add', 'lindy friends 22');
      expect(check('--staged').refused).toEqual([name(16, 1)]);
      git('rm', '-q', '-f', 'lindy friends 1', 'lindy friends 22');
      // An empty file, a binary one and a renamed one.
      write('docs/Lindy Friends.md');
      write('docs/lindy friends.bin', Buffer.from([0, 1, 2, 255]));
      renameSync(join(dir, 'docs/a.md'), join(dir, 'docs/Canción.md'));
      git('add', '-A');
      const three = [name(15, 2), name(21, 1), name(22, 1)];
      expect(check('--staged')).toEqual({ refused: three, noted: [] });
      commit();
      expect(check('--history')).toEqual({ refused: three, noted: [] });
      expect(check()).toEqual({ refused: [], noted: ['term #1 (2)', 'term #2 (1)'] });
      // A line in such a file; its name isn't new.
      write('docs/Canción.md', 'fine\nLindy Friends\nand more\n');
      const line = ['…(15):2  private denylist  term #1'];
      expect(check('--staged')).toEqual({ refused: line, noted: [] });
      expect(check().refused).toEqual(line);
      git('reset', '-q', '--hard');
      // Taking the names away can be committed; the history keeps them.
      git('rm', '-q', '-r', 'docs');
      expect(check('--staged').refused).toEqual([]);
      commit();
      expect(check()).toEqual({ refused: [], noted: [] });
      expect(check('--history').refused).toEqual(three);
      // An email address or a token is refused in the whole tree too.
      write('some.one@gmail.com');
      expect(check().refused).toEqual(['…(18) (file name)  email address  som…(18)']);
    } finally {
      remove();
    }
  });

  it('only notes a term in a new name when a name of the last commit holds it', () => {
    const { git, write, commit, check, remove } = repository(['Test Media', 'Canción']);
    try {
      write('test-media/a.ts');
      expect(check('--staged').refused).toEqual([name(15, 1)]);
      commit();
      write('test-media/b.ts');
      expect(check('--staged')).toEqual({ refused: [], noted: ['term #1 (1)'] });
      git('mv', 'test-media', 'test_media');
      expect(check('--staged')).toEqual({ refused: [], noted: ['term #1 (2)'] });
      write('test_media/Canción.ts');
      expect(check('--staged')).toEqual({ refused: [name(21, 2)], noted: ['term #1 (3)'] });
    } finally {
      remove();
    }
  });

  it('takes the names of a commit being merged, picked, reverted or rebased as names it has', () => {
    const { dir, git, tryGit, write, commit, check, remove } = repository([
      'Test Media',
      'Canción',
    ]);
    try {
      const noted = { refused: [], noted: ['term #1 (1)'] };
      write('c.md', 'first');
      commit();
      git('branch', 'work');
      write('c.md', 'main');
      write('test-media/x.ts');
      commit();
      git('checkout', '-q', 'work');
      write('c.md', 'work');
      commit();
      const stops = (...command: string[]) => {
        expect(tryGit(...command).status, command[0]).toBe(1);
        write('c.md', 'both');
        expect(git('ls-files'), command[0]).toContain('test-media/x.ts');
        expect(check('--staged'), command[0]).toEqual(noted);
      };
      stops('merge', 'main');
      // A name added by hand in the merge is still new.
      write('Canción.md');
      expect(check('--staged').refused).toEqual([name(10, 2)]);
      git('rm', '-q', '-f', 'Canción.md');
      git('merge', '--abort');
      stops('cherry-pick', 'main');
      git('cherry-pick', '--abort');
      git('checkout', '-q', 'main');
      stops('rebase', 'work');
      git('rebase', '--abort');
      // Git keeps the name of a rebase's last commit after the rebase: it says nothing about a later commit.
      expect(tryGit('rebase', 'work').status).toBe(1);
      git('rm', '-q', '-r', '-f', 'test-media');
      write('c.md', 'both');
      git('-c', 'core.editor=true', 'rebase', '--continue');
      expect(git('rev-parse', '--verify', 'REBASE_HEAD')).not.toBe('');
      write('test-media/y.ts');
      expect(check('--staged')).toEqual({ refused: [name(15, 1)], noted: [] });
      // `git am` keeps its state in a folder that a rebase can use too.
      mkdirSync(join(dir, '.git/rebase-apply'));
      writeFileSync(join(dir, '.git/rebase-apply/applying'), '');
      expect(check('--staged')).toEqual({ refused: [name(15, 1)], noted: [] });
      rmSync(join(dir, '.git/rebase-apply'), { recursive: true });
      git('reset', '-q', '--hard', 'ORIG_HEAD');
      // The other kind of rebase, which does use it.
      stops('rebase', '--apply', 'work');
      git('rebase', '--abort');
      // A revert brings back what its commit took away.
      git('rm', '-q', '-r', 'test-media');
      write('c.md', 'without');
      commit();
      write('c.md', 'later');
      commit();
      stops('revert', '--no-edit', 'HEAD~1');
    } finally {
      remove();
    }
  });

  it('takes the names of every branch of a merge, and of every parent of a merge being reverted', () => {
    const { git, write, commit, check, remove } = repository(['Test Media']);
    try {
      const noted = { refused: [], noted: ['term #1 (1)'] };
      write('a.md');
      commit();
      for (const [branch, path] of [
        ['one', 'b.md'],
        ['two', 'test-media/x.ts'],
      ] as const) {
        git('checkout', '-q', '-b', branch, 'main');
        write(path);
        commit();
      }
      git('checkout', '-q', 'main');
      git('merge', '-q', '--no-commit', '--no-ff', 'one', 'two');
      expect(git('ls-files')).toContain('test-media/x.ts');
      expect(check('--staged')).toEqual(noted);
      git('reset', '-q', '--hard');
      // A merge that didn't take the name; its revert against the branch that has it brings it back.
      git('merge', '-q', '--no-commit', '--no-ff', 'two');
      git('rm', '-q', '-r', '-f', 'test-media');
      commit();
      git('revert', '--no-commit', '-m', '2', 'HEAD');
      expect(git('ls-files')).toContain('test-media/x.ts');
      expect(check('--staged')).toEqual(noted);
    } finally {
      remove();
    }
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

  it('writes every term so that the check reads it back: without a leading #, on one line', () => {
    const terms = denylistTerms([
      '#shag-faves',
      '## Double Hash',
      '@#tagged.teacher',
      '#@other.teacher',
      ' # spaced out',
      'Two\nLines\tName',
      'https://www.instagram.com/%23hashed-tag/',
      '#abc',
      '####',
    ]);
    expect(terms).toEqual([
      'Double Hash',
      'hashed-tag',
      'other.teacher',
      'shag-faves',
      'spaced out',
      'tagged.teacher',
      'Two Lines Name',
    ]);
    // Each one is a line the check looks for, not a comment.
    const list = parseDenylist(mergeDenylist('', terms));
    expect(list).toEqual(terms);
    expect(rules('my #shag-faves', list)).toEqual(['private denylist']);
    expect(rules('my shag-faves', list)).toEqual(['private denylist']);
    expect(rules('two lines name', list)).toEqual(['private denylist']);
    // A term given as it is to the block is still no comment.
    expect(parseDenylist(mergeDenylist('', ['#raw-term', 'a\nsplit term']))).toEqual([
      'raw-term',
      'a split term',
    ]);
  });

  const app = {
    overview: {
      collections: [
        {
          name: 'New Faves',
          owner: 'new.teacher',
          url: 'https://www.instagram.com/new.teacher/saved/new-faves/17890000000000002/',
          webUrl: 'https://www.instagram.com/new.teacher/saved/new-faves/17890000000000002/',
          origin: 'link',
        },
        { name: 'Liked videos', owner: null, url: 'x', webUrl: 'x', origin: 'account' },
      ],
    },
    accounts: [{ accountKey: 'new-account-key', accountName: 'New Account' }],
    phones: { host: 'new-mac.tail9f3c2a.ts.net', login: 'someone@example.test' },
  };
  const tailscale = {
    BackendState: 'Running',
    Self: { HostName: 'new-mac', DNSName: 'new-mac.tail9f3c2a.ts.net.' },
    Peer: { a: { HostName: 'new-phone' } },
    MagicDNSSuffix: 'tail9f3c2a.ts.net',
    User: { 1: { LoginName: 'someone@example.test', DisplayName: 'Some One' } },
  };
  const before = mergeDenylist('my-own-term', ['Old Faves', 'old-mac', 'old.teacher']);
  /** What the repository holds: in the files the check reads, and in the check's own two. */
  const holds =
    (checked: (term: string) => boolean, self: (term: string) => boolean = () => false) =>
    (terms: string[]) => ({ checked: terms.filter(checked), self: terms.filter(self) });

  it('replaces its block with what the app and Tailscale say when both answer', () => {
    const r = refreshedDenylist(before, { ...app, tailscale });
    expect(r.unanswered).toEqual([]);
    expect(parseDenylist(r.text)).toEqual(['my-own-term', ...r.terms]);
    expect(r.terms).toEqual(
      expect.arrayContaining(['New Faves', 'new.teacher', 'New Account', 'new-mac', 'new-phone']),
    );
    expect(r.terms).not.toContain('Liked videos');
    expect(r.text).not.toContain('Old Faves');
    // Terms the repository already holds go to the list to check, not to the file.
    const some = refreshedDenylist(
      before,
      { ...app, tailscale },
      holds(
        (t) => t.startsWith('new-'),
        (t) => t === 'new-mac' || t === 'new.teacher',
      ),
    );
    expect(some.skipped).toEqual(expect.arrayContaining(['new-mac', 'new-phone', 'new-faves']));
    expect(some.terms).toContain('New Faves');
    expect(some.terms).not.toContain('new-mac');
    expect(some.ownHeld).toEqual([]);
    expect(some.keptHeld).toEqual([]);
    // A term only the check's own two files hold goes into the file, as the check doesn't read them, and is named.
    expect(some.inOwnFiles).toEqual(['new.teacher']);
    expect(some.terms).toContain('new.teacher');
    // A line you wrote that the repository holds stays in the file, and is named for you to check.
    const own = refreshedDenylist(
      mergeDenylist('my-own-term\nmy-other-term', []),
      { ...app, tailscale },
      holds(
        (t) => t === 'my-own-term',
        (t) => t === 'my-other-term',
      ),
    );
    // Only where the check reads: its own two files don't count for these.
    expect(own.ownHeld).toEqual(['my-own-term']);
    expect(parseDenylist(own.text)).toEqual(['my-own-term', 'my-other-term', ...own.terms]);
  });

  it('keeps the terms its block had when the app or Tailscale does not answer', () => {
    const old = ['Old Faves', 'old-mac', 'old.teacher'];
    const noApp = refreshedDenylist(before, {
      overview: null,
      accounts: null,
      phones: null,
      tailscale,
    });
    expect(noApp.unanswered).toEqual(['the app']);
    expect(noApp.terms).toEqual(expect.arrayContaining([...old, 'new-mac', 'new-phone']));
    expect(parseDenylist(noApp.text)).toEqual(['my-own-term', ...noApp.terms]);

    const noTailscale = refreshedDenylist(before, { ...app, tailscale: null });
    expect(noTailscale.unanswered).toEqual(['Tailscale']);
    expect(noTailscale.terms).toEqual(expect.arrayContaining([...old, 'New Faves']));

    const neither = refreshedDenylist(before, {
      overview: null,
      accounts: null,
      phones: null,
      tailscale: null,
    });
    expect(neither.unanswered).toEqual(['the app', 'Tailscale']);
    expect(parseDenylist(neither.text)).toEqual(['my-own-term', ...old]);

    // One of the app's three answers missing, or one that isn't what the app sends, is the app not answering.
    for (const part of [
      { accounts: null },
      { phones: null },
      { overview: {} },
      { accounts: { error: 'x' } },
      { phones: 'x' },
    ]) {
      const r = refreshedDenylist(before, { ...app, ...part, tailscale } as never);
      expect(r.unanswered, JSON.stringify(part)).toEqual(['the app']);
      expect(r.terms, JSON.stringify(part)).toEqual(expect.arrayContaining(old));
    }
    // What the app's other answers say is still added.
    const noPhones = refreshedDenylist(before, { ...app, phones: null, tailscale });
    expect(noPhones.terms).toEqual(expect.arrayContaining([...old, 'New Faves', 'New Account']));
    const onlyAccounts = refreshedDenylist(before, {
      ...app,
      overview: null,
      phones: null,
      tailscale,
    });
    expect(onlyAccounts.terms).toEqual(expect.arrayContaining([...old, 'New Account']));
    expect(onlyAccounts.terms).not.toContain('New Faves');
    // An answer with a part that isn't what the app sends doesn't stop the refresh.
    const odd = refreshedDenylist(before, {
      ...app,
      overview: { collections: [null, 'x', { name: 7 }, ...app.overview.collections] },
      accounts: [null, ...app.accounts],
      tailscale: { ...tailscale, User: { 1: null } },
    } as never);
    expect(odd.unanswered).toEqual([]);
    expect(odd.terms).toEqual(expect.arrayContaining(['New Faves', 'New Account', 'new-phone']));
    // So is a Tailscale that isn't running, though it still names this Mac, or that says nothing of this Mac.
    for (const ts of [
      { ...tailscale, BackendState: 'Stopped' },
      { ...tailscale, BackendState: 'NeedsLogin', Peer: null, User: null },
      { ...tailscale, BackendState: undefined },
      { BackendState: 'Running' },
      { BackendState: 'Running', Self: {} },
      { BackendState: 'Running', Self: { HostName: '' } },
      'x',
    ]) {
      const r = refreshedDenylist(before, { ...app, tailscale: ts as never });
      expect(r.unanswered, JSON.stringify(ts)).toEqual(['Tailscale']);
      expect(r.terms, JSON.stringify(ts)).toEqual(expect.arrayContaining(old));
    }
    // A kept term the repository holds by now stays in the file: nothing leaves it on a refresh that failed.
    const held = refreshedDenylist(
      before,
      { ...app, tailscale: null },
      holds((t) => t === 'old-mac' || t === 'New Faves'),
    );
    expect(held.terms).toContain('old-mac');
    expect(held.terms).not.toContain('New Faves');
    expect(held.skipped).toEqual(['New Faves']);
    // It is named, since the check refuses its lines until a good refresh.
    expect(held.keptHeld).toEqual(['old-mac']);
    // Nor is a kept term that the app names again said to be left out: it is still in the file.
    const again = refreshedDenylist(
      mergeDenylist('', ['new faves', 'old-mac']),
      {
        ...app,
        tailscale: null,
      },
      holds(() => true),
    );
    expect(again.terms).toEqual(expect.arrayContaining(['new faves', 'old-mac']));
    expect(again.skipped).not.toContain('New Faves');
    expect(again.skipped).toContain('new.teacher');
    // The same term for the check is the same term here, whatever its accents: the one the list had stays, once.
    const accents = refreshedDenylist(
      mergeDenylist('', ['Nëw Favés', 'old-mac']),
      { ...app, tailscale: null },
      holds((t) => /faves/i.test(t)),
    );
    expect(accents.terms.filter((t) => /fav[eé]s$/i.test(t))).toEqual(['Nëw Favés']);
    expect(accents.skipped).toEqual(['new-faves']);
    const twice = refreshedDenylist(mergeDenylist('', ['Nëw Favés']), { ...app, tailscale: null });
    expect(twice.terms.filter((t) => /^n[eë]w fav[eé]s$/i.test(t))).toEqual(['Nëw Favés']);
    expect(denylistTerms(['Canción Faves', 'cancion faves', 'CANCIÓN FAVES'])).toEqual([
      'Canción Faves',
    ]);
    // A # line in the block was never a term for the check, whatever it was meant as (a note, a term put aside,
    // a name an earlier version wrote with its sign): a refresh that failed doesn't make one of it.
    const noted = `${DENYLIST_BEGIN}\n# note about this\n#\n#TODO check\n#hash-faves\nold-mac\n${DENYLIST_END}\n`;
    for (const sources of [
      { ...app, tailscale: null },
      { overview: null, accounts: null, phones: null, tailscale: null },
    ]) {
      const r = refreshedDenylist(noted, sources);
      expect(r.terms).toContain('old-mac');
      for (const term of ['note about this', 'TODO check', 'hash-faves'])
        expect(r.terms).not.toContain(term);
      expect(parseDenylist(r.text)).toEqual(r.terms);
    }
    // A term the block has twice, as an earlier version told them apart, is kept and counted once.
    const doubled = refreshedDenylist(
      `${DENYLIST_BEGIN}\nCanción Faves\ncancion faves\n${DENYLIST_END}\n`,
      { overview: null, accounts: null, phones: null, tailscale: null },
      holds(() => true),
    );
    expect(doubled.terms).toHaveLength(1);
    expect(doubled.keptHeld).toEqual(doubled.terms);
    // What is kept is what is written: a line with a sign before it is the term without it, once, and counted.
    const signed = `${DENYLIST_BEGIN}\n@new.teacher\n@@old.teacher\n@ab\n${DENYLIST_END}\n`;
    const signs = refreshedDenylist(
      signed,
      { ...app, tailscale: null },
      holds((t) => t.endsWith('.teacher')),
    );
    expect(signs.terms.filter((t) => t.includes('teacher'))).toEqual([
      'new.teacher',
      'old.teacher',
    ]);
    expect(signs.keptHeld).toEqual(['new.teacher', 'old.teacher']);
    expect(signs.skipped).toEqual([]);
    expect(signs.terms).not.toContain('@ab');
    expect(parseDenylist(signs.text)).toEqual(signs.terms);
  });

  it('tells which terms a text holds as the check does: accents, capitals, addresses, any file', () => {
    const terms = ['Canción Ñandú', 'shag-faves', 'absent-term'];
    expect(termsIn('see CANCION NANDU\nand https://x.example/shag%2Dfaves', terms)).toEqual([
      'Canción Ñandú',
      'shag-faves',
    ]);
    expect(termsIn('nothing here', terms)).toEqual([]);
    // The check skips its own two files; the refresh still says a term is in them.
    expect(scanText(SELF_FILES[0]!, 'shag-faves', terms)).toEqual([]);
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

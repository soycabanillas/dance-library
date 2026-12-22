// The spec gate's mockup (scripts/mockup.ts, docs/mockups.md). Tooling, so the tests carry no requirement ID.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  framePage,
  mockupPage,
  readScreens,
  requirementMarkdown,
  specPart,
  specSection,
  stylesFor,
} from '../../scripts/lib/mockup.ts';
import { mockupKey, readPages, recordPage } from '../../scripts/lib/pages.ts';
import { en } from '../../src/shared/i18n/en.ts';

const EXAMPLE = 'tests/fixtures/mockup/screens.html';
const example = readFileSync(EXAMPLE, 'utf8');
const styles = readFileSync('src/client/styles.css', 'utf8');
const read = (html: string) => readScreens(html, styles);
const screen = (inside = '', id = 'a') =>
  `<section data-screen="${id}" data-title="Screen ${id}">${inside}</section>`;

const temps: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'mockup-'));
  temps.push(d);
  return d;
};
afterEach(() => {
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('reading a drawing', () => {
  it('finds the screens, in order, with their titles', () => {
    expect(read(example)).toEqual({
      screens: [
        { id: 'list', title: 'The collection' },
        { id: 'preview', title: 'The preview' },
        { id: 'queued', title: 'After Download' },
      ],
      problems: [],
    });
  });

  it.each([
    ['no screens', '<p>hello</p>', /no screens/],
    ['two screens with one name', screen() + screen(), /two screens are called "a"/],
    ['a screen without a title', '<div data-screen="a"></div>', /"a" has no data-title/],
    ['a name with a space', '<div data-screen="a b" data-title="A"></div>', /small letters/],
    [
      'a button to nowhere',
      screen('<button data-go="b">x</button>'),
      /data-go="b" names no screen/,
    ],
    ['a script', screen('<script>x()</script>'), /<script> can't be in a drawing/],
    ['a frame', screen('<iframe srcdoc="x"></iframe>'), /<iframe> can't be in a drawing/],
    ['an event attribute', screen('<button onclick="x()">x</button>'), /onclick/],
    ['a remote picture', screen('<img src="https://e.test/a.png">'), /won't load on the page/],
    ['one without quotes', screen('<img src=https://e.test/a.png>'), /won't load on the page/],
    ['a remote SVG picture', screen('<svg><image href="//e.test/a.png"/></svg>'), /won't load/],
    ['a remote inline style', screen('<p style="background:url(//e.test/a)">x</p>'), /blocks/],
    [
      'a picture set',
      screen('<img srcset="data:image/gif;base64,R0 1x, //e.test/a 2x">'),
      /srcset/,
    ],
    [
      'a picture set in a style',
      `<style>.x{background:image-set("//e.test/a.png" 1x)}</style>${screen()}`,
      /blocks/,
    ],
    ['an old background attribute', screen('<table background="//e.test/a.png">'), /won't load/],
    ['a name the privacy check cannot read', screen('<p>5 &euro;</p>'), /&euro;: write the char/],
    ['a name without its ;', screen('<p title="Tom &amp Friends">x</p>'), /&amp: write the char/],
    ['a colour outside a variable', `<style>.x{--mine:#abcdef}</style>${screen()}`, /#abcdef/],
    ['a letter HTML has no name for', screen('<p>&xacute;</p>'), /&xacute;: write the char/],
    ['a name in the wrong case', screen('<p>&Rarr; &NBSP;</p>'), /&NBSP;: write the char/],
    [
      'a size in a variable',
      `<style>:root{--pad:13px}</style>${screen()}`,
      /--pad.*new colours only/,
    ],
    ['a style never closed', `${screen()}<style>.x{color:var(--accent)}`, /<style is never closed/],
    ['a text box never closed', screen('<textarea>'), /<textarea is never closed/],
    ['an element that shows its markup', screen('<xmp>a</xmp>'), /<xmp> can't be in a drawing/],
    [
      'a name every object has',
      screen('<p>&constructor; &xconstructor;</p>'),
      /&xconstructor;: write/,
    ],
    ['a comment never closed', `${screen()}<!-- to do`, /<!-- is never closed/],
    ['a stylesheet it imports', `<style>@import "a.css";</style>${screen()}`, /blocks/],
    ['an event without quotes', screen('<button onclick=x()>x</button>'), /onclick/],
    ['a button to nowhere, unquoted', screen('<button data-go=b>x</button>'), /names no screen/],
    ["one of the app's variables", `<style>:root{--accent:#fff}</style>${screen()}`, /--accent/],
    [
      'a remote background',
      `<style>.x{background:url(https://e.test/a.png)}</style>${screen()}`,
      /blocks/,
    ],
    ['a colour off the guide', `<style>.x{color:#123456}</style>${screen()}`, /<style>: .*#123456/],
    [
      'a spacing off the scale',
      screen('<p style="margin: 13px">x</p>'),
      /style="margin: 13px": .*13/,
    ],
  ])('refuses %s', (_what, html, problem) => {
    expect(read(html).problems.join('\n')).toMatch(problem);
  });

  it('accepts data: pictures, inline SVG, links and styles that follow docs/design.md', () => {
    const html = `<style>:root{--badge-new:#abcdef}.x{color:var(--badge-new);padding:8px;background:url( "data:image/gif;base64,R0")}
      .y{fill:url(#shade)}</style>${screen(
        `<img src="data:image/gif;base64,R0lGOD"><a href="/library" style="background:url('data:image/gif;base64,R0')">Caf&eacute; &rarr; A&amp;B</a>
        <svg xmlns="http://www.w3.org/2000/svg"><use href="#shape"/><path d="M0 0"/></svg>`,
      )}`;
    expect(read(html).problems).toEqual([]);
  });

  it('reads a title as the browser does', () => {
    const { screens, problems } = read(
      `<div data-screen=cut data-title="Cut &amp; trim &rarr; &Oslash;"></div><div data-screen="b" data-title=B></div>`,
    );
    expect(problems).toEqual([]);
    expect(screens.map((s) => s.title)).toEqual(['Cut & trim → Ø', 'B']);
    expect(mockupPage([], screens)).toContain('>Cut &amp; trim → Ø</button>');
  });
});

describe('the example drawing', () => {
  it("uses the app's own classes and menu, so a copy of it starts right", () => {
    const classes = new Set(
      [...example.matchAll(/\sclass="([^"]+)"/g)].flatMap((m) => m[1]!.split(/\s+/)),
    );
    // Hooks the app's markup has too, without a style of their own.
    const unstyled = [...classes].filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(styles));
    const app = ['CollectionPage', 'CollectionsPage']
      .map((p) => readFileSync(`src/client/pages/${p}.tsx`, 'utf8'))
      .join('\n');
    expect(unstyled.filter((c) => !app.includes(c))).toEqual([]);

    const keys = [
      ...readFileSync('src/client/App.tsx', 'utf8').matchAll(/path: '[^']+', key: '(nav\.[^']+)'/g),
    ].map((m) => en[m[1] as keyof typeof en]);
    const nav = /<nav[\s\S]*?<\/nav>/.exec(example)![0];
    const shown = [...nav.matchAll(/<a[^>]*>([^<]+)<\/a/g)].map((m) => m[1]!.replace('&amp;', '&'));
    expect(keys.length).toBeGreaterThan(5);
    expect(shown.map((s) => s.trim())).toEqual(keys);
  });
});

describe("the frames' stylesheet", () => {
  it('turns the touch rules on in the phone and off on the Mac, and changes nothing else', () => {
    const css =
      '@media (pointer: coarse) and (min-width: 9px) {a{b:c}} @media (pointer:fine){d{e:f}}';
    expect(stylesFor(css, 'phone')).toBe(
      '@media (min-width: 0) and (min-width: 9px) {a{b:c}} @media (max-width: 0){d{e:f}}',
    );
    expect(stylesFor(css, 'mac')).toBe(
      '@media (max-width: 0) and (min-width: 9px) {a{b:c}} @media (min-width: 0){d{e:f}}',
    );
    expect(styles).toContain('(pointer: coarse)');
    for (const frame of ['phone', 'mac'] as const) {
      const out = stylesFor(styles, frame);
      expect(out).not.toMatch(/pointer\s*:\s*coarse/);
      expect(out.split('\n').length).toBe(styles.split('\n').length);
    }
  });
});

describe("a drawing's comments", () => {
  it("aren't on the page, so nothing in one runs, however a browser reads it", () => {
    const hidden = '<!--><script>x()</script><!-- --><!-- a --!><img src="//e.test/a.png"> -->';
    const drawing = screen(`${hidden}<textarea>one</textarea>`);
    expect(read(drawing).problems).toEqual([]);
    const page = framePage(drawing, 'phone', 'x');
    expect(page).toContain('<textarea>one</textarea>');
    expect(page).not.toMatch(/x\(\)|e\.test|<!--/);
  });
});

describe("a drawing's own styles", () => {
  it('get their touch rules set per frame too, and its text stays as written', () => {
    const rule = '@media (pointer: coarse){.x{min-height:44px}}';
    const drawing = `<style>${rule}</style>${screen(`<p>${rule}</p>`)}`;
    const phone = framePage(drawing, 'phone', 'x');
    expect(phone).toContain('<style>@media (min-width: 0){.x{min-height:44px}}</style>');
    expect(phone).toContain(`<p>${rule}</p>`);
    expect(framePage(drawing, 'mac', 'x')).toContain('<style>@media (max-width: 0){');
  });
});

describe('the spec on the page', () => {
  const requirements = [
    '## 3. Things',
    '',
    '- **ABC-1** One line.',
    '- **ABC-21** Another, before the shorter ID it starts with.',
    '- **ABC-2** _(added in 9.0.0)_ Two lines,',
    '  this is the second:',
    '  - with a sub-bullet.',
    '- **ABC-4** The next one.',
  ].join('\n');
  const spec = [
    '# Spec',
    '',
    '### ABC-21 — Other',
    '',
    '- `ABC-21.1` No.',
    '',
    '### ABC-2 — The title',
    '',
    '- `ABC-2.1` First <b>.',
    '',
    '### ABC-4 — Last',
    '',
    '- `ABC-4.1` End.',
  ].join('\n');

  it('takes the requirement with its sub-bullets, and nothing of the next one', () => {
    expect(requirementMarkdown(requirements, 'ABC-2')).toBe(
      '- **ABC-2** _(added in 9.0.0)_ Two lines,\n  this is the second:\n  - with a sub-bullet.',
    );
    expect(requirementMarkdown(requirements, 'ABC-1')).toBe('- **ABC-1** One line.');
    expect(requirementMarkdown(requirements, 'ABC-3')).toBeNull();
  });

  it('takes a paragraph after a blank line too, and stops at the next requirement', () => {
    const md =
      '- **ABC-1** One:\n  - a bullet.\n\n  And a second paragraph.\n\n- **ABC-2** Two.\n\n## Next';
    const one = '- **ABC-1** One:\n  - a bullet.\n\n  And a second paragraph.';
    expect(requirementMarkdown(md, 'ABC-1')).toBe(one);
    expect(requirementMarkdown(md, 'ABC-2')).toBe('- **ABC-2** Two.');
    const part = { title: 'ABC-1', requirement: one, criteria: '' };
    expect(mockupPage([part], [{ id: 'a', title: 'A' }])).toContain('And a second paragraph.');
  });

  it("takes the requirement's own criteria, also the last section of a file", () => {
    expect(specSection(spec, 'ABC-2')).toEqual({
      title: 'ABC-2 — The title',
      body: '- `ABC-2.1` First <b>.',
    });
    expect(specSection(spec, 'ABC-4')?.body).toBe('- `ABC-4.1` End.');
    expect(specSection(spec, 'ABC-3')).toBeNull();
  });

  it('shows a removed requirement by its own words, and refuses one with no criteria yet', () => {
    const md = `${requirements}\n- ~~**ABC-5** Gone.~~ _(removed in 9.1.0)_\n- **ABC-6** New.`;
    expect(specPart(md, ['# Other', spec], 'ABC-2')).toEqual({
      title: 'ABC-2 — The title',
      requirement: requirementMarkdown(requirements, 'ABC-2'),
      criteria: '- `ABC-2.1` First <b>.',
    });
    expect(specPart(md, [spec], 'ABC-5')).toEqual({
      title: 'ABC-5 — removed',
      requirement: '- **ABC-5** Gone. _(removed in 9.1.0)_',
      criteria: '',
    });
    expect(specPart(md, [spec], 'ABC-6')).toBeNull();
    expect(specPart(md, [spec], 'ABC-7')).toBeNull();
  });

  it('shows them escaped, with a button per screen, and loads the frames from files', () => {
    const page = mockupPage(
      [
        {
          title: 'ABC-2 — A & B',
          requirement: '- **ABC-2** x',
          criteria: '- `ABC-2.1` First <b>.',
        },
      ],
      [{ id: 'a', title: 'One <i>' }],
    );
    expect(page).toContain('<title>Mockup: ABC-2 — A &amp; B</title>');
    expect(page).toContain('First &lt;b&gt;.');
    expect(page).toContain('<button type="button" data-show="a">One &lt;i&gt;</button>');
    expect(page).toContain('src="phone.html"');
    expect(page).toContain('src="mac.html"');
    // The page's host can't review a page whose frames are written inside it.
    expect(page).not.toContain('srcdoc');
    expect(framePage(screen(), 'phone', 'x')).toContain('<link rel="stylesheet" href="phone.css">');
  });
});

describe('scripts/mockup.ts', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/mockup.ts', ...args], { encoding: 'utf8' });

  it('writes the five files of a page and names them for sending', () => {
    const dir = temp();
    const out = join(dir, 'page');
    const noPages = ['--pages', join(dir, 'pages.json')];
    const r = run('--ids', 'COL-5', '--screens', EXAMPLE, '--out', out, ...noPages);
    expect(r.stderr).toBe('');
    const names = ['index.html', 'mac.css', 'mac.html', 'phone.css', 'phone.html'];
    expect(readdirSync(out).sort()).toEqual(names);
    const printed = JSON.parse(r.stdout) as {
      files: { as: string; path: string }[];
      slug: string | null;
    };
    expect(printed.slug).toBeNull();
    expect(printed.files.map((f) => f.as).sort()).toEqual(names);
    expect(printed.files.every((f) => existsSync(f.path))).toBe(true);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain('COL-5.1');
  });

  // Each run starts a process or two, slow on a busy Mac: time to spare.
  it('finds the page a branch recorded, whatever the IDs, until it is forgotten', () => {
    const dir = temp();
    const pages = ['--pages', join(dir, 'pages.json')];
    const slug = (branch: string, ids: string) => {
      const made = ['--ids', ids, '--screens', EXAMPLE, '--out', join(dir, 'page')];
      const r = run(...made, '--branch', branch, ...pages);
      return (JSON.parse(r.stdout) as { slug: string | null }).slug;
    };
    expect(run('--list', ...pages).stdout).toBe('No mockup pages are recorded.\n');
    expect(slug('feat/x', 'COL-5')).toBeNull();
    expect(run('--ids', 'COL-5', '--record', 's1', '--branch', 'feat/x', ...pages).status).toBe(0);
    expect(slug('feat/x', 'COL-6,COL-5')).toBe('s1');
    expect(slug('feat/y', 'COL-5')).toBeNull();
    expect(run('--list', ...pages).stdout).toMatch(/^feat\/x {2}COL-5 {2}s1 {2}[-\dT:]{19}Z\n$/);
    expect(run('--forget', 'feat/y', ...pages).status).toBe(1);
    expect(run('--forget', 'feat/x', ...pages).status).toBe(0);
    expect(slug('feat/x', 'COL-5')).toBeNull();
  }, 30_000);

  it('leaves no file when the drawing holds personal data', () => {
    const dir = temp();
    const drawing = join(dir, 'screens.html');
    writeFileSync(drawing, screen(`<p>${['someone', 'gmail.com'].join('@')}</p>`));
    const out = join(dir, 'page');
    const r = run('--ids', 'COL-5', '--screens', drawing, '--out', out);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Personal data check: [\s\S]*files were removed/);
    expect(readdirSync(out)).toEqual([]);
  });

  it('never writes over the drawing', () => {
    const dir = temp();
    const drawing = join(dir, 'phone.html');
    writeFileSync(drawing, screen());
    const r = run('--ids', 'COL-5', '--screens', drawing, '--out', dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/keep the drawing outside it/);
    expect(readFileSync(drawing, 'utf8')).toBe(screen());
    expect(readdirSync(dir)).toEqual(['phone.html']);
  });

  it('refuses a drawing with a problem, an ID without a spec, and options it does not know', () => {
    const dir = temp();
    const drawing = join(dir, 'screens.html');
    writeFileSync(drawing, screen('<button data-go="b">x</button>'));
    const out = join(dir, 'page');
    expect(run('--ids', 'COL-5', '--screens', drawing, '--out', out).stderr).toMatch(
      /names no screen/,
    );
    expect(run('--ids', 'COL-999', '--screens', EXAMPLE, '--out', out).stderr).toMatch(
      /COL-999 isn't in docs\/requirements\.md and docs\/specs yet/,
    );
    expect(run('--ids', 'COL-5', '--screen', EXAMPLE, '--out', out).status).toBe(2);
    expect(run('--ids', 'nope', '--screens', EXAMPLE, '--out', out).status).toBe(2);
    expect(existsSync(out)).toBe(false);
  });
});

describe("the pages' records", () => {
  it('records and forgets one page and keeps the others', () => {
    const file = join(temp(), 'artifact-pages.json');
    expect(readPages(file)).toEqual({});
    const guide = { slug: 'g', sourceHash: 'h', publishedAt: '2026-01-01T00:00:00.000Z' };
    const mockup = { slug: 'm', ids: ['COL-5'], publishedAt: '2026-01-02T00:00:00.000Z' };
    const key = mockupKey('feat/x');
    recordPage(file, 'guide', guide);
    recordPage(file, key, mockup);
    expect(readPages(file)).toEqual({ guide, 'mockup:feat/x': mockup });
    recordPage(file, key, null);
    expect(readPages(file)).toEqual({ guide });
  });
});

// The design check (docs/design.md, scripts/lib/design.ts): colours only through the `:root` variables, spacing on
// the scale, exceptions marked with a reason. Tooling, so no requirement ID.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SPACING_SCALE,
  checkCss,
  checkFixedColours,
  checkTsx,
  findColours,
  normaliseColour,
  rootVariables,
} from '../../scripts/lib/design.ts';

const root = join(import.meta.dirname, '../..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');

/** The problems as `line: subject`: what a message is about, up to its explanation. */
const lines = (r: { problems: { line: number; message: string }[] }) =>
  r.problems.map((p) => `${p.line}: ${p.message.split(/: | isn't | is a /)[0]!.trim()}`);

const css = (body: string) => checkCss('a.css', body);
const tsx = (body: string) => checkTsx('A.tsx', body);

describe('colours', () => {
  it('finds hex, data-URL hex, colour functions and named colours, not names inside other words', () => {
    const value = `1px solid #fff, rgb(0 0 0 / 0.7) url("data:image/svg+xml,fill='%23a29db3'") red var(--text-white) bordered`;
    expect(findColours(value).map((c) => c.text)).toEqual([
      '#fff',
      'rgb(0 0 0 / 0.7)',
      '%23a29db3',
      'red',
    ]);
    expect(findColours('transparent currentColor inherit none var(--bg)')).toEqual([]);
  });

  it('skips quoted text and links, and reads the colours of a data URL', () => {
    const value = `url(/icons/white.svg) url(#fade) "Gold" 'Tan', serif url("data:image/svg+xml,%3Cpath fill='red' stroke=%27%23abc%27/%3E")`;
    expect(findColours(value).map((c) => c.text)).toEqual(['red', '%23abc']);
  });

  it('are written out only as :root variables in the stylesheet', () => {
    const r = css(
      [
        ':root {',
        '  --bg: #15121f;',
        '  --shade: rgb(0 0 0 / 0.5);',
        '}',
        '.a {',
        '  color: var(--bg);',
        '  background: #000;',
        '  border: 1px solid white;',
        '  --local: #123456;',
        '}',
        '@media (pointer: coarse) {',
        '  .b { outline-color: hsl(0 0% 50%); }',
        '}',
      ].join('\n'),
    );
    expect(lines(r)).toEqual(['7: #000', '8: white', '9: #123456', '12: hsl(0 0% 50%)']);
  });

  it('are refused in inline styles, as strings or in templates', () => {
    const r = tsx(
      [
        'export const A = () => (',
        "  <div style={{ color: '#fff', background: `rgb(0 0 0 / ${o})`, borderColor: 'inherit' }} />",
        ');',
      ].join('\n'),
    );
    expect(lines(r)).toEqual(['2: #fff', '2: rgb(0 0 0 /', '2: background']);
  });

  it('in inline styles are written out: a colour property holding a name or a call is refused', () => {
    const r = tsx(
      [
        "const C = '#fff';",
        'export const A = ({ on }: P) => (',
        "  <div style={{ color: C, borderColor: on ? 'var(--accent)' : 'var(--line)', width: pct(on) }} />",
        ');',
      ].join('\n'),
    );
    expect(lines(r)).toEqual(['3: color']);
  });

  it('in the page, the manifest and the icon are values of :root variables', () => {
    const vars = new Map([
      ['--bg', '#15121F'],
      ['--ink', '#fff'],
    ]);
    expect(normaliseColour('#ABC')).toBe('#aabbcc');
    const ok = checkFixedColours('i.svg', '<rect fill="#15121f"/><path stroke="#FFFFFF"/>', vars);
    expect(ok.problems).toEqual([]);
    const bad = checkFixedColours('m.json', '{\n  "theme_color": "#1f1b2e"\n}', vars);
    expect(lines(bad)).toEqual(['2: #1f1b2e']);
  });

  it('in those files: colour names count, character references and links to a fragment do not', () => {
    const vars = new Map([
      ['--bg', '#15121f'],
      ['--scrim', 'rgb(0 0 0 / 0.7)'],
    ]);
    const svg = [
      '<svg><use href="#add"/><rect fill="url(#fade)"/>',
      '<path fill="white" stroke="rgb(0 0 0/0.7)"/>',
      '<text style="fill: tan">&#8217;&#xA9; #bed</text></svg>',
    ].join('\n');
    expect(lines(checkFixedColours('i.svg', svg, vars))).toEqual(['2: white', '3: tan', '3: #bed']);
    expect(normaliseColour(' RGB( 0 0 0 / 0.7 ) ')).toBe('rgb(0 0 0/0.7)');
  });

  it("the app's page and manifest repeat --bg and --panel, and its icon only uses variables", () => {
    const vars = rootVariables(read('src/client/styles.css'));
    const bg = vars.get('--bg');
    const panel = vars.get('--panel');
    expect(bg).toMatch(/^#[0-9a-f]{6}$/);
    expect(panel).toMatch(/^#[0-9a-f]{6}$/);
    const page = read('src/client/index.html');
    expect(page).toContain(`<html lang="en" style="background: ${bg};`);
    expect(page).toContain(`<meta name="theme-color" content="${panel}" />`);
    const manifest = JSON.parse(read('src/client/public/manifest.webmanifest')) as Record<
      string,
      string
    >;
    expect(manifest.background_color).toBe(bg);
    expect(manifest.theme_color).toBe(panel);
    expect(
      checkFixedColours('icon.svg', read('src/client/public/icon.svg'), vars).problems,
    ).toEqual([]);
  });
});

describe('spacing', () => {
  it('takes px from the scale in margins, paddings and gaps, and leaves other properties alone', () => {
    const r = css(
      [
        '.a {',
        '  margin: 0 auto -8px;',
        '  padding: 6px 12px;',
        '  gap: var(--gap) 2px;',
        '  padding-top: max(6px, env(safe-area-inset-top));',
        '  margin-inline-start: 14px;',
        '  row-gap: 1rem;',
        '  padding-left: calc(var(--gap) * 1.5);',
        '  width: 13px;',
        '  top: 14px;',
        '  grid-gap: 14px;',
        '  scroll-padding-top: 72px;',
        '  padding-bottom: max(13px, env(safe-area-inset-bottom));',
        '  margin-top: calc(10px + 4px);',
        '}',
      ].join('\n'),
    );
    expect(lines(r)).toEqual([
      '6: 14px',
      '7: 1rem',
      "8: calc(…) computes a spacing the check can't see",
      '11: 14px',
      '12: 72px',
      '13: 13px',
      "14: calc(…) computes a spacing the check can't see",
    ]);
  });

  it('holds for the :root variables a spacing property uses', () => {
    const r = css(
      [
        ':root {',
        '  --gap: 13px;',
        '  --radius: 13px;',
        '}',
        '.a { padding: var(--gap); border-radius: var(--radius); }',
      ].join('\n'),
    );
    expect(lines(r)).toEqual(['2: 13px']);
  });

  it('reads numbers in inline styles as px, also inside expressions and strings', () => {
    const r = tsx(
      [
        'export const A = ({ v, d }: P) => (',
        '  <div',
        '    style={{',
        '      marginLeft: v ? 14 : 2,',
        '      paddingLeft: d * 18,',
        "      margin: '6px 0 0',",
        "      padding: '5px',",
        '      marginTop: -8,',
        '      gap: `${d}px`,',
        '      width: 90,',
        '      marginBottom: (v.length > 3 ? 8 : 0) as number,',
        '      paddingTop: pad,',
        '    }}',
        '  />',
        ');',
      ].join('\n'),
    );
    // A condition's own numbers (the 3) aren't spacing; computed values (d * 18, `${d}px`, pad) can't be read.
    expect(lines(r)).toEqual(['4: 14', '5: paddingLeft', '7: 5px', '9: gap', '12: paddingTop']);
  });

  it('the scale is the one docs/design.md gives', () => {
    expect(SPACING_SCALE).toEqual([0, 2, 4, 6, 8, 10, 12, 16, 20, 24]);
    expect(read('docs/design.md')).toContain(`${SPACING_SCALE.join(', ')} px`);
  });
});

describe('inline styles the check can read', () => {
  it('are object literals, without spreads, shorthands, methods or computed names', () => {
    const r = tsx(
      [
        'export const A = ({ s, k }: P) => (',
        '  <>',
        '    <div style={s} />',
        '    <div style={{ ...s, margin: 4 }} />',
        '    <div style={{ [k]: 3 }} />',
        '    <div title={`${3}`} data-x={{ margin: 3 }} />',
        '    <div style={{ padding }} />',
        '    <div style={{ get margin() { return 3; } }} />',
        '  </>',
        ');',
      ].join('\n'),
    );
    expect(lines(r)).toEqual([
      '3: write inline styles as an object, style={{ … }}, so check:design can read them',
      '4: a spread in style={{ … }} hides its properties from check:design',
      '5: a computed name in style={{ … }} hides it from check:design',
      '7: a shorthand property in style={{ … }} hides its value from check:design',
      '8: a method or accessor in style={{ … }} hides its value from check:design',
    ]);
  });
});

describe('design-allow', () => {
  it('excuses the problems of its declaration, on any of its lines, and is counted', () => {
    const r = css(
      [
        '.a {',
        '  margin: 14px 0 6px; /* design-allow: older than the scale */',
        '  padding:',
        '    3px /* design-allow: with the border, 4px */',
        '    10px;',
        '  background: #000;',
        '}',
      ].join('\n'),
    );
    expect(lines(r)).toEqual(['6: #000']);
    expect(r.allowed).toBe(2);
  });

  it("doesn't reach a declaration on another line", () => {
    const r = css(
      ['.a {', '  margin: 14px; /* design-allow: why */', '  padding: 3px;', '}'].join('\n'),
    );
    expect(lines(r)).toEqual(['3: 3px']);
  });

  it('in a style object covers its property, also when Prettier splits it over lines', () => {
    const r = tsx(
      [
        'export const A = ({ v }: P) => (',
        '  <div',
        '    style={{',
        '      marginLeft: v',
        '        ? 14',
        "        : 2 /* design-allow: a child's indent */,",
        '      paddingTop: 3,',
        '    }}',
        '  />',
        ');',
      ].join('\n'),
    );
    expect(lines(r)).toEqual(['7: 3']);
    expect(r.allowed).toBe(1);
  });

  it('needs a reason, and fails when it excuses nothing', () => {
    const r = css(
      [
        '.a {',
        '  margin: 14px; /* design-allow */',
        '  padding: 4px; /* design-allow: no longer needed */',
        '  gap: 3px; /* design-allow:   */',
        '}',
      ].join('\n'),
    );
    expect(lines(r)).toEqual([
      '2: 14px',
      '2: design-allow needs a reason',
      '3: design-allow excuses nothing in its declaration',
      '4: 3px',
      '4: design-allow needs a reason',
    ]);
  });
});

describe('the stylesheet reader', () => {
  it("isn't misled by comments, strings, data URLs or nested blocks", () => {
    const r = css(
      [
        '/* margin: 3px; color: red; */',
        '.a::before { content: "; margin: 3px; {"; }',
        '.b { background-image: url("data:image/svg+xml,%3Csvg width=\'10\'%3E%3C/svg%3E"); margin: 4px; }',
        '@media (min-width: 720px) {',
        '  @supports (display: grid) {',
        '    .c { padding: 5px; }',
        '  }',
        '}',
      ].join('\n'),
    );
    expect(lines(r)).toEqual(['6: 5px']);
  });

  it('reads the variables of the top-level :root, not of one inside an at-rule', () => {
    const vars = rootVariables(
      ':root {\n  --bg: #15121f;\n  --gap: 12px;\n}\n.a { --x: 1px; }\n' +
        '@media (prefers-color-scheme: light) {\n  :root { --bg: #ffffff; }\n}',
    );
    expect([...vars]).toEqual([
      ['--bg', '#15121f'],
      ['--gap', '12px'],
    ]);
  });
});

describe('docs/design.md', () => {
  it('lists every variable of the stylesheet', () => {
    const doc = read('docs/design.md');
    const missing = [...rootVariables(read('src/client/styles.css')).keys()].filter(
      (name) => !doc.includes(`\`${name}\``),
    );
    expect(missing).toEqual([]);
  });
});

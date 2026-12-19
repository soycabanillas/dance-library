// The rules of docs/design.md that a script can check, used by scripts/check-design.ts. No I/O here; tests in
// tests/unit/design.test.ts.
//   - Colours come from the variables in `:root` at the top of src/client/styles.css: a colour written out anywhere
//     else in the stylesheet or in an inline `style={{ … }}` is refused.
//   - Margins, paddings and gaps use the spacing scale (SPACING_SCALE, in px), in the stylesheet and inline, and so
//     do the `:root` variables those properties use. Inline, a colour or spacing property holds a literal (or a
//     condition between literals): a value computed at run time can't be read, and is refused.
//   - The page, the manifest and the icon can't read CSS variables, so each colour they write out must be the value
//     of one of them (top-level `:root`).
//   - An exception is marked with `/* design-allow: <reason> */` on a line of its declaration (or of its property in
//     a style object). A mark without a reason, or that excuses nothing, fails too.
import ts from 'typescript';

/** The spacing scale of docs/design.md › Spacing, in px. */
export const SPACING_SCALE: readonly number[] = [0, 2, 4, 6, 8, 10, 12, 16, 20, 24];

export interface DesignProblem {
  file: string;
  line: number;
  message: string;
}

export interface DesignResult {
  problems: DesignProblem[];
  /** How many lines a `design-allow` excused. */
  allowed: number;
}

interface Found {
  line: number;
  message: string;
  /** The lines of the declaration or style property it's in: a mark on one of them excuses it. */
  from: number;
  to: number;
}

// The CSS named colours (CSS Color 4). `transparent`, `currentColor` and `inherit` aren't colours of their own.
const NAMED = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
    'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod ' +
    'darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon ' +
    'darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray ' +
    'dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green ' +
    'greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon ' +
    'lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon ' +
    'lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen ' +
    'magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue ' +
    'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy ' +
    'oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip ' +
    'peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal ' +
    'thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
);

const blank = (text: string) => text.replace(/[^\n]/g, ' ');

/**
 * A CSS value with its quoted strings and the insides of its `url(…)` blanked out (same length), since a word there
 * isn't a colour (`url(/icons/white.svg)`, `content: "Gold"`, `url(#fade)`), and the insides of its data URLs, whose
 * SVG can hold colours of its own.
 */
function maskValue(value: string): { plain: string; data: { text: string; at: number }[] } {
  let plain = '';
  const data: { text: string; at: number }[] = [];
  let i = 0;
  while (i < value.length) {
    const ch = value[i] ?? '';
    if (/^url\(/i.test(value.slice(i, i + 4)) && !/[\w-]/.test(value[i - 1] ?? '')) {
      let j = i + 4;
      let quote = '';
      for (; j < value.length; j++) {
        const c = value[j];
        if (quote) {
          if (c === '\\') j++;
          else if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ')') break;
      }
      const inside = value.slice(i + 4, j);
      if (/^\s*['"]?data:/i.test(inside)) data.push({ text: inside, at: i + 4 });
      plain += `url(${blank(inside)}${j < value.length ? ')' : ''}`;
      i = j + 1;
    } else if (ch === '"' || ch === "'") {
      let j = i + 1;
      for (; j < value.length && value[j] !== ch; j++) if (value[j] === '\\') j++;
      plain += `${ch}${blank(value.slice(i + 1, j))}${j < value.length ? ch : ''}`;
      i = j + 1;
    } else {
      plain += ch;
      i++;
    }
  }
  return { plain: plain.slice(0, value.length), data };
}

const WRITTEN =
  /(?:#|%23)[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)?/gi;

/**
 * The colours written out in a CSS value, with their index: hex, colour functions and colour names; in a data URL,
 * hex (also `%23…`), functions and a colour name given to `fill`, `stroke` or `stop-color`.
 */
export function findColours(value: string): { text: string; index: number }[] {
  const { plain, data } = maskValue(value);
  const found: { text: string; index: number }[] = [];
  for (const m of plain.matchAll(WRITTEN)) found.push({ text: m[0], index: m.index });
  // Names, but not inside a variable's name (`--text-white`) or another word (`red` in `bordered`).
  for (const m of plain.matchAll(/(?<![\w-])[a-z]+(?![\w-])/gi)) {
    if (NAMED.has(m[0].toLowerCase())) found.push({ text: m[0], index: m.index });
  }
  for (const d of data) {
    for (const m of d.text.matchAll(WRITTEN)) found.push({ text: m[0], index: d.at + m.index });
    const named = /\b(?:fill|stroke|stop-color|flood-color|color)=(?:['"]|%2[27])?([a-z]+)/gi;
    for (const m of d.text.matchAll(named)) {
      const name = m[1] ?? '';
      if (NAMED.has(name.toLowerCase())) {
        found.push({ text: name, index: d.at + m.index + m[0].length - name.length });
      }
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

/** CSS property names (kebab-case) whose lengths must be on the spacing scale. */
const SPACING_PROPERTY =
  /^(?:(?:scroll-)?(?:margin|padding)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?|(?:grid-)?(?:row-|column-)?gap)$/;

/** CSS property names (kebab-case) that take a colour. */
const COLOUR_PROPERTY =
  /^(?:color|background(?:-color|-image)?|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?|fill|stroke|(?:box|text)-shadow|caret-color|accent-color|text-decoration(?:-color)?|column-rule(?:-color)?)$/;

export const isSpacingProperty = (name: string) => SPACING_PROPERTY.test(name);

const SCALE = `${SPACING_SCALE.join(', ')} px`;

/**
 * What's wrong with the lengths in a spacing value (CSS text), with their index. `calc(…)` computes a length the
 * check can't see, so it's refused; `min()`, `max()` and `clamp()` pick one of their values, and each is checked.
 */
function spacingProblems(value: string): { message: string; index: number }[] {
  const out: { message: string; index: number }[] = [];
  let plain = value;
  for (const m of value.matchAll(/\bcalc\(/gi)) {
    out.push({
      message: `calc(…) computes a spacing the check can't see: use a value from the scale (${SCALE})`,
      index: m.index,
    });
    let depth = 0;
    let j = m.index + 4;
    for (; j < value.length; j++) {
      if (value[j] === '(') depth++;
      else if (value[j] === ')' && --depth === 0) break;
    }
    plain = plain.slice(0, m.index + 5) + blank(plain.slice(m.index + 5, j)) + plain.slice(j);
  }
  // A number not inside a name (`--space-2`, `inset-2`) or a hex colour, with its unit.
  for (const m of plain.matchAll(/(?<![\w.#%-])-?(?:\d+(?:\.\d+)?|\.\d+)([a-z%]*)/gi)) {
    const n = Math.abs(Number.parseFloat(m[0]));
    const unit = (m[1] ?? '').toLowerCase();
    if (n === 0) continue;
    if (unit === 'px') {
      if (!SPACING_SCALE.includes(n))
        out.push({ message: `${m[0]} isn't on the spacing scale (${SCALE})`, index: m.index });
    } else if (unit === '') {
      out.push({
        message: `${m[0]} is a computed spacing: use a value from the scale (${SCALE})`,
        index: m.index,
      });
    } else {
      out.push({
        message: `${m[0]}: spacing is written in px from the scale (${SCALE})`,
        index: m.index,
      });
    }
  }
  return out;
}

const colourMessage = (text: string) =>
  `${text}: colours come from the variables at the top of src/client/styles.css (docs/design.md › Colours)`;

/** Line numbers (from 1) of the offsets in a text. */
function lineOf(text: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** The `design-allow` marks of a file: their line and reason ('' when it has none). */
function allowMarks(text: string): { line: number; reason: string }[] {
  const at = lineOf(text);
  return [...text.matchAll(/\/\*\s*design-allow\b:?([\s\S]*?)\*\//g)].map((m) => ({
    line: at(m.index),
    reason: (m[1] ?? '').trim(),
  }));
}

/**
 * Applies the marks: a problem is excused by a mark with a reason on a line of its declaration (or style property).
 * A mark without a reason, or that excuses nothing, is a problem of its own.
 */
function settle(file: string, text: string, found: Found[]): DesignResult {
  const marks = allowMarks(text);
  const problems: DesignProblem[] = [];
  const used = new Set<number>();
  for (const f of found) {
    const mark = marks.findIndex((m) => m.reason && m.line >= f.from && m.line <= f.to);
    if (mark >= 0) used.add(mark);
    else problems.push({ file, line: f.line, message: f.message });
  }
  marks.forEach((m, i) => {
    if (!m.reason) {
      problems.push({
        file,
        line: m.line,
        message: 'design-allow needs a reason: /* design-allow: <why> */',
      });
    } else if (!used.has(i)) {
      problems.push({
        file,
        line: m.line,
        message: 'design-allow excuses nothing in its declaration: remove it',
      });
    }
  });
  problems.sort((a, b) => a.line - b.line);
  return { problems, allowed: used.size };
}

interface Declaration {
  property: string;
  value: string;
  /** Offset of the value in the stylesheet. */
  at: number;
  /** Offsets of the property's first character and of the `;` or `}` that ends the declaration. */
  start: number;
  end: number;
  /** The prelude of the innermost block: a selector list or an at-rule. */
  block: string;
  /** How many blocks it's in: 1 at the top level of the stylesheet. */
  depth: number;
}

/** The declarations of a stylesheet, comments left out. */
export function cssDeclarations(css: string): Declaration[] {
  // Comments become spaces, so offsets and lines stay where they were.
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const out: Declaration[] = [];
  const blocks: string[] = [];
  let start = 0;
  let parens = 0;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') parens++;
    else if (ch === ')') parens = Math.max(0, parens - 1);
    else if (parens === 0 && (ch === '{' || ch === ';' || ch === '}')) {
      const segment = text.slice(start, i);
      if (ch === '{') blocks.push(segment.trim());
      else {
        const colon = segment.indexOf(':');
        const property = segment.slice(0, colon).trim();
        if (colon > 0 && /^-?-?[A-Za-z][\w-]*$/.test(property)) {
          out.push({
            property,
            value: segment.slice(colon + 1),
            at: start + colon + 1,
            start: start + segment.length - segment.trimStart().length,
            end: i,
            block: blocks.at(-1) ?? '',
            depth: blocks.length,
          });
        }
        if (ch === '}') blocks.pop();
      }
      start = i + 1;
    }
  }
  return out;
}

/**
 * The colour and size variables of the top-level `:root`, by name (`--bg` → `#15121f`). A `:root` inside an at-rule
 * (a light theme, say) changes them only there, so it isn't read.
 */
export function rootVariables(css: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const d of cssDeclarations(css)) {
    if (d.block === ':root' && d.depth === 1 && d.property.startsWith('--')) {
      vars.set(d.property, d.value.trim());
    }
  }
  return vars;
}

/** Checks a stylesheet: colours only as `:root` variables, spacing on the scale. */
export function checkCss(file: string, css: string): DesignResult {
  const at = lineOf(css);
  const found: Found[] = [];
  const declarations = cssDeclarations(css);
  // Variables a spacing property uses (`padding: var(--gap)`) hold a spacing: their value is on the scale too.
  const spacingVariables = new Set(
    declarations
      .filter((d) => isSpacingProperty(d.property.toLowerCase()))
      .flatMap((d) => [...d.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1])),
  );
  for (const d of declarations) {
    const unit = { from: at(d.start), to: at(d.end) };
    if (d.block === ':root' && d.property.startsWith('--')) {
      if (spacingVariables.has(d.property)) {
        for (const s of spacingProblems(d.value)) {
          found.push({ line: at(d.at + s.index), message: s.message, ...unit });
        }
      }
      continue;
    }
    for (const c of findColours(d.value)) {
      found.push({ line: at(d.at + c.index), message: colourMessage(c.text), ...unit });
    }
    if (isSpacingProperty(d.property.toLowerCase())) {
      for (const s of spacingProblems(d.value)) {
        found.push({ line: at(d.at + s.index), message: s.message, ...unit });
      }
    }
  }
  return settle(file, css, found);
}

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** The expressions a value can end up as: both sides of a condition, through parentheses and type assertions. */
function results(e: ts.Expression): ts.Expression[] {
  if (
    ts.isParenthesizedExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isSatisfiesExpression(e) ||
    ts.isNonNullExpression(e) ||
    ts.isTypeAssertionExpression(e)
  ) {
    return results(e.expression);
  }
  if (ts.isConditionalExpression(e)) return [...results(e.whenTrue), ...results(e.whenFalse)];
  return [e];
}

/** Checks the inline `style={{ … }}` objects of a React file: colours, and spacing on the scale (numbers are px). */
export function checkTsx(file: string, source: string): DesignResult {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const at = lineOf(source);
  const found: Found[] = [];
  type Lines = { from: number; to: number };
  const lines = (unit: ts.Node): Lines => ({ from: at(unit.getStart(sf)), to: at(unit.end) });
  /** A problem at `node`, inside `unit` (a style property, or the style attribute). */
  const add = (node: ts.Node, message: string, unit: ts.Node = node) =>
    found.push({ line: at(node.getStart(sf)), message, ...lines(unit) });

  /** Reads a CSS text at `offset`: its colours, and its spacing when `spacing`. */
  const css = (text: string, offset: number, spacing: boolean, unit: Lines) => {
    for (const c of findColours(text)) {
      found.push({ line: at(offset + c.index), message: colourMessage(c.text), ...unit });
    }
    if (spacing) {
      for (const s of spacingProblems(text)) {
        found.push({ line: at(offset + s.index), message: s.message, ...unit });
      }
    }
  };

  /** The colours in every string and template text inside a node. */
  const coloursInside = (n: ts.Node, unit: Lines) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      css(n.text, n.getStart(sf) + 1, false, unit);
    } else if (ts.isTemplateExpression(n)) {
      css(n.head.text, n.head.getStart(sf) + 1, false, unit);
      for (const span of n.templateSpans) {
        coloursInside(span.expression, unit);
        css(span.literal.text, span.literal.getStart(sf) + 1, false, unit);
      }
    } else ts.forEachChild(n, (c) => coloursInside(c, unit));
  };

  /**
   * A property of a style object. In a spacing or colour property, each value it can take (both sides of a
   * condition) is a literal: numbers are px, strings are CSS. Anything else is computed at run time and can't be read.
   */
  const property = (p: ts.PropertyAssignment, name: string) => {
    const unit = lines(p);
    const spacing = isSpacingProperty(name);
    if (!spacing && !COLOUR_PROPERTY.test(name)) return coloursInside(p.initializer, unit);
    for (const value of results(p.initializer)) {
      const n =
        ts.isPrefixUnaryExpression(value) &&
        (value.operator === ts.SyntaxKind.MinusToken ||
          value.operator === ts.SyntaxKind.PlusToken) &&
        ts.isNumericLiteral(value.operand)
          ? value.operand
          : value;
      if (ts.isNumericLiteral(n)) {
        const px = Number(n.text);
        if (spacing && px !== 0 && !SPACING_SCALE.includes(px)) {
          add(n, `${n.text} isn't on the spacing scale (${SCALE})`, p);
        }
      } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
        css(n.text, n.getStart(sf) + 1, spacing, unit);
      } else {
        coloursInside(n, unit);
        add(
          n,
          `${p.name.getText(sf)}: a value computed at run time, which the check can't read; write it out, or mark it with design-allow`,
          p,
        );
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText(sf) === 'style') {
      const value =
        node.initializer && ts.isJsxExpression(node.initializer)
          ? node.initializer.expression
          : undefined;
      if (!value || !ts.isObjectLiteralExpression(value)) {
        add(node, 'write inline styles as an object, style={{ … }}, so check:design can read them');
      } else {
        for (const p of value.properties) {
          if (ts.isSpreadAssignment(p)) {
            add(p, 'a spread in style={{ … }} hides its properties from check:design');
          } else if (ts.isShorthandPropertyAssignment(p)) {
            add(
              p,
              `a shorthand property in style={{ … }} hides its value from check:design: write ${p.name.text}: …`,
            );
          } else if (!ts.isPropertyAssignment(p)) {
            add(p, 'a method or accessor in style={{ … }} hides its value from check:design');
          } else if (ts.isComputedPropertyName(p.name)) {
            add(p, 'a computed name in style={{ … }} hides it from check:design');
          } else {
            property(p, kebab(p.name.getText(sf).replace(/^['"]|['"]$/g, '')));
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return settle(file, source, found);
}

/** Normalises a colour: lower case, `#abc` → `#aabbcc`, no spaces around a function's parentheses, commas and `/`. */
export function normaliseColour(colour: string): string {
  const c = colour
    .trim()
    .toLowerCase()
    .replace(/^%23/, '#')
    .replace(/\s*([(),/])\s*/g, '$1')
    .replace(/\s+/g, ' ');
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(c);
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : c;
}

/**
 * Checks a file that can't read CSS variables (the page, the manifest, the icon): each colour it writes out (hex, a
 * colour function, or a colour name as a whole attribute or JSON value, or in a `style` attribute) is the value of a
 * top-level `:root` variable. Character references (`&#8217;`) and links to a fragment (`href="#top"`, `url(#fade)`)
 * aren't colours. These files have no `design-allow`.
 */
export function checkFixedColours(
  file: string,
  text: string,
  variables: ReadonlyMap<string, string>,
): DesignResult {
  const at = lineOf(text);
  const palette = new Set([...variables.values()].map(normaliseColour));
  const plain = text
    .replace(/&#x?[0-9a-f]+;/gi, blank)
    .replace(/\b(?:xlink:)?href\s*=\s*(["'])#[^"']*\1/gi, blank)
    .replace(/url\(\s*['"]?#[^)]*\)/gi, blank);
  const colours: { text: string; index: number }[] = [];
  for (const m of plain.matchAll(
    /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^)]*\)/gi,
  )) {
    colours.push({ text: m[0], index: m.index });
  }
  for (const m of plain.matchAll(/(["'])\s*([a-z]+)\s*\1/gi)) {
    const name = m[2] ?? '';
    if (NAMED.has(name.toLowerCase()))
      colours.push({ text: name, index: m.index + m[0].indexOf(name) });
  }
  for (const m of plain.matchAll(/\bstyle\s*=\s*(["'])([^"']*)\1/gi)) {
    const inside = m.index + m[0].indexOf(m[2] ?? '');
    for (const c of findColours(m[2] ?? '')) {
      if (NAMED.has(c.text.toLowerCase())) colours.push({ text: c.text, index: inside + c.index });
    }
  }
  const problems = colours
    .filter((c) => !palette.has(normaliseColour(c.text)))
    .sort((a, b) => a.index - b.index)
    .map((c) => ({
      file,
      line: at(c.index),
      message: `${c.text} isn't the value of a colour variable in src/client/styles.css: this file can't read variables, so it repeats one (docs/design.md › Colours)`,
    }));
  return { problems, allowed: 0 };
}

// Compares two versions of a test file (scripts/check-titles-only.ts): did anything change besides test titles?
// Used when criteria are numbered (docs/process.md § 5): existing tests are retitled to cite criteria, and new tests
// may be added, but no existing test, helper or setup may change.
//
// A file is read as a list of parts, recursively into `describe(…)` bodies: imports, tests (`it(…)`, `test(…)`),
// describes and any other statement. Each part is compared as its tokens (whitespace, comments and a comma before a
// closing bracket left out, since Prettier moves those when a title gets longer), with the title of every test and
// describe blanked. Every old part must still be there, in order; a new part may only be a new test, or an import of
// names.
import ts from 'typescript';

export interface TitlesOnlyResult {
  /** What changed besides titles: empty when only titles changed (and tests were added). */
  problems: string[];
  /** Tests whose title changed: `old → new`. */
  retitled: string[];
  /** Titles of the tests added. */
  added: string[];
}

type Part =
  | { kind: 'import'; module: string; names: Set<string>; text: string }
  | { kind: 'test' | 'code'; key: string; title?: string; text: string }
  | { kind: 'describe'; key: string; title?: string; text: string; parts: Part[] };

const TEST = /^(?:it|test)(?:\.(?:skip|todo|fails|concurrent|serial|each|only))*$/;
const DESCRIBE =
  /^(?:describe|test\.describe)(?:\.(?:skip|todo|concurrent|serial|parallel|each|only))*$/;

/** `it`, `test.skip`, `test.describe.serial`… as written, or '' for any other callee. */
function calleeName(e: ts.Expression): string {
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) {
    const left = calleeName(e.expression);
    return left ? `${left}.${e.name.text}` : '';
  }
  return '';
}

/** A call to a test or describe function whose first argument is a plain string: its title. */
function titleOf(
  call: ts.CallExpression,
): ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | undefined {
  const name = calleeName(call.expression);
  if (!TEST.test(name) && !DESCRIBE.test(name)) return undefined;
  const first = call.arguments[0];
  return first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))
    ? first
    : undefined;
}

/**
 * The tokens of a node (the leaves of its syntax tree), with the titles of tests and describes blanked, without
 * comments, whitespace or a comma before a closing bracket. A `hidden` node (a describe's body) reads as `{ … }`.
 */
function key(sf: ts.SourceFile, node: ts.Node, hidden?: ts.Node): string {
  const titles = new Set<ts.Node>();
  const find = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const t = titleOf(n);
      if (t) titles.add(t);
    }
    ts.forEachChild(n, find);
  };
  find(node);
  const tokens: string[] = [];
  const walk = (n: ts.Node) => {
    if (n === hidden) tokens.push('{ … }');
    else if (titles.has(n)) tokens.push('<title>');
    else if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode)
      return;
    else {
      const children = n.getChildren(sf);
      if (children.length) children.forEach(walk);
      else if (n.getText(sf)) tokens.push(n.getText(sf));
    }
  };
  walk(node);
  return tokens
    .filter((t, i) => !(t === ',' && [')', ']', '}', '>'].includes(tokens[i + 1] ?? '')))
    .join(' ');
}

function parts(sf: ts.SourceFile, statements: readonly ts.Statement[]): Part[] {
  return statements.map((s): Part => {
    const text = s.getText(sf).split('\n')[0] ?? '';
    if (ts.isImportDeclaration(s) && s.importClause && ts.isStringLiteral(s.moduleSpecifier)) {
      const names = new Set<string>();
      const clause = s.importClause;
      if (clause.name) names.add(`default ${clause.name.text}`);
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) names.add(`* as ${bindings.name.text}`);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const e of bindings.elements) {
          names.add(
            `${e.isTypeOnly || clause.isTypeOnly ? 'type ' : ''}${e.propertyName?.text ?? e.name.text} as ${e.name.text}`,
          );
        }
      }
      return { kind: 'import', module: s.moduleSpecifier.text, names, text };
    }
    if (ts.isExpressionStatement(s) && ts.isCallExpression(s.expression)) {
      const call = s.expression;
      const name = calleeName(call.expression);
      const title = titleOf(call)?.text;
      if (DESCRIBE.test(name)) {
        const body = call.arguments.find(
          (a): a is ts.ArrowFunction | ts.FunctionExpression =>
            ts.isArrowFunction(a) || ts.isFunctionExpression(a),
        );
        if (body && ts.isBlock(body.body)) {
          // The describe's own call, without its body: its title blanked, its body compared part by part.
          const outer = key(sf, s, body.body);
          return {
            kind: 'describe',
            key: outer,
            title,
            text,
            parts: parts(sf, body.body.statements),
          };
        }
      }
      if (TEST.test(name)) return { kind: 'test', key: key(sf, s), title, text };
    }
    return { kind: 'code', key: key(sf, s), text };
  });
}

const read = (file: string, source: string) =>
  ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

const same = (a: Part, b: Part) =>
  a.kind === b.kind &&
  (a.kind === 'import'
    ? b.kind === 'import' && a.module === b.module
    : a.key === (b as { key: string }).key);

function compare(file: string, before: Part[], after: Part[], out: TitlesOnlyResult) {
  let j = 0;
  for (const old of before) {
    const at = after.findIndex((p, i) => i >= j && same(old, p));
    if (at < 0) {
      const moved = after.some((p) => same(old, p));
      out.problems.push(`${file}: ${moved ? 'moved' : 'changed or removed'}: ${old.text}`);
      continue;
    }
    for (const extra of after.slice(j, at)) added(file, extra, out);
    const now = after[at] as Part;
    if (old.kind === 'import' && now.kind === 'import') {
      const lost = [...old.names].filter((n) => !now.names.has(n));
      if (lost.length) out.problems.push(`${file}: an import lost ${lost.join(', ')}: ${now.text}`);
    }
    if ('title' in old && 'title' in now && old.title !== now.title) {
      out.retitled.push(`${old.title ?? ''} → ${now.title ?? ''}`);
    }
    if (old.kind === 'describe' && now.kind === 'describe')
      compare(file, old.parts, now.parts, out);
    j = at + 1;
  }
  for (const extra of after.slice(j)) added(file, extra, out);
}

function added(file: string, part: Part, out: TitlesOnlyResult) {
  if (part.kind === 'test' && /\.only\b/.test(part.text)) {
    out.problems.push(`${file}: .only runs one test alone: ${part.text}`);
  } else if (part.kind === 'test' && /\.(?:skip|todo|fixme)\b/.test(part.text)) {
    out.problems.push(`${file}: added as skipped: a new test runs, or isn't added: ${part.text}`);
  } else if (part.kind === 'test') out.added.push(part.title ?? part.text);
  else if (part.kind === 'import') return;
  else out.problems.push(`${file}: added, and not a test: ${part.text}`);
}

/** Compares the old and new source of one test file. */
export function titlesOnly(file: string, before: string, after: string): TitlesOnlyResult {
  const out: TitlesOnlyResult = { problems: [], retitled: [], added: [] };
  const a = read(file, before);
  const b = read(file, after);
  compare(file, parts(a, a.statements), parts(b, b.statements), out);
  return out;
}

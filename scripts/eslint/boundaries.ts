/**
 * ESLint rule `dl/layers`: every import in src/ follows the layer rules of docs/architecture.md (the table and the
 * check are in scripts/lib/boundaries.ts). Static imports, `import type`, re-exports, `import('…')` and types written
 * `import('…').T` all count; an `import()` whose path is computed is refused, since it can't be checked. In routes it
 * follows every function parameter called `ctx`: `ctx.services` is the only use allowed. It also reports a file in
 * src/ that is in no layer or outside the repository, and an entry of EXCEPTIONS that no longer matches anything in
 * its file.
 */
import type { Rule } from 'eslint';
import {
  checkContextUse,
  checkFile,
  checkImport,
  EXCEPTIONS,
  realPath,
  REPO_ROOT,
  repoPath,
} from '../lib/boundaries.ts';

/** typescript-eslint's node for a type written `import('…').T`, as far as this rule reads it. */
interface TSImportType {
  source?: { type: string; value?: unknown };
}

const layers: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: { description: 'Imports follow the layer rules of docs/architecture.md' },
    schema: [],
  },
  create(context) {
    const file = repoPath(REPO_ROOT, realPath(context.filename));
    const used = new Set<(typeof EXCEPTIONS)[number]>();
    const report = (node: Rule.Node, result: ReturnType<typeof checkImport>) => {
      if (!result) return;
      if ('exception' in result) used.add(result.exception);
      else context.report({ node, message: result.message });
    };
    const check = (node: Rule.Node, source: unknown) => {
      if (typeof source === 'string') report(node, checkImport(file, source));
    };

    /** Every read of a parameter called `ctx`: `ctx.x`, `ctx['x']`, `const { x } = ctx`, or anything else. */
    const checkContextParams = (fn: Rule.Node) => {
      for (const variable of context.sourceCode.getDeclaredVariables(fn)) {
        if (variable.name !== 'ctx' || variable.defs[0]?.type !== 'Parameter') continue;
        for (const ref of variable.references) {
          const id = ref.identifier as Rule.Node;
          const parent: Rule.Node | null = id.parent;
          if (parent?.type === 'MemberExpression' && parent.object === id) {
            const p = parent.property;
            const name = !parent.computed && p.type === 'Identifier' ? p.name : null;
            const key =
              parent.computed && p.type === 'Literal' && typeof p.value === 'string'
                ? p.value
                : null;
            report(parent, checkContextUse(file, name ?? key));
          } else if (
            parent?.type === 'VariableDeclarator' &&
            parent.init === id &&
            parent.id.type === 'ObjectPattern'
          ) {
            for (const prop of parent.id.properties) {
              const name =
                prop.type === 'Property' && !prop.computed && prop.key.type === 'Identifier'
                  ? prop.key.name
                  : null;
              report(prop as Rule.Node, checkContextUse(file, name));
            }
          } else {
            report(id, checkContextUse(file, null));
          }
        }
      }
    };

    return {
      Program: (node) => {
        const message = checkFile(file);
        if (message) context.report({ node, message });
      },
      ImportDeclaration: (node) => check(node, node.source.value),
      ExportNamedDeclaration: (node) => check(node, node.source?.value),
      ExportAllDeclaration: (node) => check(node, node.source.value),
      ImportExpression: (node) => {
        const s = node.source;
        if (s.type === 'Literal') check(node, s.value);
        else if (s.type === 'TemplateLiteral' && s.expressions.length === 0)
          check(node, s.quasis[0]?.value.cooked);
        else if (file.startsWith('src/')) {
          context.report({
            node,
            message: `${file} imports a path it computes, which lint can't check: write the path out (docs/architecture.md › Layer rules).`,
          });
        }
      },
      TSImportType: (node: Rule.Node) => {
        const source = (node as unknown as TSImportType).source;
        if (source?.type === 'Literal') check(node, source.value);
      },
      'FunctionDeclaration, FunctionExpression, ArrowFunctionExpression': checkContextParams,
      'Program:exit': (node) => {
        for (const e of EXCEPTIONS) {
          if (e.file === file && !used.has(e)) {
            context.report({
              node,
              message: `${file} no longer uses ${e.uses}: remove its entry from EXCEPTIONS in scripts/lib/boundaries.ts.`,
            });
          }
        }
      },
    };
  },
};

export default { meta: { name: 'dl' }, rules: { layers } };

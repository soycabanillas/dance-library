/**
 * ESLint rule `dl/layers`: every import in src/ follows the layer rules of docs/architecture.md (the table and the
 * check are in scripts/lib/boundaries.ts). Static imports, `import type`, re-exports, `import('…')` with a literal
 * (also a template without placeholders) and type imports (`import('…').T`) all count, and in routes the uses of
 * `ctx.adapters`, `ctx.db` and `ctx.paths`. It also reports a file in src/ that is in no layer, and an entry of
 * EXCEPTIONS that no longer matches anything in its file.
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
  argument?: { type: string; literal?: { type: string; value?: unknown } };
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
      },
      TSImportType: (node: Rule.Node) => {
        const arg = (node as unknown as TSImportType).argument;
        if (arg?.type === 'TSLiteralType' && arg.literal?.type === 'Literal')
          check(node, arg.literal.value);
      },
      MemberExpression: (node) => {
        if (node.object.type === 'Identifier' && node.object.name === 'ctx' && !node.computed) {
          if (node.property.type === 'Identifier')
            report(node, checkContextUse(file, node.property.name));
        }
      },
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

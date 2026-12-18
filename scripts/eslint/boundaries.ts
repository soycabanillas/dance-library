/**
 * ESLint rule `dl/layers`: every import in src/ follows the layer rules of docs/architecture.md (the table and the
 * check are in scripts/lib/boundaries.ts). Static imports, `import type`, re-exports and `import('…')` with a
 * literal all count. It also reports a file in src/ that is in no layer, and an entry of EXCEPTIONS that no longer
 * matches an import of its file.
 */
import type { Rule } from 'eslint';
import { checkFile, checkImport, EXCEPTIONS, REPO_ROOT, repoPath } from '../lib/boundaries.ts';

const layers: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: { description: 'Imports follow the layer rules of docs/architecture.md' },
    schema: [],
  },
  create(context) {
    const file = repoPath(REPO_ROOT, context.filename);
    const used = new Set<(typeof EXCEPTIONS)[number]>();
    const check = (node: Rule.Node, source: unknown) => {
      if (typeof source !== 'string') return;
      const result = checkImport(file, source);
      if (!result) return;
      if ('exception' in result) used.add(result.exception);
      else context.report({ node, message: result.message });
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
        if (node.source.type === 'Literal') check(node, node.source.value);
      },
      'Program:exit': (node) => {
        for (const e of EXCEPTIONS) {
          if (e.file === file && !used.has(e)) {
            context.report({
              node,
              message: `${file} no longer imports ${e.imports}: remove its entry from EXCEPTIONS in scripts/lib/boundaries.ts.`,
            });
          }
        }
      },
    };
  },
};

export default { meta: { name: 'dl' }, rules: { layers } };

/**
 * The layer rules of docs/architecture.md › Layer rules, as data, and the check of one import against them.
 * `npm run lint` applies it to every import in src/ (scripts/eslint/boundaries.ts); the tests are in
 * tests/unit/boundaries.test.ts. To change a rule, change the guide first, then this table.
 */
import { builtinModules } from 'node:module';
import { posix, relative, resolve, sep } from 'node:path';

/** What a layer may use from Node: everything (`'*'`, minus `deny`), or only the modules listed. */
export type NodePolicy = { allow: '*'; deny?: readonly string[] } | { allow: readonly string[] };

export interface Layer {
  name: string;
  /** A folder (ending in `/`) or one file, relative to the repository root. */
  path: string;
  /** The rule in one sentence, shown in the lint message. */
  rule: string;
  /** Layers (by name) whose files it may import. A layer always may import itself. */
  mayImport: readonly string[];
  node: NodePolicy;
  /** Whether it may import npm packages. */
  packages: boolean;
}

const PROCESSES = ['node:child_process'];

/** Most specific first: a file belongs to the first layer whose path contains it. */
export const LAYERS: readonly Layer[] = [
  {
    name: 'shared',
    path: 'src/shared/',
    rule: 'src/shared runs on the Mac and in the browser: it imports only src/shared, no Node module and no package',
    mayImport: [],
    node: { allow: [] },
    packages: false,
  },
  {
    name: 'client',
    path: 'src/client/',
    rule: 'the client meets the server only through src/shared: it never imports src/server or a Node module',
    mayImport: ['shared'],
    node: { allow: [] },
    packages: true,
  },
  {
    name: 'domain',
    path: 'src/server/domain/',
    rule: 'domain logic is pure (no I/O): it imports only src/server/domain, src/shared and node:path',
    mayImport: ['shared'],
    node: { allow: ['node:path'] },
    packages: false,
  },
  {
    name: 'fakes',
    path: 'src/server/adapters/fakes/',
    rule: 'the fakes stand in for the adapters in tests: they import adapters, domain and src/shared',
    mayImport: ['adapter-types', 'adapters', 'domain', 'shared'],
    node: { allow: '*' },
    packages: true,
  },
  {
    name: 'adapter-types',
    path: 'src/server/adapters/types.ts',
    rule: 'the adapter interfaces import only types from domain and src/shared',
    mayImport: ['domain', 'shared'],
    node: { allow: [] },
    packages: false,
  },
  {
    name: 'adapters',
    path: 'src/server/adapters/',
    rule: 'an adapter wraps an external tool: it imports adapters, domain and src/shared, never services, routes or the database',
    mayImport: ['adapter-types', 'domain', 'shared'],
    node: { allow: '*' },
    packages: true,
  },
  {
    name: 'db',
    path: 'src/server/db/',
    rule: 'the database layer imports only itself and src/shared, and runs no external tool',
    mayImport: ['shared'],
    node: { allow: '*', deny: PROCESSES },
    packages: true,
  },
  {
    name: 'services',
    path: 'src/server/services/',
    rule: 'services reach tools only through the context (adapters/types.ts): no concrete adapter, route or child process',
    mayImport: ['server', 'domain', 'db', 'adapter-types', 'shared', 'package.json'],
    node: { allow: '*', deny: PROCESSES },
    packages: true,
  },
  {
    name: 'routes',
    path: 'src/server/routes/',
    rule: 'routes are thin (validate, call a service, answer): they reach files, tools and the database only through services',
    mayImport: ['server', 'services', 'domain', 'shared'],
    node: { allow: ['node:path'] },
    packages: true,
  },
  {
    name: 'server',
    path: 'src/server/',
    rule: 'the server root (app.ts, context.ts, …) puts the server layers together: no fakes, client code or child process',
    mayImport: [
      'routes',
      'services',
      'domain',
      'adapter-types',
      'adapters',
      'db',
      'shared',
      'package.json',
    ],
    node: { allow: '*', deny: PROCESSES },
    packages: true,
  },
];

/** Imports the rules would refuse, allowed one by one. Lint reports an entry that no longer matches anything. */
export const EXCEPTIONS: readonly { file: string; imports: string; why: string }[] = [
  {
    file: 'src/server/routes/collections.ts',
    imports: 'node:fs',
    why: 'streams a stored collection thumbnail into the reply',
  },
  {
    file: 'src/server/routes/system.ts',
    imports: 'node:fs',
    why: 'checks that the Inbox folder typed in Settings exists before saving it',
  },
  {
    file: 'src/server/services/signin.ts',
    imports: 'src/server/adapters/signin.ts',
    why: 'uses the pure cookie helpers (domainMatches, toNetscape) that live next to the Chrome reader',
  },
];

const BUILTINS = new Set(builtinModules.filter((m) => !m.startsWith('_')));

/** `fs`, `node:fs`, `node:fs/promises` → `node:fs`; anything else → null. */
export function nodeModule(specifier: string): string | null {
  const name = specifier.startsWith('node:') ? specifier.slice(5) : specifier;
  const base = name.split('/')[0] ?? '';
  return specifier.startsWith('node:') || BUILTINS.has(name) || BUILTINS.has(base)
    ? `node:${base}`
    : null;
}

/** The layer of a repository path (`src/server/domain/x.ts`), or null outside src/. */
export function layerOf(path: string): Layer | null {
  if (!path.startsWith('src/')) return null;
  for (const layer of LAYERS) {
    if (layer.path.endsWith('/') ? path.startsWith(layer.path) : path === layer.path) {
      // The server root is only the files directly in src/server.
      if (layer.name === 'server' && path.slice(layer.path.length).includes('/')) continue;
      return layer;
    }
  }
  return null;
}

/** A repository path with forward slashes. */
export function repoPath(root: string, file: string): string {
  return relative(root, file).split(sep).join(posix.sep);
}

const GUIDE = 'docs/architecture.md › Layer rules';

/** A file in src/ that belongs to no layer (a new folder in src/server, say) gets this message. */
export function checkFile(file: string): string | null {
  return file.startsWith('src/') && !layerOf(file)
    ? `${file} is in no layer: add its folder to docs/architecture.md › Layer rules and to LAYERS in scripts/lib/boundaries.ts.`
    : null;
}

/**
 * Whether `file` (a repository path) may import `specifier`: null when it may, `{ exception }` when only an entry
 * of EXCEPTIONS allows it, else the message.
 */
export function checkImport(
  file: string,
  specifier: string,
  exceptions: typeof EXCEPTIONS = EXCEPTIONS,
): { message: string } | { exception: (typeof EXCEPTIONS)[number] } | null {
  const from = layerOf(file);
  if (!from) return null;
  const allowedBy = (target: string) =>
    exceptions.find((e) => e.file === file && e.imports === target);
  const refuse = (target: string, what: string) => {
    const exception = allowedBy(target);
    return exception
      ? { exception }
      : { message: `${file} imports ${what}, but ${from.rule} (${GUIDE}).` };
  };

  const builtin = nodeModule(specifier);
  if (builtin) {
    const policy = from.node;
    const ok =
      policy.allow === '*'
        ? !(policy.deny ?? []).includes(builtin)
        : policy.allow.includes(builtin);
    return ok ? null : refuse(builtin, builtin);
  }
  if (specifier.startsWith('/')) return refuse(specifier, `the absolute path ${specifier}`);
  if (!specifier.startsWith('.')) {
    return from.packages ? null : refuse(specifier, `the package ${specifier}`);
  }

  const target = posix.join(posix.dirname(file), specifier);
  if (target === 'package.json')
    return from.mayImport.includes('package.json') ? null : refuse(target, target);
  const to = layerOf(target);
  if (!to)
    return refuse(
      target,
      `${target}, ${target.startsWith('src/') ? 'which is in no layer' : 'outside src/'}`,
    );
  if (to.name === from.name || from.mayImport.includes(to.name)) return null;
  return refuse(target, target);
}

/** The repository root, for the ESLint rule. */
export const REPO_ROOT = resolve(import.meta.dirname, '../..');

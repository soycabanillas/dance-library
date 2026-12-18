/**
 * The layer rules of docs/architecture.md › Layer rules, as data, and the check of one import against them.
 * `npm run lint` applies it to every import in src/ (scripts/eslint/boundaries.ts); the tests are in
 * tests/unit/boundaries.test.ts. To change a rule, change the guide first, then this table.
 */
import { realpathSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { posix, relative, resolve, sep } from 'node:path';

/** What a layer may use from Node: everything (`'*'`, minus `deny`), or only the modules listed. */
export type NodePolicy = { allow: '*'; deny?: readonly string[] } | { allow: readonly string[] };

export interface Layer {
  name: string;
  /** Folders (ending in `/`) or files, relative to the repository root. */
  paths: readonly string[];
  /** The rule in one sentence, shown in the lint message. */
  rule: string;
  /** Layers (by name) whose files it may import. A layer always may import itself. */
  mayImport: readonly string[];
  node: NodePolicy;
  /** Whether it may import npm packages. */
  packages: boolean;
}

/** What starts processes or loads modules by name: only adapters may (`process.getBuiltinModule` is in eslint.config.js). */
const PROCESSES = ['node:child_process', 'node:module', 'node:worker_threads'];

/** Most specific first: a file belongs to the first layer whose path contains it. */
export const LAYERS: readonly Layer[] = [
  {
    name: 'shared',
    paths: ['src/shared/'],
    rule: 'src/shared runs on the Mac and in the browser: it imports only src/shared, no Node module and no package',
    mayImport: [],
    node: { allow: [] },
    packages: false,
  },
  {
    name: 'client',
    paths: ['src/client/'],
    rule: 'the client meets the server only through src/shared: it never imports src/server or a Node module',
    mayImport: ['shared'],
    node: { allow: [] },
    packages: true,
  },
  {
    name: 'domain',
    paths: ['src/server/domain/'],
    rule: 'domain logic is pure (no I/O): it imports only src/server/domain, src/shared and node:path',
    mayImport: ['shared'],
    node: { allow: ['node:path'] },
    packages: false,
  },
  {
    name: 'fakes',
    paths: ['src/server/adapters/fakes/'],
    rule: 'the fakes stand in for the adapters in tests: they import adapters, domain and src/shared',
    mayImport: ['adapter-types', 'adapters', 'domain', 'shared'],
    node: { allow: '*' },
    packages: true,
  },
  {
    name: 'adapter-types',
    paths: ['src/server/adapters/types.ts'],
    rule: 'the adapter interfaces import only types from domain and src/shared',
    mayImport: ['domain', 'shared'],
    node: { allow: [] },
    packages: false,
  },
  {
    name: 'adapters',
    paths: ['src/server/adapters/'],
    rule: 'an adapter wraps an external tool: it imports adapters, domain and src/shared, never services, routes or the database',
    mayImport: ['adapter-types', 'domain', 'shared'],
    node: { allow: '*' },
    packages: true,
  },
  {
    name: 'db',
    paths: ['src/server/db/'],
    rule: 'the database layer imports only itself and src/shared, and runs no external tool',
    mayImport: ['shared'],
    node: { allow: '*', deny: PROCESSES },
    packages: true,
  },
  {
    name: 'services',
    paths: ['src/server/services/'],
    rule: 'services reach tools only through the context (adapters/types.ts): no concrete adapter, route or child process',
    mayImport: ['server', 'domain', 'db', 'adapter-types', 'shared', 'package.json'],
    node: { allow: '*', deny: PROCESSES },
    packages: true,
  },
  {
    name: 'routes',
    paths: ['src/server/routes/'],
    rule: 'routes are thin (validate, call a service, answer): they reach files, tools and the database only through services',
    mayImport: ['server', 'services', 'domain', 'shared'],
    node: { allow: ['node:path'] },
    packages: true,
  },
  {
    name: 'main',
    paths: ['src/server/main.ts'],
    rule: 'main.ts starts the app with the real adapters, and nothing in src/ imports it',
    mayImport: ['app', 'server', 'services', 'domain', 'adapter-types', 'adapters', 'db', 'shared'],
    node: { allow: '*', deny: PROCESSES },
    packages: true,
  },
  {
    name: 'app',
    paths: ['src/server/app.ts'],
    rule: 'app.ts builds the HTTP app from the context and the routes: no concrete adapter, and only main.ts imports it',
    mayImport: ['server', 'routes', 'services', 'domain', 'adapter-types', 'shared'],
    node: { allow: '*', deny: PROCESSES },
    packages: true,
  },
  {
    name: 'server',
    paths: ['src/server/'],
    rule: 'the server root (context.ts, config.ts, errors.ts, …) builds the context from services and interfaces: no route, concrete adapter, fake or child process',
    mayImport: ['services', 'domain', 'adapter-types', 'db', 'shared'],
    node: { allow: '*', deny: PROCESSES },
    packages: true,
  },
];

/**
 * Imports (a Node module, a package or a repository path) and route uses of the context (`ctx.adapters`) the rules
 * would refuse, allowed one by one. Lint reports an entry that no longer matches anything in its file.
 */
export const EXCEPTIONS: readonly { file: string; uses: string; why: string }[] = [
  {
    file: 'src/server/routes/collections.ts',
    uses: 'node:fs',
    why: 'streams a stored collection thumbnail into the reply',
  },
  {
    file: 'src/server/routes/system.ts',
    uses: 'node:fs',
    why: 'checks that the Inbox folder typed in Settings exists before saving it',
  },
  {
    file: 'src/server/routes/system.ts',
    uses: 'ctx.adapters',
    why: "asks the system adapter for the Mac's languages while building the settings answer",
  },
  {
    file: 'src/server/routes/system.ts',
    uses: 'ctx.paths',
    why: 'puts the library and Inbox folders in the settings answer, and checks the Inbox folder against them',
  },
  {
    file: 'src/server/services/signin.ts',
    uses: 'src/server/adapters/signin.ts',
    why: 'uses the pure cookie helpers (domainMatches, toNetscape) that live next to the Chrome reader',
  },
];

/** What routes may use of the context: the services, and nothing else. */
export const ROUTE_CONTEXT_ALLOWED: readonly string[] = ['services'];

type Exception = (typeof EXCEPTIONS)[number];

/** The extensions a relative import may end in: Node runs .ts directly; Vite also builds .tsx and .css. */
const SERVER_EXTENSIONS = ['.ts', '.json'];
const CLIENT_EXTENSIONS = ['.ts', '.tsx', '.css', '.json'];
type Result = { message: string } | { exception: Exception } | null;

const BUILTINS = new Set(builtinModules.filter((m) => !m.startsWith('_')));

/**
 * `fs`, `node:fs`, `node:fs/promises` → `node:fs`; anything else → null. With `bare` false only `node:…` counts:
 * in the client a bare `events` or `buffer` is the npm package Vite bundles.
 */
export function nodeModule(specifier: string, bare = true): string | null {
  const name = specifier.startsWith('node:') ? specifier.slice(5) : specifier;
  const base = name.split('/')[0] ?? '';
  const isNode =
    specifier.startsWith('node:') || (bare && (BUILTINS.has(name) || BUILTINS.has(base)));
  return isNode ? `node:${base}` : null;
}

/** The layer of a repository path (`src/server/domain/x.ts`), or null outside src/. */
export function layerOf(path: string): Layer | null {
  if (!path.startsWith('src/')) return null;
  for (const layer of LAYERS) {
    for (const p of layer.paths) {
      if (p.endsWith('/') ? !path.startsWith(p) : path !== p) continue;
      // The server root is only the files directly in src/server.
      if (layer.name === 'server' && path.slice(p.length).includes('/')) continue;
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

/**
 * A file in src/ that belongs to no layer (a new folder in src/server, say) gets this message, and so does a file
 * the rule can't place in the repository (a path through a link the root doesn't share): it checks nothing then.
 */
export function checkFile(file: string): string | null {
  if (file.startsWith('../') || posix.isAbsolute(file)) {
    return `${file} isn't inside the repository at ${REPO_ROOT}, so its imports can't be checked: lint it from the repository's own folder.`;
  }
  return file.startsWith('src/') && !layerOf(file)
    ? `${file} is in no layer: add its folder to docs/architecture.md › Layer rules and to LAYERS in scripts/lib/boundaries.ts.`
    : null;
}

/** `{ exception }` when an entry of `exceptions` allows `file` to use `used`, else the message. */
function refusal(
  file: string,
  layer: Layer,
  used: string,
  what: string,
  exceptions: readonly Exception[],
): Result {
  const exception = exceptions.find((e) => e.file === file && e.uses === used);
  return exception ? { exception } : { message: `${file} ${what}, but ${layer.rule} (${GUIDE}).` };
}

/**
 * Whether `file` (a repository path) may import `specifier`: null when it may, `{ exception }` when only an entry
 * of EXCEPTIONS allows it, else the message.
 */
export function checkImport(
  file: string,
  specifier: string,
  exceptions: readonly Exception[] = EXCEPTIONS,
): Result {
  const from = layerOf(file);
  if (!from) return null;
  const refuse = (target: string, what: string) =>
    refusal(file, from, target, `imports ${what}`, exceptions);

  const builtin = nodeModule(specifier, from.name !== 'client');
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
  const ext = posix.extname(target);
  if (!(from.name === 'client' ? CLIENT_EXTENSIONS : SERVER_EXTENSIONS).includes(ext)) {
    const allowed = (from.name === 'client' ? CLIENT_EXTENSIONS : SERVER_EXTENSIONS).join(', ');
    return {
      message: `${file} imports ${specifier}: a relative import names its file with one of ${allowed}, never a folder or .js (CLAUDE.md › Architecture).`,
    };
  }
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

/**
 * Whether a route may use `ctx.<property>` (`property` null: the context passed on whole, aliased, spread or read
 * with a computed key). Routes use the context only as `ctx.services`; other files aren't checked.
 */
export function checkContextUse(
  file: string,
  property: string | null,
  exceptions: readonly Exception[] = EXCEPTIONS,
): Result {
  const from = layerOf(file);
  if (from?.name !== 'routes' || (property !== null && ROUTE_CONTEXT_ALLOWED.includes(property)))
    return null;
  return property === null
    ? refusal(
        file,
        from,
        'ctx',
        'passes ctx on whole (an alias, an argument, a spread or a computed key)',
        exceptions,
      )
    : refusal(file, from, `ctx.${property}`, `uses ctx.${property}`, exceptions);
}

/** A path with its links resolved, or as it is when it doesn't exist (the tests lint made-up files). */
export function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The repository root, links resolved, for the ESLint rule. */
export const REPO_ROOT = realPath(resolve(import.meta.dirname, '../..'));

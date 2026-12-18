// Layer rules (docs/architecture.md › Layer rules): the table, the check of one import and the ESLint rule that
// applies it to src/. Tooling, so the tests carry no requirement ID.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import plugin from '../../scripts/eslint/boundaries.ts';
import {
  checkContextUse,
  checkFile,
  checkImport,
  EXCEPTIONS,
  LAYERS,
  layerOf,
  nodeModule,
  realPath,
  REPO_ROOT,
} from '../../scripts/lib/boundaries.ts';

const allowed = (file: string, specifier: string) => checkImport(file, specifier, []) === null;

describe('the layer table', () => {
  it('puts each file in the most specific layer, and nothing outside src/', () => {
    expect(layerOf('src/server/adapters/types.ts')?.name).toBe('adapter-types');
    expect(layerOf('src/server/adapters/fakes/index.ts')?.name).toBe('fakes');
    expect(layerOf('src/server/adapters/ytdlp.ts')?.name).toBe('adapters');
    expect(layerOf('src/server/context.ts')?.name).toBe('server');
    expect(layerOf('src/server/main.ts')?.name).toBe('entry');
    expect(layerOf('src/server/app.ts')?.name).toBe('entry');
    expect(layerOf('src/client/sw/sw.ts')?.name).toBe('client');
    expect(layerOf('src/server/jobs/x.ts')).toBeNull();
    expect(checkFile('src/server/jobs/x.ts')).toMatch(/is in no layer/);
    expect(checkFile('src/server/domain/text.ts')).toBeNull();
    expect(layerOf('scripts/deploy.ts')).toBeNull();
    expect(checkFile('scripts/deploy.ts')).toBeNull();
    // A file the rule can't place in the repository (a linked folder) is reported, never skipped.
    expect(checkFile('../elsewhere/src/server/a.ts')).toMatch(/isn't inside the repository/);
    expect(checkFile('/elsewhere/src/server/a.ts')).toMatch(/isn't inside the repository/);
    expect(realPath('/no/such/file.ts')).toBe('/no/such/file.ts');
  });

  it('names only layers that exist, and every exception names an existing file and a reason', () => {
    const names = new Set([...LAYERS.map((l) => l.name), 'package.json']);
    for (const layer of LAYERS)
      for (const n of layer.mayImport) expect(names, `${layer.name} → ${n}`).toContain(n);
    for (const e of EXCEPTIONS) {
      expect(existsSync(join(REPO_ROOT, e.file)), e.file).toBe(true);
      expect(layerOf(e.file), e.file).not.toBeNull();
      expect(e.why.length).toBeGreaterThan(10);
    }
  });

  it('reads Node modules with or without node:, and subpaths', () => {
    expect(nodeModule('node:fs/promises')).toBe('node:fs');
    expect(nodeModule('child_process')).toBe('node:child_process');
    expect(nodeModule('path')).toBe('node:path');
    expect(nodeModule('react')).toBeNull();
    // In the client a bare name is the npm package Vite bundles (events, buffer); node: is still Node.
    expect(nodeModule('events', false)).toBeNull();
    expect(nodeModule('node:events', false)).toBe('node:events');
    expect(allowed('src/client/offline/sync.ts', 'events')).toBe(true);
    expect(allowed('src/client/offline/sync.ts', 'node:events')).toBe(false);
    expect(allowed('src/shared/types.ts', 'events')).toBe(false);
    expect(nodeModule('@fastify/static')).toBeNull();
  });
});

describe('checkImport', () => {
  it('domain is pure: domain, shared and node:path only', () => {
    expect(allowed('src/server/domain/clips.ts', './shrink.ts')).toBe(true);
    expect(allowed('src/server/domain/clips.ts', '../../shared/types.ts')).toBe(true);
    expect(allowed('src/server/domain/uploads.ts', 'node:path')).toBe(true);
    for (const s of [
      'node:fs',
      '../services/videos.ts',
      '../adapters/types.ts',
      '../db/database.ts',
      '../context.ts',
      'zod',
    ])
      expect(allowed('src/server/domain/clips.ts', s), s).toBe(false);
  });

  it('shared has no Node module, no package and nothing from client or server', () => {
    expect(allowed('src/shared/types.ts', './format.ts')).toBe(true);
    expect(allowed('src/shared/i18n/en.ts', '../types.ts')).toBe(true);
    for (const s of ['node:path', 'react', '../client/api.ts', '../server/domain/text.ts'])
      expect(allowed('src/shared/types.ts', s), s).toBe(false);
  });

  it('client and server meet only through shared', () => {
    expect(allowed('src/client/pages/VideoPage.tsx', '../../shared/types.ts')).toBe(true);
    expect(allowed('src/client/pages/VideoPage.tsx', 'react')).toBe(true);
    expect(allowed('src/client/pages/VideoPage.tsx', '../../server/context.ts')).toBe(false);
    expect(allowed('src/client/api.ts', 'node:fs')).toBe(false);
    expect(allowed('src/server/routes/videos.ts', '../../client/api.ts')).toBe(false);
    expect(allowed('src/server/app.ts', '../client/api.ts')).toBe(false);
  });

  it('routes are thin: services, domain, shared and the server root, never adapters, db, files or processes', () => {
    for (const s of [
      '../services/videos.ts',
      '../domain/access.ts',
      '../../shared/types.ts',
      '../context.ts',
      'zod',
      'node:path',
    ])
      expect(allowed('src/server/routes/videos.ts', s), s).toBe(true);
    for (const s of [
      '../adapters/process.ts',
      '../adapters/types.ts',
      '../db/database.ts',
      'node:fs',
      'node:sqlite',
      'node:child_process',
    ])
      expect(allowed('src/server/routes/videos.ts', s), s).toBe(false);
  });

  it('only adapters (and their fakes) run child processes; services use the adapter interfaces', () => {
    expect(allowed('src/server/adapters/ytdlp.ts', 'node:child_process')).toBe(true);
    expect(allowed('src/server/adapters/fakes/test-media.ts', '../process.ts')).toBe(true);
    for (const f of [
      'src/server/services/adding.ts',
      'src/server/db/database.ts',
      'src/server/context.ts',
    ])
      expect(allowed(f, 'node:child_process'), f).toBe(false);
    expect(allowed('src/server/services/adding.ts', '../adapters/types.ts')).toBe(true);
    expect(allowed('src/server/services/adding.ts', '../adapters/ytdlp.ts')).toBe(false);
    expect(allowed('src/server/services/adding.ts', '../routes/videos.ts')).toBe(false);
    expect(allowed('src/server/adapters/ytdlp.ts', '../services/adding.ts')).toBe(false);
    expect(allowed('src/server/main.ts', './adapters/ytdlp.ts')).toBe(true);
    expect(allowed('src/server/context.ts', './adapters/ytdlp.ts')).toBe(false);
    expect(allowed('src/server/context.ts', './adapters/types.ts')).toBe(true);
  });

  it('nothing in src/ imports the fakes; tests do', () => {
    for (const f of [
      'src/server/context.ts',
      'src/server/services/adding.ts',
      'src/server/adapters/ytdlp.ts',
    ])
      expect(
        allowed(
          f,
          f === 'src/server/context.ts'
            ? './adapters/fakes/index.ts'
            : '../adapters/fakes/index.ts',
        ),
        f,
      ).toBe(false);
    expect(
      checkImport('tests/integration/inbox.test.ts', '../../src/server/adapters/fakes/index.ts'),
    ).toBeNull();
  });

  it('the entry points (main.ts, app.ts) put the server together, and nothing but main.ts imports them', () => {
    expect(allowed('src/server/main.ts', './app.ts')).toBe(true);
    expect(allowed('src/server/app.ts', './routes/videos.ts')).toBe(true);
    expect(allowed('src/server/services/adding.ts', '../main.ts')).toBe(false);
    expect(allowed('src/server/routes/videos.ts', '../app.ts')).toBe(false);
    expect(allowed('src/server/context.ts', './main.ts')).toBe(false);
    expect(allowed('src/server/context.ts', './routes/videos.ts')).toBe(false);
    expect(allowed('src/server/services/adding.ts', '../context.ts')).toBe(true);
    expect(allowed('src/server/routes/videos.ts', '../errors.ts')).toBe(true);
  });

  it('src/ imports nothing outside src/ but package.json, and only in services', () => {
    expect(allowed('src/server/services/backup.ts', '../../../package.json')).toBe(true);
    expect(allowed('src/server/routes/system.ts', '../../../package.json')).toBe(false);
    expect(allowed('src/server/context.ts', '../../package.json')).toBe(false);
    expect(allowed('src/server/app.ts', '../../vite.config.ts')).toBe(false);
    expect(allowed('src/server/app.ts', '/etc/x.ts')).toBe(false);
  });

  it('a relative import names a file: a folder or a name without its extension is refused, not let through', () => {
    expect(allowed('src/server/services/adding.ts', '../adapters')).toBe(false);
    expect(allowed('src/server/context.ts', './adapters/fakes')).toBe(false);
    expect(allowed('src/server/services/adding.ts', '../domain/text')).toBe(false);
    expect(checkImport('src/server/services/adding.ts', '../adapters', EXCEPTIONS)).toEqual({
      message: expect.stringMatching(/a folder or a file without its extension/) as unknown,
    });
    expect(allowed('src/client/main.tsx', './styles.css')).toBe(true);
  });

  it('routes reach adapters, the database and paths through services, not through the context', () => {
    for (const p of ['adapters', 'db', 'paths'])
      expect(checkContextUse('src/server/routes/videos.ts', p, []), p).toHaveProperty('message');
    expect(checkContextUse('src/server/routes/videos.ts', 'services', [])).toBeNull();
    expect(checkContextUse('src/server/routes/videos.ts', 'config', [])).toBeNull();
    expect(checkContextUse('src/server/services/videos.ts', 'adapters', [])).toBeNull();
    expect(checkContextUse('src/server/routes/videos.ts', 'adapters', [])).toEqual({
      message: expect.stringMatching(
        /^src\/server\/routes\/videos\.ts uses ctx\.adapters, but routes are thin/,
      ) as unknown,
    });
  });

  it('an exception allows exactly its file and import, and says which entry did', () => {
    const e = {
      file: 'src/server/routes/system.ts',
      uses: 'node:fs',
      why: 'a reason long enough',
    };
    const c = {
      file: 'src/server/routes/system.ts',
      uses: 'ctx.paths',
      why: 'a reason long enough',
    };
    expect(checkContextUse('src/server/routes/system.ts', 'paths', [c])).toEqual({ exception: c });
    expect(checkContextUse('src/server/routes/system.ts', 'db', [c])).toHaveProperty('message');
    expect(checkImport('src/server/routes/system.ts', 'node:fs', [e])).toEqual({ exception: e });
    expect(checkImport('src/server/routes/system.ts', 'node:fs/promises', [e])).toEqual({
      exception: e,
    });
    expect(checkImport('src/server/routes/videos.ts', 'node:fs', [e])).toHaveProperty('message');
    expect(checkImport('src/server/routes/system.ts', 'node:sqlite', [e])).toHaveProperty(
      'message',
    );
  });

  it('the message names the file, the import, the rule and the guide', () => {
    const r = checkImport('src/server/domain/clips.ts', 'node:fs', []);
    expect(r).toEqual({
      message: expect.stringMatching(
        /^src\/server\/domain\/clips\.ts imports node:fs, but domain logic is pure .*docs\/architecture\.md › Layer rules/,
      ) as unknown,
    });
  });
});

describe('the ESLint rule dl/layers', () => {
  const linter = new Linter({ configType: 'flat' });
  const lint = (file: string, code: string) =>
    linter
      .verify(
        code,
        [
          {
            files: ['**/*.ts', '**/*.tsx'],
            languageOptions: { parser: tseslint.parser },
            plugins: { dl: plugin },
            rules: { 'dl/layers': 'error' },
          },
        ],
        { filename: join(REPO_ROOT, file) },
      )
      .map((m) => `${m.line}: ${m.message}`);

  it('checks imports, type imports, re-exports and literal dynamic imports', () => {
    const out = lint(
      'src/client/pages/X.tsx',
      [
        "import { a } from '../../shared/types.ts';",
        "import type { AppContext } from '../../server/context.ts';",
        "export { b } from '../../server/domain/text.ts';",
        "export * from 'node:fs';",
        "const c = await import('../../server/app.ts');",
        'const d = await import(name);',
        'const e = await import(`../../server/main.ts`);',
        "type F = import('../../server/context.ts').AppContext;",
        'const g = await import(`../../server/${name}.ts`);',
        "type H = import('../../shared/types.ts').Settings;",
      ].join('\n'),
    );
    expect(out.map((l) => l.split(':')[0])).toEqual(['2', '3', '4', '5', '7', '8']);
  });

  it('in routes, reports ctx.adapters, ctx.db and ctx.paths, and nothing elsewhere', () => {
    const code =
      'export const f = (ctx: any) => [ctx.services, ctx.adapters, ctx.db, ctx.paths, ctx.config];';
    expect(lint('src/server/routes/videos.ts', code).map((l) => l.replace(/, but .*/, ''))).toEqual(
      [
        '1: src/server/routes/videos.ts uses ctx.adapters',
        '1: src/server/routes/videos.ts uses ctx.db',
        '1: src/server/routes/videos.ts uses ctx.paths',
      ],
    );
    expect(lint('src/server/services/videos.ts', code)).toEqual([]);
  });

  it('reports a file in no layer', () => {
    expect(lint('src/server/jobs/x.ts', 'export const a = 1;')).toEqual([
      expect.stringMatching(/^1: .* is in no layer/),
    ]);
  });

  it('accepts a used exception and reports one its file no longer needs', () => {
    const uses = 'export const f = (ctx: any) => [ctx.adapters, ctx.paths];';
    expect(
      lint('src/server/routes/system.ts', `import { existsSync } from 'node:fs';\n${uses}`),
    ).toEqual([]);
    expect(
      lint('src/server/routes/system.ts', `import { isAbsolute } from 'node:path';\n${uses}`),
    ).toEqual([
      '1: src/server/routes/system.ts no longer uses node:fs: remove its entry from EXCEPTIONS in scripts/lib/boundaries.ts.',
    ]);
  });
});

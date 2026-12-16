# 0001 — Stack: Node 24 + TypeScript, Fastify, node:sqlite, React + Vite

- **Status:** accepted · 2026-12-16
- **Context:** One user, one Mac (Apple Silicon, macOS 26). The requirements ask for Node.js + TypeScript and SQLite,
  and a web UI that fits phone screens later (phase 3, installable web app). Long-term maintainability matters more
  than raw performance.

## Decision

| Concern     | Choice                                                   | Why                                                                                 |
| ----------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Runtime     | Node 24, TypeScript run **directly** (type stripping)    | No server build step; `tsc --noEmit` checks types. Only erasable syntax is allowed. |
| HTTP        | Fastify 5 + `@fastify/static` (Range requests for video) | Mature, fast, `inject()` makes API tests cheap without opening ports.               |
| Validation  | zod 4                                                    | One schema gives runtime checks and TS types.                                       |
| Database    | `node:sqlite` (built in, SQLite 3.53)                    | No native module to rebuild on Node upgrades; synchronous API suits a single user.  |
| UI          | React 19 + Vite 8, no UI framework, hand-written CSS     | Widely known, easy to hand over; small bundle; mobile-first CSS fits phase 3.       |
| Routing     | Tiny hash router (`src/client/router.ts`)                | No server-side routing needed; deep links survive reloads.                          |
| Tests       | Vitest 5 (unit, integration, live) + Playwright 1.66     | See `docs/testing.md`.                                                              |
| Lint/format | ESLint 10 + typescript-eslint (type-aware) + Prettier 3  | `no-floating-promises` catches the most common async bugs.                          |
| TypeScript  | 6.0 (`typescript-eslint` does not support 7.x yet)       | Revisit when typescript-eslint supports TS 7.                                       |

## Consequences

- No `enum`, `namespace` or constructor parameter properties anywhere in server/shared code (`erasableSyntaxOnly`).
- Relative imports use `.ts` extensions (`allowImportingTsExtensions`).
- `node:sqlite` is a release-candidate API in Node 24. All SQL goes through `src/server/db/database.ts`, so switching to
  `better-sqlite3` would touch one file.

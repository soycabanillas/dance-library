// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import boundaries from './scripts/eslint/boundaries.ts';

// Browser and Node APIs that src/shared (runs in both) and the pure domain logic must not use
// (docs/architecture.md › Layer rules). Web Crypto (`crypto`) is in both, so it stays allowed.
const NOT_PURE = [
  ...[
    'window',
    'document',
    'navigator',
    'location',
    'localStorage',
    'sessionStorage',
    'indexedDB',
    'caches',
    'self',
  ],
  ...['process', 'Buffer', 'require', 'module', '__dirname', '__filename', 'global', 'globalThis'],
  ...['fetch', 'XMLHttpRequest', 'WebSocket', 'setTimeout', 'setInterval', 'setImmediate'],
].map((name) => ({
  name,
  message:
    'src/shared and src/server/domain use no browser or Node API (docs/architecture.md › Layer rules).',
}));

export default tseslint.config(
  {
    ignores: [
      'node_modules/',
      'dist/',
      'coverage/',
      'test-results/',
      'test-results-new/',
      'playwright-report/',
      'dev-library/',
      'eslint.config.js',
      // In the main checkout: the sessions' worktrees, each a whole copy of the project.
      '.claude/worktrees/',
      // The session-notes plug-in for the Claude desktop app: its own TypeScript, outside the app's tsconfig, and
      // checked with `claude plugin validate` and `claude plugin test` (its README).
      '.claude/skills/session-notes/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'smart'],
    },
  },
  {
    files: ['src/server/**/*.ts', 'scripts/**/*.ts', 'tests/**/*.ts', '*.config.ts'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['scripts/**/*.ts', 'tests/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // Browser scripts that skills run in a page (e.g. the Instagram collections collector, COL-12): plain JS,
    // linted without type information.
    files: ['.claude/skills/**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser } },
  },
  {
    // The layer rules (docs/architecture.md › Layer rules; the table is in scripts/lib/boundaries.ts).
    files: ['src/**/*.{ts,tsx}'],
    plugins: { dl: boundaries },
    rules: { 'dl/layers': 'error' },
  },
  {
    // Only adapters start processes or load modules by name (docs/architecture.md › Layer rules).
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/server/adapters/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'getBuiltinModule',
          message: 'Only adapters load Node modules by name (docs/architecture.md › Layer rules).',
        },
      ],
    },
  },
  {
    files: ['src/shared/**/*.ts', 'src/server/domain/**/*.ts'],
    rules: { 'no-restricted-globals': ['error', ...NOT_PURE] },
  },
  {
    // Pure: the clock and chance come in as arguments.
    files: ['src/server/domain/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...NOT_PURE,
        ...['crypto', 'performance'].map((name) => ({
          name,
          message:
            'Domain logic is pure: take the time, the random value or the id as an argument (docs/architecture.md › Layer rules).',
        })),
      ],
      'no-restricted-syntax': [
        'error',
        ...[
          "NewExpression[callee.name='Date'][arguments.length=0]",
          "CallExpression[callee.name='Date']",
          "MemberExpression[object.name='Date'][property.name='now']",
          "MemberExpression[object.name='Math'][property.name='random']",
        ].map((selector) => ({
          selector,
          message:
            'Domain logic is pure: take the time or the random value as an argument (docs/architecture.md › Layer rules).',
        })),
      ],
    },
  },
  {
    files: ['src/client/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
);

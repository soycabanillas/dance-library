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
  ...['process', 'Buffer', 'require', 'module', '__dirname', '__filename', 'global'],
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
      'playwright-report/',
      'dev-library/',
      'eslint.config.js',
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
        ...['crypto', 'performance', 'globalThis'].map((name) => ({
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
          "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          "CallExpression[callee.object.name='Math'][callee.property.name='random']",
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

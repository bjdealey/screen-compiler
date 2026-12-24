// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// A relative path whose last segment has no extension. \x2F is a slash: esquery regexes can't hold one.
const EXTENSIONLESS = String.raw`/^\.{1,2}(?:\x2F[^\x2F]+)*\x2F[^\x2F.]+$/`;

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      '.factory/**',
      // Build's agents work in worktrees here, each a whole copy of the repo (CP6).
      '.claude/**',
      // A fixture with a deliberate syntax error, for the analyzer's SOURCE_ERROR.
      'fixtures/components/Broken.tsx',
      // Written by fixtures/app/build.mjs: copies of the fixtures and their exports.
      'fixtures/app/src/components/**',
      'fixtures/app/src/screens/**',
      'fixtures/app/coss/src/*/**',
      // coss's own files, as its site gives them.
      'fixtures/coss/components/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  { files: ['apps/web/**'], languageOptions: { globals: { ...globals.browser } } },
  {
    // Node strips types but doesn't resolve extensionless imports, so the API's start command
    // (node apps/api/src/index.ts) fails on one (#59). Name the file: './limits.ts'.
    files: ['packages/shared/src/**', 'apps/api/src/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          'ImportDeclaration',
          'ExportAllDeclaration',
          'ExportNamedDeclaration',
          'ImportExpression',
        ].map((node) => ({
          selector: `${node}[source.value=${EXTENSIONLESS}]`,
          message: 'Relative imports must name their file with its extension, e.g. ./limits.ts.',
        })),
      ],
    },
  },
  {
    // The preview frame runs the owner's components, so errors from them must not reach Sentry.
    // The bundle test checks the built output; this catches it earlier, in the editor.
    files: ['apps/web/src/preview/**'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['@sentry/*', '**/sentry', '**/sentry.ts'] }],
    },
  },
);

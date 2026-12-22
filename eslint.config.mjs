// @ts-check
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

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
    // The preview frame runs the owner's components, so errors from them must not reach Sentry.
    // The bundle test checks the built output; this catches it earlier, in the editor.
    files: ['apps/web/src/preview/**'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['@sentry/*', '**/sentry', '**/sentry.ts'] }],
    },
  },
);

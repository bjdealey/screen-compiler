import { defineConfig } from 'vitest/config';

const testFiles = '**/*.test.{ts,tsx}';

export default defineConfig({
  test: {
    include: [
      '{apps,packages}/*/src/**/*.test.{ts,tsx}',
      'scripts/*.test.{ts,mjs}',
      'e2e/support/*.test.ts',
    ],
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      // Only the server and the shared package carry a coverage budget (CONSTRAINTS.md).
      include: ['packages/shared/src/**', 'apps/api/src/**'],
      exclude: [testFiles, '**/*.d.ts'],
      // `lcov` is what scripts/changed-coverage.mjs reads.
      reporter: ['text-summary', 'lcov'],
      thresholds: {
        'packages/shared/src/**': { lines: 80 },
        'apps/api/src/**': { lines: 80 },
      },
    },
  },
});

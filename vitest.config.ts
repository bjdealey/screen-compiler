import { configDefaults, defineConfig } from 'vitest/config';

const testFiles = '**/*.test.{ts,tsx}';

/**
 * The files that start workers which analyze for real. Each worker loads TypeScript and React's
 * types, seconds of CPU on a CI runner, and beside them other files' tests pass their time
 * limit. So they run on their own, after everything else.
 */
const workerTests = [
  'apps/api/src/routes/analyze.test.ts',
  'apps/api/src/routes/export.test.ts',
  'apps/api/src/health.test.ts',
  'apps/api/src/jobs/handlers.test.ts',
  'apps/api/src/start.test.ts',
  'apps/api/src/analyze/index.test.ts',
  'apps/api/src/memory.test.ts',
];

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'main',
          include: [
            '{apps,packages}/*/src/**/*.test.{ts,tsx}',
            'scripts/*.test.{ts,mjs}',
            'e2e/support/*.test.ts',
          ],
          exclude: [...configDefaults.exclude, ...workerTests],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: { name: 'workers', include: workerTests, sequence: { groupOrder: 1 } },
      },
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

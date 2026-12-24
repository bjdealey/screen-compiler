import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run against a deployed URL (staging or a preview) when E2E_BASE_URL is set,
// and otherwise against a local build of the whole product: the API serving the built editor.
const external = process.env.E2E_BASE_URL;
const port = 3000;

export default defineConfig({
  testDir: './e2e',
  // Not *.test.ts: e2e/support has Vitest unit tests.
  testMatch: '**/*.spec.ts',
  // One at a time: the API takes one job at a time per client, and every test here is the same
  // client, so tests run side by side get 429s and slow each other's timings.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: external ?? `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // The editor, built here or deployed, has the real Sentry DSN. No test run reaches it.
        launchOptions: { args: ['--host-resolver-rules=MAP *.sentry.io ~NOTFOUND'] },
      },
    },
  ],
  webServer: external
    ? undefined
    : {
        // The start command Railway runs, after the build it runs. The wait is for /healthz.
        command: 'pnpm build && node apps/api/src/index.ts',
        url: `http://localhost:${port}/healthz`,
        // An empty SENTRY_DSN keeps the local API's Sentry off.
        env: { PORT: String(port), SENTRY_DSN: '' },
        reuseExistingServer: !process.env.CI,
        timeout: 240_000,
        stdout: 'pipe',
        stderr: 'pipe',
      },
});

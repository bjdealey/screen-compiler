Playwright end-to-end tests (`*.spec.ts`). Run with `pnpm e2e`.

- Without `E2E_BASE_URL`, `playwright.config.ts` builds the product (`pnpm build`), starts it
  (`node apps/api/src/index.ts`) and waits for `/healthz`. CI runs `pnpm e2e --grep-invert @verify`.
- With `E2E_BASE_URL` set, the tests run against that deployed environment (staging or a preview).
- Specs tagged `@verify` (timing and accessibility) are skipped in CI and run by Verify on staging:
  `api.spec.ts` holds the API's time budgets and `a11y.spec.ts` scans the editor with axe.
- Specs tagged `@smoke` also run against production after a release, so they leave nothing behind.
- No run sends anything to Sentry: the test browser can't resolve `*.sentry.io`, and the local
  server starts with an empty `SENTRY_DSN`.
- Tests run one at a time (`workers: 1`): the API takes one job at a time per client.
- `parity.spec.ts` is the visual parity check: each fixture screen's export, built into
  `fixtures/app`, against the editor's clean preview. It answers the editor's `/api/analyze`
  requests with the analyzer run in the test (`support/analyzeRoute.ts`), so it doesn't depend on
  that endpoint. `support/pixels.ts` does the comparison with `pixelmatch`.
- `coss.spec.ts` pastes coss ui's particles from `fixtures/coss`, adds their files from the library's
  notice and checks what the preview shows and fetches.

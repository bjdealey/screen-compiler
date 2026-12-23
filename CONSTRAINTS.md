# Constraints: Screen Compiler

Filled in during Define (`constraint-driven-development`). Every change must respect these.
A change that can't is blocked and explained, not worked around.

The owner gave no numbers beyond the cost limit, so the skill's defaults are used throughout,
each with its reason. Last reviewed: 22 December 2026, at Define.

## Floor (always enforced)

- No new suppression comments: `@ts-ignore`, `@ts-expect-error` without a reason,
  `eslint-disable`, `istanbul ignore`.
- No unimplemented stubs: `throw new Error('Not implemented')`, an empty `catch {}`, or a `TODO`
  standing in for the work.
- No skipped (`.skip`, `.only`) or deleted tests without a reason in the PR description.
- No secrets in the repo; only `.env.example` is committed. No Railway URL in the repo, an
  issue or a PR.
- This file isn't weakened to make a change pass. Build agents never edit it.

## Platform

- Node.js 22 or later, TypeScript strict, pnpm workspaces.
- One Railway service runs the API and serves the built editor. There is no database, volume or
  cache: the server stores nothing.
- The editor supports the current desktop Chrome, Edge, Firefox and Safari, at 1024 px wide and
  up.

## Enforced with numbers

| Dimension       | Rule                                                                                                                                                       | Why this number                                                                 | Checked by                                                                        | Runs at                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------- |
| Types           | Zero type errors                                                                                                                                           | Strict TS is the template's contract                                            | `pnpm typecheck`                                                                  | every task (factory:check) |
| Lint and format | Zero ESLint errors; Prettier clean                                                                                                                         | The template's config                                                           | `pnpm lint`                                                                       | every task (factory:check) |
| Tests           | All pass                                                                                                                                                   | —                                                                               | `pnpm test`                                                                       | every task, CI             |
| Coverage        | `packages/shared` and `apps/api`: ≥ 80% of lines, and ≥ 80% of each PR's changed lines                                                                     | Skill default: forces a test, still allows a config line                        | `vitest run --coverage` (`@vitest/coverage-v8`, thresholds in `vitest.config.ts`) | CI                         |
| Export compiles | Every fixture screen's export type-checks with zero errors under `EXPORT_COMPILER_OPTIONS`, including the fixture that imports an outside package          | The product's promise: it compiles first time                                   | the compile test in `apps/api` (`pnpm test`)                                      | every task, CI             |
| Preview parity  | Every fixture screen's export renders the same static markup as its clean preview, with CSS-module class names from the same compiled output               | The product's promise: it looks the same as the preview                         | the markup parity test (`pnpm test`)                                              | every task, CI             |
| Visual parity   | Each fixture export built into `fixtures/app` with Vite matches the clean preview's screenshot at the same frame size within 0.1% of pixels                | Markup can't see CSS: global styles, Tailwind, assets, `100vh`                  | `e2e/parity.spec.ts` (Playwright, `pixelmatch`)                                   | CI, Verify                 |
| Dependencies    | Nothing at high or critical                                                                                                                                | Skill default: below that is mostly noise                                       | `pnpm audit --prod --audit-level high`                                            | Verify                     |
| Accessibility   | Zero critical or serious axe violations on the editor, with a project loaded and a node selected                                                           | Skill default; WCAG 2.2 AA                                                      | `@axe-core/playwright` in `e2e/a11y.spec.ts`                                      | Verify (e2e on staging)    |
| Page speed      | Editor LCP ≤ 2500 ms, CLS ≤ 0.1                                                                                                                            | Core Web Vitals "good"                                                          | Verify's browser sweep on staging                                                 | Verify                     |
| Editor bundle   | Initial JS of `/` ≤ 250 kB gzipped                                                                                                                         | Keeps LCP in budget on an ordinary connection; the compiler stays on the server | `pnpm build`, then `scripts/bundle-size.mjs` reading `apps/web/dist`              | CI                         |
| Preview bundle  | `/preview.html` JS ≤ 150 kB gzipped, not counting Tailwind or the preview packages, which load only when used                                              | A fresh frame loads on every analysis                                           | `scripts/bundle-size.mjs`                                                         | CI                         |
| Preview pkgs    | All the packages the preview loads on demand (ADR-0010) ≤ 400 kB gzipped together, beyond the row above                                                    | About 350 kB measured; stops unnoticed growth                                   | `scripts/bundle-size.mjs`                                                         | CI                         |
| Preview update  | A prop edit shows in the preview within 100 ms                                                                                                             | Feels immediate                                                                 | `e2e/editor.spec.ts`, timing keystroke to frame update                            | Verify (e2e)               |
| Analyze time    | `POST /api/analyze` on the 50-file fixture answers within 3 s on staging                                                                                   | Upload stays a short wait                                                       | `e2e/api.spec.ts`                                                                 | Verify (e2e)               |
| Export time     | `POST /api/export` on the largest fixture screen answers within 1.5 s on staging                                                                           | Export feels instant                                                            | `e2e/api.spec.ts`                                                                 | Verify (e2e)               |
| Request limits  | Body ≤ 5 MB; ≤ 300 text files; each text file ≤ 512 kB; each screen ≤ 2,000 nodes and ≤ 64 deep; else `413` or `422` with the documented error body        | A public, sign-in-free API must bound its work                                  | API tests (`pnpm test`)                                                           | every task, CI             |
| Rate limit      | ≤ 60 requests a minute and one job at a time per client to `/api/*`; else `429` with `Retry-After`                                                         | Stops one client hogging the compiler or the queue                              | API tests (`pnpm test`)                                                           | every task, CI             |
| Work limit      | A job stops after 10 s, or when its worker passes a 160 MB heap or crashes; the answer is `503` with the documented error body, and the worker is replaced | One huge type can't hang or exhaust the service                                 | API tests (`pnpm test`), with a slow-type and an at-the-limits fixture            | every task, CI             |
| Memory          | The service stays under 512 MB resident with two at-the-limits jobs running                                                                                | Fits a small Railway instance, with the worker heap caps                        | Verify's security and performance review, from Railway's metrics                  | Verify                     |
| Project file    | A project is ≤ 10 MB serialized; an upload or opened file that would break any limit is refused in the browser, naming the file and the reason             | Keeps IndexedDB sane, and every project analysable                              | `packages/shared` and `apps/web` tests (`pnpm test`)                              | every task, CI             |
| Health          | `/healthz` answers `503` until the editor build exists and the workers have warmed up                                                                      | A broken deploy mustn't be promoted                                             | API tests (`pnpm test`)                                                           | every task, CI             |

Every row names the command that gives the verdict. The rows whose tool isn't in the template
yet (coverage, the bundle script, axe, the visual parity check, the e2e specs) are set up by Build's first tasks, before
any feature work.

## Security and privacy

- No secrets in the repo; only `.env.example` is committed.
- Uploaded code never runs on the server: the API only parses, compiles, type-checks and
  formats it.
- In the browser, uploaded code runs only in an `<iframe sandbox="allow-scripts">` without
  `allow-same-origin`. Only `/preview.html` may evaluate code; the editor's Content Security
  Policy has no `unsafe-eval`.
- `/preview.html` is also served with `Content-Security-Policy: sandbox allow-scripts`. The
  editor replaces the frame if it navigates itself.
- Every request body and every `postMessage` is validated against its schema before use.
- Uploaded content, request bodies and project files never appear in logs, Sentry events or
  error messages. Errors thrown by uploaded components stay in the browser. Sentry's settings
  are fixed in `spec/interfaces.md` (section 7), and an API test proves a request body can't
  reach an event.
- The server writes nothing to disk and keeps nothing in memory between requests, apart from
  the rate limiter's counters.

## Cost

- **Build-out:** at most 45% of a week's allowance, over two Build runs. The intent set 30%;
  at Define's budget step the owner raised it rather than cut core stories (INTENT.md,
  answer 9). `budget.mjs` estimated the plan at about 43%. Any later cuts go to the spec's
  "Out of scope".
- **Running:** one Railway service on the smallest plan that meets the memory row above; no
  database, volume or paid add-on. Sentry stays on its free tier.

## Measured, not yet enforced

| Metric                | Today              | Direction                                                             |
| --------------------- | ------------------ | --------------------------------------------------------------------- |
| Project-wide coverage | set at first build | must not fall (0.5% tolerance)                                        |
| Editor bundle size    | set at first build | must not grow by more than 10 kB a release without a reason in the PR |

## Exceptions

None.

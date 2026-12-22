# Implementation Plan: Screen Compiler V1

Source spec: [spec/SPEC.md](../spec/SPEC.md), with [spec/interfaces.md](../spec/interfaces.md),
[CONSTRAINTS.md](../CONSTRAINTS.md) and [docs/adr/](../docs/adr/).

Tasks are tracked as GitHub Issues labelled `factory:task`, created from `.factory/plan.json` by
`create-issues.mjs`. The task list below is an ordered index of those issues. Each entry shows the
plan key until the issues exist, and the issue number after that.

## Overview

Screen Compiler is a web tool. The owner uploads their React `.tsx` components, arranges them into
flex-layout screens on a canvas, sets props in an inspector and sees a live preview in a sandboxed
frame. They then export each screen as a formatted `.tsx` file that compiles against their
components. One Railway service runs everything: a Hono API that parses, compiles, type-checks
and formats uploaded code in bounded worker threads and never runs it or stores it, plus the built
editor. The project lives in IndexedDB and in a downloadable project file. The template already
builds, tests and deploys a hello-world, and the plan grows it slice by slice.

## Architecture Decisions

- **Contracts first, in `packages/shared`.** The project model, API types, `postMessage` protocol,
  paths and limits are zod schemas that both apps import (interfaces.md). Every boundary parses
  with them, so these issues come first.
- **The compiler runs on the server, in workers** (ADR-0001, ADR-0006). The analyzer and the
  export are pure functions in `apps/api/src/analyze` and `apps/api/src/export`. A
  `worker_threads` pool (2 running, 8 waiting, one per client, 10 s, 160 MB) runs them, so their
  limits are tested once and reused by both endpoints.
- **Uploaded code runs only in a sandboxed, opaque-origin frame** (ADR-0005). `/preview.html` is a
  second Vite entry with its own CSP. The editor only exchanges validated messages with it and
  replaces it on navigation. Selection and drag-and-drop happen in an editor overlay drawn from
  the rects the frame reports.
- **One layout function for preview and export** (ADR-0007). `groupStyle` and `growWrapperStyle`
  ship with the first export issue, and the preview renderer reuses them. Three checks hold the
  promise: the compile test, the markup parity test and the visual parity check.
- **Styles** (ADR-0008): `lightningcss` scopes CSS modules on the server. The frame applies global
  CSS first, then component CSS in require order. Tailwind 4 runs from a self-hosted runtime only
  when the project uses it.
- **Storage guards the only copy** (ADR-0002). The stored record is read back with the project-file
  parser and never overwritten when it fails. One tab holds the Web Lock, and the analysis cache
  is keyed by release.
- **Tooling before features.** Coverage, changed-line coverage and the bundle budgets go into CI
  in the first issue. Playwright runs in CI against a local build from the visual-parity issue
  on, and timing and accessibility specs are tagged `@verify` for staging.

## Task List

### Phase 1: Foundation

1. `ci-budgets`: enforce coverage and bundle-size budgets in CI (high)
2. `shared-project-model`: the project model and its zod schemas (medium)
3. `shared-analysis-contract`: the analysis and HTTP API contract, `initialProps`, `propToLiteral` (medium)
4. `shared-paths`: app paths, uploads, import resolution, export names, global stylesheets (medium)
5. `shared-project-file`: serialize, parse and limit-check project files (medium)

### Checkpoint: Foundation

- [ ] `pnpm factory:check` passes and `pnpm test --coverage` meets the thresholds
- [ ] CI runs coverage, the changed-line check, the build and the bundle-size script

### Phase 2: API and analyzer

6. `api-http-contract`: documented errors, contract header, request limits, rate limit (high)
7. `api-privacy`: Sentry settings and request logs that keep uploaded content out (high)
8. `api-worker-pool`: the bounded `worker_threads` pool (high)
9. `fixtures-components`: the fixture components every check runs against (low)
10. `analyze-components`: in-memory compiler host; find exported components (medium)
11. `analyze-prop-kinds`: props and their kinds (low)
12. `analyze-type-defaults`: built defaults and `REQUIRED_PROP_NEEDS_VALUE` (low)
13. `analyze-modules`: CommonJS modules, import tables, unresolved imports (low)
14. `analyze-css`: CSS modules, `url()` and `@import`, Tailwind flag (medium)
15. `api-analyze-endpoint`: `POST /api/analyze` in the pool, with `/healthz` readiness (high)

### Checkpoint: Analyzer

- [ ] Analyzing `fixtures/components` gives every component, prop kind and default the fixtures README lists
- [ ] Limit, rate, queue, time and memory tests pass; the Sentry marker test passes
- [ ] `/healthz` is `503` until the web build exists and the warm-up analysis finishes

### Phase 3: Export

16. `export-jsx`: shared `groupStyle`, and JSX from the layout tree (medium)
17. `export-screen-file`: imports, aliases, Prettier, file path and name (medium)
18. `export-typecheck`: compiler settings, ambient declarations, the compile test (low)
19. `api-export-endpoint`: `POST /api/export` in the pool (high)

### Checkpoint: Export

- [ ] Every fixture screen's export type-checks with zero errors (success criterion 5)
- [ ] Neither endpoint writes to disk (success criterion 8)

### Phase 4: Editor core and preview

20. `web-api-client`: typed client, retries, analysis queue (medium)
21. `web-tree-ops`: pure tree operations with limits (low)
22. `web-project-store`: the project store, screens, undo and redo (medium)
23. `web-editor-shell`: editor layout, analysis on file changes, shortcuts (medium)
24. `preview-entry-protocol`: `/preview.html` entry and the `postMessage` protocol (high)
25. `api-security-headers`: CSPs, CORS on assets, other headers (high)
26. `preview-module-loader`: evaluate compiled modules in the frame; placeholders (high)
27. `preview-styles`: global, component and Tailwind CSS in the frame (high)
28. `preview-render-tree`: render the tree, isolate errors, report rects (medium)
29. `markup-parity-test`: export markup equals clean preview markup (low)

### Checkpoint: Preview

- [ ] The markup parity test passes for every fixture screen (success criterion 6, markup half)
- [ ] `pnpm build` emits `preview.html`; the bundle budgets hold; headers tests pass

### Phase 5: Canvas and panels

30. `canvas-frame-lifecycle`: sandboxed frame, fresh per analysis, replaced on navigation (high)
31. `canvas-overlay-select`: frame size, scale, zoom, overlay selection, clean preview (medium)
32. `library-panel`: files and components, search, rename, move, delete (medium)
33. `canvas-drag-drop`: drag from the library or move nodes, with a drop indicator (medium)
34. `inspector`: prop controls per kind, group settings, grow (low)
35. `layers-panel`: outline with drag and full keyboard operation (low)
36. `screens-panel`: create, rename, duplicate, delete, switch (low)
37. `settings-panel`: project name, folders, aliases, Tailwind, global stylesheets (medium)

### Checkpoint: Canvas

- [ ] A screen can be built by dragging alone and from the keyboard alone (success criterion 3)
- [ ] Prop edits reach the preview on each keystroke

### Phase 6: Files and persistence

38. `web-uploads`: folder, file and paste uploads, with limits (high)
39. `web-file-reconcile`: dropped props and missing components after a re-analysis (medium)
40. `web-storage`: IndexedDB autosave, read-back, analysis cache, one editing tab (high)
41. `project-file-ui`: download, open and new project (high)
42. `export-dialog`: export with diagnostics, Download and Copy (low)

### Checkpoint: Product complete

- [ ] Reload restores the project exactly; a second tab is read-only (success criterion 7)
- [ ] Every story in SPEC.md works by hand on a local build

### Phase 7: End-to-end

43. `visual-parity`: screenshot parity with `fixtures/app`; Playwright in CI (high)
44. `e2e-editor-flow`: upload, build, props, export, reload, download, reopen, second tab (low)
45. `e2e-verify-specs`: API timings, `@smoke` analysis, accessibility (low)

### Checkpoint: Complete

- [ ] Every fixture matches its clean preview within 0.1% of pixels (success criterion 6)
- [ ] All acceptance criteria met; `pnpm factory:check` and CI green on `develop`
- [ ] Ready for Verify on staging

## Spec coverage

| SPEC.md section / criterion     | Issues                                                                                                               |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Project, settings               | shared-project-model, settings-panel                                                                                 |
| Bringing files in               | shared-paths, web-uploads, library-panel, web-file-reconcile                                                         |
| Components and props            | analyze-components, analyze-prop-kinds, analyze-type-defaults, inspector                                             |
| Files the components may import | shared-paths, analyze-modules, analyze-css, preview-module-loader, preview-styles                                    |
| Layout                          | shared-project-model, web-tree-ops, export-jsx, preview-render-tree                                                  |
| The editor                      | web-editor-shell, web-api-client, canvas-*, library-panel, layers-panel, inspector, screens-panel, web-project-store |
| Export                          | export-jsx, export-screen-file, export-typecheck, api-export-endpoint, export-dialog                                 |
| Storage                         | shared-project-file, web-storage, project-file-ui                                                                    |
| Pages and API                   | api-http-contract, api-analyze-endpoint, api-export-endpoint, api-security-headers                                   |
| Security                        | api-privacy, api-worker-pool, preview-entry-protocol, canvas-frame-lifecycle, api-security-headers                   |
| Testing strategy                | ci-budgets, export-typecheck, markup-parity-test, visual-parity, e2e-editor-flow, e2e-verify-specs                   |
| Success criteria 1–8            | fixtures-components and the checkpoints above                                                                        |
| Success criterion 9             | the owner's release acceptance at Gate 2 (no Build issue)                                                            |

## Risks and Mitigations

| Risk                                                                                                                  | Impact | Mitigation                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The estimate is 43.5% of a week's allowance, over the 30% cap (45 issues: 15 high, 17 medium, 13 low; two Build runs) | High   | Already merged where the 5-file cap allows. `budget.mjs` proposes cutting storage, uploads, the canvas and the security headers, which would break the core stories. A better move is to accept two Build runs, or to defer whole stories (the settings panel, visual parity, the `@verify` specs) to "Out of scope" at Gate 1 |
| Markup or visual parity fails late, after the editor is built                                                         | High   | Shared `groupStyle` ships with the first export issue; the markup parity test lands in Phase 4, before the canvas work                                                                                                                                                                                                         |
| The worker pool's time and memory tests are slow or flaky                                                             | Medium | Slow-type and at-the-limits fixtures in `api-worker-pool`; limits come from `LIMITS`, so tests can inject smaller values                                                                                                                                                                                                       |
| The opaque-origin frame can't load Vite's module scripts                                                              | Medium | `api-security-headers` sets `Access-Control-Allow-Origin: *` on `/assets/*`; `visual-parity` proves the frame loads in a real browser                                                                                                                                                                                          |
| Bundle budgets (250 kB editor, 150 kB preview) broken by zod, Sentry and React                                        | Medium | `ci-budgets` checks them on every PR from the start; Tailwind is a separate chunk                                                                                                                                                                                                                                              |
| Timing specs (100 ms, 3 s, 1.5 s) flake on CI runners                                                                 | Low    | Tagged `@verify` and run on staging by Verify; CI skips them                                                                                                                                                                                                                                                                   |
| The TypeScript program per request misses the 3 s analyze target on staging                                           | Medium | Measured by `e2e-verify-specs`; React's types load once per worker                                                                                                                                                                                                                                                             |

## Assumptions

- Each verify command runs `pnpm test <path>` or `pnpm e2e <spec>`, never `pnpm test -- <path>`.
  Under pnpm 12 the `--` reaches Vitest as an option terminator, and the whole suite runs.
- Risk levels count deletes that undo can reverse (files, screens and nodes in the editor) as
  shared-state changes, not as "deleting data". New project, Open project and the IndexedDB writes
  replace the stored copy for good, so those issues are high.
- Success criterion 9 (the owner's own screen dropped into their app) is the release acceptance
  check at Gate 2, not a Build issue.
- The `@verify` tag marks the timing and accessibility specs. CI runs every other Playwright spec
  against a local build started by `playwright.config.ts`'s `webServer`. Verify runs the whole
  suite on staging.
- The markup parity test lives in `apps/web`, which has React and jsdom. It imports the analyzer
  and export code from `apps/api` by relative path and runs fixture code only, never uploaded
  code.
- Changed-line coverage (CONSTRAINTS.md) is a repo script, `scripts/changed-coverage.mjs`,
  reading the coverage report and `git diff`, because Vitest has no changed-lines threshold.
- Storage is written against a small key-value interface, so its tests use an in-memory fake. No
  `fake-indexeddb` dependency is added.
- `fixtures/` sits outside `tsconfig.json`'s `include`. The fixture with a deliberate syntax
  error is excluded from ESLint and Prettier.
- Ctrl+G wraps the selection in a column group. A new screen gets the phone frame (390 × 844) and
  an empty column root. A new project starts with one screen named "Home", and the last screen
  can't be deleted.
- `.railway/railway.ts` needs no change: `pnpm build` already builds `apps/web`, including the
  second entry, and the `pnpm db:migrate` pre-deploy step stays a no-op with no database.
- The editor keeps an `<h1>` with the product name, so the template's `@smoke` spec and the
  release smoke check keep working.

## Open Questions

None block Build. The owner can change the scope at Gate 1 to bring the estimate under the cap.

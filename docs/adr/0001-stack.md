# ADR-0001: Stack: the factory template, plus a compiler on the server

## Status

Accepted (at Gate 1)

## Date

2026-12-22

## Context

Screen Compiler reads React components written in TypeScript, renders them live, and writes
`.tsx` files. The factory's template gives us:

- React 19 and Vite in `apps/web`;
- Hono on Node 22 in `apps/api`;
- shared TypeScript in `packages/shared`;
- Vitest and Playwright for tests;
- Railway hosting and Sentry error reporting.

The product needs four more abilities: reading prop types, compiling TSX, scoping CSS modules
and formatting code.

## Decision

Keep the template's stack unchanged, and add these:

- **`typescript`** as a runtime dependency of `apps/api`. Its compiler API reads props, compiles
  each module to CommonJS for the preview, and type-checks exports. **`@types/react`** is
  loaded into its in-memory host.
- **`lightningcss`** in `apps/api`, to scope CSS modules and return their class maps.
- **`prettier`** in `apps/api`, to format exports.
- **`zod`** in `packages/shared`, for one schema per boundary: request bodies, project files
  and `postMessage` messages.
- **`idb`** in `apps/web`, for IndexedDB.
- **`@tailwindcss/browser`** in `apps/web`, self-hosted, for the preview only (ADR-0008).

## Alternatives Considered

### Run the TypeScript compiler in the browser

- Pros: no server round trip, and the API would barely be needed.
- Cons: `typescript` is several megabytes. The editor's budget is 250 kB of initial JS
  (CONSTRAINTS.md). A lazy-loaded worker would still make the first upload slow, and type
  checks need `@types/react` shipped as well.
- Rejected: the server does this work, as the intent assumed.

### esbuild, SWC or Sucrase for compiling modules

- Pros: much faster transpiling.
- Cons: none of them reads types. We need the TypeScript checker for props and export
  diagnostics anyway, and `transpileModule` is fast enough for a few hundred small files.
- Rejected: one compiler, not two.

### Hand-written validators instead of zod

- Rejected: the layout tree is recursive and crosses three boundaries. A schema library keeps
  the types and the checks in one place.

## Consequences

- The API's dependencies grow by about 30 MB on disk. The editor's bundle doesn't grow.
- Any new runtime dependency beyond these needs a new ADR. After Gate 1 it's recorded as
  blocked instead.

# ADR-0010: A fixed set of packages in the preview, and a bundled copy of coss ui

## Status

Accepted (spec PR #138 merged on 2026-12-23)

## Date

2026-12-23

## Context

V1 left outside packages out of the preview: a component that imports one shows a placeholder. The
owner builds with coss ui, and every coss component imports Base UI, an icon set or class-name
helpers, so none of them can be previewed. The preview runs untrusted code in a sandboxed frame
that can't reach the network (ADR-0005), and its JS budget is 150 kB gzipped.

## Decision

- Build a fixed list of packages into the preview as separate chunks: the `@base-ui/react/<part>`
  entries coss imports, `lucide-react`, `clsx`, `tailwind-merge` and `class-variance-authority`.
  The frame fetches the ones a project imports, before its modules run.
- `resolveImport` in `packages/shared` marks those specifiers as `package`. The list lives there, so
  the API and the preview agree.
- Ship coss's `ui`, `lib` and `hooks` files and its stylesheet as one generated data file, from
  `cosscom/ui` at the commit ADR-0009 pins (`30e2d2bc4fdfa71087dd9d14cb309323023e7fd2`), with its MIT
  licence. The editor downloads it only when a project seems to need it. A script generates it from
  a checkout, so an update is repeatable.
- Keep the 150 kB budget for what the preview loads for every project, and add a second budget of
  400 kB for all the packages together.

## Alternatives Considered

### Fetch packages from a CDN, such as esm.sh

- Pros: any package would work.
- Rejected: uploaded code would gain network access to another origin, the preview would depend on
  a third party, and the result could change from day to day.

### Bundle packages on the server when asked

- Pros: any package would work, with its types.
- Rejected: the server would install and process arbitrary npm code. It stores nothing today
  (ADR-0002) and is already close to its memory limit (#92).

### Let the owner upload a package's built files

- Rejected: Base UI alone is hundreds of files, over the project limits.

### Fetch coss files from the coss site

- Rejected: the editor's policy allows requests only to its own origin and Sentry's ingest origin,
  and the files would change without notice.

### Load only the icons a project uses

- Pros: saves up to about 140 kB gzipped for a project that uses a few icons.
- Rejected for now: it needs a chunk for each of more than a thousand icons and a special case in the loader.
  It can be added later without changing anything else.

## Consequences

- 473 of coss's 531 particles have every package they need. The rest name the one they're missing.
- A project that uses icons downloads about 143 kB more for each new preview frame, which means each
  analysis: browsers don't share cached files between sandboxed frames. Edits to a screen don't make
  a new frame.
- The preview's packages need updating with the app's other dependencies, and `pnpm audit` covers
  them.
- `lucide-react` becomes a dependency of `apps/web`, for the preview only. The editor still doesn't
  use it (ADR-0009).
- A project can now hold files the owner's app doesn't have yet, so the editor gives the command that
  adds them there.
- The export is unaffected: it's still a file that imports the owner's components.

## Amendments

- 2026-12-27: The reason for not fetching coss files said the editor's policy allows requests only to its own origin. Its `connect-src` also allows Sentry's ingest origin (`apps/api/src/headers.ts`, spec/interfaces.md section 8); the reason now says so. The decision is unchanged.

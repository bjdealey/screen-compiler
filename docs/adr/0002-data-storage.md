# ADR-0002: Data storage: the browser and a project file; the server keeps nothing

## Status

Accepted (at Gate 1)

## Date

2026-12-22

## Context

One owner, no sign-up, a public address. The owner's components are their own code. The
intent says the owner's work stays in their browser, plus a project file they can download and
open again, and that the server keeps nothing of theirs.

## Decision

- The project lives in **IndexedDB**: database `screen-compiler`, store `kv`, keys `project`,
  `analysis` and `meta`. It saves within a second of each change.
- **Guarding the only copy:**
  - The saved project is read back with the same parser as a project file. A record that
    fails is kept and offered as a download, never overwritten.
  - Only the tab holding the Web Lock `screen-compiler-project` edits; other tabs are
    read-only.
  - A failed save shows a lasting warning.
  - The editor asks for persistent storage, and shows when the project was last downloaded.
- The cached analysis is keyed by the app's release as well as the files. A new release never
  reuses an analysis made by an older analyzer.
- **Project file:** `<name>.screens.json`, defined in `spec/interfaces.md`. It holds the format
  name, a version, the settings, the files (images as data URLs) and the screens. It leaves the
  analysis out, because that's rebuilt on open. Unknown formats and newer versions are refused
  without changing anything.
- **The server** has no database, volume or cache. `/api/analyze` and `/api/export` are pure
  functions of their request body. Only the rate limiter's counters stay in memory.

## Alternatives Considered

### Server storage (Postgres on Railway)

- Pros: projects follow the owner between machines without a file.
- Cons: it needs accounts or secret links to keep strangers out of the owner's code, plus
  backups, migrations and a privacy story.
- Rejected: out of scope in the intent. The project file covers moving work around.

### localStorage

- Rejected: its 5 MB cap is smaller than the 10 MB project limit, and it's synchronous.

### The File System Access API, editing the app's folder in place

- Rejected: Firefox and Safari don't support it. It's a candidate for a later version.

## Consequences

- Clearing site data loses the project unless it was downloaded. The editor says so next to
  "Download project".
- The project file is the compatibility surface. Version 1 is frozen from the first release,
  and changing it means a version 2 with a migration in `parseProjectFile`.
- With nothing stored on the server, a server breach exposes no owner code.

# ADR-0006: Analyse and export on the server, in worker threads, and never run the code

## Status

Accepted (at Gate 1)

## Date

2026-12-22

## Context

Reading props, compiling modules and type-checking exports all need the TypeScript checker
(ADR-0001). The checker is synchronous, and on a pathological type it can take a long time.
The API is public with no sign-in (ADR-0003), and CONSTRAINTS.md caps each job at 10 s.

## Decision

- Jobs run in a pool of `worker_threads`: at most 2 at once and 8 waiting. A full queue
  answers `503 SERVER_BUSY`. Each client may have only one job running or waiting, or gets
  `429 CLIENT_BUSY`, so one client can't fill the queue.
- Each worker's heap is capped with `resourceLimits.maxOldGenerationSizeMb: 160`, so two
  workers and the main thread fit in 512 MB.
- The main thread terminates a worker that passes 10 s. A worker that runs out of memory or
  crashes is treated the same way. Each answers `503 WORK_LIMIT_EXCEEDED` with the reason,
  and the worker is replaced.
- `/healthz` reports `503` until every worker in the pool has started and loaded its handlers,
  so a deploy whose workers can't start is never promoted.
- Each worker loads `@types/react` once. It builds a fresh in-memory compiler host for each
  request from the request's files, and keeps nothing afterwards.
- A worker that replaces a used one loads only TypeScript's libs and React's types before it
  takes a job. Once the pool has had no job for 250 ms, a ready worker warms up with an export
  of a built-in screen, and a job that arrives stops it at the next step.
- The server **parses, compiles, type-checks and formats** uploaded code. It never imports,
  `eval`s or `require`s it. The parity and compile tests run fixture code in Vitest, never
  uploaded code.
- `/api/export` analyses the files again, instead of trusting component specs from the
  client.

## Alternatives Considered

### Run the checker on the main thread with a timeout

- Rejected: a synchronous call can't be interrupted. One slow request would block every other
  request, including `/healthz`, and Railway would mark the deploy unhealthy.

### A separate job queue service

- Rejected: there is nothing to persist, and a second service doubles the hosting.

## Consequences

- Each request pays for a new program. The 3 s and 1.5 s targets in CONSTRAINTS.md are set
  for that.
- The worker pool needs care in tests. The limit and queue tests use a deliberately slow
  fixture type, and an input at every limit at once.

## Amendments

- 2026-12-27: The `/healthz` bullet said the pool waits to finish a warm-up job. As built (`apps/api/src/jobs/pool.ts`, `warm`), it reports ready once all workers have loaded their handlers, with no warm-up job; the bullet now says so. The decision is unchanged: a deploy whose workers can't start is never promoted.
- 2026-12-27: Added the replacement warm-up bullet (#157). Verify timed exports over their 1.5 s budget on staging, because each replacement ran its export's analysis, format and type check cold. The decision is unchanged.

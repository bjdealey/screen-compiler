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
  answers `503 SERVER_BUSY`.
- The main thread terminates a worker that passes 10 s, and answers
  `503 WORK_LIMIT_EXCEEDED`. A stopped worker is replaced.
- Each worker loads `@types/react` once. It builds a fresh in-memory compiler host for each
  request from the request's files, and keeps nothing afterwards.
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
- The worker pool needs care in tests: the limit and queue tests use a deliberately slow
  fixture type.

# ADR-0004: Hosting: one Railway service, staging from develop, production from release

## Status

Accepted (at Gate 1)

## Date

2026-12-22

## Context

The factory template deploys to Railway. Staging deploys automatically from `develop`, and
production deploys only from `release.yml` after Gate 2. Errors go to Sentry. The product has
an API and a static editor.

## Decision

- **One Railway service** (`app`) runs `node apps/api/src/index.ts`. It serves `/healthz`,
  `/api/*`, the built editor and `/preview.html` from `apps/web/dist`.
- There are two environments: staging, from `develop`; and production, deployed only by
  `release.yml`.
- **Sentry:** one project covers the editor and the API. The preview frame doesn't load the
  Sentry SDK, so errors thrown by uploaded components never reach Sentry (ADR-0005).
- **Headers:** the service sets the Content Security Policy and CORS headers in
  `spec/interfaces.md`. The editor and the preview get different policies.

## Alternatives Considered

### A static host for the editor (Cloudflare Pages, Netlify) plus Railway for the API

- Pros: a CDN for the static files.
- Cons: two deploys to keep in step, cross-origin API calls with CORS, and a second
  platform outside the factory's ship contract.
- Rejected: one service keeps the editor and the API on the same contract version, and on the
  same origin.

## Consequences

- The TypeScript compiler's CPU and memory share the instance with static file serving. The
  memory row in CONSTRAINTS.md and the job queue (ADR-0006) keep that bounded.
- Rolling back is Railway's redeploy of the previous release, as the factory's ship contract
  describes.

# ADR-0003: Auth: none

## Status

Accepted (at Gate 1)

## Date

2026-12-22

## Context

The only user is the owner, and the intent rules out accounts and sign-up. ADR-0002 keeps
everything in the browser, so the server holds nothing worth protecting with a login.

## Decision

There is no authentication or authorisation, and no cookies or sessions. The API protects
itself with limits rather than identity: body size, file count, a per-IP rate limit, a job
queue and a work time limit (CONSTRAINTS.md).

## Alternatives Considered

### A shared password or HTTP basic auth on the whole site

- Pros: keeps strangers from using the compiler's CPU.
- Cons: a secret to manage and pass around. It adds friction for the only user, and buys
  little, because the limits already bound the cost.
- Rejected for V1. If abuse shows up in Railway's metrics, a later version can add it in front
  of `/api/*` only.

### Accounts (email links or OAuth)

- Rejected: out of scope in the intent.

## Consequences

- Anyone with the URL can use the tool. Each visitor only ever sees their own browser's data,
  so that is safe.
- The API is a public endpoint, so its limits and its "never run uploaded code" rule (ADR-0006)
  are security controls, not just performance settings.

# Screen Compiler

Build app screens from your own React components on a canvas and export them as .tsx

Built with the [factory](https://github.com/bjdealey/factory) Claude Code plugin.

## Develop

```
pnpm install
pnpm factory:check
```

## Run it locally

You need Node 22 (22.18 or later) and pnpm (`corepack enable` gives you the version `package.json` names).

```
pnpm install
pnpm build
SENTRY_DSN= node apps/api/src/index.ts
```

On Windows, run the last line in Git Bash. PowerShell and cmd can't set an empty variable, so
the API would fall back to the DSN in `sentry.config.json` and send your local errors to Sentry.

Then open http://localhost:3000. The API serves the built editor from `apps/web/dist` on port 3000;
`WEB_DIST` and `PORT` change those. `/healthz` answers 503 until the export workers have warmed up.
An empty `SENTRY_DSN` keeps local errors out of the Sentry project; without it, the API reports to
the DSN in `sentry.config.json`. `pnpm e2e` builds and starts the same server itself.

## Check that errors reach Sentry

Staging (never production) has `GET /api/debug-sentry`, which throws
`debug-sentry: a test error thrown on purpose`. Send the contract header, or the API answers 409
before it gets there:

```
curl -H "X-Screen-Compiler-Contract: 2" "$STAGING_URL/api/debug-sentry"
```

It answers 500, and the error reaches the Sentry project under the `staging` environment and the
build's release, its commit SHA. Sentry's SDK skips an error that repeats the last one it sent, so
calling it twice in a row adds no second event; the first one stays there.

To read Sentry from a terminal, sign the Sentry CLI in once with a read-only personal token
(Organization, Project, and Issue & Event read), then list issues and releases:

```
pnpm --dir apps/web exec sentry-cli auth login --token <token>
pnpm --dir apps/web exec sentry-cli issue list
pnpm --dir apps/web exec sentry-cli release list
```

`sentry-cli auth status` shows whether it's signed in. On Sentry's EU region, `sentry-cli info` and
`sentry-cli auth whoami` say "Not authenticated" even when it is. With `SENTRY_READ_TOKEN` set,
the API works as well:
`curl -H "Authorization: Bearer $SENTRY_READ_TOKEN" "$SENTRY_URL/api/0/organizations/$SENTRY_ORG/issues/?query=debug-sentry"`.

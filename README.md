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

Then open http://localhost:3000. The API serves the built editor from `apps/web/dist` on port 3000;
`WEB_DIST` and `PORT` change those. `/healthz` answers 503 until the export workers have warmed up.
An empty `SENTRY_DSN` keeps local errors out of the Sentry project; without it, the API reports to
the DSN in `sentry.config.json`. `pnpm e2e` builds and starts the same server itself.

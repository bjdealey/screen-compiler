import { setFlagsFromString } from 'node:v8';
import { serve } from '@hono/node-server';
import { release } from '../../../scripts/release.ts';
import { createApp } from './app.ts';
import { WorkerPool } from './jobs/pool.ts';
import { logToConsole } from './requestLog.ts';
import { initSentry, reportError, reportMessage } from './sentry.ts';

// Railway starts this from the repo root: node apps/api/src/index.ts (Node strips the types).
// The service has 512 MB (CONSTRAINTS.md, "Memory") and each worker holds a whole compiler, so V8
// is told to favour memory over speed. It has to come first: a worker gets it as it starts. The
// other half of the budget is glibc's malloc settings, in railpack.json.
setFlagsFromString('--optimize-for-size');
const current = release();
initSentry(current);
const app = createApp({
  release: current,
  webDist: process.env.WEB_DIST ?? 'apps/web/dist',
  // Its workers start warming up now; /healthz answers 503 until they have.
  pool: new WorkerPool({ onCrash: reportMessage }),
  onError: reportError,
  log: logToConsole,
  onBusy: reportMessage,
});
const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () => {
  console.log(`screen-compiler ${current.version} (${current.sha}) listening on :${port}`);
});

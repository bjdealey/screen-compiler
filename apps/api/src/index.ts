import { serve } from '@hono/node-server';
import { release } from '../../../scripts/release.ts';
import { createApp } from './app.ts';
import { WorkerPool } from './jobs/pool.ts';
import { logToConsole } from './requestLog.ts';
import { initSentry, reportError, reportMessage } from './sentry.ts';

// Railway starts this from the repo root: node apps/api/src/index.ts (Node strips the types).
const current = release();
initSentry(current);
const app = createApp({
  release: current,
  webDist: process.env.WEB_DIST ?? 'apps/web/dist',
  // Its workers start warming up now; /healthz answers 503 until they have.
  pool: new WorkerPool(),
  onError: reportError,
  log: logToConsole,
  onBusy: reportMessage,
});
const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () => {
  console.log(`screen-compiler ${current.version} (${current.sha}) listening on :${port}`);
});

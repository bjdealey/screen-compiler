import { workerData } from 'node:worker_threads';
import { LIMITS, type AnalyzeRequest } from '@screen-compiler/shared';
import { createAnalysisProgram } from '../analyze/host.ts';
import { analyze, WARM_UP_REQUEST } from '../analyze/index.ts';
import { exportJob, warmUpExport } from '../export/index.ts';
import { serializeWithin } from './result.ts';
import type { JobHandlers, WorkerData } from './run.ts';

// A worker says it is ready only once this module has loaded, and each worker runs one job, so a
// job that follows straight on another waits here for the replacement of the worker that did it.
// A new pool's workers run a whole analysis and a format: a worker that can't analyze never
// becomes ready, and the server's first requests are quick. A replacement only parses
// TypeScript's libs and React's types, which are kept for its job. Checking and formatting a
// warm-up file only makes the job's own check and format quicker, and a waiting job would sit
// through both (#145).
if ((workerData as WorkerData | null)?.replacement) {
  createAnalysisProgram(WARM_UP_REQUEST);
} else {
  analyze(WARM_UP_REQUEST);
  await warmUpExport();
}

/** The job kinds the API runs. */
export const handlers: JobHandlers = {
  // The route has checked the payload against AnalyzeRequest's schema. The answer leaves the
  // worker as JSON, already held to its size limit.
  analyze: (payload) =>
    serializeWithin(analyze(payload as AnalyzeRequest), LIMITS.maxResponseBytes),
  // Checked in the worker, not by the route: see exportJob.
  export: exportJob,
};

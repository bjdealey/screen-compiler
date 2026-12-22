import { LIMITS, type AnalyzeRequest } from '@screen-compiler/shared';
import { analyze, WARM_UP_REQUEST } from '../analyze/index.ts';
import { exportJob, warmUpExport } from '../export/index.ts';
import { serializeWithin } from './result.ts';
import type { JobHandlers } from './run.ts';

// A worker says it is ready only once this module has loaded, and each worker runs one job. So
// the warm-up makes the worker pay for loading TypeScript's libs, React's types and Prettier,
// not the request, and a worker that can't analyze never becomes ready.
analyze(WARM_UP_REQUEST);
await warmUpExport();

/** The job kinds the API runs. */
export const handlers: JobHandlers = {
  // The route has checked the payload against AnalyzeRequest's schema. The answer leaves the
  // worker as JSON, already held to its size limit.
  analyze: (payload) =>
    serializeWithin(analyze(payload as AnalyzeRequest), LIMITS.maxResponseBytes),
  // Checked in the worker, not by the route: see exportJob.
  export: exportJob,
};

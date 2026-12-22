import type { Context } from 'hono';
import type { AnalysisPool, ApiEnv } from '../app.ts';
import { ApiFailure } from '../errors.ts';
import type { ExportOutcome } from '../export/index.ts';
import { checkExportSize } from '../limits.ts';

/**
 * POST /api/export: the 'export' job in a pool worker, which checks the body against
 * ExportRequest, analyzes the files again and writes the screen's file. The pool's own refusals
 * (429, 503) reach the app's error handler as they are; the job's own come back as data, and
 * are thrown here. Only types are imported from the job, so TypeScript and Prettier stay in the
 * workers.
 */
export function exportRoute(pool: AnalysisPool) {
  return async (c: Context<ApiEnv>) => {
    const body = c.get('body');
    checkExportSize(body);
    const outcome = await pool.run<ExportOutcome>(c.get('clientKey'), 'export', body);
    if ('refused' in outcome) {
      const { code, message, details } = outcome.refused;
      throw new ApiFailure(code, message, details);
    }
    return c.body(outcome.json, 200, { 'Content-Type': 'application/json' });
  };
}

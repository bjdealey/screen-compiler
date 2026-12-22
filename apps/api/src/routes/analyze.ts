import { analyzeRequestSchema, type AnalyzeRequest } from '@screen-compiler/shared';
import type { Context } from 'hono';
import { requestBody, type AnalysisPool, type ApiEnv } from '../app.ts';

/**
 * POST /api/analyze: the body checked against AnalyzeRequest, analyzed by the 'analyze' job in
 * a pool worker. The pool's own refusals (429, 503) reach the app's error handler as they are.
 * The worker answers with the AnalyzeResponse already written as JSON, so it isn't copied into
 * objects and written again here.
 */
export function analyzeRoute(pool: AnalysisPool) {
  return async (c: Context<ApiEnv>) => {
    const request: AnalyzeRequest = requestBody(c, analyzeRequestSchema);
    const json = await pool.run<string>(c.get('clientKey'), 'analyze', request);
    return c.body(json, 200, { 'Content-Type': 'application/json' });
  };
}

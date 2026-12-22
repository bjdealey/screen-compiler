import {
  analyzeRequestSchema,
  type AnalyzeRequest,
  type AnalyzeResponse,
} from '@screen-compiler/shared';
import type { Context } from 'hono';
import { requestBody, type AnalysisPool, type ApiEnv } from '../app.ts';

/**
 * POST /api/analyze: the body checked against AnalyzeRequest, analyzed by the 'analyze' job in
 * a pool worker. The pool's own refusals (429, 503) reach the app's error handler as they are.
 */
export function analyzeRoute(pool: AnalysisPool) {
  return async (c: Context<ApiEnv>) => {
    const request: AnalyzeRequest = requestBody(c, analyzeRequestSchema);
    return c.json(await pool.run<AnalyzeResponse>(c.get('clientKey'), 'analyze', request));
  };
}

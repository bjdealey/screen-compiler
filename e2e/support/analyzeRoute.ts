import type { Page } from '@playwright/test';
import { analyzeRequestSchema, type AnalyzeResponse } from '../../packages/shared/src/index.ts';
import { findComponents } from '../../apps/api/src/analyze/components.ts';
import { compileModules } from '../../apps/api/src/analyze/modules.ts';
import { analyzeStyles } from '../../apps/api/src/analyze/styles.ts';

/**
 * What POST /api/analyze answers: the analyzer run over the request, in this process. The
 * endpoint (#16) doesn't have to be up for the editor to show a project's components.
 */
export function analyze(body: unknown): AnalyzeResponse {
  const request = analyzeRequestSchema.parse(body);
  const modules = compileModules(request);
  const { components, diagnostics } = findComponents(request, undefined, modules);
  const styles = analyzeStyles(request.files, request.assetPaths, request.aliases);
  return {
    components,
    modules,
    styles: styles.styles,
    diagnostics: [...diagnostics, ...styles.diagnostics],
  };
}

/** Answers the editor's /api/analyze requests from the page with `analyze`. */
export async function answerAnalysis(page: Page): Promise<void> {
  await page.route('**/api/analyze', async (route) => {
    await route.fulfill({ json: analyze(route.request().postDataJSON()) });
  });
}

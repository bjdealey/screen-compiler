import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  analyzeResponseSchema,
  apiErrorSchema,
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  defaultSettings,
  exportResponseSchema,
  screenComponentName,
  type ExportRequest,
} from '../packages/shared/src/index.ts';
import {
  analyzeRequest,
  COMPONENTS_DIR,
  fixtureScreens,
  LARGE_DIR,
  largestScreen,
  readFixtureFiles,
} from './support/fixtures.ts';

// The API's time budgets (CONSTRAINTS.md): Verify runs these against staging.

const ANALYZE_BUDGET_MS = 3000;
const EXPORT_BUDGET_MS = 1500;
/** Refusals made before the job starts, because of what else the API is doing. */
const BUSY = new Set(['CLIENT_BUSY', 'SERVER_BUSY', 'RATE_LIMITED']);

/**
 * Posts `data` and times the answer. A request the API turns away because it is busy is sent
 * again after Retry-After: the budget is for a request it takes on.
 */
async function timedPost(request: APIRequestContext, url: string, data: object) {
  for (let attempt = 1; ; attempt += 1) {
    const started = performance.now();
    const response = await request.post(url, {
      headers: { [CONTRACT_HEADER]: String(CONTRACT_VERSION) },
      data,
    });
    const body: unknown = await response.json();
    const elapsedMs = performance.now() - started;
    const refusal = apiErrorSchema.safeParse(body);
    if (attempt < 5 && refusal.success && BUSY.has(refusal.data.error.code)) {
      const seconds = Number(response.headers()['retry-after']) || 2;
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      continue;
    }
    return { status: response.status(), body, elapsedMs };
  }
}

test('POST /api/analyze answers for the 50-file fixture within 3 s @verify', async ({
  request,
}) => {
  // Room to wait out a rate limit's window; the budget itself is checked below.
  test.setTimeout(120_000);
  const data = analyzeRequest(readFixtureFiles(LARGE_DIR));
  expect(data.files).toHaveLength(50);

  const { status, body, elapsedMs } = await timedPost(request, '/api/analyze', data);
  test.info().annotations.push({ type: 'analyze-ms', description: elapsedMs.toFixed(0) });

  expect(status).toBe(200);
  // A quick answer only counts if it did the work: every file compiled, with components found.
  const analysis = analyzeResponseSchema.parse(body);
  expect(analysis.diagnostics).toEqual([]);
  expect(analysis.modules).toHaveLength(data.files.filter((f) => f.kind === 'source').length);
  expect(analysis.components.length).toBeGreaterThanOrEqual(30);
  expect(elapsedMs, 'POST /api/analyze took too long').toBeLessThanOrEqual(ANALYZE_BUDGET_MS);
});

test('POST /api/export answers for the largest fixture screen within 1.5 s @verify', async ({
  request,
}) => {
  test.setTimeout(120_000);
  const screen = largestScreen(fixtureScreens().map((fixture) => fixture.screen));
  const { files, assetPaths } = analyzeRequest(readFixtureFiles(COMPONENTS_DIR));
  const data: ExportRequest = { files, assetPaths, settings: defaultSettings(), screen };

  const { status, body, elapsedMs } = await timedPost(request, '/api/export', data);
  test.info().annotations.push({ type: 'export-ms', description: elapsedMs.toFixed(0) });

  expect(status).toBe(200);
  const exported = exportResponseSchema.parse(body);
  expect(exported.componentName).toBe(screenComponentName(screen.name));
  expect(exported.code).toContain(exported.componentName);
  expect(exported.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(elapsedMs, 'POST /api/export took too long').toBeLessThanOrEqual(EXPORT_BUDGET_MS);
});

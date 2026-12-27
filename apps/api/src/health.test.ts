import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AnalyzeRequest } from '@screen-compiler/shared';
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest';
import { analyze, WARM_UP_REQUEST } from './analyze/index.ts';
import { createApp, type AnalysisPool } from './app.ts';
import { WorkerPool } from './jobs/pool.ts';

const release = { sha: 'abc123', version: '1.2.3', environment: 'test' };
const BROKEN_HANDLERS = new URL('./jobs/brokenJobs.ts', import.meta.url);

const directories: string[] = [];
function webBuild(...files: string[]): string {
  const directory = mkdtempSync(join(tmpdir(), 'web-dist-'));
  directories.push(directory);
  for (const file of files) writeFileSync(join(directory, file), '<!doctype html>');
  return directory;
}

const pools: WorkerPool[] = [];
// A pool is closed as soon as its test ends, so its workers stop taking CPU from other files.
afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});
afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

const stubPool = (warm: boolean): AnalysisPool & { warm: boolean } => ({ warm, run: vi.fn() });

async function health(app: ReturnType<typeof createApp>) {
  const res = await app.request('/healthz');
  expect(res.headers.get('cache-control')).toBe('no-store');
  return { status: res.status, body: (await res.json()) as unknown };
}

const starting = (webDist: boolean, workers: boolean) => ({
  status: 503,
  body: {
    status: 'starting',
    sha: 'abc123',
    version: '1.2.3',
    checks: { webDist, workers },
  },
});
const ok = {
  status: 200,
  body: { status: 'ok', sha: 'abc123', version: '1.2.3', checks: { webDist: true, workers: true } },
};

describe('/healthz', () => {
  test.each([
    ['nothing', []],
    ['only index.html', ['index.html']],
    ['only preview.html', ['preview.html']],
  ])('is starting while the editor build holds %s', async (_name, files) => {
    const app = createApp({ release, webDist: webBuild(...files), pool: stubPool(true) });
    expect(await health(app)).toEqual(starting(false, true));
  });

  test('is starting until the workers are warm, then ok', async () => {
    const pool = stubPool(false);
    const app = createApp({ release, webDist: webBuild('index.html', 'preview.html'), pool });
    expect(await health(app)).toEqual(starting(true, false));

    pool.warm = true;

    expect(await health(app)).toEqual(ok);
  });

  test('stays ok while a used worker is being replaced', async () => {
    const pool = stubPool(true);
    const app = createApp({ release, webDist: webBuild('index.html', 'preview.html'), pool });
    expect(await health(app)).toEqual(ok);

    pool.warm = false;

    expect(await health(app)).toEqual(ok);
  });

  test('turns ok as soon as the editor build appears', async () => {
    const webDist = webBuild('index.html');
    const app = createApp({ release, webDist, pool: stubPool(true) });
    expect(await health(app)).toEqual(starting(false, true));

    writeFileSync(join(webDist, 'preview.html'), '<!doctype html>');

    expect(await health(app)).toEqual(ok);
  });

  test('is never ok without an editor build folder or a pool', async () => {
    expect(await health(createApp({ release }))).toEqual(starting(false, false));
  });

  test('answers 503 within 100 ms while a real pool starts, then 200', async () => {
    const pool = new WorkerPool();
    pools.push(pool);
    const app = createApp({ release, webDist: webBuild('index.html', 'preview.html'), pool });

    const started = performance.now();
    const first = await health(app);
    const elapsed = performance.now() - started;

    expect(first).toEqual(starting(true, false));
    expect(elapsed).toBeLessThan(100);
    await vi.waitFor(async () => expect(await health(app)).toEqual(ok), {
      timeout: 15_000,
      interval: 50,
    });
  }, 20_000);

  test('stays starting when the workers cannot start', async () => {
    const pool = new WorkerPool({ handlers: BROKEN_HANDLERS, startupBackoffMs: 60_000 });
    pools.push(pool);
    const app = createApp({ release, webDist: webBuild('index.html', 'preview.html'), pool });
    await vi.waitFor(() => expect(pool.workers).toBe(0), { timeout: 15_000 });

    expect(await health(app)).toEqual(starting(true, false));
  }, 20_000);
});

describe('the warm-up analysis', () => {
  afterEach(() => {
    vi.doUnmock('./analyze/index.ts');
    vi.resetModules();
  });

  test('is a one-file project that analyzes cleanly', () => {
    expect(WARM_UP_REQUEST.files).toHaveLength(1);

    const result = analyze(WARM_UP_REQUEST);

    expect(result.diagnostics).toEqual([]);
    expect(result.components).toMatchObject([
      { name: 'WarmUp', problems: [], children: 'optional' },
    ]);
  }, 20_000);

  test('runs when a worker loads the handlers, before it can say it is ready', async () => {
    const analyzed = vi.fn<(request: AnalyzeRequest) => void>();
    vi.resetModules();
    // The rest of the module stays real: the warm-up export that follows reads components with it.
    vi.doMock('./analyze/index.ts', async (importOriginal) => ({
      ...(await importOriginal<typeof import('./analyze/index.ts')>()),
      analyze: analyzed,
    }));

    await import('./jobs/handlers.ts');

    expect(analyzed).toHaveBeenCalledExactlyOnceWith(WARM_UP_REQUEST);
    // Loading the handlers runs a whole warm-up export, cold (#157): it passed 5 s in CI.
  }, 20_000);
});

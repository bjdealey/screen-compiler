import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';

const root = fileURLToPath(new URL('../../../..', import.meta.url));

// A worker says it is ready once its handlers module has loaded, and an export that follows
// straight on another waits for that (#145).
describe('loading the handlers', () => {
  const mocked = [
    'node:worker_threads',
    '../analyze/index.ts',
    '../analyze/host.ts',
    '../export/index.ts',
  ];
  afterEach(() => {
    for (const module of mocked) vi.doUnmock(module);
    vi.resetModules();
  });

  async function load(replacement: boolean) {
    const request = {};
    const steps: string[] = [];
    async function* warmUpExport(): AsyncGenerator<void, void> {
      steps.push('analysis');
      yield;
      steps.push('format');
      yield;
      steps.push('check');
    }
    const spies = { analyze: vi.fn(), parse: vi.fn() };
    vi.resetModules();
    vi.doMock('node:worker_threads', () => ({ workerData: { replacement } }));
    vi.doMock('../analyze/index.ts', () => ({ analyze: spies.analyze, WARM_UP_REQUEST: request }));
    vi.doMock('../analyze/host.ts', () => ({ createAnalysisProgram: spies.parse }));
    vi.doMock('../export/index.ts', () => ({ exportJob: vi.fn(), warmUpExport }));
    const module = await import('./handlers.ts');
    return { request, steps, warmUpExport, warmUp: module.warmUp, ...spies };
  }

  test('in a pool’s first workers runs a whole analysis and a whole export', async () => {
    const { request, analyze, steps, warmUp } = await load(false);

    expect(analyze).toHaveBeenCalledExactlyOnceWith(request);
    expect(steps).toEqual(['analysis', 'format', 'check']);
    // There's nothing left to warm up once it is ready.
    expect(warmUp).toBeUndefined();
  });

  test('in a replacement only parses the types its job needs, without checking or formatting', async () => {
    const { request, analyze, steps, parse } = await load(true);

    expect(parse).toHaveBeenCalledExactlyOnceWith(request);
    expect(analyze).not.toHaveBeenCalled();
    expect(steps).toEqual([]);
  });

  test('in a replacement leaves the export warm-up for when it is ready and idle (#157)', async () => {
    const { warmUp, warmUpExport } = await load(true);

    expect(warmUp).toBe(warmUpExport);
  });

  // An `import` of TypeScript's CommonJS makes Node parse all of it to tell what kind of module
  // it is, then lex it again for its export names: in every new worker.
  test('loads TypeScript once, with require and not with import', () => {
    const hook = `
      import { registerHooks } from 'node:module';
      const loads = [];
      registerHooks({
        load(url, context, nextLoad) {
          if (url.endsWith('/typescript/lib/typescript.js')) {
            loads.push(context.conditions.includes('import') ? 'import' : 'require');
          }
          return nextLoad(url, context);
        },
      });
      process.on('exit', () => process.stdout.write(JSON.stringify(loads)));
    `;
    const loads = execFileSync(
      process.execPath,
      [
        '--import',
        `data:text/javascript,${encodeURIComponent(hook)}`,
        '--input-type=module',
        '--eval',
        "await import('./apps/api/src/jobs/handlers.ts')",
      ],
      { cwd: root, encoding: 'utf8', timeout: 60_000 },
    );

    expect(JSON.parse(loads)).toEqual(['require']);
  }, 60_000);
});

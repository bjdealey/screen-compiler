import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  LIMITS,
  defaultSettings,
  exportResponseSchema,
  screenSchema,
  type ApiError,
  type ExportRequest,
  type ExportResponse,
  type GroupNode,
  type InstanceNode,
  type LayoutNode,
  type Screen,
  type TextFile,
} from '@screen-compiler/shared';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fixtureRequest } from '../analyze/fixtureFiles.ts';
import { createApp, type AnalysisPool } from '../app.ts';
import { WorkerPool, type PoolOptions } from '../jobs/pool.ts';
import { runJob } from '../jobs/run.ts';
import { spyOnWrites } from './writeSpies.ts';

const release = { sha: 'x', version: '0.0.0', environment: 'test' };

const SCREENS_DIR = fileURLToPath(new URL('../../../../fixtures/screens/', import.meta.url));
const screens: { file: string; screen: Screen }[] = fs
  .readdirSync(SCREENS_DIR)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((file) => ({
    file,
    screen: screenSchema.parse(JSON.parse(fs.readFileSync(join(SCREENS_DIR, file), 'utf8'))),
  }));

const { files, assetPaths } = fixtureRequest();

const group = (children: LayoutNode[]): GroupNode => ({
  type: 'group',
  id: 'root',
  direction: 'column',
  gap: 8,
  padding: 16,
  align: 'stretch',
  justify: 'start',
  wrap: false,
  grow: false,
  children,
});

const instance = (
  id: string,
  file: string,
  exportName: string,
  rest: Partial<Pick<InstanceNode, 'props' | 'children'>> = {},
): InstanceNode => ({
  type: 'instance',
  id,
  component: { file, exportName },
  props: {},
  children: null,
  grow: false,
  ...rest,
});

const screenOf = (children: LayoutNode[]): Screen => ({
  id: 's1',
  name: 'sign in',
  frame: { width: 390, height: 844 },
  root: group(children),
});

const requestFor = (screen: Screen, extra: TextFile[] = []): ExportRequest => ({
  files: [...files, ...extra],
  assetPaths,
  settings: defaultSettings(),
  screen,
});

const button = (id: string, props: InstanceNode['props']): InstanceNode =>
  instance(id, 'src/components/Button.tsx', 'Button', { props });

const label = { kind: 'string', value: 'Go' } as const;

function send(app: ReturnType<typeof createApp>, body: string, client = '203.0.113.1') {
  return app.request('/api/export', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [CONTRACT_HEADER]: String(CONTRACT_VERSION),
      'X-Forwarded-For': client,
    },
    body,
  });
}

const post = (app: ReturnType<typeof createApp>, body: unknown, client?: string) =>
  send(app, JSON.stringify(body), client);

async function errorOf(res: Response) {
  return ((await res.json()) as ApiError).error;
}

async function exported(res: Response): Promise<ExportResponse> {
  expect(res.status).toBe(200);
  return exportResponseSchema.parse(await res.json());
}

const pools: WorkerPool[] = [];
function makePool(options: PoolOptions = {}): WorkerPool {
  const pool = new WorkerPool({ size: 1, ...options });
  pools.push(pool);
  return pool;
}
afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});

/** The route with its job run on this thread, the way a worker runs it. */
async function appInThread() {
  const { handlers } = await import('../jobs/handlers.ts');
  const pool: AnalysisPool = {
    warm: true,
    run: async <T>(_clientKey: string, kind: string, payload: unknown) => {
      const message = await runJob(handlers, { id: 1, kind, payload });
      if (!message.ok) throw new Error(message.message);
      return message.result as T;
    },
  };
  return createApp({ release, pool });
}

describe('POST /api/export', () => {
  test.each(screens)(
    'exports the fixture screen $file with no diagnostics, in a worker',
    async ({ screen }) => {
      const res = await post(createApp({ release, pool: makePool() }), requestFor(screen));

      expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = await exported(res);
      expect(body.componentName).toMatch(/Screen$/);
      expect(body.path).toBe(`src/screens/${body.componentName}.tsx`);
      expect(body.code).toContain(`export function ${body.componentName}()`);
      expect(body.diagnostics).toEqual([]);
    },
    20_000,
  );

  test('answers 422 UNKNOWN_COMPONENT naming every instance whose component is missing', async () => {
    const screen = screenOf([
      instance('missing-file', 'src/components/Nope.tsx', 'Nope'),
      instance('stack', 'src/components/Slots.tsx', 'Stack', {
        children: [instance('missing-name', 'src/components/Button.tsx', 'Nope')],
      }),
      button('fine', { label }),
    ]);

    const res = await post(await appInThread(), requestFor(screen));

    expect(res.status).toBe(422);
    const error = await errorOf(res);
    expect(error.code).toBe('UNKNOWN_COMPONENT');
    expect(error.details).toEqual({ nodeIds: ['missing-file', 'missing-name'] });
  }, 20_000);

  test('leaves out props the component doesn’t have or of the wrong kind, with warnings', async () => {
    const screen = screenOf([
      button('b', {
        label,
        nonsense: { kind: 'string', value: 'SHOULD-NOT-APPEAR' },
        disabled: { kind: 'string', value: 'ALSO-NOT' },
        badgeCount: { kind: 'number', value: 3 },
      }),
    ]);

    const body = await exported(await post(await appInThread(), requestFor(screen)));

    expect(body.code).toContain('badgeCount={3}');
    expect(body.code).not.toMatch(/nonsense|disabled|NOT/);
    expect(body.diagnostics).toEqual(
      ['nonsense', 'disabled'].map((prop) => ({
        path: 'src/screens/SignInScreen.tsx',
        line: 1,
        column: 1,
        severity: 'warning',
        message: expect.stringContaining(`"${prop}"`),
      })),
    );
  }, 20_000);

  test('leaves out children given to a component that takes none, and what they import', async () => {
    const screen = screenOf([
      instance('b', 'src/components/Button.tsx', 'Button', {
        props: { label },
        children: [instance('s', 'src/components/Slots.tsx', 'Stack')],
      }),
    ]);

    const body = await exported(await post(await appInThread(), requestFor(screen)));

    expect(body.code).not.toContain('Stack');
    expect(body.diagnostics).toEqual([expect.objectContaining({ line: 1, severity: 'warning' })]);
  }, 20_000);

  test('cuts short a very long prop name in its warning', async () => {
    const screen = screenOf([button('b', { label, ['x'.repeat(100_000)]: label })]);

    const body = await exported(await post(await appInThread(), requestFor(screen)));

    expect(body.diagnostics).toHaveLength(1);
    expect(body.diagnostics[0]?.message.length).toBeLessThan(400);
  }, 20_000);

  test('returns the file’s type errors with 200', async () => {
    const res = await post(await appInThread(), requestFor(screenOf([button('b', {})])));

    const body = await exported(res);
    expect(body.diagnostics).toEqual([
      expect.objectContaining({
        path: 'src/screens/SignInScreen.tsx',
        severity: 'error',
        message: expect.stringContaining('label'),
      }),
    ]);
  }, 20_000);

  test('runs the export job in the pool, for the client that asked', async () => {
    const run = vi.fn().mockResolvedValue({ json: '{}' });
    const request = requestFor(screenOf([]));

    await post(createApp({ release, pool: { warm: true, run } }), request, '198.51.100.7');

    expect(run).toHaveBeenCalledWith('198.51.100.7', 'export', request);
  });

  test('an export that passes the time limit gets 503 WORK_LIMIT_EXCEEDED', async () => {
    const app = createApp({ release, pool: makePool({ timeoutMs: 1 }) });

    const res = await post(app, requestFor(screenOf([button('b', { label })])));

    expect(res.status).toBe(503);
    const error = await errorOf(res);
    expect(error.code).toBe('WORK_LIMIT_EXCEEDED');
    expect(error.details).toEqual({ reason: 'time' });
  }, 20_000);

  test('there is no export route without a pool', async () => {
    const res = await post(createApp({ release }), requestFor(screenOf([])));
    expect(res.status).toBe(404);
  });
});

describe('POST /api/export refuses a bad request', () => {
  const valid = requestFor(screenOf([]));
  const tooMany = Array.from({ length: LIMITS.maxNodes }, (_, i) => button(`b${i}`, {}));

  test.each([
    ['is not an object', []],
    ['is missing the screen', { ...valid, screen: undefined }],
    [
      'has a settings path that climbs out',
      {
        ...valid,
        settings: { ...valid.settings, screensDir: '../out' },
      },
    ],
    ['has a screen over the node limit', requestFor(screenOf(tooMany))],
  ])(
    'with 422 VALIDATION_ERROR when the body %s',
    async (_name, body) => {
      const res = await post(await appInThread(), body);

      expect(res.status).toBe(422);
      const error = await errorOf(res);
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.details?.['issues']).toEqual(expect.any(Array));
    },
    20_000,
  );

  test('with 422 before it reaches a worker when the body nests absurdly deeply', async () => {
    const run = vi.fn();
    const deep = `${'['.repeat(100_000)}${']'.repeat(100_000)}`;
    const body = JSON.stringify(requestFor(screenOf([button('b', { label })]))).replace(
      '"value":"Go"',
      `"value":${deep}`,
    );

    const res = await send(createApp({ release, pool: { warm: true, run } }), body);

    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
    expect(run).not.toHaveBeenCalled();
  });

  test.each([
    ['aliases', LIMITS.maxAliases],
    ['globalStyles', LIMITS.maxTextFiles],
  ])('with 413 when the settings’ %s list is too long', async (list, limit) => {
    const run = vi.fn();
    const entries = Array.from({ length: limit + 1 }, () => 0);

    const res = await post(createApp({ release, pool: { warm: true, run } }), {
      ...valid,
      settings: { ...valid.settings, [list]: entries },
    });

    expect(res.status).toBe(413);
    expect((await errorOf(res)).details).toEqual({ limit });
    expect(run).not.toHaveBeenCalled();
  });

  // Zod overflows the stack collecting this many issues of a record, which mustn't become a 500.
  test('with 422 when a screen has a great many invalid props', async () => {
    const props = Object.fromEntries(Array.from({ length: 150_000 }, (_, i) => [`p${i}`, {}]));
    const body = requestFor(screenOf([button('b', props as InstanceNode['props'])]));

    const res = await post(await appInThread(), body);

    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
  }, 20_000);

  test('with 422 before it reaches a worker when a 5 MB screen is millions of entries', async () => {
    const run = vi.fn();
    const body = JSON.stringify(valid).replace(
      '"children":[]',
      `"children":[${'0,'.repeat(2_000_000)}0]`,
    );

    const res = await send(createApp({ release, pool: { warm: true, run } }), body);

    expect(res.status).toBe(422);
    expect((await errorOf(res)).details).toEqual({
      issues: [{ path: '', message: 'holds too many values' }],
    });
    expect(run).not.toHaveBeenCalled();
  }, 20_000);

  // Under the count above, checking a list like this still takes more than a worker's heap.
  test('without falling over when checking the screen takes more memory than a worker has', async () => {
    const props = Object.fromEntries(Array.from({ length: 150_000 }, (_, i) => [`p${i}`, {}]));
    const app = createApp({ release, pool: makePool() });

    const res = await post(
      app,
      requestFor(screenOf([button('b', props as InstanceNode['props'])])),
    );

    expect([422, 503]).toContain(res.status);
    expect((await post(app, valid, '198.51.100.9')).status).toBe(200);
  }, 40_000);
});

describe('POST /api/export writes nothing', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    syncBuiltinESMExports();
  });

  test('no node:fs write function is called while a screen is exported', async () => {
    const { called } = spyOnWrites();

    // Spies can't reach into a worker thread, so the job runs on this one. The handlers are
    // loaded afresh, so that the warm-up is watched too.
    vi.resetModules();
    const app = await appInThread();

    for (const { screen } of screens) {
      expect((await post(app, requestFor(screen))).status).toBe(200);
    }
    expect(called()).toEqual([]);

    // The control: the spies do see a write.
    const { mkdtempSync } = await import('node:fs');
    mkdtempSync(join(tmpdir(), 'export-control-'));
    expect(called()).toEqual(['mkdtempSync']);
  }, 20_000);
});

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  LIMITS,
  analyzeResponseSchema,
  type AnalyzeRequest,
  type AnalyzeResponse,
  type ApiError,
} from '@screen-compiler/shared';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fixtureRequest } from '../analyze/fixtureFiles.ts';
import { createApp, type AnalysisPool } from '../app.ts';
import { WorkerPool, type PoolOptions } from '../jobs/pool.ts';
import { runJob } from '../jobs/run.ts';

const release = { sha: 'x', version: '0.0.0', environment: 'test' };
const TEST_HANDLERS = new URL('../jobs/testJobs.ts', import.meta.url);
const empty: AnalyzeRequest = { files: [], assetPaths: [], aliases: [] };

function post(app: ReturnType<typeof createApp>, body: unknown, client = '203.0.113.1') {
  return app.request('/api/analyze', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [CONTRACT_HEADER]: String(CONTRACT_VERSION),
      'X-Forwarded-For': client,
    },
    body: JSON.stringify(body),
  });
}

async function errorOf(res: Response) {
  return ((await res.json()) as ApiError).error;
}

const source = (path: string, content: string) => ({ kind: 'source' as const, path, content });

// Closed after each test: a pool replaces every worker it uses, and each replacement warms up,
// which would slow the test files running beside this one.
const pools: WorkerPool[] = [];
function makePool(options: PoolOptions = {}): WorkerPool {
  const pool = new WorkerPool(options);
  pools.push(pool);
  return pool;
}
afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});

/**
 * The route with its job run on this thread, the way a worker runs it: the real handlers, loaded
 * (warm-up included) and called through runJob. For what doesn't depend on there being a worker.
 */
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

/** The route on the real pool, running one of the pool's test kinds in place of analysis. */
function appRunning(pool: WorkerPool, kind: string, payload: unknown = null) {
  const standIn: AnalysisPool = {
    get warm() {
      return pool.warm;
    },
    run: <T>(clientKey: string) => pool.run<T>(clientKey, kind, payload),
  };
  return createApp({ release, pool: standIn });
}

describe('POST /api/analyze', () => {
  test('analyzes the fixture components in a worker', async () => {
    const request = fixtureRequest();
    request.files.push(source('src/types/global.d.ts', 'declare const BUILD: string;\n'));

    const res = await post(createApp({ release, pool: makePool({ size: 1 }) }), request);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body: AnalyzeResponse = analyzeResponseSchema.parse(await res.json());

    expect(body.components.length).toBeGreaterThan(1);
    const sorted = [...body.components].sort((a, b) =>
      a.name === b.name ? (a.ref.file < b.ref.file ? -1 : 1) : a.name < b.name ? -1 : 1,
    );
    expect(body.components).toEqual(sorted);

    const sources = request.files
      .filter((file) => file.kind === 'source' && !file.path.endsWith('.d.ts'))
      .map((file) => file.path);
    expect(body.modules.map((module) => module.path).sort()).toEqual([...sources].sort());

    const css = request.files.filter((file) => file.kind === 'css').map((file) => file.path);
    expect(css.length).toBeGreaterThan(0);
    expect(body.styles.map((style) => style.path).sort()).toEqual([...css].sort());
  }, 20_000);

  test('sorts components of the same name by file', async () => {
    const card = 'export function Card() {\n  return <div />;\n}\n';
    const badge = 'export function Badge() {\n  return <span />;\n}\n';
    const res = await post(await appInThread(), {
      ...empty,
      files: [source('src/b/Card.tsx', card), source('src/a/Card.tsx', card + badge)],
    });

    const body = (await res.json()) as AnalyzeResponse;
    expect(body.components.map((c) => [c.name, c.ref.file])).toEqual([
      ['Badge', 'src/a/Card.tsx'],
      ['Card', 'src/a/Card.tsx'],
      ['Card', 'src/b/Card.tsx'],
    ]);
  }, 20_000);

  test.each([
    ['an unclosed tag', 'export function Broken() {\n  return <div>;\n}\n'],
    ['a half-written function', 'export function Broken( {\n'],
    ['stray punctuation', '}}}{{{<<<>>>)))(((\n'],
    ['an unterminated string and comment', 'export const Broken = () => "abc\n/* never closed'],
  ])(
    'answers 200 with diagnostics for %s',
    async (_name, content) => {
      const res = await post(await appInThread(), {
        ...empty,
        files: [source('src/Broken.tsx', content)],
      });

      expect(res.status).toBe(200);
      const body = analyzeResponseSchema.parse(await res.json());
      expect(body.diagnostics[0]).toMatchObject({ path: 'src/Broken.tsx', severity: 'error' });
      expect(body.modules.map((module) => module.path)).toEqual(['src/Broken.tsx']);
    },
    20_000,
  );

  // Code the compiler or the CSS parser can't get through: none of it may become an error status,
  // and the files beside it are still analyzed.
  const chain = Array.from({ length: 6_000 }, (_, i) => `const a${i + 1} = a${i};`).join('\n');
  test.each([
    ['unbalanced braces', 'src/Bad.tsx', '{'.repeat(1_000)],
    ['unclosed JSX', 'src/Bad.tsx', `export const Bad = () => ${'<a>'.repeat(3_000)}`],
    ['very deep brackets', 'src/Bad.tsx', `export const Bad = ${'('.repeat(20_000)}`],
    ['a very deep declaration file', 'src/bad.d.ts', `declare const x: ${'['.repeat(20_000)}`],
    [
      'a chain too long to type-check',
      'src/Bad.tsx',
      `const a0 = 1;\n${chain}\nexport function Bad(p: { v: typeof a6000 }) { return <div />; }`,
    ],
    [
      'a file that re-exports itself',
      'src/a.tsx',
      "export * from './a'; export { x as default } from './a';",
    ],
    ['a source file that isn’t TypeScript', 'src/bad.json', '{'],
  ])(
    'answers 200 with a diagnostic for %s, and analyzes the other files',
    async (_name, path, content) => {
      const good = source('src/Good.tsx', 'export function Good() {\n  return <div />;\n}\n');

      const res = await post(await appInThread(), {
        ...empty,
        files: [source(path, content), good],
      });

      expect(res.status).toBe(200);
      const body = analyzeResponseSchema.parse(await res.json());
      expect(body.diagnostics.map((diagnostic) => diagnostic.path)).toContain(path);
      expect(body.components.map((component) => component.name)).toContain('Good');
      expect(body.modules.map((module) => module.path)).toEqual(
        [path, 'src/Good.tsx'].filter((file) => !file.endsWith('.d.ts')),
      );
    },
    20_000,
  );

  test('answers 200 with a diagnostic for CSS nested too deeply to parse safely', async () => {
    const res = await post(await appInThread(), {
      ...empty,
      files: [{ kind: 'css', path: 'src/deep.css', content: '.a{'.repeat(20_000) }],
    });

    expect(res.status).toBe(200);
    const body = analyzeResponseSchema.parse(await res.json());
    expect(body.diagnostics.map((diagnostic) => diagnostic.path)).toEqual(['src/deep.css']);
  }, 20_000);

  test('answers 200 with a diagnostic for CSS that does not parse', async () => {
    const res = await post(await appInThread(), {
      ...empty,
      files: [{ kind: 'css', path: 'src/broken.css', content: '.a { color: red; } }}} @@@ {' }],
    });

    expect(res.status).toBe(200);
    const body = analyzeResponseSchema.parse(await res.json());
    expect(body.diagnostics[0]).toMatchObject({ path: 'src/broken.css', severity: 'error' });
    expect(body.styles.map((style) => style.path)).toEqual(['src/broken.css']);
  }, 20_000);

  test.each([
    ['is not an object', []],
    ['is missing aliases', { files: [], assetPaths: [] }],
    ['has an extra key', { ...empty, extra: true }],
    ['has a path that climbs out', { ...empty, files: [source('../secret.tsx', '')] }],
    [
      'has an asset file',
      { ...empty, files: [{ kind: 'asset', path: 'a.png', dataUrl: 'data:,' }] },
    ],
  ])('answers 422 VALIDATION_ERROR when the body %s', async (_name, body) => {
    const pool = { warm: true, run: vi.fn() };

    const res = await post(createApp({ release, pool }), body);

    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
    expect(pool.run).not.toHaveBeenCalled();
  });

  test('there is no analyze route without a pool', async () => {
    const res = await post(createApp({ release }), empty);
    expect(res.status).toBe(404);
  });
});

describe('POST /api/analyze at the pool’s limits', () => {
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const open = () => {
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  };
  const shut = () => Atomics.store(flag, 0, 0);

  test('a client with a job already running gets 429 CLIENT_BUSY', async () => {
    shut();
    const pool = makePool({ handlers: TEST_HANDLERS, size: 1 });
    const app = appRunning(pool, 'gate', { gate: flag.buffer });
    const first = post(app, empty);
    await vi.waitFor(() => expect(pool.load.running).toBe(1));

    const second = await post(app, empty);

    expect(second.status).toBe(429);
    expect(second.headers.get('retry-after')).toBe('2');
    expect(second.headers.get('cache-control')).toBe('no-store');
    expect((await errorOf(second)).code).toBe('CLIENT_BUSY');
    open();
    expect((await first).status).toBe(200);
  }, 20_000);

  test('a full queue gets 503 SERVER_BUSY', async () => {
    shut();
    const pool = makePool({ handlers: TEST_HANDLERS, size: 1, maxQueued: 1 });
    const app = appRunning(pool, 'gate', { gate: flag.buffer });
    const running = post(app, empty, '198.51.100.1');
    await vi.waitFor(() => expect(pool.load.running).toBe(1));
    const queued = post(app, empty, '198.51.100.2');
    await vi.waitFor(() => expect(pool.load.queued).toBe(1));

    const res = await post(app, empty, '198.51.100.3');

    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    expect((await errorOf(res)).code).toBe('SERVER_BUSY');
    open();
    expect((await running).status).toBe(200);
    expect((await queued).status).toBe(200);
  }, 20_000);

  test.each([
    ['time', 'slow', { timeoutMs: 200 }],
    ['memory', 'memory', { heapMb: 32 }],
    ['crash', 'crash', {}],
    ['memory', 'tooLarge', {}],
  ])(
    'a job stopped for %s gets 503 WORK_LIMIT_EXCEEDED',
    async (reason, kind, options) => {
      const pool = makePool({ handlers: TEST_HANDLERS, size: 1, ...options });

      const res = await post(appRunning(pool, kind), empty);

      expect(res.status).toBe(503);
      const error = await errorOf(res);
      expect(error.code).toBe('WORK_LIMIT_EXCEEDED');
      expect(error.details).toEqual({ reason });
    },
    20_000,
  );

  test('an analysis that passes the time limit gets 503 WORK_LIMIT_EXCEEDED', async () => {
    const app = createApp({ release, pool: makePool({ size: 1, timeoutMs: 1 }) });

    const res = await post(app, fixtureRequest());

    expect(res.status).toBe(503);
    expect((await errorOf(res)).details).toEqual({ reason: 'time' });
  }, 20_000);
});

describe('POST /api/analyze on requests made to exhaust the server', () => {
  /** A body just under the size limit, with one list full of entries the schema refuses. */
  const flooded = (list: 'files' | 'assetPaths' | 'aliases', entry: string) => {
    const count = Math.floor((LIMITS.maxBodyBytes - 1_000) / (entry.length + 1));
    const lists = { files: '[]', assetPaths: '[]', aliases: '[]' };
    lists[list] = `[${`${entry},`.repeat(count - 1)}${entry}]`;
    return `{"files":${lists.files},"assetPaths":${lists.assetPaths},"aliases":${lists.aliases}}`;
  };

  test.each([
    ['files', '{}', LIMITS.maxTextFiles],
    ['assetPaths', '0', LIMITS.maxAssetPaths],
    ['aliases', '{}', LIMITS.maxAliases],
  ] as const)(
    'refuses a 5 MB list of invalid %s without validating its entries',
    async (list, entry, limit) => {
      const pool = { warm: true, run: vi.fn() };

      const res = await createApp({ release, pool }).request('/api/analyze', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [CONTRACT_HEADER]: String(CONTRACT_VERSION),
        },
        body: flooded(list, entry),
      });

      expect(res.status).toBe(413);
      expect((await errorOf(res)).details).toEqual({ limit });
      expect(pool.run).not.toHaveBeenCalled();
    },
  );

  /** One props type in its own file, used by 1,000 one-line components in another. */
  const sharedProps = (members: string): AnalyzeRequest => ({
    ...empty,
    files: [
      source('src/props.ts', `export interface Props {\n${members}\n}\n`),
      source(
        'src/Many.tsx',
        [
          "import type { Props } from './props';",
          ...Array.from(
            { length: 1_000 },
            (_, i) => `export function C${i}(props: Props) { return <div />; }`,
          ),
        ].join('\n'),
      ),
    ],
  });

  test('cuts short the long texts that every component would repeat', async () => {
    const long = 'x'.repeat(500_000);
    const app = createApp({ release, pool: makePool({ size: 1 }) });

    const res = await post(app, sharedProps(`/** ${long} */\nlabel?: string;`));

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(Buffer.byteLength(text)).toBeLessThan(4 * 1024 * 1024);
    const body = analyzeResponseSchema.parse(JSON.parse(text));
    expect(body.components).toHaveLength(1_000);
    expect(body.components[0]?.props[0]?.description).toBe(`${'x'.repeat(2_000)}…`);
  }, 20_000);

  // An enum's options are values, so they can't be cut short.
  test('answers 503 when the result would still be too large to send', async () => {
    const app = createApp({ release, pool: makePool({ size: 1 }) });

    const res = await post(app, sharedProps(`size?: '${'x'.repeat(100_000)}' | 'small';`));

    expect(res.status).toBe(503);
    const error = await errorOf(res);
    expect(error.code).toBe('WORK_LIMIT_EXCEEDED');
    expect(error.details).toEqual({ reason: 'memory' });
  }, 20_000);
});

describe('POST /api/analyze writes nothing', () => {
  const CALLBACK_AND_SYNC = [
    'appendFile',
    'appendFileSync',
    'chmod',
    'chmodSync',
    'copyFile',
    'copyFileSync',
    'cp',
    'cpSync',
    'createWriteStream',
    'ftruncate',
    'ftruncateSync',
    'link',
    'linkSync',
    'mkdir',
    'mkdirSync',
    'mkdtemp',
    'mkdtempSync',
    'open',
    'openSync',
    'rename',
    'renameSync',
    'rm',
    'rmSync',
    'rmdir',
    'rmdirSync',
    'symlink',
    'symlinkSync',
    'truncate',
    'truncateSync',
    'unlink',
    'unlinkSync',
    'utimes',
    'utimesSync',
    'write',
    'writeFile',
    'writeFileSync',
    'writeSync',
    'writev',
    'writevSync',
  ] as const;
  const PROMISES = [
    'appendFile',
    'chmod',
    'copyFile',
    'cp',
    'link',
    'mkdir',
    'mkdtemp',
    'open',
    'rename',
    'rm',
    'rmdir',
    'symlink',
    'truncate',
    'unlink',
    'utimes',
    'writeFile',
  ] as const;

  afterEach(() => {
    vi.restoreAllMocks();
    syncBuiltinESMExports();
  });

  test('no node:fs write function is called while a request is analyzed', async () => {
    // The names are plain strings here: the two modules' own types are too much to spy through.
    type Writers = Record<string, () => unknown>;
    const spies: [string, { mock: { calls: unknown[][] } }][] = [
      ...CALLBACK_AND_SYNC.map((name): [string, ReturnType<typeof vi.spyOn>] => [
        name,
        vi.spyOn(fs as unknown as Writers, name),
      ]),
      ...PROMISES.map((name): [string, ReturnType<typeof vi.spyOn>] => [
        `promises.${name}`,
        vi.spyOn(fs.promises as unknown as Writers, name),
      ]),
    ];
    // So that `import { writeFileSync } from 'node:fs'` reaches the spies too.
    syncBuiltinESMExports();
    const called = () =>
      spies
        .filter(([name, spy]) => {
          const { calls } = spy.mock;
          // Opening to read isn't a write (Node's module loader does it).
          return /^(promises\.)?open(Sync)?$/.test(name)
            ? calls.some(([, flags]) => flags !== undefined && flags !== 'r' && flags !== 0)
            : calls.length > 0;
        })
        .map(([name]) => name);

    // Spies can't reach into a worker thread, so the job runs on this one. The handlers are
    // loaded afresh, so that the warm-up is watched too.
    vi.resetModules();
    const app = await appInThread();

    const res = await post(app, fixtureRequest());

    expect(res.status).toBe(200);
    expect(((await res.json()) as AnalyzeResponse).components.length).toBeGreaterThan(0);
    expect(called()).toEqual([]);

    // The control: the spies do see a write.
    const { mkdtempSync } = await import('node:fs');
    mkdtempSync(join(tmpdir(), 'analyze-control-'));
    expect(called()).toEqual(['mkdtempSync']);
  }, 20_000);
});

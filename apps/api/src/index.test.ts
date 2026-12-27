import { setFlagsFromString } from 'node:v8';
import { serve } from '@hono/node-server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('@hono/node-server', () => ({ serve: vi.fn() }));
vi.mock('node:v8', () => ({ setFlagsFromString: vi.fn() }));
// No real workers: these tests are about listening.
vi.mock('./jobs/pool.ts', () => ({ WorkerPool: vi.fn() }));
vi.mock('./sentry.ts', () => ({
  initSentry: vi.fn(() => false),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.mocked(serve).mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('listens on PORT and logs the release once it is up', async () => {
  vi.stubEnv('PORT', '4321');
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.mocked(serve).mockImplementation(((options: unknown, onListen?: () => void) => {
    onListen?.();
    return options;
  }) as unknown as typeof serve);

  await import('./index.ts');

  expect(serve).toHaveBeenCalledWith(
    expect.objectContaining({ port: 4321, fetch: expect.any(Function) }),
    expect.any(Function),
  );
  expect(log).toHaveBeenCalledWith(expect.stringContaining(':4321'));
});

test('listens on 3000 when PORT is not set', async () => {
  vi.stubEnv('PORT', '');
  delete process.env.PORT;
  await import('./index.ts');
  expect(serve).toHaveBeenCalledWith(expect.objectContaining({ port: 3000 }), expect.any(Function));
});

// V8 reads the flag as a worker starts, so one set after the pool would miss its workers.
test('tells V8 to favour memory before the pool starts its workers', async () => {
  const { WorkerPool } = await import('./jobs/pool.ts');
  await import('./index.ts');

  expect(setFlagsFromString).toHaveBeenCalledExactlyOnceWith('--optimize-for-size');
  expect(vi.mocked(setFlagsFromString).mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(WorkerPool).mock.invocationCallOrder[0] ?? 0,
  );
});

test('reports a crashed job worker to Sentry as a message', async () => {
  const { WorkerPool } = await import('./jobs/pool.ts');
  const { reportMessage } = await import('./sentry.ts');
  await import('./index.ts');

  expect(vi.mocked(WorkerPool).mock.calls[0]?.[0]).toEqual({ onCrash: reportMessage });
});

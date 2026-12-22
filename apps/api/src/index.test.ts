import { serve } from '@hono/node-server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('@hono/node-server', () => ({ serve: vi.fn() }));
// No real workers: these tests are about listening.
vi.mock('./jobs/pool.ts', () => ({ WorkerPool: vi.fn() }));
vi.mock('./sentry.ts', () => ({
  initSentry: vi.fn(() => false),
  reportError: vi.fn(),
  reportMessage: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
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

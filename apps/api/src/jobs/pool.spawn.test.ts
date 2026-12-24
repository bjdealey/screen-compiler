import type { Worker, WorkerOptions } from 'node:worker_threads';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ApiFailure } from '../errors.ts';
import { WorkerPool, type PoolOptions } from './pool.ts';

// A thread the system cannot create makes `new Worker` itself throw, which no handlers module can
// bring about. So this file, apart from the other pool tests, stands in for the constructor.
const threads = vi.hoisted(() => ({ refuse: true, attempts: 0, live: 0, most: 0 }));

vi.mock('node:worker_threads', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:worker_threads')>();
  return {
    ...real,
    Worker: class extends real.Worker {
      constructor(file: string | URL, options?: WorkerOptions) {
        threads.attempts += 1;
        if (threads.refuse) throw new Error('no thread to be had');
        super(file, options);
        // Added before any of the pool's listeners, so the count drops before the pool hears of
        // the exit and starts another.
        threads.live += 1;
        threads.most = Math.max(threads.most, threads.live);
        this.once('exit', () => (threads.live -= 1));
      }
    } satisfies typeof Worker,
  };
});

const TEST_HANDLERS = new URL('./testJobs.ts', import.meta.url);

const pools: WorkerPool[] = [];
function makePool(options: PoolOptions = {}): WorkerPool {
  const pool = new WorkerPool({ handlers: TEST_HANDLERS, size: 1, ...options });
  pools.push(pool);
  return pool;
}

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
  threads.refuse = true;
  threads.attempts = 0;
  threads.most = 0;
});

describe('a thread that cannot be created', () => {
  test('fails the job with a plain error, and no thread is asked for during the backoff', async () => {
    const pool = makePool({ startupBackoffMs: 60_000 });
    for (const client of ['a', 'a']) {
      const error = await pool.run(client, 'echo', null).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(ApiFailure);
      expect((error as Error).message).toContain('failed to start');
    }
    expect(threads.attempts).toBe(1);
    expect(pool.spawned).toBe(0);
    expect(pool.workers).toBe(0);
    expect(pool.load).toEqual({ running: 0, queued: 0 });
  });

  test('is asked for again after the backoff, without a job, and the pool recovers', async () => {
    const pool = makePool({ startupBackoffMs: 100 });
    expect(pool.workers).toBe(0);
    threads.refuse = false;
    await expect.poll(() => pool.warm, { timeout: 10_000 }).toBe(true);
    expect(pool.spawned).toBe(1);
    await expect(pool.run('a', 'echo', 'up')).resolves.toBe('up');
  }, 20_000);
});

// A thread holds its heap until it has exited, which is some time after `terminate()`. A
// replacement started before then would put more than `size` compilers in memory at once.
describe('a worker that is done with', () => {
  test.each([
    ['after its job', 'echo', {}],
    ['stopped for its time', 'slow', { timeoutMs: 200 }],
    ['out of memory', 'memory', {}],
    ['that exited in its job', 'crash', {}],
  ])(
    'has exited before its replacement starts: %s',
    async (_name, kind, options) => {
      threads.refuse = false;
      const pool = makePool({ size: 2, ...options });
      await expect.poll(() => pool.warm, { timeout: 10_000 }).toBe(true);

      await Promise.allSettled(['a', 'b', 'c', 'd'].map((client) => pool.run(client, kind, null)));
      await expect.poll(() => pool.warm, { timeout: 10_000 }).toBe(true);

      expect(threads.most).toBe(2);
      expect(pool.spawned).toBe(6);
    },
    30_000,
  );

  test('still counts as a worker, and not a warm one, until it has exited', async () => {
    threads.refuse = false;
    const pool = makePool({ size: 2 });
    await expect.poll(() => pool.warm, { timeout: 10_000 }).toBe(true);

    await pool.run('a', 'echo', 1);

    // Its 'exit' can't have been handled yet: nothing has yielded to the event loop.
    expect(pool.workers).toBe(2);
    expect(pool.spawned).toBe(2);
    expect(pool.warm).toBe(false);
  }, 20_000);
});

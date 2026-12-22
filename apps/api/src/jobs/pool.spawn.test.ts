import type { Worker, WorkerOptions } from 'node:worker_threads';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ApiFailure } from '../errors.ts';
import { WorkerPool, type PoolOptions } from './pool.ts';

// A thread the system cannot create makes `new Worker` itself throw, which no handlers module can
// bring about. So this file, apart from the other pool tests, stands in for the constructor.
const threads = vi.hoisted(() => ({ refuse: true, attempts: 0 }));

vi.mock('node:worker_threads', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:worker_threads')>();
  return {
    ...real,
    Worker: class extends real.Worker {
      constructor(file: string | URL, options?: WorkerOptions) {
        threads.attempts += 1;
        if (threads.refuse) throw new Error('no thread to be had');
        super(file, options);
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

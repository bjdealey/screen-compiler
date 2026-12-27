import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ApiFailure } from '../errors.ts';
import { backoffMs, WORKER_CRASHED, WorkerPool, type PoolOptions } from './pool.ts';

const TEST_HANDLERS = new URL('./testJobs.ts', import.meta.url);
const BROKEN_HANDLERS = new URL('./brokenJobs.ts', import.meta.url);
const HANGING_HANDLERS = new URL('./hangingJobs.ts', import.meta.url);
const DYING_HANDLERS = new URL('./dyingJobs.ts', import.meta.url);
const SLOW_LOAD_HANDLERS = new URL('./slowLoadJobs.ts', import.meta.url);
const WARM_UP_HANDLERS = new URL('./warmUpJobs.ts', import.meta.url);
const FAILING_WARM_UP_HANDLERS = new URL('./failingWarmUpJobs.ts', import.meta.url);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const pools: WorkerPool[] = [];
function makePool(options: PoolOptions = {}): WorkerPool {
  const pool = new WorkerPool({ handlers: TEST_HANDLERS, ...options });
  pools.push(pool);
  return pool;
}
afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});

function gate() {
  const flag = new Int32Array(new SharedArrayBuffer(4));
  return {
    payload: { gate: flag.buffer },
    open: () => {
      Atomics.store(flag, 0, 1);
      Atomics.notify(flag, 0);
    },
  };
}

/** A counter a worker can bump from inside a job, and the test can read. */
function heartbeat() {
  const counter = new Int32Array(new SharedArrayBuffer(4));
  return {
    payload: { heartbeat: counter.buffer },
    read: () => Atomics.load(counter, 0),
  };
}

async function failure(promise: Promise<unknown>): Promise<ApiFailure> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiFailure);
  return error as ApiFailure;
}

describe('running jobs', () => {
  test('runs a job in a worker and returns its result', async () => {
    const pool = makePool({ size: 1 });
    await expect(pool.run('a', 'echo', { n: 1 })).resolves.toEqual({ n: 1 });
  });

  test('workers start with a 160 MB old-generation limit', async () => {
    const pool = makePool({ size: 1 });
    const info = await pool.run<{ maxOldGenerationSizeMb: number }>('a', 'info', null);
    expect(info.maxOldGenerationSizeMb).toBe(160);
  });

  // Node's own young generation default (96 MB here) is most of what a worker can grow by beyond
  // the old-generation cap.
  test('workers start with a bounded young generation and code range', async () => {
    const pool = makePool({ size: 1 });
    const info = await pool.run('a', 'info', null);
    expect(info).toMatchObject({ maxYoungGenerationSizeMb: 16, codeRangeSizeMb: 64 });
  });

  test('a job that throws rejects, and nothing it threw reaches the error', async () => {
    const pool = makePool({ size: 1 });
    const error = await pool.run('a', 'throwsInput', 'export const secret = 1').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ApiFailure);
    const { message, name, stack } = error as Error;
    expect(message).toBe('The job failed.');
    const everything = `${name}\n${stack ?? ''}`;
    expect(everything).not.toContain('secret');
    expect(everything).not.toContain('TypeError');
    await expect(pool.run('a', 'echo', 'again')).resolves.toBe('again');
  });

  test('a payload that cannot be sent fails that job alone and frees the worker and the client', async () => {
    const pool = makePool({ size: 1 });
    const error = await pool
      .run('a', 'echo', () => 'secret source')
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ApiFailure);
    expect((error as Error).message).not.toContain('secret');
    expect(pool.load).toEqual({ running: 0, queued: 0 });
    await expect(pool.run('a', 'echo', 'again')).resolves.toBe('again');
  });

  test('an unknown job kind is a plain error', async () => {
    const pool = makePool({ size: 1 });
    await expect(pool.run('a', 'nope', null)).rejects.toThrow('Unknown job kind.');
    await expect(pool.run('a', 'toString', null)).rejects.toThrow('Unknown job kind.');
  });

  test('a client can send another job once the first has finished', async () => {
    const pool = makePool({ size: 1 });
    await pool.run('a', 'echo', 1);
    await expect(pool.run('a', 'echo', 2)).resolves.toBe(2);
  });
});

describe('no state between jobs', () => {
  test('state a job leaves in a module or a global is gone for the next job, on a fresh worker', async () => {
    const pool = makePool({ size: 1 });
    type Seen = { module: unknown; global: unknown; threadId: number };
    const first = await pool.run<Seen>('a', 'leak', 'client a secret');
    const second = await pool.run<Seen>('b', 'leak', 'client b');
    expect(first.module).toBeUndefined();
    expect(second.module).toBeUndefined();
    expect(second.global).toBeUndefined();
    expect(second.threadId).not.toBe(first.threadId);
  });

  test('a failed job leaves nothing behind either', async () => {
    const pool = makePool({ size: 1 });
    await pool.run('a', 'leak', 'secret');
    await expect(pool.run('a', 'throws', null)).rejects.toThrow();
    const seen = await pool.run<{ module: unknown }>('b', 'leak', 'next');
    expect(seen.module).toBeUndefined();
  });
});

describe('the queue', () => {
  test('runs two at once and makes the rest wait', async () => {
    const pool = makePool();
    const gates = [gate(), gate(), gate(), gate()];
    const jobs = gates.map((g, i) => pool.run(`c${i}`, 'gate', g.payload));
    await expect.poll(() => pool.load).toEqual({ running: 2, queued: 2 });
    gates.forEach((g) => g.open());
    await expect(Promise.all(jobs)).resolves.toEqual(['open', 'open', 'open', 'open']);
    expect(pool.load).toEqual({ running: 0, queued: 0 });
  });

  test('with 2 running and 8 waiting, the next gets 503 SERVER_BUSY with Retry-After: 5', async () => {
    const pool = makePool();
    const open = gate();
    const jobs = Array.from({ length: 10 }, (_, i) => pool.run(`c${i}`, 'gate', open.payload));
    await expect.poll(() => pool.load).toEqual({ running: 2, queued: 8 });

    const refused = await failure(pool.run('c10', 'echo', null));
    expect(refused.status).toBe(503);
    expect(refused.code).toBe('SERVER_BUSY');
    expect(refused.headers).toEqual({ 'Retry-After': '5' });
    expect(refused.body().error.message).not.toContain('c10');

    open.open();
    await Promise.all(jobs);
    await expect(pool.run('c10', 'echo', 'later')).resolves.toBe('later');
  });

  test('a client with a job running or waiting gets 429 CLIENT_BUSY with Retry-After: 2', async () => {
    const pool = makePool({ size: 1 });
    const open = gate();
    const running = pool.run('me', 'gate', open.payload);
    const waiting = pool.run('other', 'gate', open.payload);
    await expect.poll(() => pool.load).toEqual({ running: 1, queued: 1 });

    for (const client of ['me', 'other']) {
      const refused = await failure(pool.run(client, 'echo', null));
      expect(refused.status).toBe(429);
      expect(refused.code).toBe('CLIENT_BUSY');
      expect(refused.headers).toEqual({ 'Retry-After': '2' });
    }

    open.open();
    await Promise.all([running, waiting]);
    await expect(pool.run('me', 'echo', 1)).resolves.toBe(1);
  });

  test('a client with a job waiting is told CLIENT_BUSY even when the queue is full', async () => {
    const pool = makePool({ size: 1, maxQueued: 1 });
    const open = gate();
    const jobs = [pool.run('a', 'gate', open.payload), pool.run('b', 'gate', open.payload)];
    await expect.poll(() => pool.load).toEqual({ running: 1, queued: 1 });
    expect((await failure(pool.run('b', 'echo', null))).code).toBe('CLIENT_BUSY');
    expect((await failure(pool.run('c', 'echo', null))).code).toBe('SERVER_BUSY');
    open.open();
    await Promise.all(jobs);
  });
});

describe('work limits', () => {
  test('a job over the time limit gets 503 WORK_LIMIT_EXCEEDED, reason time, and the worker is replaced', async () => {
    const pool = makePool({ size: 1, timeoutMs: 300 });
    const before = await pool.run<{ threadId: number }>('a', 'info', null);
    const stopped = await failure(pool.run('a', 'slow', null));
    expect(stopped.status).toBe(503);
    expect(stopped.code).toBe('WORK_LIMIT_EXCEEDED');
    expect(stopped.details).toEqual({ reason: 'time' });
    const after = await pool.run<{ threadId: number }>('a', 'info', null);
    expect(after.threadId).not.toBe(before.threadId);
  });

  test('the defaults are the documented limits', () => {
    const pool = makePool();
    expect(pool.limits).toMatchObject({
      size: 2,
      maxQueued: 8,
      timeoutMs: 10_000,
      heapMb: 160,
      youngHeapMb: 16,
      codeRangeMb: 64,
      idleDelayMs: 250,
    });
  });

  test('a heap blow-up gets reason memory, and the next job succeeds', async () => {
    const pool = makePool({ size: 1 });
    const stopped = await failure(pool.run('a', 'memory', null));
    expect(stopped.code).toBe('WORK_LIMIT_EXCEEDED');
    expect(stopped.details).toEqual({ reason: 'memory' });
    await expect(pool.run('a', 'echo', 'ok')).resolves.toBe('ok');
  }, 30_000);

  test('a worker that exits gets reason crash, and the next job succeeds', async () => {
    const pool = makePool({ size: 1 });
    const stopped = await failure(pool.run('a', 'crash', null));
    expect(stopped.code).toBe('WORK_LIMIT_EXCEEDED');
    expect(stopped.details).toEqual({ reason: 'crash' });
    await expect(pool.run('a', 'echo', 'ok')).resolves.toBe('ok');
  });

  test('a stopped worker does not take the other running job with it', async () => {
    const pool = makePool({ size: 2 });
    const open = gate();
    const other = pool.run('b', 'gate', open.payload);
    await expect.poll(() => pool.load.running).toBe(1);
    const stopped = await failure(pool.run('a', 'crash', null));
    expect(stopped.details).toEqual({ reason: 'crash' });
    open.open();
    await expect(other).resolves.toBe('open');
  });

  test('a waiting job starts on the replacement worker when the running one is stopped', async () => {
    const pool = makePool({ size: 1, timeoutMs: 300 });
    const slow = failure(pool.run('a', 'slow', null));
    const next = pool.run('b', 'echo', 'second');
    expect((await slow).details).toEqual({ reason: 'time' });
    await expect(next).resolves.toBe('second');
  });
});

describe('a loss never grows the pool past its size', () => {
  const cases = [
    { reason: 'crash', kind: 'crash', options: {} },
    // The 3 gate jobs below must stay well inside this limit while the test looks at the pool.
    { reason: 'time', kind: 'slow', options: { timeoutMs: 1_000 } },
    { reason: 'memory', kind: 'memory', options: {} },
  ] as const;

  test.each(cases)(
    'after a $reason loss, 3 jobs on 2 workers run 2 and queue 1',
    async (c) => {
      const pool = makePool({ size: 2, ...c.options });
      const stopped = await failure(pool.run('a', c.kind, null));
      expect(stopped.details).toEqual({ reason: c.reason });
      const gates = [gate(), gate(), gate()];
      const jobs = gates.map((g, i) => pool.run(`c${i}`, 'gate', g.payload));
      await expect.poll(() => pool.load).toEqual({ running: 2, queued: 1 });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(pool.load).toEqual({ running: 2, queued: 1 });
      expect(pool.workers).toBe(2);
      gates.forEach((g) => g.open());
      await expect(Promise.all(jobs)).resolves.toEqual(['open', 'open', 'open']);
    },
    30_000,
  );

  test('a loss starts one replacement and no more, even when nothing is waiting', async () => {
    const pool = makePool({ size: 2 });
    await expect.poll(() => pool.warm).toBe(true);
    await failure(pool.run('a', 'crash', null));
    await expect.poll(() => pool.warm).toBe(true);
    await sleep(200);
    expect(pool.spawned).toBe(3);
    expect(pool.workers).toBe(2);
  });
});

describe('stopping workers', () => {
  test('a job stopped for its time is really stopped: its loop stops running', async () => {
    const pool = makePool({ size: 1, timeoutMs: 300 });
    const beat = heartbeat();
    const stopped = await failure(pool.run('a', 'slow', beat.payload));
    expect(stopped.details).toEqual({ reason: 'time' });
    // The loop ran, so the counter moved; a stopped worker leaves it where it is.
    expect(beat.read()).toBeGreaterThan(0);
    await sleep(100);
    const settled = beat.read();
    await sleep(200);
    expect(beat.read()).toBe(settled);
  });

  test('a worker that finished its job is terminated, so what it left running stops', async () => {
    const pool = makePool({ size: 1 });
    const beat = heartbeat();
    await expect(pool.run('a', 'linger', beat.payload)).resolves.toBe('returned');
    expect(beat.read()).toBeGreaterThan(0);
    await sleep(100);
    const settled = beat.read();
    await sleep(200);
    expect(beat.read()).toBe(settled);
  });
});

describe('the time limit', () => {
  test('a finished job leaves no timer behind to stop the next job', async () => {
    const pool = makePool({ size: 1, timeoutMs: 1_000 });
    await expect(pool.run('a', 'echo', 1)).resolves.toBe(1);
    // The first job's limit would run out 1 s after it was sent, while the next job is still running.
    await sleep(600);
    const open = gate();
    const job = pool.run('b', 'gate', open.payload);
    await expect.poll(() => pool.load.running).toBe(1);
    await sleep(600);
    open.open();
    await expect(job).resolves.toBe('open');
  });

  test('starts when the worker is ready, so loading its modules is not charged to the job', async () => {
    // The handlers take 600 ms to load and the limit is 400 ms. A limit counted from when the job
    // was sent (the pool is still loading) would stop this job; one counted from when the worker
    // said it was ready lets the echo, which takes a few milliseconds, finish.
    const pool = makePool({ handlers: SLOW_LOAD_HANDLERS, size: 1, timeoutMs: 400 });
    expect(pool.warm).toBe(false);
    await expect(pool.run('a', 'echo', 'done')).resolves.toBe('done');
  });

  test('stops a slow job on a worker that was already ready', async () => {
    // Production's usual path: the pool keeps workers ready, so the job goes straight to one, and
    // the limit starts when the job is sent.
    const pool = makePool({ size: 1, timeoutMs: 300 });
    await expect.poll(() => pool.warm).toBe(true);
    const stopped = await failure(pool.run('a', 'slow', null));
    expect(stopped.status).toBe(503);
    expect(stopped.code).toBe('WORK_LIMIT_EXCEEDED');
    expect(stopped.details).toEqual({ reason: 'time' });
    await expect(pool.run('a', 'echo', 'next')).resolves.toBe('next');
  });
});

describe('backoffMs', () => {
  test('is the base after the first failure, then doubles with each failure', () => {
    expect([1, 2, 3, 4].map((failures) => backoffMs(failures, 100, 10_000))).toEqual([
      100, 200, 400, 800,
    ]);
  });

  test('never passes its cap', () => {
    expect([1, 2, 3, 4, 5].map((failures) => backoffMs(failures, 100, 200))).toEqual([
      100, 200, 200, 200, 200,
    ]);
    expect(backoffMs(1, 500, 200)).toBe(200);
  });

  test('stays at the cap after any number of failures', () => {
    expect(backoffMs(2_000, 1_000, 30_000)).toBe(30_000);
    expect(backoffMs(2_000, 0, 30_000)).toBe(0);
  });

  test('is the base for a count below 1', () => {
    expect(backoffMs(0, 100, 10_000)).toBe(100);
  });
});

describe('workers that cannot start', () => {
  test('fail the job with a plain error, not a work limit', async () => {
    const pool = makePool({ handlers: BROKEN_HANDLERS, size: 2 });
    const error = await pool.run('a', 'echo', null).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ApiFailure);
    expect(pool.load).toEqual({ running: 0, queued: 0 });
  });

  test('fail the waiting jobs too, and stay bounded while idle', async () => {
    const pool = makePool({ handlers: BROKEN_HANDLERS, size: 1, startupBackoffMs: 60_000 });
    const jobs = ['a', 'b', 'c'].map((c) => pool.run(c, 'echo', null).catch((e: unknown) => e));
    const results = await Promise.all(jobs);
    for (const result of results) {
      expect(result).toBeInstanceOf(Error);
      expect(result).not.toBeInstanceOf(ApiFailure);
    }
    expect(pool.load).toEqual({ running: 0, queued: 0 });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(pool.spawned).toBe(1);

    // During the backoff a new job fails at once, without another worker.
    await expect(pool.run('a', 'echo', null)).rejects.toThrow('failed to start');
    expect(pool.spawned).toBe(1);
  });

  test('are tried again once the backoff has passed, without a job asking, and the next backoff is longer', async () => {
    const pool = makePool({
      handlers: BROKEN_HANDLERS,
      size: 1,
      startupBackoffMs: 800,
      maxBackoffMs: 60_000,
    });
    const attempt = () => pool.run('a', 'echo', null).catch((e: unknown) => e);
    await attempt();
    const firstFailure = Date.now();
    expect(pool.spawned).toBe(1);

    // Far inside the 800 ms backoff: a job fails at once and no worker starts for it.
    await attempt();
    expect(pool.spawned).toBe(1);

    // The backoff ends and the pool starts a worker by itself, which fails in turn. The two
    // gaps below are lower bounds that hold however slow the machine is: nothing starts early.
    await expect.poll(() => pool.spawned, { timeout: 10_000 }).toBe(2);
    const secondSpawn = Date.now();
    expect(secondSpawn - firstFailure).toBeGreaterThanOrEqual(700);

    // That was the second failure in a row, so this backoff is twice as long.
    await expect.poll(() => pool.spawned, { timeout: 10_000 }).toBe(3);
    expect(Date.now() - secondSpawn).toBeGreaterThanOrEqual(1_500);
  }, 30_000);

  test('do not hold the client: it can send again once the failure is reported', async () => {
    const pool = makePool({ handlers: BROKEN_HANDLERS, startupBackoffMs: 50 });
    await pool.run('a', 'echo', null).catch(() => undefined);
    const again = await pool.run('a', 'echo', null).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(again).not.toBeInstanceOf(ApiFailure);
  });
});

describe('workers kept ready', () => {
  test('starts every worker before any job, and is warm once they have loaded', async () => {
    const pool = makePool();
    expect(pool.spawned).toBe(2);
    await expect.poll(() => pool.warm).toBe(true);
    expect(pool.workers).toBe(2);
  });

  test('a finished job is followed by a replacement that waits for the next job', async () => {
    const pool = makePool({ size: 1 });
    await expect.poll(() => pool.warm).toBe(true);
    await pool.run('a', 'echo', 1);
    // It starts as soon as the used worker has exited.
    await vi.waitFor(() => expect(pool.spawned).toBe(2));
    await expect.poll(() => pool.warm).toBe(true);
    await sleep(200);
    expect(pool.spawned).toBe(2);
    expect(pool.workers).toBe(1);
  });

  test('a pool that is closed starts nothing more and is not warm', async () => {
    const pool = makePool({ size: 1 });
    await expect.poll(() => pool.warm).toBe(true);
    await pool.close();
    expect(pool.warm).toBe(false);
    expect(pool.workers).toBe(0);
    expect(pool.spawned).toBe(1);
  });
});

describe('a replacement worker', () => {
  type Info = { replacement: boolean };

  test('is told it is one, so a job arriving as another finishes does not wait for a full warm-up', async () => {
    const pool = makePool({ size: 1 });

    const first = await pool.run<Info>('a', 'info', null);
    // Sent the moment the first is answered: it waits for this worker to warm up.
    const second = await pool.run<Info>('a', 'info', null);

    expect(first.replacement).toBe(false);
    expect(second.replacement).toBe(true);
  });

  test('is not what the pool’s first workers are, which warm up in full', async () => {
    const pool = makePool({ size: 2 });

    const both = await Promise.all(
      ['a', 'b'].map((client) => pool.run<Info>(client, 'info', null)),
    );

    expect(both.map((info) => info.replacement)).toEqual([false, false]);
  });
});

// A worker told it is idle warms up until a job arrives, so its job is quicker (#157).
describe('an idle worker', () => {
  type WarmUpState = { state: string; before: number; after: number };
  const warmUpState = (pool: WorkerPool, client: string, waitMs = 0) =>
    pool.run<WarmUpState>(client, 'warmUpState', waitMs);

  test('is told so once the pool has been quiet, and warms up', async () => {
    const pool = makePool({ handlers: WARM_UP_HANDLERS, size: 1, idleDelayMs: 50 });
    await expect.poll(() => pool.warm).toBe(true);
    // 100 steps of 10 ms, after the 50 ms delay.
    await sleep(2_500);

    await expect(warmUpState(pool, 'a')).resolves.toMatchObject({ state: 'finished' });
  });

  test('is not told before the pool has been quiet for the delay', async () => {
    const pool = makePool({ handlers: WARM_UP_HANDLERS, size: 1, idleDelayMs: 2_000 });
    await expect.poll(() => pool.warm).toBe(true);

    await expect(warmUpState(pool, 'a', 300)).resolves.toMatchObject({ state: 'not started' });
  });

  test('handed a job before it is ready, never warms up', async () => {
    const pool = makePool({ handlers: WARM_UP_HANDLERS, size: 1, idleDelayMs: 0 });

    // Sent at once: the worker is still loading its handlers.
    await expect(warmUpState(pool, 'a', 300)).resolves.toMatchObject({ state: 'not started' });
  });

  test('is not told while another worker runs a job', async () => {
    const pool = makePool({ handlers: WARM_UP_HANDLERS, size: 2, idleDelayMs: 0 });
    const open = gate();
    const running = pool.run('a', 'gate', open.payload);
    await expect.poll(() => pool.warm).toBe(true);
    await sleep(300);

    await expect(warmUpState(pool, 'b')).resolves.toMatchObject({ state: 'not started' });
    open.open();
    await expect(running).resolves.toBe('open');
  });

  test('stops warming up at the next step once a job arrives', async () => {
    const pool = makePool({ handlers: WARM_UP_HANDLERS, size: 1, idleDelayMs: 0 });
    await expect.poll(() => pool.warm).toBe(true);
    // Partway through its 100 steps of 10 ms.
    await sleep(300);

    const { state, before, after } = await warmUpState(pool, 'a', 200);

    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(100);
    // No step ran while the job waited 200 ms, and the warm-up was ended.
    expect(after).toBe(before);
    expect(state).toBe('stopped');
  });

  test('whose warm-up fails is ended, which counts as a startup failure', async () => {
    const pool = makePool({
      handlers: FAILING_WARM_UP_HANDLERS,
      size: 1,
      idleDelayMs: 0,
      startupBackoffMs: 60_000,
    });
    await expect.poll(() => pool.workers, { timeout: 5_000 }).toBe(0);
    await sleep(300);

    expect(pool.spawned).toBe(1);
  });
});

describe('a worker that never gets ready', () => {
  test('is stopped at the startup deadline, fails its job with a plain error and frees its slot', async () => {
    const pool = makePool({
      handlers: HANGING_HANDLERS,
      size: 1,
      startupTimeoutMs: 300,
      startupBackoffMs: 60_000,
    });
    const error = await pool.run('a', 'echo', null).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ApiFailure);
    await vi.waitFor(() => expect(pool.workers).toBe(0));
    expect(pool.load).toEqual({ running: 0, queued: 0 });
    // The client is free again, and the backoff keeps the pool from starting the next at once.
    await expect(pool.run('a', 'echo', null)).rejects.toThrow('failed to start');
    expect(pool.spawned).toBe(1);
  });

  test('two hung workers do not make the pool unavailable for good', async () => {
    const pool = makePool({
      handlers: HANGING_HANDLERS,
      size: 2,
      startupTimeoutMs: 300,
      startupBackoffMs: 50,
      maxBackoffMs: 100,
    });
    // Both are stopped at the deadline, and the pool then starts more by itself.
    await expect.poll(() => pool.spawned, { timeout: 10_000 }).toBeGreaterThan(2);
    // A job fails with a plain error: it is not held for ever by a worker that never gets ready.
    const started = Date.now();
    const error = await pool.run('a', 'echo', null).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ApiFailure);
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 20_000);

  test('the deadline does not stop a worker that got ready in time', async () => {
    const pool = makePool({ size: 1, startupTimeoutMs: 2_000 });
    await expect.poll(() => pool.warm, { timeout: 1_500 }).toBe(true);
    await sleep(2_300);
    expect(pool.warm).toBe(true);
    expect(pool.spawned).toBe(1);
    await expect(pool.run('a', 'echo', 'still here')).resolves.toBe('still here');
  }, 15_000);
});

describe('a worker that dies while idle', () => {
  test('counts as a startup failure, so a worker that dies over and over is not restarted in a loop', async () => {
    const pool = makePool({ handlers: DYING_HANDLERS, size: 1, startupBackoffMs: 60_000 });
    await expect.poll(() => pool.workers, { timeout: 5_000 }).toBe(0);
    await sleep(500);
    expect(pool.spawned).toBe(1);
  });
});

describe('a pool that has lost workers', () => {
  function withMarker<T>(module: string, run: (handlers: URL) => Promise<T>): Promise<T> {
    const directory = mkdtempSync(join(tmpdir(), 'pool-test-'));
    const handlers = new URL(module, import.meta.url);
    handlers.searchParams.set('marker', join(directory, 'claimed'));
    return run(handlers).finally(() => rmSync(directory, { recursive: true, force: true }));
  }

  test(
    'starts its workers again after a startup failure, without any job asking',
    () =>
      withMarker('./failFirstJobs.ts', async (handlers) => {
        const pool = makePool({ handlers, size: 1, startupBackoffMs: 100 });
        await expect.poll(() => pool.warm, { timeout: 10_000 }).toBe(true);
        expect(pool.spawned).toBe(2);
        expect(pool.workers).toBe(1);
        await expect(pool.run('a', 'echo', 'up')).resolves.toBe('up');
      }),
    20_000,
  );

  test(
    'replaces a worker that died while idle once the backoff has passed',
    () =>
      withMarker('./dyingOnceJobs.ts', async (handlers) => {
        const pool = makePool({ handlers, size: 1, startupBackoffMs: 100 });
        await expect.poll(() => pool.spawned >= 2 && pool.warm, { timeout: 10_000 }).toBe(true);
        expect(pool.spawned).toBe(2);
        await expect(pool.run('a', 'echo', 'up')).resolves.toBe('up');
      }),
    20_000,
  );

  test('does not start workers on its own before the backoff has passed', async () => {
    const pool = makePool({ handlers: DYING_HANDLERS, size: 1, startupBackoffMs: 60_000 });
    await expect.poll(() => pool.workers, { timeout: 5_000 }).toBe(0);
    await sleep(300);
    expect(pool.spawned).toBe(1);
  });

  test('starts nothing once it is closed, even with a backoff pending', async () => {
    // The worker dies about 50 ms after it loads, which starts a 600 ms backoff. The pool is closed
    // inside it, and still has nothing started once it would have ended.
    const pool = makePool({ handlers: DYING_HANDLERS, size: 1, startupBackoffMs: 600 });
    await expect.poll(() => pool.workers, { timeout: 5_000 }).toBe(0);
    await pool.close();
    await sleep(1_000);
    expect(pool.spawned).toBe(1);
    expect(pool.workers).toBe(0);
  });
});

describe('the queue while workers are missing', () => {
  test('never holds more than maxQueued jobs, even with fewer than size running', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'pool-test-'));
    try {
      // The first worker to load claims the marker; the second fails to load and goes into backoff.
      const flaky = new URL('./flakyJobs.ts', import.meta.url);
      flaky.searchParams.set('marker', join(directory, 'claimed'));
      const pool = makePool({
        handlers: flaky,
        size: 2,
        maxQueued: 2,
        startupBackoffMs: 60_000,
      });
      await expect.poll(() => pool.workers, { timeout: 10_000 }).toBe(1);
      expect(pool.spawned).toBe(2);

      const open = gate();
      const jobs = ['a', 'b', 'c'].map((c) =>
        pool.run(c, 'gate', open.payload).catch((e: unknown) => e),
      );
      await expect.poll(() => pool.load).toEqual({ running: 1, queued: 2 });

      const refused = await failure(pool.run('d', 'echo', null));
      expect(refused.status).toBe(503);
      expect(refused.code).toBe('SERVER_BUSY');
      expect(refused.headers).toEqual({ 'Retry-After': '5' });
      expect(pool.load).toEqual({ running: 1, queued: 2 });

      open.open();
      const [first] = await Promise.all(jobs);
      expect(first).toBe('open');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('closing', () => {
  test('fails running and waiting jobs and refuses new ones', async () => {
    const pool = makePool({ size: 1 });
    const open = gate();
    const running = pool.run('a', 'gate', open.payload);
    const waiting = pool.run('b', 'echo', 1);
    await expect.poll(() => pool.load).toEqual({ running: 1, queued: 1 });
    const settled = Promise.allSettled([running, waiting]);
    await pool.close();
    expect((await settled).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    await expect(pool.run('c', 'echo', 1)).rejects.toThrow('closed');
  });
});

// A crash is a server bug, not the request's doing, so it reaches Sentry (#160).
describe('a worker that crashes after it was ready', () => {
  test('is reported once, with a fixed message, when it exits during a job', async () => {
    const onCrash = vi.fn();
    const pool = makePool({ size: 1, onCrash });
    await expect.poll(() => pool.warm).toBe(true);

    const stopped = await failure(pool.run('a', 'crash', null));

    expect(stopped.details).toEqual({ reason: 'crash' });
    expect(WORKER_CRASHED).toBe('A job worker stopped unexpectedly.');
    expect(onCrash.mock.calls).toEqual([[WORKER_CRASHED]]);
  });

  test('is reported without anything it threw, when an uncaught error ends it', async () => {
    const onCrash = vi.fn();
    const pool = makePool({ size: 1, onCrash });
    await expect.poll(() => pool.warm).toBe(true);

    await failure(pool.run('a', 'throwsLater', 'export const secret = 1'));

    expect(onCrash.mock.calls).toEqual([[WORKER_CRASHED]]);
  });

  test('is reported when it dies while idle', async () => {
    const onCrash = vi.fn();
    makePool({ handlers: DYING_HANDLERS, size: 1, startupBackoffMs: 60_000, onCrash });

    await vi.waitFor(() => expect(onCrash.mock.calls).toEqual([[WORKER_CRASHED]]), {
      timeout: 5_000,
    });
  });

  test('is not reported for a job over its time, a heap blow-up or a finished job', async () => {
    const onCrash = vi.fn();
    const pool = makePool({ size: 1, timeoutMs: 300, onCrash });
    await failure(pool.run('a', 'slow', null));
    await failure(pool.run('a', 'memory', null));
    await pool.run('a', 'echo', 1);
    await expect.poll(() => pool.warm).toBe(true);

    expect(onCrash).not.toHaveBeenCalled();
  });

  test('is not reported when it never got ready', async () => {
    const onCrash = vi.fn();
    const pool = makePool({
      handlers: BROKEN_HANDLERS,
      size: 1,
      startupBackoffMs: 60_000,
      onCrash,
    });
    await pool.run('a', 'echo', null).catch(() => undefined);
    await sleep(300);

    expect(onCrash).not.toHaveBeenCalled();
  });
});

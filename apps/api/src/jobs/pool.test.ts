import { afterEach, describe, expect, test } from 'vitest';
import { ApiFailure } from '../errors.ts';
import { WorkerPool, type PoolOptions } from './pool.ts';

const TEST_HANDLERS = new URL('./testJobs.ts', import.meta.url);
const BROKEN_HANDLERS = new URL('./brokenJobs.ts', import.meta.url);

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
    const pool = makePool();
    await expect(pool.run('a', 'echo', { n: 1 })).resolves.toEqual({ n: 1 });
  });

  test('workers start with a 160 MB old-generation limit', async () => {
    const pool = makePool();
    const info = await pool.run<{ maxOldGenerationSizeMb: number }>('a', 'info', null);
    expect(info.maxOldGenerationSizeMb).toBe(160);
  });

  test('a job that throws rejects with its message and leaves the worker usable', async () => {
    const pool = makePool({ size: 1 });
    await expect(pool.run('a', 'throws', null)).rejects.toThrow('the job failed');
    await expect(pool.run('a', 'echo', 'again')).resolves.toBe('again');
  });

  test('an unknown job kind is a plain error', async () => {
    const pool = makePool();
    await expect(pool.run('a', 'nope', null)).rejects.toThrow('Unknown job kind.');
    await expect(pool.run('a', 'toString', null)).rejects.toThrow('Unknown job kind.');
  });

  test('a client can send another job once the first has finished', async () => {
    const pool = makePool();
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
    const pool = makePool({ size: 2, timeoutMs: 1_500 });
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
    { reason: 'time', kind: 'slow', options: { timeoutMs: 300 } },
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
      gates.forEach((g) => g.open());
      await expect(Promise.all(jobs)).resolves.toEqual(['open', 'open', 'open']);
    },
    30_000,
  );

  test('a loss starts no worker when nothing is waiting', async () => {
    const pool = makePool({ size: 2 });
    await failure(pool.run('a', 'crash', null));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(pool.spawned).toBe(1);
  });
});

describe('the time limit', () => {
  test('a finished job leaves no timer behind to stop the next job on a busy pool', async () => {
    const pool = makePool({ size: 1, timeoutMs: 300 });
    await expect(pool.run('a', 'echo', 1)).resolves.toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const open = gate();
    const job = pool.run('b', 'gate', open.payload);
    await expect.poll(() => pool.load.running).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 200));
    open.open();
    await expect(job).resolves.toBe('open');
  });

  test('starts when the worker is ready, so loading its modules is not charged to the job', async () => {
    const pool = makePool({ size: 1, timeoutMs: 1 });
    // 1 ms is far less than a worker takes to start. A limit counted from dispatch would fire first.
    await expect(pool.run('a', 'echo', 'done')).resolves.toBe('done');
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

  test('are tried again after the backoff, which doubles up to its cap', async () => {
    const pool = makePool({
      handlers: BROKEN_HANDLERS,
      size: 2,
      startupBackoffMs: 100,
      maxBackoffMs: 200,
    });
    const attempt = () => pool.run('a', 'echo', null).catch((e: unknown) => e);
    await attempt();
    expect(pool.spawned).toBe(1);
    await attempt(); // inside the first backoff
    expect(pool.spawned).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await attempt(); // second failure: backoff 200
    expect(pool.spawned).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await attempt(); // still inside it
    expect(pool.spawned).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await attempt(); // third failure: capped at 200
    expect(pool.spawned).toBe(3);
  });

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

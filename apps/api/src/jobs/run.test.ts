import { MessageChannel } from 'node:worker_threads';
import { describe, expect, test } from 'vitest';
import { runJob, serve, type JobHandlers, type WorkerMessage } from './run.ts';
import { handlers as apiHandlers } from './handlers.ts';
import { handlers as testHandlers } from './testJobs.ts';

const handlers: JobHandlers = {
  double: (payload) => (payload as number) * 2,
  later: async (payload) => Promise.resolve(payload),
  fails: () => {
    throw new Error('the job failed');
  },
  failsOddly: () => {
    throw 'not an Error';
  },
};

describe('runJob', () => {
  test('returns the result of a handler, sync or async', async () => {
    await expect(runJob(handlers, { id: 1, kind: 'double', payload: 4 })).resolves.toEqual({
      id: 1,
      ok: true,
      result: 8,
    });
    await expect(runJob(handlers, { id: 2, kind: 'later', payload: 'x' })).resolves.toEqual({
      id: 2,
      ok: true,
      result: 'x',
    });
  });

  test('an unknown kind is reported, not thrown', async () => {
    await expect(runJob(handlers, { id: 3, kind: 'nope', payload: null })).resolves.toEqual({
      id: 3,
      ok: false,
      message: 'Unknown job kind.',
    });
  });

  test('a kind inherited from Object.prototype is not a handler', async () => {
    for (const kind of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      await expect(runJob(handlers, { id: 4, kind, payload: null })).resolves.toEqual({
        id: 4,
        ok: false,
        message: 'Unknown job kind.',
      });
    }
  });

  test('a thrown Error reports its message', async () => {
    await expect(runJob(handlers, { id: 5, kind: 'fails', payload: null })).resolves.toEqual({
      id: 5,
      ok: false,
      message: 'the job failed',
    });
  });

  test('anything else thrown reports "failed", never its content', async () => {
    await expect(runJob(handlers, { id: 6, kind: 'failsOddly', payload: null })).resolves.toEqual({
      id: 6,
      ok: false,
      message: 'failed',
    });
  });
});

describe('serve', () => {
  test('says it is ready, then answers each job on the port', async () => {
    const { port1, port2 } = new MessageChannel();
    const next = () =>
      new Promise<WorkerMessage>((resolve) => {
        port1.once('message', (message: WorkerMessage) => resolve(message));
      });
    const ready = next();
    serve(port2, handlers);
    await expect(ready).resolves.toEqual({ ready: true });

    const answer = next();
    port1.postMessage({ id: 9, kind: 'double', payload: 21 });
    await expect(answer).resolves.toEqual({ id: 9, ok: true, result: 42 });
    port1.close();
    port2.close();
  });
});

describe('the test job kinds', () => {
  test('the well-behaved ones answer in-process', async () => {
    const run = (kind: string, payload: unknown) =>
      runJob(testHandlers, { id: 1, kind, payload }).then((m) => (m.ok ? m.result : m.message));
    await expect(run('echo', { a: 1 })).resolves.toEqual({ a: 1 });
    await expect(run('throws', null)).resolves.toBe('the job failed');
    await expect(run('info', null)).resolves.toEqual({
      threadId: 0,
      maxOldGenerationSizeMb: undefined,
    });
    const flag = new Int32Array(new SharedArrayBuffer(4));
    Atomics.store(flag, 0, 1);
    await expect(run('gate', { gate: flag.buffer })).resolves.toBe('open');
  });

  test('leak reports what an earlier call left behind', async () => {
    const leak = (payload: unknown) =>
      runJob(testHandlers, { id: 1, kind: 'leak', payload }).then((m) => (m.ok ? m.result : m));
    const first = (await leak('one')) as { module: unknown; global: unknown };
    const second = (await leak('two')) as { module: unknown; global: unknown };
    expect(first).toMatchObject({ module: undefined, global: undefined });
    expect(second).toMatchObject({ module: 'one', global: 'one' });
    delete (globalThis as { leaked?: unknown }).leaked;
  });
});

describe('the API job handlers', () => {
  test('a kind that is not registered is unknown, whatever Object.prototype holds', async () => {
    const result = await runJob(apiHandlers, { id: 1, kind: 'toString', payload: null });
    expect(result).toEqual({ id: 1, ok: false, message: 'Unknown job kind.' });
  });
});

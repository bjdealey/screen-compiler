import { MessageChannel } from 'node:worker_threads';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  JOB_FAILED,
  runJob,
  serve,
  startWorker,
  warmUpUntil,
  type JobHandlers,
  type WarmUp,
  type WorkerMessage,
} from './run.ts';
import { handlers as apiHandlers } from './handlers.ts';
import { serializeWithin } from './result.ts';
import { handlers as testHandlers } from './testJobs.ts';

const handlers: JobHandlers = {
  double: (payload) => (payload as number) * 2,
  later: async (payload) => Promise.resolve(payload),
  fails: () => {
    throw new Error('the job failed');
  },
  failsWithInput: (payload) => {
    const error = new SyntaxError(`unexpected token in ${String(payload)}`);
    error.name = `SyntaxError(${String(payload)})`;
    throw error;
  },
  uncloneable: () => () => 'not a result',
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

  test('a thrown Error reports a fixed message, not its own', async () => {
    await expect(runJob(handlers, { id: 5, kind: 'fails', payload: null })).resolves.toEqual({
      id: 5,
      ok: false,
      message: JOB_FAILED,
    });
  });

  test('nothing the handler threw crosses: not the message, the name or the input it quotes', async () => {
    const secret = 'export const secret = 42';
    const result = await runJob(handlers, { id: 7, kind: 'failsWithInput', payload: secret });
    expect(result).toEqual({ id: 7, ok: false, message: JOB_FAILED });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  test('anything else thrown reports the same fixed message', async () => {
    await expect(runJob(handlers, { id: 6, kind: 'failsOddly', payload: null })).resolves.toEqual({
      id: 6,
      ok: false,
      message: JOB_FAILED,
    });
  });
});

describe('runJob with an answer too large to send', () => {
  test('says so, so that it gets its own answer', async () => {
    const tooLarge: JobHandlers = {
      big: () => serializeWithin('too long', 1),
    };

    await expect(runJob(tooLarge, { id: 8, kind: 'big', payload: null })).resolves.toEqual({
      id: 8,
      ok: false,
      message: JOB_FAILED,
      tooLarge: true,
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

  test('a result that cannot be sent is reported as a failed job, not a dead worker', async () => {
    const { port1, port2 } = new MessageChannel();
    const next = () =>
      new Promise<WorkerMessage>((resolve) => {
        port1.once('message', (message: WorkerMessage) => resolve(message));
      });
    const ready = next();
    serve(port2, handlers);
    await ready;
    const answer = next();
    port1.postMessage({ id: 10, kind: 'uncloneable', payload: null });
    await expect(answer).resolves.toEqual({ id: 10, ok: false, message: JOB_FAILED });
    port1.close();
    port2.close();
  });
});

/** A warm-up whose steps note their names in `log`, and which notes when it is ended. */
function loggedWarmUp(log: string[], during: Record<string, () => void> = {}): WarmUp {
  return async function* () {
    try {
      for (const name of ['one', 'two', 'three']) {
        log.push(name);
        during[name]?.();
        yield;
      }
    } finally {
      log.push('ended');
    }
  };
}

describe('warmUpUntil', () => {
  test('runs every step in order', async () => {
    const log: string[] = [];
    await warmUpUntil(loggedWarmUp(log), () => false);
    expect(log).toEqual(['one', 'two', 'three', 'ended']);
  });

  test('stops before the next step once it is told to, and ends the warm-up', async () => {
    const log: string[] = [];
    await warmUpUntil(loggedWarmUp(log), () => log.includes('two'));
    expect(log).toEqual(['one', 'two', 'ended']);
  });

  test('passes on a step that throws', async () => {
    const failing: WarmUp = async function* () {
      yield;
      throw new Error('the warm-up failed');
    };
    await expect(warmUpUntil(failing, () => false)).rejects.toThrow('the warm-up failed');
  });
});

describe('serve with a warm-up', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function channel() {
    const { port1, port2 } = new MessageChannel();
    const next = () =>
      new Promise<WorkerMessage>((resolve) => {
        port1.once('message', (message: WorkerMessage) => resolve(message));
      });
    const close = () => {
      port1.close();
      port2.close();
    };
    return { port1, port2, next, close };
  }

  test('warms up once told it is idle', async () => {
    const { port1, port2, next, close } = channel();
    const log: string[] = [];
    const ready = next();
    serve(port2, handlers, loggedWarmUp(log));
    await ready;
    expect(log).toEqual([]);

    port1.postMessage({ idle: true });
    await vi.waitFor(() => expect(log).toEqual(['one', 'two', 'three', 'ended']));
    close();
  });

  test('a job that arrives during the warm-up stops it at the next step', async () => {
    const { port1, port2, next, close } = channel();
    const log: string[] = [];
    // The job is posted while the first step holds the thread, as a real job would arrive.
    const warmUp = loggedWarmUp(log, {
      one: () => port1.postMessage({ id: 12, kind: 'double', payload: 2 }),
    });
    const ready = next();
    serve(port2, handlers, warmUp);
    await ready;

    const answer = next();
    port1.postMessage({ idle: true });

    await expect(answer).resolves.toEqual({ id: 12, ok: true, result: 4 });
    await vi.waitFor(() => expect(log).toEqual(['one', 'ended']));
    close();
  });

  test('told it is idle after its job has arrived, does not warm up', async () => {
    const { port1, port2, next, close } = channel();
    const log: string[] = [];
    const ready = next();
    serve(port2, handlers, loggedWarmUp(log));
    await ready;

    const answer = next();
    port1.postMessage({ id: 13, kind: 'double', payload: 3 });
    port1.postMessage({ idle: true });
    await expect(answer).resolves.toEqual({ id: 13, ok: true, result: 6 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(log).toEqual([]);
    close();
  });

  test('told it is idle with no warm-up, carries on serving', async () => {
    const { port1, port2, next, close } = channel();
    const ready = next();
    serve(port2, handlers);
    await ready;

    port1.postMessage({ idle: true });
    const answer = next();
    port1.postMessage({ id: 14, kind: 'double', payload: 5 });
    await expect(answer).resolves.toEqual({ id: 14, ok: true, result: 10 });
    close();
  });

  test('a warm-up that fails ends the worker', async () => {
    const { port1, port2, next, close } = channel();
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    const failing: WarmUp = async function* () {
      yield;
      throw new Error('the warm-up failed');
    };
    const ready = next();
    serve(port2, handlers, failing);
    await ready;

    port1.postMessage({ idle: true });
    await vi.waitFor(() => expect(exit).toHaveBeenCalledExactlyOnceWith(1));
    close();
  });
});

describe('startWorker', () => {
  test('loads the handlers module named in its data, then serves them on its port', async () => {
    const { port1, port2 } = new MessageChannel();
    const next = () =>
      new Promise<WorkerMessage>((resolve) => {
        port1.once('message', (message: WorkerMessage) => resolve(message));
      });
    const ready = next();
    await startWorker(port2, { handlers: new URL('./testJobs.ts', import.meta.url).href });
    await expect(ready).resolves.toEqual({ ready: true });

    const answer = next();
    port1.postMessage({ id: 11, kind: 'echo', payload: 'loaded' });
    await expect(answer).resolves.toEqual({ id: 11, ok: true, result: 'loaded' });
    port1.close();
    port2.close();
  });

  test('serves the warm-up the module exports', async () => {
    const { port1, port2 } = new MessageChannel();
    const next = () =>
      new Promise<WorkerMessage>((resolve) => {
        port1.once('message', (message: WorkerMessage) => resolve(message));
      });
    const ready = next();
    await startWorker(port2, { handlers: new URL('./warmUpJobs.ts', import.meta.url).href });
    await ready;

    port1.postMessage({ idle: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const answer = next();
    port1.postMessage({ id: 15, kind: 'warmUpState', payload: 0 });
    // It had taken steps, and the job ended it.
    const { result } = (await answer) as { result: { state: string; before: number } };
    expect(result.before).toBeGreaterThan(0);
    expect(result.state).toBe('stopped');
    port1.close();
    port2.close();
  });

  test('the worker entry refuses to run without a parent port', async () => {
    await expect(import('./worker.ts')).rejects.toThrow('inside a worker_threads worker');
  });
});

describe('the test job kinds', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const heartbeat = () => new Int32Array(new SharedArrayBuffer(4));

  test('slow beats once per turn of a loop that never ends by itself', () => {
    const beat = heartbeat();
    const add = Atomics.add.bind(Atomics);
    let turns = 0;
    // The only way out of the loop on this thread is for something inside it to throw.
    vi.spyOn(Atomics, 'add').mockImplementation(((array: Int32Array, i: number, n: number) => {
      if (turns === 1_000) throw new Error('enough turns');
      turns += 1;
      return add(array, i, n);
    }) as typeof Atomics.add);
    expect(() => testHandlers.slow?.({ heartbeat: beat.buffer })).toThrow('enough turns');
    expect(Atomics.load(beat, 0)).toBe(1_000);
  });

  test('linger returns at once and keeps beating every 5 ms', () => {
    vi.useFakeTimers();
    const beat = heartbeat();
    expect(testHandlers.linger?.({ heartbeat: beat.buffer })).toBe('returned');
    expect(Atomics.load(beat, 0)).toBe(1);
    vi.advanceTimersByTime(15);
    expect(Atomics.load(beat, 0)).toBe(4);
  });

  test('crash exits the thread it runs on with code 3', () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    void testHandlers.crash?.(null);
    expect(exit).toHaveBeenCalledExactlyOnceWith(3);
  });

  test('throwsLater never answers, and throws its input from a timer', () => {
    vi.useFakeTimers();
    const answer = testHandlers.throwsLater?.('export const secret = 1');
    expect(answer).toBeInstanceOf(Promise);
    expect(() => vi.runOnlyPendingTimers()).toThrow(
      new TypeError('unexpected token in export const secret = 1'),
    );
  });

  test('throwsInput quotes its input in what it throws', () => {
    expect(() => testHandlers.throwsInput?.('export const secret = 1')).toThrow(
      new TypeError('unexpected token in export const secret = 1'),
    );
  });

  test('the slow-loading module takes its time, then exports the same kinds', async () => {
    const started = performance.now();
    const { handlers: slowLoaded } = await import('./slowLoadJobs.ts');
    // Its timer is 600 ms; a little under, as a timer may fire a hair early.
    expect(performance.now() - started).toBeGreaterThanOrEqual(550);
    expect(slowLoaded).toBe(testHandlers);
  });

  test('the well-behaved ones answer in-process', async () => {
    const run = (kind: string, payload: unknown) =>
      runJob(testHandlers, { id: 1, kind, payload }).then((m) => (m.ok ? m.result : m.message));
    await expect(run('echo', { a: 1 })).resolves.toEqual({ a: 1 });
    await expect(run('throws', null)).resolves.toBe(JOB_FAILED);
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

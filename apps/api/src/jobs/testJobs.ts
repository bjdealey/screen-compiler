import { resourceLimits, threadId, workerData } from 'node:worker_threads';
import { serializeWithin } from './result.ts';
import type { JobHandlers } from './run.ts';

let remembered: unknown;

/** Job kinds for the pool's tests: each one misbehaves in one way. */
export const handlers: JobHandlers = {
  echo: (payload) => payload,
  /** Which worker ran this, and the limits it started with. */
  info: () => ({ threadId, ...resourceLimits, ...(workerData as object) }),
  /** Leaves state behind in a module variable and a global, and reports what it found there. */
  leak: (payload) => {
    const seen = { module: remembered, global: (globalThis as { leaked?: unknown }).leaked };
    remembered = payload;
    (globalThis as { leaked?: unknown }).leaked = payload;
    return { ...seen, threadId };
  },
  /** Waits until the main thread sets the first slot of a shared buffer. */
  gate: async (payload) => {
    const flag = new Int32Array((payload as { gate: SharedArrayBuffer }).gate);
    // Atomics.waitAsync is ES2024; this project's lib stops at ES2023.
    const waitAsync = (
      Atomics as unknown as {
        waitAsync(
          array: Int32Array,
          index: number,
          value: number,
        ): { value: Promise<string> | string };
      }
    ).waitAsync;
    await waitAsync(flag, 0, 0).value;
    return 'open';
  },
  /**
   * The deliberately slow fixture: a synchronous loop that never gives the thread back. When the
   * payload has a `heartbeat` buffer, each turn of the loop adds 1 to its first slot, so a test
   * can tell whether the loop is still running.
   */
  slow: (payload) => {
    const buffer = (payload as { heartbeat?: SharedArrayBuffer } | null)?.heartbeat;
    const beat = buffer ? new Int32Array(buffer) : undefined;
    for (;;) if (beat) Atomics.add(beat, 0, 1);
  },
  /**
   * Returns at once but leaves a timer running that adds 1 to the first slot of the payload's
   * `heartbeat` buffer every 5 ms, so a test can tell whether the worker is still alive.
   */
  linger: (payload) => {
    const beat = new Int32Array((payload as { heartbeat: SharedArrayBuffer }).heartbeat);
    Atomics.add(beat, 0, 1);
    setInterval(() => Atomics.add(beat, 0, 1), 5);
    return 'returned';
  },
  /** Grows the heap until the worker's limit stops it. */
  memory: () => {
    const hoard: number[][] = [];
    for (;;) hoard.push(new Array<number>(1_000_000).fill(1));
  },
  /** An answer over the size the server sends. */
  tooLarge: () => serializeWithin('too long', 1),
  /** A worker that exits in the middle of a job. */
  crash: () => process.exit(3),
  /** A worker that dies of an uncaught error, which quotes the job's input, in the middle of a job. */
  throwsLater: (payload) => {
    setTimeout(() => {
      throw new TypeError(`unexpected token in ${String(payload)}`);
    }, 0);
    return new Promise(() => undefined);
  },
  throws: () => {
    throw new Error('the job failed');
  },
  /** Fails the way a compiler or formatter does: with its input in the message. */
  throwsInput: (payload) => {
    throw new TypeError(`unexpected token in ${String(payload)}`);
  },
};

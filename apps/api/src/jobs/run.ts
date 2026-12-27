import type { MessagePort } from 'node:worker_threads';
import { ResultTooLarge } from './result.ts';

/** What a job kind does. It gets the request's payload and keeps nothing afterwards. */
export type JobHandler = (payload: unknown) => unknown | Promise<unknown>;
export type JobHandlers = Record<string, JobHandler>;

/** What the pool tells a worker as it starts it. */
export interface WorkerData {
  /** The URL of the module whose `handlers` the worker runs. */
  handlers: string;
  /** A worker of this pool has been ready before, so this one can warm up with less. */
  replacement: boolean;
}

/**
 * Work a ready worker can do while it waits for a job, so that job is quicker. Each `yield` ends
 * a step. It runs only on built-in input, so it leaves nothing of a client's behind.
 */
export type WarmUp = () => AsyncGenerator<unknown, unknown>;

/** What the module named in `WorkerData.handlers` exports. */
export interface HandlersModule {
  handlers: JobHandlers;
  warmUp?: WarmUp;
}

/** Main thread to worker: the one job that worker will run. */
export interface JobMessage {
  id: number;
  kind: string;
  payload: unknown;
}

/** Main thread to worker, at most once: the worker is ready and has no job, so it may warm up. */
export interface IdleMessage {
  idle: true;
}

export type PoolMessage = JobMessage | IdleMessage;

/**
 * Worker to main thread. A job that fails reports a fixed message and nothing the handler threw:
 * errors from the compiler, the CSS parser and the formatter quote their input, and the message
 * ends up in Sentry. `tooLarge` marks the one failure that is the request's doing: an answer
 * over the size the server sends.
 */
export type ResultMessage =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; message: string; tooLarge?: true };

/** What every failed job reports, whatever it threw. */
export const JOB_FAILED = 'The job failed.';

/** Worker to main thread, once, when its handlers are loaded and it can take a job. */
export interface ReadyMessage {
  ready: true;
}

export type WorkerMessage = ReadyMessage | ResultMessage;

/** Runs one job against the handlers. Never rejects: a failure is a `ResultMessage`. */
export async function runJob(handlers: JobHandlers, job: JobMessage): Promise<ResultMessage> {
  try {
    const handler = Object.hasOwn(handlers, job.kind) ? handlers[job.kind] : undefined;
    if (!handler) return { id: job.id, ok: false, message: 'Unknown job kind.' };
    return { id: job.id, ok: true, result: await handler(job.payload) };
  } catch (error) {
    const failed = { id: job.id, ok: false, message: JOB_FAILED } as const;
    return error instanceof ResultTooLarge ? { ...failed, tooLarge: true } : failed;
  }
}

/**
 * Runs a warm-up's steps one at a time, giving the thread back after each, until it ends or
 * `stopped()` says so. A job that arrives during the warm-up waits for the step under way and no
 * more.
 */
export async function warmUpUntil(warmUp: WarmUp, stopped: () => boolean): Promise<void> {
  const steps = warmUp();
  try {
    while (!stopped()) {
      if ((await steps.next()).done) return;
      // Gives the thread back, so a job that arrived during the step is read before the next one.
      await new Promise((resolve) => setImmediate(resolve));
    }
  } finally {
    await steps.return(undefined);
  }
}

/**
 * Tells the main thread this worker is ready, then answers each job that arrives on the port.
 * Told it is idle, it runs `warmUp` until a job arrives.
 */
export function serve(port: MessagePort, handlers: JobHandlers, warmUp?: WarmUp): void {
  let jobArrived = false;
  port.on('message', (message: PoolMessage) => {
    if ('idle' in message) {
      if (!warmUp || jobArrived) return;
      void warmUpUntil(warmUp, () => jobArrived).catch(() => {
        // A warm-up that fails is a broken worker, like one whose handlers fail to load: end it,
        // and the pool backs off before it starts another. In a worker this ends the thread.
        process.exit(1);
      });
      return;
    }
    jobArrived = true;
    void runJob(handlers, message).then((result) => {
      try {
        port.postMessage(result);
      } catch {
        // The result can't be sent (it isn't cloneable): report a failure, not a dead worker.
        port.postMessage({
          id: message.id,
          ok: false,
          message: JOB_FAILED,
        } satisfies ResultMessage);
      }
    });
  });
  port.postMessage({ ready: true } satisfies ReadyMessage);
}

/**
 * The whole life of a pool worker: load the handlers module named in its data, then serve its
 * kinds (and its warm-up) on the port to the main thread.
 */
export async function startWorker(port: MessagePort | null, data: unknown): Promise<void> {
  if (!port) throw new Error('worker.ts runs inside a worker_threads worker');
  const { handlers, warmUp } = (await import((data as WorkerData).handlers)) as HandlersModule;
  serve(port, handlers, warmUp);
}

import { parentPort, workerData } from 'node:worker_threads';

/** What a job kind does. It gets the request's payload and keeps nothing afterwards. */
export type JobHandler = (payload: unknown) => unknown | Promise<unknown>;
export type JobHandlers = Record<string, JobHandler>;

/** Main thread to worker: one job at a time. */
export interface JobMessage {
  id: number;
  kind: string;
  payload: unknown;
}

/** Worker to main thread. A job that throws reports only the error's message. */
export type ResultMessage =
  { id: number; ok: true; result: unknown } | { id: number; ok: false; message: string };

const port = parentPort;
if (!port) throw new Error('worker.ts runs inside a worker_threads worker');

// The handlers are loaded once, when the worker starts. A job builds everything it needs from
// its own payload, and nothing here outlives it.
const { handlers } = (await import(String((workerData as { handlers: string }).handlers))) as {
  handlers: JobHandlers;
};

port.on('message', (job: JobMessage) => {
  void (async (): Promise<ResultMessage> => {
    try {
      const handler = Object.hasOwn(handlers, job.kind) ? handlers[job.kind] : undefined;
      if (!handler) return { id: job.id, ok: false, message: 'Unknown job kind.' };
      return { id: job.id, ok: true, result: await handler(job.payload) };
    } catch (error) {
      return { id: job.id, ok: false, message: error instanceof Error ? error.message : 'failed' };
    }
  })().then((message) => port.postMessage(message));
});

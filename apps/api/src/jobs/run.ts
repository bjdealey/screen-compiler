import type { MessagePort } from 'node:worker_threads';

/** What a job kind does. It gets the request's payload and keeps nothing afterwards. */
export type JobHandler = (payload: unknown) => unknown | Promise<unknown>;
export type JobHandlers = Record<string, JobHandler>;

/** Main thread to worker: the one job that worker will run. */
export interface JobMessage {
  id: number;
  kind: string;
  payload: unknown;
}

/** Worker to main thread. A job that throws reports only the error's message. */
export type ResultMessage =
  { id: number; ok: true; result: unknown } | { id: number; ok: false; message: string };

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
    return { id: job.id, ok: false, message: error instanceof Error ? error.message : 'failed' };
  }
}

/** Tells the main thread this worker is ready, then answers each job that arrives on the port. */
export function serve(port: MessagePort, handlers: JobHandlers): void {
  port.on('message', (job: JobMessage) => {
    void runJob(handlers, job).then((message) => port.postMessage(message));
  });
  port.postMessage({ ready: true } satisfies ReadyMessage);
}

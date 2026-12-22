import { parentPort, workerData } from 'node:worker_threads';
import { serve, type JobHandlers } from './run.ts';

// The entry point of a pool worker: load the handlers, then serve. The logic is in run.ts, where
// the tests reach it. The pool retires a worker after its one job, so nothing a job leaves behind
// (module or global state) is ever seen by another job, and so by another client.
const port = parentPort;
if (!port) throw new Error('worker.ts runs inside a worker_threads worker');

const { handlers } = (await import(String((workerData as { handlers: string }).handlers))) as {
  handlers: JobHandlers;
};
serve(port, handlers);

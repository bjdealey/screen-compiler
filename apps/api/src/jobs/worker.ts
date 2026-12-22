import { parentPort, workerData } from 'node:worker_threads';
import { startWorker } from './run.ts';

// The entry point of a pool worker. The logic is in run.ts, where the tests reach it. The pool
// retires a worker after its one job, so nothing a job leaves behind (module or global state) is
// ever seen by another job, and so by another client.
await startWorker(parentPort, workerData);

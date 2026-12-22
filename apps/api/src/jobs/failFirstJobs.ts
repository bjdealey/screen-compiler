import { mkdirSync } from 'node:fs';
import { handlers as testHandlers } from './testJobs.ts';

// A handlers module that fails to load for the first worker to claim `?marker=<directory>` and
// loads for every worker after it, for tests that need the pool to recover on its own.
const marker = new URL(import.meta.url).searchParams.get('marker');
if (!marker) throw new Error('failFirstJobs needs a ?marker=<directory> in its URL');
let first = true;
try {
  mkdirSync(marker);
} catch {
  first = false;
}
if (first) throw new Error('this handlers module fails to load, but only the first time');

export const handlers = testHandlers;

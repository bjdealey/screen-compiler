import { mkdirSync } from 'node:fs';
import { handlers as testHandlers } from './testJobs.ts';

// A handlers module that loads for the first worker to claim `?marker=<directory>` and fails for
// every worker after it, for tests that need one worker up and its replacement down.
const marker = new URL(import.meta.url).searchParams.get('marker');
if (!marker) throw new Error('flakyJobs needs a ?marker=<directory> in its URL');
try {
  mkdirSync(marker);
} catch {
  throw new Error('this handlers module fails to load, except for the first worker');
}

export const handlers = testHandlers;

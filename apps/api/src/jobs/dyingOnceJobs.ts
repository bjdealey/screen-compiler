import { mkdirSync } from 'node:fs';
import { handlers as testHandlers } from './testJobs.ts';

// A handlers module whose first worker (the one to claim `?marker=<directory>`) loads fine and then
// exits while idle, and whose later workers live on, for the pool's recovery tests.
const marker = new URL(import.meta.url).searchParams.get('marker');
if (!marker) throw new Error('dyingOnceJobs needs a ?marker=<directory> in its URL');
try {
  mkdirSync(marker);
  setTimeout(() => process.exit(3), 50);
} catch {
  // Not the first worker: stay up.
}

export const handlers = testHandlers;

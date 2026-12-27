import { handlers as testHandlers } from './testJobs.ts';

// A handlers module whose warm-up fails in its second step, for the pool's test that this ends
// the worker.
export async function* warmUp(): AsyncGenerator<void, void> {
  yield;
  throw new Error('the warm-up failed');
}

export const handlers = testHandlers;

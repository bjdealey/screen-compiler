import { handlers as testHandlers } from './testJobs.ts';
import type { JobHandlers } from './run.ts';

// A handlers module with a warm-up, for the pool's idle tests. The warm-up takes STEPS steps of
// about STEP_MS each, and the job kinds report how far it got.
export const STEPS = 100;
const STEP_MS = 10;

let state: 'not started' | 'started' | 'finished' | 'stopped' = 'not started';
let steps = 0;

export async function* warmUp(): AsyncGenerator<void, void> {
  state = 'started';
  try {
    for (let step = 0; step < STEPS; step += 1) {
      const until = performance.now() + STEP_MS;
      while (performance.now() < until) {
        // A step holds the thread, as a step of a real warm-up does.
      }
      steps += 1;
      yield;
    }
    state = 'finished';
  } finally {
    if (state === 'started') state = 'stopped';
  }
}

export const handlers: JobHandlers = {
  ...testHandlers,
  /** How far the warm-up got when this job arrived, and again after it has waited `payload` ms. */
  warmUpState: async (payload) => {
    const before = steps;
    await new Promise((resolve) => setTimeout(resolve, payload as number));
    return { state, before, after: steps };
  },
};

import { handlers as testHandlers } from './testJobs.ts';

// A handlers module that takes a known, long time to load (600 ms), for the test that the time
// limit counts from when the worker is ready and not from when the job was sent to it.
await new Promise((resolve) => setTimeout(resolve, 600));

export const handlers = testHandlers;

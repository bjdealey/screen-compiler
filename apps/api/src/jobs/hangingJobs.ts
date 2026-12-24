// A handlers module that never finishes loading, for the pool's startup-deadline tests. The
// interval keeps the worker's event loop alive, so the worker neither exits nor says it is ready.
setInterval(() => undefined, 1_000_000);
await new Promise<never>(() => undefined);
export const handlers = {};

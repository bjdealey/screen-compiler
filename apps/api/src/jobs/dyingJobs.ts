// A handlers module that loads fine and then exits while idle, for the pool's backoff tests.
setTimeout(() => process.exit(3), 50);
export const handlers = {};

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, test } from 'vitest';

// Whether a pool keeps the process alive can only be seen from outside the process. So each test
// here runs a script in a child Node process that creates a pool and never closes it.

const POOL = new URL('./pool.ts', import.meta.url).href;
const TEST_HANDLERS = new URL('./testJobs.ts', import.meta.url).href;

/** A child still running after this long is killed, and its test fails. */
const EXIT_DEADLINE_MS = 20_000;

/** Runs `body` with `pool` in scope. Resolves with what it printed once the process has exited. */
async function runUnclosed(body: string): Promise<string> {
  // `import()` in a plain script, not `--input-type=module`: workers inherit that flag and then
  // fail to start, which would let the process exit for the wrong reason.
  const script = `
    import(${JSON.stringify(POOL)}).then(({ WorkerPool }) => {
      const pool = new WorkerPool({ handlers: new URL(${JSON.stringify(TEST_HANDLERS)}) });
      ${body}
    });
  `;
  const { stdout } = await promisify(execFile)(process.execPath, ['--eval', script], {
    timeout: EXIT_DEADLINE_MS,
  });
  return stdout;
}

describe('a pool that is never closed', () => {
  const timeout = EXIT_DEADLINE_MS + 5_000;

  test('lets the process exit when it has no job', { timeout }, async () => {
    await expect(runUnclosed('')).resolves.toBe('');
  });

  test('lets the process exit once its workers are warm', { timeout }, async () => {
    const body = `
      const poll = setInterval(() => {
        if (!pool.warm) return;
        clearInterval(poll);
        process.stdout.write('warm');
      }, 5);
    `;
    await expect(runUnclosed(body)).resolves.toBe('warm');
  });

  test(
    'holds the process until a job given to a starting worker is answered',
    { timeout },
    async () => {
      const body = `pool.run('a', 'echo', 'answered').then((v) => process.stdout.write(v));`;
      await expect(runUnclosed(body)).resolves.toBe('answered');
    },
  );

  // The second job has no worker until the first one's has exited and been replaced.
  test(
    'holds the process while a job waits for a used worker to exit and be replaced',
    { timeout },
    async () => {
      const body = `
        for (const client of ['a', 'b', 'c']) {
          pool.run(client, 'echo', client).then((v) => process.stdout.write(v));
        }
      `;
      await expect(runUnclosed(body)).resolves.toMatch(/^(?=.*a)(?=.*b)(?=.*c).{3}$/);
    },
  );

  test('lets the process exit after a payload that cannot be sent', { timeout }, async () => {
    const body = `pool.run('a', 'echo', () => 0).catch(() => process.stdout.write('refused'));`;
    await expect(runUnclosed(body)).resolves.toBe('refused');
  });
});

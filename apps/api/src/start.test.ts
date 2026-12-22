import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

// Railway runs `node apps/api/src/index.ts` from the repo root. Node strips the types but doesn't
// resolve an extensionless import, so a bad one only shows up when the real entry starts (#59).
test('the entry starts under plain Node and answers /healthz', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ['apps/api/src/index.ts'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), SENTRY_DSN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk));
  const exited = new Promise<never>((_, reject) =>
    child.once('exit', (code) =>
      reject(new Error(`exited with ${code} before listening:\n${output}`)),
    ),
  );

  try {
    const healthy = (async () => {
      for (;;) {
        try {
          return await fetch(`http://127.0.0.1:${port}/healthz`);
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
    })();
    const response = await Promise.race([healthy, exited]);
    expect(response.status).toBe(200);
  } finally {
    child.removeAllListeners('exit');
    child.kill();
  }
}, 20_000);

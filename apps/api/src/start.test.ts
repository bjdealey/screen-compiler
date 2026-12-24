import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
// It also proves the workers load under plain Node: /healthz is 200 only once they have.
test('the entry starts under plain Node and answers /healthz', async () => {
  const port = await freePort();
  // Stands in for the editor build, which `pnpm test` doesn't make.
  const webDist = mkdtempSync(join(tmpdir(), 'start-web-dist-'));
  writeFileSync(join(webDist, 'index.html'), '<!doctype html>');
  writeFileSync(join(webDist, 'preview.html'), '<!doctype html>');
  const child = spawn(process.execPath, ['apps/api/src/index.ts'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), SENTRY_DSN: '', WEB_DIST: webDist },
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
          const answer = await fetch(`http://127.0.0.1:${port}/healthz`);
          // 503 means it is listening and the workers are still warming up.
          if (answer.status !== 503) return answer;
        } catch {
          // Not listening yet.
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    })();
    const response = await Promise.race([healthy, exited]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ok', checks: { workers: true } });
  } finally {
    child.removeAllListeners('exit');
    child.kill();
    rmSync(webDist, { recursive: true, force: true });
  }
}, 20_000);

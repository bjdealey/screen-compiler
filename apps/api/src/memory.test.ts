import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  LIMITS,
  type AnalyzeRequest,
} from '@screen-compiler/shared';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));

// The server runs on the Node this test runs on: the one package.json's devEngines names, which
// Railway and pnpm both take. Node 26 doesn't fit: two busy workers alone are near the budget, and
// it holds on to their memory after they exit.
/** CONSTRAINTS.md, "Memory". */
const BUDGET_BYTES = 512 * 1024 * 1024;

// Loaded into the server ahead of its entry: answers the test with the process's peak resident
// memory, which the operating system keeps, so no spike is missed between two samples.
const REPORT_PEAK = `data:text/javascript,${encodeURIComponent(`
  import { isMainThread } from 'node:worker_threads';
  if (isMainThread) process.on('message', () => process.send(process.resourceUsage().maxRSS * 1024));
`)}`;

// What Railway sets for the server: Railpack's deploy.variables. They tune glibc's malloc, which
// reads them only as a process starts, so this server has to start with them too.
const { deploy } = JSON.parse(
  readFileSync(new URL('../../../railpack.json', import.meta.url), 'utf8'),
) as {
  deploy: { variables: Record<string, string> };
};

/** As many files as the API takes, filling its body limit with components to type-check. */
function atTheLimits(tone: string): string {
  const bytesPerFile = 16_200;
  const request: AnalyzeRequest = { files: [], assetPaths: [], aliases: [] };
  for (let file = 0; file < LIMITS.maxTextFiles; file += 1) {
    let content = "import type { ReactNode } from 'react';\n";
    for (let i = 0; content.length < bytesPerFile; i += 1) {
      content += `
export interface Props${file}_${i} { title: string; count?: number; tone?: 'info' | '${tone}'; children?: ReactNode; }
export function Card${file}_${i}({ title, count = ${i}, tone = 'info', children }: Props${file}_${i}) {
  const rows = [1, 2, 3].map((n) => <li key={n}>{title} {n * count}</li>);
  return <section data-tone={tone}><h2>{title}</h2><ul>{rows}</ul>{children}</section>;
}
`;
    }
    request.files.push({ kind: 'source', path: `src/components/File${file}.tsx`, content });
  }
  return JSON.stringify(request);
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('the server stays under 512 MB resident with two at-the-limits jobs running', async () => {
  const bodies = [atTheLimits('warn'), atTheLimits('note')];
  for (const body of bodies) {
    expect(Buffer.byteLength(body)).toBeGreaterThan(0.9 * LIMITS.maxBodyBytes);
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(LIMITS.maxBodyBytes);
  }
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', REPORT_PEAK, 'apps/api/src/index.ts'], {
    cwd: root,
    env: {
      ...process.env,
      ...deploy.variables,
      PORT: String(port),
      // The SDK runs, as it does in production, so it counts against the budget. Nothing
      // listens at this address, so no event leaves the machine.
      SENTRY_DSN: 'http://key@127.0.0.1:9/1',
    },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });

  /** Both workers are loaded: the next jobs run at once. */
  const warm = async () => {
    for (;;) {
      const health = (await fetch(`${url}/healthz`)
        .then((res) => res.json())
        .catch(() => undefined)) as { checks: { workers: boolean } } | undefined;
      if (health?.checks.workers) return;
      await sleep(100);
    }
  };
  const analyze = async (body: string, client: number) => {
    const res = await fetch(`${url}/api/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [CONTRACT_HEADER]: String(CONTRACT_VERSION),
        'X-Forwarded-For': `203.0.113.${client}`,
      },
      body,
    });
    const answer = (await res.json()) as { error?: { code: string; details?: { reason: string } } };
    // Such a job may be too big for its worker or too slow for this machine. It must still have
    // run: any other answer means this test loaded nothing into memory.
    if (res.status === 200) return;
    expect(answer.error?.code).toBe('WORK_LIMIT_EXCEEDED');
    expect(['memory', 'time']).toContain(answer.error?.details?.reason);
  };

  try {
    await warm();
    // Twice, so the second pair runs on replacements for the first pair's workers.
    await Promise.all(bodies.map(analyze));
    await Promise.all(bodies.map(analyze));
    await warm();

    const peak = await new Promise<number>((resolve) => {
      child.once('message', (bytes) => resolve(bytes as number));
      child.send('peak');
    });
    expect(peak).toBeLessThan(BUDGET_BYTES);
  } finally {
    child.kill();
  }
}, 90_000);

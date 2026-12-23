// TEMPORARY (#104): prints where the server's memory goes on CI's Linux. Removed before review.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTRACT_HEADER, CONTRACT_VERSION, type AnalyzeRequest } from '@screen-compiler/shared';
import { test } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));

const REPORT = `data:text/javascript,${encodeURIComponent(`
  import { isMainThread } from 'node:worker_threads';
  import { readFileSync } from 'node:fs';
  if (isMainThread) process.on('message', () => {
    let proc = '';
    try {
      proc = readFileSync('/proc/self/status', 'utf8').split('\\n')
        .filter((l) => /^(VmRSS|VmHWM|RssAnon|RssFile|Threads)/.test(l))
        .map((l) => l.replace(/\\s+/g, '')).join(' ');
    } catch {}
    process.send({ peak: process.resourceUsage().maxRSS * 1024, rss: process.memoryUsage.rss(), proc, version: process.version });
  });
`)}`;

function body(tone: string, bytesPerFile: number): string {
  const request: AnalyzeRequest = { files: [], assetPaths: [], aliases: [] };
  for (let file = 0; file < 300; file += 1) {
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
  new Promise<number>((resolve) => {
    const probe = createServer();
    probe.listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const mb = (bytes: number) => Math.round(bytes / 1048576);

async function measure(name: string, env: Record<string, string>, flags: string[], node: string) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(node, [...flags, '--import', REPORT, 'apps/api/src/index.ts'], {
    cwd: root,
    env: { ...process.env, ...env, PORT: String(port), SENTRY_DSN: '' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const warm = async () => {
    for (;;) {
      const health = (await fetch(`${url}/healthz`)
        .then((res) => res.json())
        .catch(() => undefined)) as { checks: { workers: boolean } } | undefined;
      if (health?.checks.workers) return;
      await sleep(100);
    }
  };
  const ask = () =>
    new Promise<{ peak: number; rss: number; proc: string; version: string }>((resolve) => {
      child.once('message', (message) => resolve(message as never));
      child.send('report');
    });
  const analyze = async (text: string, client: number) => {
    const res = await fetch(`${url}/api/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [CONTRACT_HEADER]: String(CONTRACT_VERSION),
        'X-Forwarded-For': `203.0.113.${client}`,
      },
      body: text,
    });
    await res.text();
    return res.status;
  };
  const lines: string[] = [];
  const report = async (label: string) => {
    const m = await ask();
    lines.push(
      `DIAG ${name} ${label}: rss ${mb(m.rss)} peak ${mb(m.peak)} ${m.proc} ${m.version} cpus ${cpus().length}`,
    );
  };
  try {
    await warm();
    await sleep(1000);
    await report('idle');
    const bodies = [body('warn', 16_200), body('note', 16_200)];
    for (let round = 0; round < 2; round += 1) {
      const started = Date.now();
      const statuses = await Promise.all(bodies.map(analyze));
      await report(`round ${round} ${statuses.join(',')} ${Date.now() - started}ms`);
    }
    await warm();
    await sleep(2000);
    await report('after');
  } finally {
    child.kill();
    process.stderr.write(`${lines.join('\n')}\n`);
  }
}

// Workers alone, without the server: what each stage costs, under the old and the new limits.
const PROBE = `
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
const [root, name, limits, bodyFile] = process.argv.slice(2);
const url = (p) => pathToFileURL(root + '/' + p).href;
const rss = () => Math.round(process.memoryUsage.rss() / 1048576);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = ['bare ' + rss()];
await import(url('apps/api/src/app.ts')); out.push('app ' + rss());
const spawn = () => new Promise((resolve) => {
  const w = new Worker(new URL(url('apps/api/src/jobs/worker.ts')), { workerData: { handlers: url('apps/api/src/jobs/handlers.ts') }, resourceLimits: JSON.parse(limits) });
  w.once('message', () => resolve(w)); w.on('error', () => {});
});
const a = await spawn(); await sleep(500); out.push('idle1 ' + rss());
const b = await spawn(); await sleep(500); out.push('idle2 ' + rss());
const text = readFileSync(bodyFile, 'utf8');
await Promise.all([a, b].map((w) => new Promise((r) => { w.once('message', r); w.once('exit', r); w.postMessage({ id: 1, kind: 'analyze', payload: JSON.parse(text) }); })));
out.push('peak ' + Math.round(process.resourceUsage().maxRSS / 1024));
await Promise.all([a, b].map((w) => w.threadId === -1 ? 0 : w.terminate())); await sleep(1000); out.push('gone ' + rss());
process.stdout.write('DIAG probe ' + name + ' ' + process.version + ': ' + out.join(' | ') + '\\n');
process.exit(0);
`;

test('diagnostic', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'diag-'));
  execFileSync(
    'npm',
    ['install', '--no-save', '--no-audit', '--no-fund', '--prefix', directory, 'node@26'],
    {
      stdio: 'ignore',
    },
  );
  const node26 = join(directory, 'node_modules/node/bin/node');
  const probe = join(directory, 'probe.mjs');
  writeFileSync(probe, PROBE);
  const bodyFile = join(directory, 'body.json');
  writeFileSync(bodyFile, body('warn', 16_200));

  const trim = {
    MALLOC_ARENA_MAX: '2',
    MALLOC_TRIM_THRESHOLD_: '131072',
    MALLOC_MMAP_THRESHOLD_: '131072',
  };
  const limits =
    '{"maxOldGenerationSizeMb":160,"maxYoungGenerationSizeMb":16,"codeRangeSizeMb":64}';
  const small = join(directory, 'small.json');
  writeFileSync(small, body('warn', 1_000));
  const timed = join(directory, 'timed.mjs');
  writeFileSync(
    timed,
    PROBE.replace(
      'await Promise.all([a, b].map((w) => new',
      'const started = Date.now();\nawait Promise.all([a, b].map((w) => new',
    ).replace(
      "out.push('peak '",
      "out.push('job ' + (Date.now() - started) + 'ms');\nout.push('peak '",
    ),
  );
  for (let repeat = 0; repeat < 2; repeat += 1) {
    for (const [name, flags] of [
      ['plain', []],
      ['optsize', ['--optimize-for-size']],
    ] as const) {
      const out = execFileSync(
        process.execPath,
        [...flags, timed, root, `small-${name}`, limits, small],
        {
          env: { ...process.env, ...trim },
          encoding: 'utf8',
        },
      );
      process.stderr.write(
        out
          .split('\n')
          .filter((l) => l.startsWith('DIAG'))
          .join('\n') + '\n',
      );
    }
  }
  for (let repeat = 0; repeat < 3; repeat += 1) {
    await measure(`shipped-${repeat}`, trim, [], process.execPath);
    await measure(
      `node26-${repeat}`,
      trim,
      ['--no-memory-pool', '--no-memory-pool-share-memory-on-teardown'],
      node26,
    );
  }
}, 500_000);

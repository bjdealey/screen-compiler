import { resolve } from 'node:path';
import { build, type Rolldown } from 'vite';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(import.meta.dirname, '../..');

async function buildWeb(): Promise<Rolldown.OutputChunk[] & { assets: string[] }> {
  const result = await build({
    root: webRoot,
    configFile: resolve(webRoot, 'vite.config.ts'),
    logLevel: 'silent',
    build: { write: false },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : [],
  );
  const chunks = outputs.filter((o): o is Rolldown.OutputChunk => o.type === 'chunk');
  return Object.assign(chunks, {
    assets: outputs.filter((o) => o.type === 'asset').map((o) => o.fileName),
  });
}

const TAILWIND_RUNTIME = /[\\/]@tailwindcss[\\/]browser[\\/]/;

// Whether the chunk called `file` is the one that holds the Tailwind runtime.
const isTailwind = (file: string, chunks: Rolldown.OutputChunk[]): boolean =>
  chunks.some((c) => c.fileName === file && c.moduleIds.some((id) => TAILWIND_RUNTIME.test(id)));

// The entry chunk and every chunk it reaches through static imports.
function reachableFrom(entry: Rolldown.OutputChunk, chunks: Rolldown.OutputChunk[]) {
  const byFile = new Map(chunks.map((c) => [c.fileName, c]));
  const seen = new Set<Rolldown.OutputChunk>();
  const visit = (chunk: Rolldown.OutputChunk): void => {
    if (seen.has(chunk)) return;
    seen.add(chunk);
    for (const file of chunk.imports) {
      const next = byFile.get(file);
      if (next) visit(next);
    }
  };
  visit(entry);
  return [...seen];
}

describe('the preview bundle', () => {
  it('is emitted as preview.html, and does not contain Sentry', async () => {
    const chunks = await buildWeb();
    expect(chunks.assets).toContain('preview.html');

    const entry = chunks.find((c) => c.isEntry && c.name === 'preview');
    expect(entry, 'a chunk for the preview entry').toBeDefined();
    const reached = reachableFrom(entry!, chunks);
    const moduleIds = reached.flatMap((c) => c.moduleIds);
    expect(moduleIds.length).toBeGreaterThan(0);
    expect(moduleIds.filter((id) => /[\\/]@sentry[\\/]|[\\/]src[\\/]sentry\.ts/.test(id))).toEqual(
      [],
    );
    // Dynamic imports are not in `imports`: the only one allowed is the Tailwind runtime.
    expect(reached.flatMap((c) => c.dynamicImports).filter((f) => !isTailwind(f, chunks))).toEqual(
      [],
    );
  }, 30_000);

  it('keeps the Tailwind runtime in a chunk of its own, loaded only on demand', async () => {
    const chunks = await buildWeb();
    const entry = chunks.find((c) => c.isEntry && c.name === 'preview');
    expect(entry).toBeDefined();
    const runtime = chunks.filter((c) => c.moduleIds.some((id) => TAILWIND_RUNTIME.test(id)));
    expect(runtime.length).toBeGreaterThan(0);
    // Not reachable by static imports, so it doesn't count against the 150 kB budget...
    const reached = reachableFrom(entry!, chunks);
    for (const chunk of runtime) expect(reached).not.toContain(chunk);
    // ...and it is reached by a dynamic import, from the preview entry.
    expect(reached.flatMap((c) => c.dynamicImports)).toEqual(
      expect.arrayContaining(runtime.map((c) => c.fileName)),
    );
    // The editor never loads it.
    const editor = chunks.find((c) => c.isEntry && c.name === 'main');
    const editorIds = reachableFrom(editor!, chunks).flatMap((c) => c.moduleIds);
    expect(editorIds.filter((id) => TAILWIND_RUNTIME.test(id))).toEqual([]);
  }, 30_000);

  it('the check can see Sentry: the editor bundle contains it', async () => {
    const chunks = await buildWeb();
    const editor = chunks.find((c) => c.isEntry && c.name === 'main');
    const preview = chunks.find((c) => c.isEntry && c.name === 'preview');
    expect(editor && preview).toBeTruthy();
    const editorIds = reachableFrom(editor!, chunks).flatMap((c) => c.moduleIds);
    // Sanity check that the matcher can see Sentry at all: the editor does import it.
    expect(editorIds.some((id) => /[\\/]@sentry[\\/]/.test(id))).toBe(true);
  }, 30_000);
});

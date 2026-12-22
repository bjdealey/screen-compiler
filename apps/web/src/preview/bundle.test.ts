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
    // Dynamic imports are not in `imports`: no chunk may be reached that way either.
    expect(reached.flatMap((c) => c.dynamicImports)).toEqual([]);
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

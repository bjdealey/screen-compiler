import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PREVIEW_PACKAGES } from '@screen-compiler/shared';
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

// The budget script that CI runs after `pnpm build`. The test uses its own functions, so the two
// can't disagree about which chunk is the Tailwind runtime.
interface BundleSize {
  BUDGETS: { page: string; limit: number }[];
  isTailwindRuntime: (key: string, chunk: { file: string; src?: string }) => boolean;
  reachableChunks: (
    manifest: Record<string, { file: string; src?: string }>,
    entry: string,
  ) => { files: string[]; tailwind: string[]; missing: string[] };
  check: (dist: string) => { ok: boolean; lines: string[] };
}
const bundleSize = (await import(
  pathToFileURL(resolve(import.meta.dirname, '../../../../scripts/bundle-size.mjs')).href
)) as BundleSize;

/** Builds the web app into a folder of its own, runs `fn` with it, and removes it. */
async function withBuiltDist<T>(fn: (dist: string) => Promise<T> | T): Promise<T> {
  const dist = await mkdtemp(join(tmpdir(), 'preview-bundle-'));
  // Vitest sets NODE_ENV=test, which makes React's development build the one that is bundled. The
  // budget is for the production build that `pnpm build` makes.
  const nodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build({
      root: webRoot,
      configFile: resolve(webRoot, 'vite.config.ts'),
      logLevel: 'silent',
      build: { outDir: dist, emptyOutDir: true },
    });
    return await fn(dist);
  } finally {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
    await rm(dist, { recursive: true, force: true });
  }
}

const PACKAGE_LOADERS = /[\\/]src[\\/]preview[\\/]packageLoaders\.ts$/;
const TAILWIND_RUNTIME = /[\\/]@tailwindcss[\\/]browser[\\/]/;

// Whether the chunk called `file` is exactly the Tailwind runtime: every module in it comes from
// @tailwindcss/browser, and it imports nothing of its own. A chunk that held the runtime and
// anything else (Sentry, say) is not exempt.
const isTailwind = (file: string, chunks: Rolldown.OutputChunk[]): boolean =>
  chunks.some(
    (c) =>
      c.fileName === file &&
      c.moduleIds.length > 0 &&
      c.moduleIds.every((id) => TAILWIND_RUNTIME.test(id)) &&
      c.imports.length === 0 &&
      c.dynamicImports.length === 0,
  );

// The entry chunk and every chunk it reaches through static imports, and with `dynamic` through
// dynamic ones too.
function reachableFrom(
  entry: Rolldown.OutputChunk,
  chunks: Rolldown.OutputChunk[],
  dynamic = false,
) {
  const byFile = new Map(chunks.map((c) => [c.fileName, c]));
  const seen = new Set<Rolldown.OutputChunk>();
  const visit = (chunk: Rolldown.OutputChunk): void => {
    if (seen.has(chunk)) return;
    seen.add(chunk);
    for (const file of [...chunk.imports, ...(dynamic ? chunk.dynamicImports : [])]) {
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
    const dynamic = reached.flatMap((c) => c.dynamicImports);
    // Everything loaded on demand is scanned for Sentry too, so no exemption hides it.
    const moduleIds = reachableFrom(entry!, chunks, true).flatMap((c) => c.moduleIds);
    expect(moduleIds.length).toBeGreaterThan(0);
    expect(moduleIds.filter((id) => /[\\/]@sentry[\\/]|[\\/]src[\\/]sentry\.ts/.test(id))).toEqual(
      [],
    );
    // One React for the preview and the packages it loads: two would break every hook.
    const react = moduleIds.filter((id) => /[\\/]react[\\/]cjs[\\/]react\.\w+\.js/.test(id));
    expect(react).toHaveLength(1);
    // Dynamic imports are not in `imports`: the only ones allowed are the Tailwind runtime and the
    // loaders of the packages the preview has for uploaded components.
    const loaders = chunks.find((c) => PACKAGE_LOADERS.test(c.facadeModuleId ?? ''));
    expect(loaders, 'a chunk for the package loaders').toBeDefined();
    expect(dynamic.filter((f) => !isTailwind(f, chunks) && f !== loaders!.fileName)).toEqual([]);
  }, 30_000);

  it('keeps the Tailwind runtime out of the preview budget, loaded only on demand', async () => {
    await withBuiltDist(async (dist) => {
      const manifest = JSON.parse(
        readFileSync(join(dist, '.vite/manifest.json'), 'utf8'),
      ) as Record<string, { file: string; src?: string }>;
      // The way the budget script tells chunks apart: by the manifest's `src` or key.
      const runtime = Object.entries(manifest).filter(([key, chunk]) =>
        bundleSize.isTailwindRuntime(key, chunk),
      );
      expect(runtime.length, 'a manifest entry for @tailwindcss/browser').toBeGreaterThan(0);

      const preview = bundleSize.reachableChunks(manifest, 'preview.html');
      expect(preview.missing).toEqual([]);
      expect(preview.tailwind.sort()).toEqual(runtime.map(([, chunk]) => chunk.file).sort());
      for (const [, chunk] of runtime) expect(preview.files).not.toContain(chunk.file);
      // The editor never reaches it.
      expect(bundleSize.reachableChunks(manifest, 'index.html').tailwind).toEqual([]);

      // And the budget itself passes: the preview, runtime left out, is within its limit.
      const result = bundleSize.check(dist);
      expect(result.lines.some((line) => /preview.*kB gzipped/.test(line))).toBe(true);
      expect(result.ok, result.lines.join('\n')).toBe(true);
    });
  }, 60_000);

  it('holds nothing of the editor’s design: no stylesheet, no src/ui, no Base UI', async () => {
    const chunks = await buildWeb();
    // The preview has packages like these for uploaded components, fetched only when one needs them.
    const packages = new Set(PREVIEW_PACKAGES.map((name) => /^@[^/]+|^[^/]+/.exec(name)![0]));
    const DESIGN = new RegExp(
      `[\\\\/]src[\\\\/]ui[\\\\/]|[\\\\/]node_modules[\\\\/](?:${[...packages].join('|')})[\\\\/]`,
    );
    for (const name of packages) expect(`/node_modules/${name}/x.js`).toMatch(DESIGN);
    const idsOf = (name: string) => {
      const entry = chunks.find((c) => c.isEntry && c.name === name);
      expect(entry, `a chunk for the ${name} entry`).toBeDefined();
      return reachableFrom(entry!, chunks).flatMap((c) => c.moduleIds);
    };
    expect(idsOf('preview').filter((id) => DESIGN.test(id))).toEqual([]);
    // The matcher can see the design: the editor holds it.
    const editor = idsOf('main');
    expect(editor.some((id) => /[\\/]src[\\/]ui[\\/]button\.tsx/.test(id))).toBe(true);
    expect(editor.some((id) => /[\\/]@base-ui[\\/]/.test(id))).toBe(true);

    await withBuiltDist((dist) => {
      const STYLESHEET = /<link[^>]*rel="stylesheet"/;
      expect(readFileSync(join(dist, 'preview.html'), 'utf8')).not.toMatch(STYLESHEET);
      expect(readFileSync(join(dist, 'index.html'), 'utf8')).toMatch(STYLESHEET);
      const manifest = JSON.parse(
        readFileSync(join(dist, '.vite/manifest.json'), 'utf8'),
      ) as Record<string, { css?: string[] }>;
      expect(manifest['preview.html']?.css ?? []).toEqual([]);
    });
  }, 60_000);

  it('ships the design’s tokens, with editor.css below Tailwind’s utilities', async () => {
    await withBuiltDist((dist) => {
      const css = readdirSync(join(dist, 'assets'))
        .filter((file) => file.endsWith('.css'))
        .map((file) => readFileSync(join(dist, 'assets', file), 'utf8'))
        .join('\n');
      // The order of the layers is the order they are first named in.
      const names = [...css.matchAll(/@layer ([\w-, ]+)/g)].flatMap((m) => m[1]!.split(/, ?/));
      expect([...new Set(names)].filter((n) => n !== 'properties')).toEqual([
        'theme',
        'base',
        'components',
        'utilities',
      ]);
      const components = css.indexOf('@layer components{');
      const utilities = css.indexOf('@layer utilities{');
      expect(components).toBeGreaterThan(-1);
      expect(css.indexOf('.editor-header')).toBeGreaterThan(components);
      expect(css.lastIndexOf('.editor-header')).toBeLessThan(utilities);
      // The overrides of coss's tokens, and its corners in place of Tailwind's.
      expect(css).toContain('--input:var(--color-neutral-500)');
      expect(css).toContain('--ring:var(--color-blue-600)');
      expect(css).toContain('--destructive:var(--color-red-600)');
      expect(css).toMatch(/\.rounded-lg\{border-radius:var\(--radius\)\}/);
      expect(css).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^}]*transition-duration:0s/);
    });
  }, 60_000);

  // The design's own limit, inside the 250 kB budget (spec/SPEC-editor-design.md).
  it('leaves the editor’s initial JS at or under 215 kB gzipped', async () => {
    await withBuiltDist((dist) => {
      const line = bundleSize.check(dist).lines.find((l) => l.includes('editor (/)'));
      const size = Number(/([\d.]+) kB gzipped/.exec(line ?? '')?.[1]);
      expect(size, line).toBeGreaterThan(0);
      expect(size, line).toBeLessThanOrEqual(215);
    });
  }, 60_000);

  // With no icon named, a browser asks for /favicon.ico when the page is opened directly. The
  // preview's policy (img-src data: blob:) blocks that, and Firefox logs it as a console error.
  it('names an empty data: icon in its head, so no /favicon.ico is asked for', async () => {
    await withBuiltDist((dist) => {
      const html = readFileSync(join(dist, 'preview.html'), 'utf8');
      const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1];
      expect(head).toContain('<link rel="icon" href="data:," />');
    });
  }, 60_000);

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

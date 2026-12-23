import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { check, initialScripts, isTailwindRuntime, KB, reachableChunks } from './bundle-size.mjs';

describe('initialScripts', () => {
  test('finds scripts and modulepreloads, not stylesheets or other origins', () => {
    const html = `<!doctype html><head>
      <script type="module" crossorigin src="/assets/index-abc.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/vendor-def.js">
      <link rel="stylesheet" href="/assets/index.css">
      <script src="https://cdn.example.test/x.js"></script>
      <script>inline()</script>
    </head>`;
    expect(initialScripts(html)).toEqual(['assets/index-abc.js', 'assets/vendor-def.js']);
  });
});

const TAILWIND_SRC =
  'node_modules/.pnpm/@tailwindcss+browser@4.1.0/node_modules/@tailwindcss/browser/dist/index.global.js';

describe('isTailwindRuntime', () => {
  test('goes by the module the chunk was built from, not its file name', () => {
    expect(isTailwindRuntime('x', { file: 'assets/a.js', src: TAILWIND_SRC })).toBe(true);
    expect(isTailwindRuntime('x', { file: 'assets/tailwind-merge-abc.js' })).toBe(false);
    expect(
      isTailwindRuntime('node_modules/tailwind-merge/index.js', {
        file: 'assets/tailwind-merge-abc.js',
        src: 'node_modules/tailwind-merge/index.js',
      }),
    ).toBe(false);
  });
});

describe('reachableChunks', () => {
  test('follows static and dynamic imports and sets the Tailwind runtime apart', () => {
    const manifest = {
      'preview.html': { file: 'assets/p.js', imports: ['_s'], dynamicImports: ['dyn', 'tw'] },
      _s: { file: 'assets/s.js' },
      dyn: { file: 'assets/dyn.js', dynamicImports: ['preview.html'] },
      tw: { file: 'assets/tw.js', src: TAILWIND_SRC, imports: ['_only-tw'] },
      '_only-tw': { file: 'assets/only-tw.js' },
    };
    expect(reachableChunks(manifest, 'preview.html')).toEqual({
      files: ['assets/p.js', 'assets/s.js', 'assets/dyn.js'],
      tailwind: ['assets/tw.js'],
      packages: [],
      missing: [],
    });
  });

  test("sets apart what only the preview's package loaders reach", () => {
    const loaders = 'src/preview/packageLoaders.ts';
    const manifest = {
      'preview.html': { file: 'assets/p.js', dynamicImports: [loaders, 'own'] },
      own: { file: 'assets/own.js', src: 'src/own.ts', imports: ['_shared'] },
      _shared: { file: 'assets/shared.js' },
      [loaders]: { file: 'assets/loaders.js', src: loaders, dynamicImports: ['_lib'] },
      _lib: { file: 'assets/lib.js', imports: ['_shared', '_only-lib'] },
      '_only-lib': { file: 'assets/only-lib.js' },
    };
    // The page reaches `_shared` on its own as well, so it stays with the page.
    expect(reachableChunks(manifest, 'preview.html')).toEqual({
      files: ['assets/p.js', 'assets/own.js', 'assets/shared.js'],
      tailwind: [],
      packages: ['assets/loaders.js', 'assets/lib.js', 'assets/only-lib.js'],
      missing: [],
    });
  });
});

/** @param {Record<string, string | Buffer>} files */
function dist(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'bundle-size-'));
  mkdirSync(path.join(dir, 'assets'));
  mkdirSync(path.join(dir, '.vite'));
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  return dir;
}

const page = (...scripts) =>
  `<html><head>${scripts.map((s) => `<script type="module" src="/assets/${s}"></script>`).join('')}</head></html>`;

describe('check', () => {
  test('passes small bundles, and skips a preview that is not built yet', () => {
    const dir = dist({ 'index.html': page('a.js'), 'assets/a.js': 'console.log(1)' });
    const { ok, lines } = check(dir);
    expect(ok).toBe(true);
    expect(lines.join('\n')).toMatch(/skip preview/);
  });

  test('fails an editor over 250 kB gzipped', () => {
    // Random bytes don't compress, so the gzipped size is about the file size.
    const dir = dist({ 'index.html': page('big.js'), 'assets/big.js': randomBytes(251 * KB) });
    const { ok, lines } = check(dir);
    expect(ok).toBe(false);
    expect(lines.join('\n')).toMatch(/FAIL editor/);
  });

  test('counts a Tailwind-named chunk the editor loads', () => {
    const dir = dist({
      'index.html': page('a.js', 'tailwind-merge-abc.js'),
      'assets/a.js': 'x',
      'assets/tailwind-merge-abc.js': randomBytes(251 * KB),
    });
    const { ok, lines } = check(dir);
    expect(ok).toBe(false);
    expect(lines.join('\n')).toMatch(/FAIL editor/);
  });

  describe('preview', () => {
    /**
     * @param {Record<string, unknown>} manifest
     * @param {Record<string, Buffer | string>} chunks
     */
    const withPreview = (manifest, chunks) =>
      dist({
        'index.html': page('a.js'),
        'assets/a.js': 'x',
        'preview.html': page('p.js'),
        '.vite/manifest.json': JSON.stringify(manifest),
        ...chunks,
      });
    const entry = { file: 'assets/p.js', src: 'preview.html', isEntry: true };

    test('fails over 150 kB of initial JS', () => {
      const dir = withPreview({ 'preview.html': entry }, { 'assets/p.js': randomBytes(151 * KB) });
      expect(check(dir).ok).toBe(false);
    });

    test('counts a chunk the preview loads with a dynamic import', () => {
      const manifest = {
        'preview.html': { ...entry, dynamicImports: ['src/loader.ts'] },
        'src/loader.ts': { file: 'assets/loader.js', src: 'src/loader.ts' },
      };
      const dir = withPreview(manifest, {
        'assets/p.js': randomBytes(10 * KB),
        'assets/loader.js': randomBytes(151 * KB),
      });
      const { ok, lines } = check(dir);
      expect(ok).toBe(false);
      expect(lines.join('\n')).toMatch(/FAIL preview/);
    });

    test('passes when that chunk is the Tailwind runtime', () => {
      const manifest = {
        'preview.html': { ...entry, dynamicImports: [TAILWIND_SRC] },
        [TAILWIND_SRC]: { file: 'assets/tw.js', src: TAILWIND_SRC },
      };
      const dir = withPreview(manifest, {
        'assets/p.js': randomBytes(100 * KB),
        'assets/tw.js': randomBytes(300 * KB),
      });
      expect(check(dir).ok).toBe(true);
    });

    test('does not exempt a chunk just for having "tailwind" in its name', () => {
      const manifest = {
        'preview.html': { ...entry, dynamicImports: ['src/tailwind.ts'] },
        'src/tailwind.ts': { file: 'assets/tailwind-abc.js', src: 'src/tailwind.ts' },
      };
      const dir = withPreview(manifest, {
        'assets/p.js': 'x',
        'assets/tailwind-abc.js': randomBytes(151 * KB),
      });
      expect(check(dir).ok).toBe(false);
    });

    test('gives the packages it loads on demand a budget of their own', () => {
      const lib = 'src/preview/packageLoaders.ts';
      const manifest = {
        'preview.html': { ...entry, dynamicImports: [lib] },
        [lib]: { file: 'assets/lib.js', src: lib },
      };
      const sized = (/** @type {number} */ size) =>
        check(
          withPreview(manifest, {
            'assets/p.js': randomBytes(100 * KB),
            'assets/lib.js': randomBytes(size * KB),
          }),
        );
      expect(sized(300).ok).toBe(true);
      const over = sized(401);
      expect(over.ok).toBe(false);
      expect(over.lines.join('\n')).toMatch(/ok {3}preview \(.*\n.*FAIL preview packages/);
    });

    test('fails when the manifest is missing or lacks the preview', () => {
      const noManifest = dist({
        'index.html': page('a.js'),
        'assets/a.js': 'x',
        'preview.html': page('p.js'),
        'assets/p.js': 'x',
      });
      expect(check(noManifest).ok).toBe(false);
      expect(check(withPreview({}, { 'assets/p.js': 'x' })).ok).toBe(false);
    });
  });

  test('fails when the editor was not built, or a script is missing', () => {
    expect(check(dist({})).ok).toBe(false);
    expect(check(dist({ 'index.html': page('missing.js') })).ok).toBe(false);
  });
});

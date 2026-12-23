// @ts-check
// Fails when the built editor's JavaScript is over its gzipped budget (CONSTRAINTS.md):
//
// - Editor: the initial JS of `/` (dist/index.html), at most 250 kB. That is every script and
//   modulepreload the page names. Nothing is left out.
// - Preview: all the JS of `/preview.html`, at most 150 kB: the chunks it loads up front and every
//   chunk it can load later with a dynamic import, found by walking `imports` and
//   `dynamicImports` from its entry in Vite's manifest (`build.manifest`). The exceptions are
//   the packages below and the Tailwind runtime, the chunk built from `@tailwindcss/browser`, which loads only when a
//   project uses Tailwind.
// - Preview packages: what the preview reaches only through src/preview/packageLoaders.ts, at most
//   400 kB together (ADR-0010). What the preview already counts isn't counted
//   again.
//
// A kB is 1000 bytes. Run after `pnpm build`:
//
//   node scripts/bundle-size.mjs [apps/web/dist]
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const KB = 1000;
export const BUDGETS = [
  { page: 'index.html', label: 'editor (/)', limit: 250 * KB, required: true },
  {
    page: 'preview.html',
    label: 'preview (/preview.html)',
    limit: 150 * KB,
    required: false,
    // Count dynamically imported chunks too, and leave out the Tailwind runtime.
    reachable: true,
    excludeTailwind: true,
  },
];
export const PACKAGES_BUDGET = { label: 'preview packages', limit: 400 * KB };
export const MANIFEST = '.vite/manifest.json';
const PACKAGE_LOADERS = /(?:^|\/)src\/preview\/packageLoaders\.ts$/;
const TAILWIND_PACKAGE = /(?:^|\/)@tailwindcss\/browser(?:\/|$)/;

/**
 * The JS files an HTML page loads up front, as paths relative to the dist folder.
 * @param {string} html
 * @returns {string[]}
 */
export function initialScripts(html) {
  /** @type {Set<string>} */
  const found = new Set();
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/gi) ?? []) {
    const isScript = /^<script/i.test(tag);
    const isPreload = /\brel\s*=\s*["']?modulepreload/i.test(tag);
    if (!isScript && !isPreload) continue;
    const url = /\b(?:src|href)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!url || /^(?:[a-z]+:)?\/\//i.test(url)) continue;
    const clean = url.split(/[?#]/)[0];
    if (/\.m?js$/i.test(clean)) found.add(clean.replace(/^\/+/, '').replace(/^\.\//, ''));
  }
  return [...found];
}

/**
 * @typedef {{ file: string, src?: string, imports?: string[], dynamicImports?: string[] }} ManifestChunk
 * @typedef {Record<string, ManifestChunk>} Manifest
 */

/**
 * Whether a manifest chunk is the Tailwind runtime, going by the module it was built from.
 * @param {string} key
 * @param {ManifestChunk} chunk
 */
export const isTailwindRuntime = (key, chunk) =>
  TAILWIND_PACKAGE.test(chunk.src ?? '') || TAILWIND_PACKAGE.test(key);

/**
 * The JS files reachable from a manifest entry through static and dynamic imports, split into the
 * ones to count, the Tailwind runtime chunks (whose own imports aren't followed), and the ones only
 * reached through the preview's package loaders.
 * @param {Manifest} manifest
 * @param {string} entry
 * @returns {{ files: string[], tailwind: string[], packages: string[], missing: string[] }}
 */
export function reachableChunks(manifest, entry) {
  /** @type {Set<string>} */
  const files = new Set();
  /** @type {Set<string>} */
  const tailwind = new Set();
  /** @type {Set<string>} */
  const missing = new Set();
  /** @type {string[]} */
  const packageKeys = [];
  /** @type {Set<string>} */
  const packages = new Set();
  /** @type {Set<string>} */
  const seen = new Set();
  const visit = (/** @type {string} */ key, /** @type {Set<string>} */ into) => {
    if (seen.has(key)) return;
    seen.add(key);
    const chunk = manifest[key];
    if (!chunk) {
      missing.add(key);
      return;
    }
    if (entry !== key && isTailwindRuntime(key, chunk)) {
      tailwind.add(chunk.file);
      return;
    }
    if (/\.m?js$/i.test(chunk.file)) into.add(chunk.file);
    for (const next of chunk.imports ?? []) visit(next, into);
    for (const next of chunk.dynamicImports ?? []) {
      const target = manifest[next];
      const isPackage = target !== undefined && PACKAGE_LOADERS.test(target.src ?? next);
      if (into === files && isPackage) packageKeys.push(next);
      else visit(next, into);
    }
  };
  visit(entry, files);
  // Last, so a chunk that the page also reaches on its own stays with the page.
  for (const key of packageKeys) visit(key, packages);
  return {
    files: [...files],
    tailwind: [...tailwind],
    packages: [...packages],
    missing: [...missing],
  };
}

/** @param {Uint8Array} content */
export const gzipBytes = (content) => gzipSync(content, { level: 9 }).length;

/**
 * @param {string} dist
 * @returns {{ ok: boolean, lines: string[] }}
 */
export function check(dist) {
  let ok = true;
  /** @type {string[]} */
  const lines = [];
  const measure = (
    /** @type {string} */ label,
    /** @type {number} */ limit,
    /** @type {string} */ page,
    /** @type {string[]} */ files,
  ) => {
    let total = 0;
    for (const file of files) {
      const filePath = path.join(dist, file);
      if (!existsSync(filePath)) {
        ok = false;
        lines.push(`FAIL ${label}: ${page} loads ${file}, which isn't in ${dist}`);
        continue;
      }
      total += gzipBytes(readFileSync(filePath));
    }
    const passed = total <= limit;
    ok &&= passed;
    lines.push(
      `${passed ? 'ok  ' : 'FAIL'} ${label}: ${(total / KB).toFixed(1)} kB gzipped, ` +
        `budget ${limit / KB} kB`,
    );
  };
  for (const { page, label, limit, required, ...rule } of BUDGETS) {
    const pagePath = path.join(dist, page);
    if (!existsSync(pagePath)) {
      if (required) {
        ok = false;
        lines.push(`FAIL ${label}: ${pagePath} not found. Run "pnpm build" first.`);
      } else {
        lines.push(`skip ${label}: ${page} isn't built yet`);
      }
      continue;
    }
    const scripts = new Set(initialScripts(readFileSync(pagePath, 'utf8')));
    const skipped = new Set();
    /** @type {string[]} */
    let packages = [];
    if (rule.reachable) {
      const manifestPath = path.join(dist, MANIFEST);
      if (!existsSync(manifestPath)) {
        ok = false;
        lines.push(
          `FAIL ${label}: ${manifestPath} not found. Set build.manifest in vite.config.ts.`,
        );
        continue;
      }
      /** @type {Manifest} */
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (!manifest[page]) {
        ok = false;
        lines.push(`FAIL ${label}: ${page} isn't in ${manifestPath}`);
        continue;
      }
      const found = reachableChunks(manifest, page);
      for (const key of found.missing) {
        ok = false;
        lines.push(`FAIL ${label}: the manifest names ${key}, which isn't in it`);
      }
      for (const file of found.files) scripts.add(file);
      if (rule.excludeTailwind) for (const file of found.tailwind) skipped.add(file);
      else for (const file of found.tailwind) scripts.add(file);
      packages = found.packages;
    }
    measure(
      label,
      limit,
      page,
      [...scripts].filter((file) => !skipped.has(file)),
    );
    if (rule.reachable) {
      const { label: name, limit: most } = PACKAGES_BUDGET;
      measure(
        name,
        most,
        page,
        packages.filter((file) => !scripts.has(file)),
      );
    }
  }
  return { ok, lines };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { ok, lines } = check(process.argv[2] ?? 'apps/web/dist');
  for (const line of lines) console.log(`bundle-size: ${line}`);
  process.exit(ok ? 0 : 1);
}

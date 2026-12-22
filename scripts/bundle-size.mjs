// @ts-check
// Fails when the built editor's JavaScript is over its gzipped budget (CONSTRAINTS.md):
//
// - Editor: the initial JS of `/` (dist/index.html), at most 250 kB.
// - Preview: the JS of `/preview.html`, at most 150 kB, not counting the Tailwind runtime, which
//   loads only when a project uses it (it is its own chunk, with "tailwind" in the file name).
//
// "Initial JS" is every script and modulepreload the page names. Chunks loaded later by a
// dynamic import aren't. A kB is 1000 bytes. Run after `pnpm build`:
//
//   node scripts/bundle-size.mjs [apps/web/dist]
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

export const KB = 1000;
export const BUDGETS = [
  { page: 'index.html', label: 'editor (/)', limit: 250 * KB, required: true },
  { page: 'preview.html', label: 'preview (/preview.html)', limit: 150 * KB, required: false },
];
const TAILWIND = /tailwind/i;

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

/** @param {string} file */
export const countsTowardBudget = (file) => !TAILWIND.test(path.basename(file));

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
  for (const { page, label, limit, required } of BUDGETS) {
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
    let total = 0;
    for (const file of initialScripts(readFileSync(pagePath, 'utf8'))) {
      if (!countsTowardBudget(file)) continue;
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
  }
  return { ok, lines };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { ok, lines } = check(process.argv[2] ?? 'apps/web/dist');
  for (const line of lines) console.log(`bundle-size: ${line}`);
  process.exit(ok ? 0 : 1);
}

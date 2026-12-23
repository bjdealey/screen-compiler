// @ts-check
// Writes the editor's copy of coss ui (ADR-0010) from a checkout of github.com/cosscom/ui:
//
//   node scripts/vendor-coss.mjs <checkout>
//
// The copy is apps/web/src/coss/registry.json: coss's ui, lib and hooks files, each with the coss
// files it imports, and the theme. The checkout has to be at the pinned commit with no local changes.
// To move to a newer coss, change COMMIT here and in ADR-0009, and check PREVIEW_PACKAGES still
// covers what the files import.
import { execFileSync } from 'node:child_process';
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const COMMIT = '30e2d2bc4fdfa71087dd9d14cb309323023e7fd2';
const FOLDERS = ['ui', 'lib', 'hooks'];
const OUT = path.resolve(import.meta.dirname, '../apps/web/src/coss');

/**
 * The file as coss's site gives it: with the paths its installer writes.
 * @param {string} source
 */
export const siteImports = (source) =>
  source
    .replaceAll('@/registry/default/ui/', '@/components/ui/')
    .replaceAll('@/registry/default/lib/', '@/lib/')
    .replaceAll('@/registry/default/hooks/', '@/hooks/');

/**
 * The coss files a file imports, type-only imports included, as keys of `files`.
 * @param {string} key the file itself, such as "lib/composer-editor.ts"
 * @param {string} source with site-style imports
 * @param {ReadonlySet<string>} keys every coss file
 */
export function cossImports(key, source, keys) {
  const found = new Set();
  for (const [, specifier = ''] of source.matchAll(/\bfrom\s+"([^"]+)"/g)) {
    const base = specifier.startsWith('.')
      ? path.posix.join(path.posix.dirname(key), specifier)
      : specifier.replace(/^@\/components\/ui\//, 'ui/').replace(/^@\//, '');
    if (base === specifier) continue;
    const match = [`${base}.tsx`, `${base}.ts`].find((candidate) => keys.has(candidate));
    if (match === undefined) throw new Error(`${key} imports ${specifier}, which isn't copied`);
    found.add(match);
  }
  return [...found].sort();
}

/**
 * The parts of coss's stylesheet that its components use. Left out: where the site keeps its
 * sources, the fonts it names after themselves, and everything from its container utility on, which
 * styles the documentation. Added: the page's own colours, which the site sets in its markup.
 * @param {string} css
 */
export function themeOf(css) {
  const end = css.indexOf('@utility container');
  if (end < 0) throw new Error("the stylesheet doesn't have the container utility to cut at");
  const kept = css
    .slice(0, end)
    .replace(/^@source .*\n/gm, '')
    .replace(/^@custom-variant fixed .*\n\n?/gm, '')
    .replace(/^ *(--font-[a-z]+): var\(\1\);\n/gm, '');
  const base = '@layer base {\n';
  if (!kept.includes(base)) throw new Error('the stylesheet has no base layer');
  return `${kept.replace(base, `${base}  body {\n    @apply bg-background text-foreground;\n  }\n\n`).trim()}\n`;
}

/** @param {string} checkout */
export function buildRegistry(checkout) {
  const root = path.join(checkout, 'apps/ui/registry/default');
  /** @type {Map<string, string>} */
  const sources = new Map();
  for (const folder of FOLDERS) {
    for (const name of readdirSync(path.join(root, folder)).sort()) {
      if (!/\.tsx?$/.test(name)) continue;
      const source = readFileSync(path.join(root, folder, name), 'utf8');
      sources.set(`${folder}/${name}`, siteImports(source));
    }
  }
  const keys = new Set(sources.keys());
  const files = Object.fromEntries(
    [...sources].map(([key, content]) => [
      key,
      { content, imports: cossImports(key, content, keys) },
    ]),
  );
  const css = readFileSync(path.join(checkout, 'packages/ui/src/styles/globals.css'), 'utf8');
  return { commit: COMMIT, theme: themeOf(css), files };
}

/**
 * Refuses a checkout that isn't exactly the pinned commit.
 * @param {string} head what `git rev-parse HEAD` says
 * @param {string} status what `git status --porcelain` says
 */
export function assertPinned(head, status) {
  if (head !== COMMIT) throw new Error(`the checkout isn't at ${COMMIT}`);
  if (status !== '') throw new Error('the checkout has local changes');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checkout = process.argv[2];
  if (!checkout) throw new Error('usage: node scripts/vendor-coss.mjs <checkout of cosscom/ui>');
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
  assertPinned(git('rev-parse', 'HEAD'), git('status', '--porcelain'));
  const registry = buildRegistry(checkout);
  writeFileSync(path.join(OUT, 'registry.json'), `${JSON.stringify(registry, null, 2)}\n`);
  copyFileSync(path.join(checkout, 'LICENSE'), path.join(OUT, 'LICENSE'));
  console.log(`vendor-coss: ${Object.keys(registry.files).length} files from ${COMMIT}`);
}

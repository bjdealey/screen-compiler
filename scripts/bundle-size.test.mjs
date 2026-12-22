import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { check, countsTowardBudget, initialScripts, KB } from './bundle-size.mjs';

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

describe('countsTowardBudget', () => {
  test('leaves out the Tailwind runtime chunk', () => {
    expect(countsTowardBudget('assets/tailwind-browser-abc.js')).toBe(false);
    expect(countsTowardBudget('assets/index-abc.js')).toBe(true);
  });
});

/** @param {Record<string, string | Buffer>} files */
function dist(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'bundle-size-'));
  mkdirSync(path.join(dir, 'assets'));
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

  test('fails a preview over 150 kB, but not for the Tailwind runtime', () => {
    const base = { 'index.html': page('a.js'), 'assets/a.js': 'x' };
    const heavy = dist({
      ...base,
      'preview.html': page('p.js'),
      'assets/p.js': randomBytes(151 * KB),
    });
    expect(check(heavy).ok).toBe(false);

    const withTailwind = dist({
      ...base,
      'preview.html': page('p.js', 'tailwind-browser.js'),
      'assets/p.js': randomBytes(100 * KB),
      'assets/tailwind-browser.js': randomBytes(300 * KB),
    });
    expect(check(withTailwind).ok).toBe(true);
  });

  test('fails when the editor was not built, or a script is missing', () => {
    expect(check(dist({})).ok).toBe(false);
    expect(check(dist({ 'index.html': page('missing.js') })).ok).toBe(false);
  });
});

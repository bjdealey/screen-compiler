// @ts-check
// Fails when under 80% of the lines a PR changes in packages/shared or apps/api are covered by
// tests (CONSTRAINTS.md, "Coverage"). Run after `pnpm test --coverage`, which writes
// coverage/lcov.info:
//
//   node scripts/changed-coverage.mjs --base origin/develop
//
// A changed line counts only if the coverage tool could instrument it (comments, types and blank
// lines aren't lines of code). Test files and declaration files aren't measured.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const THRESHOLD = 80;
const MEASURED = /^(packages\/shared|apps\/api)\/src\/.+\.tsx?$/;
const NOT_MEASURED = /\.(test|spec)\.tsx?$|\.d\.ts$/;

/** @param {string} file a repo-relative, forward-slash path */
export const isMeasured = (file) => MEASURED.test(file) && !NOT_MEASURED.test(file);

/**
 * The lines a `git diff --unified=0` adds or changes, by file.
 * @param {string} diff
 * @returns {Map<string, Set<number>>}
 */
export function parseChangedLines(diff) {
  /** @type {Map<string, Set<number>>} */
  const changed = new Map();
  /** @type {Set<number> | null} */
  let lines = null;
  for (const row of diff.split(/\r?\n/)) {
    if (row.startsWith('+++ ')) {
      const target = row.slice(4).trim();
      if (target === '/dev/null') {
        lines = null;
        continue;
      }
      const file = target.replace(/^b\//, '');
      lines = changed.get(file) ?? new Set();
      changed.set(file, lines);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (hunk && lines) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      for (let n = start; n < start + count; n++) lines.add(n);
    }
  }
  return changed;
}

/**
 * Hit counts of the instrumented lines in an lcov file, by repo-relative file.
 * @param {string} lcov
 * @param {string} [root]
 * @returns {Map<string, Map<number, number>>}
 */
export function parseLcov(lcov, root = process.cwd()) {
  /** @type {Map<string, Map<number, number>>} */
  const files = new Map();
  /** @type {Map<number, number> | null} */
  let current = null;
  for (const row of lcov.split(/\r?\n/)) {
    if (row.startsWith('SF:')) {
      const source = row.slice(3).trim();
      const relative = path.isAbsolute(source) ? path.relative(root, source) : source;
      current = new Map();
      files.set(relative.split(path.sep).join('/').replace(/\\/g, '/'), current);
    } else if (row.startsWith('DA:') && current) {
      const [line, hits] = row.slice(3).split(',').map(Number);
      current.set(line, (current.get(line) ?? 0) + hits);
    } else if (row === 'end_of_record') {
      current = null;
    }
  }
  return files;
}

/**
 * @param {Map<string, Set<number>>} changed
 * @param {Map<string, Map<number, number>>} lcov
 */
export function evaluate(changed, lcov) {
  let measured = 0;
  let covered = 0;
  /** @type {Record<string, number[]>} */
  const uncovered = {};
  /** @type {string[]} */
  const unknown = [];
  for (const [file, lines] of changed) {
    if (!isMeasured(file)) continue;
    const hits = lcov.get(file);
    if (!hits) {
      unknown.push(file);
      continue;
    }
    for (const line of [...lines].sort((a, b) => a - b)) {
      const count = hits.get(line);
      if (count === undefined) continue;
      measured++;
      if (count > 0) covered++;
      else (uncovered[file] ??= []).push(line);
    }
  }
  const percent = measured === 0 ? 100 : (covered / measured) * 100;
  return {
    measured,
    covered,
    percent,
    uncovered,
    unknown,
    ok: percent >= THRESHOLD && unknown.length === 0,
  };
}

/** @param {string[]} argv */
function option(argv, name, fallback) {
  const at = argv.indexOf(name);
  return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
}

function main() {
  const argv = process.argv.slice(2);
  const base = option(argv, '--base', process.env.CHANGED_BASE ?? 'origin/develop');
  const lcovPath = option(argv, '--lcov', 'coverage/lcov.info');
  if (!/^[\w./-]+$/.test(base)) {
    console.error(`changed-coverage: unexpected base ref "${base}"`);
    return 1;
  }
  if (!existsSync(lcovPath)) {
    console.error(`changed-coverage: ${lcovPath} not found. Run "pnpm test --coverage" first.`);
    return 1;
  }
  const diff = execFileSync(
    'git',
    [
      'diff',
      '--unified=0',
      '--no-color',
      '--no-ext-diff',
      `${base}...HEAD`,
      '--',
      'packages/shared/src',
      'apps/api/src',
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const result = evaluate(parseChangedLines(diff), parseLcov(readFileSync(lcovPath, 'utf8')));

  for (const file of result.unknown) {
    console.error(
      `changed-coverage: ${file} isn't in ${lcovPath}, so its changed lines can't be measured. ` +
        'Re-run "pnpm test --coverage" on this checkout and check coverage.exclude.',
    );
  }
  for (const [file, lines] of Object.entries(result.uncovered)) {
    console.error(`  ${file}: uncovered changed lines ${lines.join(', ')}`);
  }
  console.log(
    `changed-coverage: ${result.covered}/${result.measured} changed lines covered ` +
      `(${result.percent.toFixed(1)}%, needs ${THRESHOLD}%)`,
  );
  if (!result.ok) {
    console.error('changed-coverage: failed. Fix the files and lines above.');
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}

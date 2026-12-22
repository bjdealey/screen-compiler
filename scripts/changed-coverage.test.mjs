import { describe, expect, test } from 'vitest';
import { evaluate, isMeasured, parseChangedLines, parseLcov } from './changed-coverage.mjs';

const diff = [
  'diff --git a/packages/shared/src/a.ts b/packages/shared/src/a.ts',
  '--- a/packages/shared/src/a.ts',
  '+++ b/packages/shared/src/a.ts',
  '@@ -3 +3,2 @@ export const x',
  '-old',
  '+new',
  '+newer',
  '@@ -10,2 +11,0 @@',
  '-gone',
  '-gone',
  'diff --git a/apps/api/src/old.ts b/apps/api/src/old.ts',
  '--- a/apps/api/src/old.ts',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-a',
  '-b',
  'diff --git a/apps/api/src/new.ts b/apps/api/src/new.ts',
  '--- /dev/null',
  '+++ b/apps/api/src/new.ts',
  '@@ -0,0 +1,3 @@',
  '+one',
  '+two',
  '+three',
].join('\n');

describe('parseChangedLines', () => {
  test('lists added and changed lines, and ignores deletions', () => {
    const changed = parseChangedLines(diff);
    expect([...(changed.get('packages/shared/src/a.ts') ?? [])]).toEqual([3, 4]);
    expect([...(changed.get('apps/api/src/new.ts') ?? [])]).toEqual([1, 2, 3]);
    expect(changed.has('apps/api/src/old.ts')).toBe(false);
  });
});

describe('parseLcov', () => {
  test('reads hit counts, with Windows and absolute paths made repo-relative', () => {
    const root = process.cwd();
    const lcov = [
      'SF:packages\\shared\\src\\a.ts',
      'DA:3,2',
      'DA:4,0',
      'end_of_record',
      `SF:${root}/apps/api/src/new.ts`,
      'DA:1,1',
      'end_of_record',
    ].join('\n');
    const files = parseLcov(lcov, root);
    expect(files.get('packages/shared/src/a.ts')).toEqual(
      new Map([
        [3, 2],
        [4, 0],
      ]),
    );
    expect(files.get('apps/api/src/new.ts')).toEqual(new Map([[1, 1]]));
  });
});

describe('isMeasured', () => {
  test.each([
    ['packages/shared/src/a.ts', true],
    ['apps/api/src/export/b.tsx', true],
    ['apps/api/src/a.test.ts', false],
    ['packages/shared/src/types.d.ts', false],
    ['apps/web/src/App.tsx', false],
    ['scripts/changed-coverage.mjs', false],
  ])('%s -> %s', (file, expected) => {
    expect(isMeasured(file)).toBe(expected);
  });
});

describe('evaluate', () => {
  const changed = new Map([['packages/shared/src/a.ts', new Set([1, 2, 3, 4, 5, 6])]]);

  /** @param {Record<number, number>} hits */
  const lcovOf = (hits) =>
    new Map([
      ['packages/shared/src/a.ts', new Map(Object.entries(hits).map(([l, h]) => [Number(l), h]))],
    ]);

  test('passes at exactly 80% and counts only instrumented lines', () => {
    // Lines 5 and 6 aren't code (comments), so 4 of 5 instrumented lines are covered.
    const result = evaluate(changed, lcovOf({ 1: 1, 2: 1, 3: 1, 4: 1, 5: 0 }));
    expect(result).toMatchObject({ measured: 5, covered: 4, percent: 80, ok: true });
  });

  test('fails under 80% and names the uncovered lines', () => {
    const result = evaluate(changed, lcovOf({ 1: 1, 2: 1, 3: 0, 4: 0, 5: 0 }));
    expect(result.ok).toBe(false);
    expect(result.uncovered).toEqual({ 'packages/shared/src/a.ts': [3, 4, 5] });
  });

  test('passes when nothing measurable changed', () => {
    const other = new Map([
      ['apps/web/src/App.tsx', new Set([1])],
      ['apps/api/src/a.test.ts', new Set([1])],
    ]);
    expect(evaluate(other, lcovOf({}))).toMatchObject({ measured: 0, percent: 100, ok: true });
  });

  test('fails on a changed file that coverage never saw', () => {
    const result = evaluate(changed, new Map());
    expect(result.unknown).toEqual(['packages/shared/src/a.ts']);
    expect(result.ok).toBe(false);
  });
});

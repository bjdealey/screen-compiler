import { describe, expect, it } from 'vitest';
import { checkLimits } from '../../packages/shared/src/index.ts';
import { analyze } from './analyzeRoute.ts';
import {
  analyzeRequest,
  fixtureProject,
  fixtureScreens,
  LARGE_DIR,
  largestScreen,
  readFixtureFiles,
} from './fixtures.ts';

describe('the 50-file fixture (fixtures/large)', () => {
  const files = readFixtureFiles(LARGE_DIR);

  it('holds 50 files the analyzer reads: source and css, in the components folder', () => {
    expect(files).toHaveLength(50);
    for (const file of files) {
      expect(['source', 'css']).toContain(file.kind);
      expect(file.path).toMatch(/^src\/components\//);
    }
  });

  it('is within the project limits', () => {
    expect(checkLimits({ ...fixtureProject([]), files })).toEqual([]);
  });

  it('analyzes cleanly, with a component in every .tsx file and nothing unresolved', () => {
    const { components, diagnostics } = analyze(analyzeRequest(files));
    expect(diagnostics).toEqual([]);
    expect(components.flatMap((c) => c.problems)).toEqual([]);
    const withComponents = new Set(components.map((c) => c.ref.file));
    const tsx = files.map((f) => f.path).filter((p) => p.endsWith('.tsx'));
    expect([...withComponents].sort()).toEqual(tsx.sort());
  }, 60_000);
});

describe('largestScreen', () => {
  it('is the fixture screen with the most nodes', () => {
    const screens = fixtureScreens().map((s) => s.screen);
    const size = (value: unknown): number => JSON.stringify(value).match(/"type":/g)?.length ?? 0;
    expect(size(largestScreen(screens))).toBe(Math.max(...screens.map(size)));
  });

  it('refuses an empty list', () => {
    expect(() => largestScreen([])).toThrow('no screens');
  });
});

import { describe, expect, test } from 'vitest';
import { analyze } from './index.ts';
import { compileModules } from './modules.ts';

const source = (path: string, content: string) => ({ kind: 'source' as const, path, content });
const request = (...files: ReturnType<typeof source>[]) => ({
  files,
  assetPaths: [],
  aliases: [],
});

const unreadable = (path: string) => ({
  path,
  line: 1,
  column: 1,
  severity: 'error',
  message:
    'TypeScript couldn’t read this file. Check it for unbalanced or very deeply nested code.',
});

describe('analyze on files TypeScript throws on', () => {
  test('gives a file that can’t be compiled an empty module, and still resolves imports of it', () => {
    const result = analyze(
      request(
        source('src/Bad.tsx', '{'.repeat(20_000)),
        source('src/Good.tsx', "import './Bad';\nexport function Good() {\n  return <div />;\n}\n"),
      ),
    );

    expect(result.diagnostics).toEqual([unreadable('src/Bad.tsx')]);
    expect(result.modules[0]).toEqual({ path: 'src/Bad.tsx', code: '', imports: {} });
    expect(result.components).toMatchObject([{ name: 'Good', unresolvedImports: [] }]);
  }, 20_000);

  test('reports a declaration file that can’t be parsed', () => {
    const result = analyze(
      request(source('src/bad.d.ts', `declare const x: ${'['.repeat(20_000)}`)),
    );

    expect(result.diagnostics).toEqual([unreadable('src/bad.d.ts')]);
    expect(result.modules).toEqual([]);
  }, 20_000);

  test('reports a file whose types overflow the checker', () => {
    const chain = Array.from({ length: 6_000 }, (_, i) => `const a${i + 1} = a${i};`).join('\n');
    const result = analyze(
      request(
        source(
          'src/Chain.tsx',
          `const a0 = 1;\n${chain}\nexport function Chain(p: { v: typeof a6000 }) { return <div />; }`,
        ),
      ),
    );

    expect(result.diagnostics).toEqual([unreadable('src/Chain.tsx')]);
    expect(result.components).toEqual([]);
    expect(result.modules).toHaveLength(1);
  }, 20_000);

  // Only the analysis endpoint turns a compiler failure into a diagnostic.
  test('compileModules still throws when its caller doesn’t take failures', () => {
    expect(() => compileModules(request(source('src/Bad.tsx', '{'.repeat(20_000))))).toThrow();
  });
});

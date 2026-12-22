import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  ASSET_EXTENSIONS,
  EXPORT_COMPILER_OPTIONS,
  ambientDeclarations,
  exportCompilerOptions,
} from './compilerOptions.ts';

describe('EXPORT_COMPILER_OPTIONS', () => {
  it('is the option set in spec/interfaces.md', () => {
    expect(EXPORT_COMPILER_OPTIONS).toEqual({
      strict: true,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      target: ts.ScriptTarget.ES2022,
      noEmit: true,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
    });
  });
});

describe('exportCompilerOptions', () => {
  it('builds paths from the project aliases', () => {
    const options = exportCompilerOptions([
      { prefix: '@/', target: 'src/' },
      { prefix: '~/', target: 'lib/shared/' },
    ]);
    expect(options).toEqual({
      ...EXPORT_COMPILER_OPTIONS,
      paths: { '@/*': ['src/*'], '~/*': ['lib/shared/*'] },
    });
  });

  it('adds no paths when there are no aliases, and leaves the constant alone', () => {
    expect(exportCompilerOptions([])).toEqual(EXPORT_COMPILER_OPTIONS);
    expect(EXPORT_COMPILER_OPTIONS).not.toHaveProperty('paths');
  });
});

describe('ambientDeclarations', () => {
  const text = ambientDeclarations(['clsx', '@scope/pkg/sub']);

  it('declares CSS for its side effect only, and CSS modules as Record<string, string>', () => {
    expect(text).toContain("declare module '*.css' {}");
    expect(text).toMatch(
      /declare module '\*\.module\.css' \{\s*const classes: Record<string, string>;\s*export default classes;\s*\}/,
    );
    // The more specific declaration comes first, so it wins for a .module.css import.
    expect(text.indexOf("'*.module.css'")).toBeLessThan(text.indexOf("'*.css'"));
  });

  it('declares each image and font extension as a string', () => {
    expect([...ASSET_EXTENSIONS]).toEqual([
      'svg',
      'png',
      'jpg',
      'jpeg',
      'gif',
      'webp',
      'woff2',
      'woff',
      'ttf',
      'otf',
    ]);
    for (const extension of ASSET_EXTENSIONS) {
      expect(text).toMatch(
        new RegExp(
          `declare module '\\*\\.${extension}' \\{\\s*const url: string;\\s*export default url;\\s*\\}`,
        ),
      );
    }
  });

  it('declares every external specifier as any, once, quoted safely', () => {
    expect(text).toContain('declare module "clsx";');
    expect(text).toContain('declare module "@scope/pkg/sub";');
    expect(ambientDeclarations(['a', 'a']).match(/declare module "a";/g)).toHaveLength(1);
    expect(ambientDeclarations(['a"; evil(); "'])).toContain('declare module "a\\"; evil(); \\"";');
  });

  it('declares no external module when there are none', () => {
    expect(ambientDeclarations()).not.toMatch(/declare module "/);
  });

  it('is valid TypeScript', () => {
    const source = ts.createSourceFile('ambient.d.ts', text, ts.ScriptTarget.ES2022, true);
    const parseErrors = (source as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics;
    expect(parseErrors).toEqual([]);
  });
});

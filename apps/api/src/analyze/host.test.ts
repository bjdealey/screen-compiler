import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { findComponents } from './components.ts';
import {
  APP_ROOT,
  createAnalysisProgram,
  createCompilerHost,
  nodeFileSystem,
  withoutReferenceDirectives,
  type AnalysisInput,
  type RealFileSystem,
} from './host.ts';

const input: AnalysisInput = {
  files: [
    {
      kind: 'source',
      path: 'src/screens/Home.tsx',
      content: `import { Button } from '../components/Button';
import { util } from '@/lib/util';
import logo from '../assets/logo.svg';
import font from '../assets/f.woff2';
import '../styles.css';
import { external } from 'some-package';
export const label: string = util + logo + font + external;
export const node = <Button />;
`,
    },
    {
      kind: 'source',
      path: 'src/components/Button.tsx',
      content: 'export const Button = () => <button />;',
    },
    { kind: 'source', path: 'src/lib/util.ts', content: 'export const util = "u";' },
    { kind: 'css', path: 'src/styles.css', content: 'a { color: red }' },
  ],
  assetPaths: ['src/assets/logo.svg', 'src/assets/f.woff2'],
  aliases: [{ prefix: '@/', target: 'src/' }],
};

/** A real file system that records what it was asked about. */
function recordingFileSystem(): RealFileSystem & { calls: string[] } {
  const calls: string[] = [];
  const record = <T>(path: string, value: T): T => {
    calls.push(path);
    return value;
  };
  return {
    calls,
    fileExists: (path) => record(path, nodeFileSystem.fileExists(path)),
    directoryExists: (path) => record(path, nodeFileSystem.directoryExists(path)),
    readFile: (path) => record(path, nodeFileSystem.readFile(path)),
    realpath: (path) => record(path, nodeFileSystem.realpath(path)),
  };
}

describe('dependencies', () => {
  it('lists typescript and @types/react in apps/api', () => {
    const manifest = JSON.parse(
      fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    expect(Object.keys(manifest.dependencies)).toEqual(
      expect.arrayContaining(['typescript', '@types/react']),
    );
  });
});

describe('createAnalysisProgram', () => {
  it('resolves relative and alias imports to the uploaded files', () => {
    const { program, toVirtual } = createAnalysisProgram(input);
    const home = program.getSourceFile(toVirtual('src/screens/Home.tsx'));
    expect(home).toBeDefined();
    const checker = program.getTypeChecker();
    const moduleSymbol = checker.getSymbolAtLocation(home as ts.SourceFile);
    const exports = checker.getExportsOfModule(moduleSymbol as ts.Symbol).map((s) => s.name);
    expect(exports).toEqual(['label', 'node']);
    // `util` is typed from the uploaded file, so `label` isn't an error.
    const messages = program
      .getSemanticDiagnostics(home)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    expect(messages).toEqual([]);
  });

  it('loads and uses the real React types for JSX', () => {
    const { program, toVirtual } = createAnalysisProgram(input);
    const names = program.getSourceFiles().map((file) => file.fileName);
    expect(names.some((name) => /[\\/]@types[\\/]react[\\/]index\.d\.ts$/.test(name))).toBe(true);
    const checker = program.getTypeChecker();
    const home = program.getSourceFile(toVirtual('src/screens/Home.tsx')) as ts.SourceFile;
    const node = checker
      .getExportsOfModule(checker.getSymbolAtLocation(home) as ts.Symbol)
      .find((symbol) => symbol.name === 'node') as ts.Symbol;
    const type = checker.getTypeOfSymbolAtLocation(node, home);
    expect(type.getSymbol()?.declarations?.[0]?.getSourceFile().fileName).toMatch(
      /@types[\\/]react/,
    );
  });

  it('maps in-memory file names back to uploaded paths', () => {
    const { toVirtual, toAppPath } = createAnalysisProgram(input);
    expect(toVirtual('src/lib/util.ts')).toBe(`${APP_ROOT}/src/lib/util.ts`);
    expect(toAppPath(`${APP_ROOT}/src/lib/util.ts`)).toBe('src/lib/util.ts');
    expect(toAppPath(`${APP_ROOT}/__ambient__.d.ts`)).toBeUndefined();
    expect(toAppPath('/somewhere/else.d.ts')).toBeUndefined();
  });

  it('does not report a missing module for images, fonts, CSS or outside packages', () => {
    const { program, toVirtual } = createAnalysisProgram(input);
    const home = program.getSourceFile(toVirtual('src/screens/Home.tsx')) as ts.SourceFile;
    const codes = program.getSemanticDiagnostics(home).map((d) => d.code);
    expect(codes).not.toContain(2307); // Cannot find module
  });
});

describe('the compiler host', () => {
  it('never reads the real file system for an uploaded path', () => {
    const realFs = recordingFileSystem();
    findComponents({ ...input }, realFs);
    createAnalysisProgram(input, realFs);
    expect(realFs.calls.length).toBeGreaterThan(0);
    expect(realFs.calls.filter((path) => path.startsWith(APP_ROOT))).toEqual([]);
    expect(realFs.calls.filter((path) => path.includes('src/screens'))).toEqual([]);
  });

  it('does not read a real file that has the same path as an uploaded one', () => {
    const realFs = recordingFileSystem();
    const request: AnalysisInput = {
      files: [{ kind: 'source', path: 'package.json.ts', content: 'export const x = 1;' }],
      assetPaths: [],
      aliases: [],
    };
    const { host } = createCompilerHost(request, realFs);
    expect(host.readFile(`${APP_ROOT}/package.json`)).toBeUndefined();
    expect(host.fileExists(`${APP_ROOT}/package.json`)).toBe(false);
    expect(host.directoryExists?.(`${APP_ROOT}/src`)).toBe(false);
    expect(host.readFile(`${APP_ROOT}/package.json.ts`)).toBe('export const x = 1;');
    expect(realFs.calls).toEqual([]);
  });

  it('serves uploaded files, directories and nothing else from memory', () => {
    const { host } = createCompilerHost(input);
    expect(host.fileExists(`${APP_ROOT}/src/lib/util.ts`)).toBe(true);
    expect(host.fileExists(`${APP_ROOT}/src/lib/missing.ts`)).toBe(false);
    expect(host.directoryExists?.(`${APP_ROOT}/src/lib`)).toBe(true);
    expect(host.directoryExists?.(APP_ROOT)).toBe(true);
    expect(host.getSourceFile(`${APP_ROOT}/nope.ts`, ts.ScriptTarget.ES2022)).toBeUndefined();
    expect(host.getDirectories?.(APP_ROOT)).toEqual([]);
    expect(host.realpath?.(`${APP_ROOT}/src/lib/util.ts`)).toBe(`${APP_ROOT}/src/lib/util.ts`);
    expect(host.getCanonicalFileName('A/b')).toBe('A/b');
    expect(host.useCaseSensitiveFileNames()).toBe(true);
    expect(host.getNewLine()).toBe('\n');
    expect(host.getCurrentDirectory()).toBe(APP_ROOT);
    expect(host.getDefaultLibFileName({})).toMatch(/lib\.[\w.]+\.d\.ts$/);
    expect(host.writeFile('x', 'y', false)).toBeUndefined();
  });

  it('is case-sensitive about uploaded paths, like the preview', () => {
    const { program, toVirtual } = createAnalysisProgram({
      files: [
        {
          kind: 'source',
          path: 'src/a.tsx',
          content: "import { b } from './B';\nexport const a = b;",
        },
        { kind: 'source', path: 'src/b.ts', content: 'export const b = 1;' },
      ],
      assetPaths: [],
      aliases: [],
    });
    const file = program.getSourceFile(toVirtual('src/a.tsx')) as ts.SourceFile;
    expect(program.getSemanticDiagnostics(file).map((d) => d.code)).toContain(2307);
  });

  it('accepts .d.ts uploads and reads real files only from outside the app', () => {
    const realFs = recordingFileSystem();
    const { program } = createAnalysisProgram(
      {
        files: [
          { kind: 'source', path: 'src/types.d.ts', content: 'export interface T { x: string }' },
          {
            kind: 'source',
            path: 'src/a.ts',
            content: "import type { T } from './types';\nexport const t: T = { x: '' };",
          },
        ],
        assetPaths: [],
        aliases: [],
      },
      realFs,
    );
    const names = program.getSourceFiles().map((file) => file.fileName);
    expect(names).toContain(`${APP_ROOT}/src/types.d.ts`);
  });

  describe('uploaded source is untrusted', () => {
    const realFile = fileURLToPath(new URL('../../package.json', import.meta.url)).replaceAll(
      '\\',
      '/',
    );
    const realDir = realFile.replace(/\/[^/]*$/, '');
    const upload = (content: string): AnalysisInput => ({
      files: [{ kind: 'source', path: 'src/evil.ts', content }],
      assetPaths: [],
      aliases: [],
    });
    const touched = (calls: string[]) =>
      calls.filter((path) => path.includes('package.json') && !path.includes('node_modules'));

    it('never asks the real file system about a /// <reference path> to a real file', () => {
      for (const reference of [
        realFile,
        '../../../../apps/api/package.json',
        `${realDir}/src/analyze/host.ts`,
      ]) {
        const realFs = recordingFileSystem();
        const { program } = createAnalysisProgram(
          upload(`/// <reference path="${reference}" />\nexport const x = 1;`),
          realFs,
        );
        program.getSemanticDiagnostics();
        expect(touched(realFs.calls)).toEqual([]);
        expect(realFs.calls.filter((path) => path.includes('analyze/host'))).toEqual([]);
        const names = program.getSourceFiles().map((file) => file.fileName);
        expect(names.filter((name) => !name.startsWith(APP_ROOT))).not.toContain(realFile);
        expect(names.some((name) => name.endsWith('analyze/host.ts'))).toBe(false);
      }
    });

    it('never asks the real file system about a /// <reference types> or an absolute import', () => {
      const realFs = recordingFileSystem();
      const { program } = createAnalysisProgram(
        upload(
          `/// <reference types="${realDir}" />\nimport x from '${realFile}';\nexport const y = x;`,
        ),
        realFs,
      );
      program.getSemanticDiagnostics();
      expect(touched(realFs.calls)).toEqual([]);
      // the package folder itself is only ever asked about as a parent of node_modules
      expect(
        realFs.calls.filter(
          (path) => path.startsWith(realDir) && path !== realDir && !path.includes('node_modules'),
        ),
      ).toEqual([]);
    });

    it('refuses every real path outside the type libraries, without asking', () => {
      const realFs = recordingFileSystem();
      const { host } = createCompilerHost(input, realFs);
      const before = realFs.calls.length;
      expect(host.fileExists(realFile)).toBe(false);
      expect(host.readFile(realFile)).toBeUndefined();
      expect(host.directoryExists?.(`${realDir}/src`)).toBe(false);
      expect(host.realpath?.(realFile)).toBe(realFile);
      expect(host.getSourceFile(realFile, ts.ScriptTarget.ES2022)).toBeUndefined();
      expect(host.fileExists(`${realDir}/src/../package.json`)).toBe(false);
      expect(
        host.readFile(`${realDir}/node_modules/@types/react/../../package.json`),
      ).toBeUndefined();
      expect(
        host.readFile(`${realDir}/node_modules/@types/react/package.json.bak`),
      ).toBeUndefined();
      expect(realFs.calls.length).toBe(before);
    });

    it('still reads TypeScript libs and React types', () => {
      const realFs = recordingFileSystem();
      const { host } = createCompilerHost(input, realFs);
      const lib = host.getDefaultLibFileName({});
      expect(host.fileExists(lib)).toBe(true);
      expect(host.getSourceFile(lib, ts.ScriptTarget.ES2022)).toBeDefined();
    });

    it('blanks reference directives without moving anything', () => {
      const content =
        '/// <reference path="/etc/passwd" />\n///<reference types="x"/>\nexport const a = 1;';
      const blanked = withoutReferenceDirectives(content);
      expect(blanked).toHaveLength(content.length);
      expect(blanked).not.toContain('reference');
      expect(blanked.endsWith('\nexport const a = 1;')).toBe(true);
    });
  });
});

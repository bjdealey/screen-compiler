import type { AnalyzeRequest, AnalyzeResponse, AppPath, TextFile } from '@screen-compiler/shared';
import ts from '../typescript.mjs';
import { findComponents, unreadableDiagnostic } from './components.ts';
import { nodeFileSystem } from './host.ts';
import { compileModules } from './modules.ts';
import { analyzeStyles } from './styles.ts';

/**
 * The declaration files TypeScript can't parse. compileModules skips them, so they're tried here:
 * one would otherwise take the whole type-checked program down with it.
 */
function unparsableDeclarations(files: TextFile[]): AppPath[] {
  return files
    .filter((file) => file.kind === 'source' && file.path.endsWith('.d.ts'))
    .filter((file) => {
      try {
        ts.createSourceFile(file.path, file.content, ts.ScriptTarget.ES2022);
        return false;
      } catch {
        return true;
      }
    })
    .map((file) => file.path);
}

/**
 * The uploaded files' components and compiled modules, which analysis and export both start
 * from. A file TypeScript can't read is emptied in `readable`, not left out, so imports of it
 * still resolve, and it is named in the diagnostics.
 */
export function readComponents({ files, assetPaths, aliases }: AnalyzeRequest) {
  const unreadable = new Set<AppPath>(unparsableDeclarations(files));
  const modules = compileModules({ files, assetPaths, aliases }, (path) => unreadable.add(path));
  const readable = files.map((file) =>
    unreadable.has(file.path) ? { ...file, content: '' } : file,
  );
  const { components, diagnostics } = findComponents(
    { files: readable, assetPaths, aliases },
    nodeFileSystem,
    modules,
  );
  return {
    components,
    modules,
    readable,
    diagnostics: [...[...unreadable].map(unreadableDiagnostic), ...diagnostics],
  };
}

/**
 * Everything POST /api/analyze answers with, computed in memory from the request alone. The
 * uploaded code is read and compiled, never run. A file that can't be read is a diagnostic, and
 * the rest are still analyzed. It pulls in TypeScript, so only a pool worker imports it.
 */
export function analyze(request: AnalyzeRequest): AnalyzeResponse {
  const { components, modules, diagnostics } = readComponents(request);
  const styles = analyzeStyles(request.files, request.assetPaths, request.aliases);
  return {
    components,
    modules,
    styles: styles.styles,
    diagnostics: [...diagnostics, ...styles.diagnostics],
  };
}

/**
 * A one-file project that makes a worker load TypeScript's libs and React's types (and keep
 * them) before its first request.
 */
export const WARM_UP_REQUEST: AnalyzeRequest = {
  files: [
    {
      kind: 'source',
      path: 'src/WarmUp.tsx',
      content: [
        "import type { ReactNode } from 'react';",
        'export function WarmUp({ children }: { children?: ReactNode }) {',
        '  return <div>{children}</div>;',
        '}',
        '',
      ].join('\n'),
    },
  ],
  assetPaths: [],
  aliases: [],
};

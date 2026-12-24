import type { AppPath, Diagnostic } from '@screen-compiler/shared';
import ts from '../typescript.mjs';
import {
  AMBIENT_FILE,
  APP_ROOT,
  createCompilerHost,
  nodeFileSystem,
  type AnalysisInput,
  type RealFileSystem,
} from '../analyze/host.ts';
import { ambientDeclarations, exportCompilerOptions } from './compilerOptions.ts';

/** React's own modules are read from `@types/react`; `react-dom` and the rest are outside packages. */
const REACT_SPECIFIERS = new Set(['react', 'react/jsx-runtime']);

/** The specifiers that name a package outside the upload: bare, not React, not an alias. */
function externalSpecifiers(sources: string[], aliases: AnalysisInput['aliases']): Set<string> {
  const external = new Set<string>();
  for (const content of sources) {
    for (const { fileName: specifier } of ts.preProcessFile(content, true, true).importedFiles) {
      const own =
        specifier === '' ||
        specifier.startsWith('.') ||
        specifier.startsWith('/') ||
        REACT_SPECIFIERS.has(specifier) ||
        aliases.some((alias) => specifier.startsWith(alias.prefix));
      if (!own) external.add(specifier);
    }
  }
  return external;
}

function severityOf(category: ts.DiagnosticCategory): Diagnostic['severity'] | undefined {
  if (category === ts.DiagnosticCategory.Error) return 'error';
  if (category === ts.DiagnosticCategory.Warning) return 'warning';
  return undefined;
}

/**
 * Type-checks one screen file against the uploaded files and React's types, under
 * `EXPORT_COMPILER_OPTIONS`, and returns that file's diagnostics only (1-based). The screen
 * replaces an uploaded file at the same path. TypeScript resolves the imports itself, through
 * `paths` built from the aliases, so an alias that doesn't work shows as a missing module.
 */
export function typecheck(
  input: AnalysisInput,
  screen: { path: AppPath; content: string },
  realFs: RealFileSystem = nodeFileSystem,
): Diagnostic[] {
  const files = [
    ...input.files.filter((file) => file.path !== screen.path),
    { kind: 'source' as const, path: screen.path, content: screen.content },
  ];
  const sources = files.filter((file) => file.kind === 'source').map((file) => file.content);
  const options = exportCompilerOptions(input.aliases);
  const { host: base, rootNames } = createCompilerHost({ ...input, files }, realFs);
  const ambient = ambientDeclarations(externalSpecifiers(sources, input.aliases));

  const host: ts.CompilerHost = {
    ...base,
    getSourceFile: (fileName, languageVersionOrOptions, onError, shouldCreate) =>
      fileName === AMBIENT_FILE
        ? ts.createSourceFile(fileName, ambient, languageVersionOrOptions, true)
        : base.getSourceFile(fileName, languageVersionOrOptions, onError, shouldCreate),
    resolveModuleNameLiterals: (literals, containingFile, redirected, compilerOptions, ...rest) => {
      // The analysis host resolves React and everything that isn't an uploaded file.
      const delegated = base.resolveModuleNameLiterals?.(
        literals,
        containingFile,
        redirected,
        compilerOptions,
        ...rest,
      );
      if (delegated === undefined || !containingFile.startsWith(`${APP_ROOT}/`)) {
        return delegated ?? literals.map(() => ({ resolvedModule: undefined }));
      }
      return literals.map(
        (literal, index) =>
          (REACT_SPECIFIERS.has(literal.text) ? delegated[index] : undefined) ?? {
            resolvedModule: ts.resolveModuleName(
              literal.text,
              containingFile,
              compilerOptions,
              base,
            ).resolvedModule,
          },
      );
    },
  };

  const program = ts.createProgram({ rootNames, options, host });
  const sourceFile = program.getSourceFile(`${APP_ROOT}/${screen.path}`);
  if (sourceFile === undefined) return [];
  const found = [
    ...program.getSyntacticDiagnostics(sourceFile),
    ...program.getSemanticDiagnostics(sourceFile),
  ];
  return found.flatMap((diagnostic): Diagnostic[] => {
    const severity = severityOf(diagnostic.category);
    if (severity === undefined) return [];
    const { line, character } =
      diagnostic.start === undefined
        ? { line: 0, character: 0 }
        : sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
    return [
      {
        path: screen.path,
        line: line + 1,
        column: character + 1,
        severity,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
      },
    ];
  });
}

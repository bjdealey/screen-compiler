import {
  resolveImport,
  type AnalyzeRequest,
  type AppPath,
  type CompiledModule,
  type ComponentProblem,
  type MissingImport,
  type ResolvedImport,
} from '@screen-compiler/shared';
import ts from '../typescript.mjs';

export type ModulesInput = Pick<AnalyzeRequest, 'files' | 'assetPaths' | 'aliases'>;

/**
 * Compiles to CommonJS, run as `function (require, module, exports)`. JSX uses the automatic
 * runtime, so it requires `react/jsx-runtime`. Imports that are never used as values are dropped,
 * which removes `import type` and imports used only as types.
 */
const COMPILER_OPTIONS: ts.CompilerOptions = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.ReactJSX,
  esModuleInterop: true,
  verbatimModuleSyntax: false,
  sourceMap: false,
  inlineSourceMap: false,
  removeComments: false,
};

/** The specifiers of the `require("...")` calls in compiled code, in order of first use. */
function requiredSpecifiers(code: string): string[] {
  const found = new Set<string>();
  const sourceFile = ts.createSourceFile('module.js', code, ts.ScriptTarget.ES2022, true);
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      node.arguments.length === 1
    ) {
      const [argument] = node.arguments;
      if (argument !== undefined && ts.isStringLiteralLike(argument)) found.add(argument.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...found];
}

/**
 * Every source file except `.d.ts` as a CompiledModule. This only parses and compiles: the
 * uploaded code is untrusted and never runs here. A file with a syntax error still gets a module;
 * the syntax error is reported by the component analysis.
 *
 * TypeScript recurses, and asserts, so a few files make it throw. With `onFailure`, such a file
 * gets an empty module and is named to the caller; without it, the error is thrown.
 */
export function compileModules(
  input: ModulesInput,
  onFailure?: (path: AppPath) => void,
): CompiledModule[] {
  const filePaths = new Set<AppPath>(input.assetPaths);
  for (const file of input.files) filePaths.add(file.path);

  const modules: CompiledModule[] = [];
  for (const file of input.files) {
    if (file.kind !== 'source' || file.path.endsWith('.d.ts')) continue;
    let code = '';
    let specifiers: string[] = [];
    try {
      const output = ts.transpileModule(file.content, {
        fileName: file.path,
        compilerOptions: COMPILER_OPTIONS,
        reportDiagnostics: false,
      }).outputText;
      specifiers = requiredSpecifiers(output);
      code = output;
    } catch (error) {
      if (onFailure === undefined) throw error;
      onFailure(file.path);
    }
    const imports: Record<string, ResolvedImport> = {};
    for (const specifier of specifiers) {
      imports[specifier] = resolveImport(specifier, file.path, filePaths, input.aliases);
    }
    modules.push({ path: file.path, code, imports });
  }
  return modules;
}

/**
 * The specifiers a module can't resolve, directly or through the uploaded modules it requires,
 * each once, in the order they are met. An outside package, and a file that wasn't uploaded, both
 * count. Style and asset files resolve, so they never do.
 */
export function unresolvedImportsOf(path: AppPath, modules: readonly CompiledModule[]): string[] {
  const byPath = new Map<AppPath, CompiledModule>(modules.map((module) => [module.path, module]));
  const unresolved = new Set<string>();
  const visited = new Set<AppPath>();
  const visit = (current: AppPath): void => {
    if (visited.has(current)) return;
    visited.add(current);
    const module = byPath.get(current);
    if (module === undefined) return;
    for (const [specifier, resolved] of Object.entries(module.imports)) {
      if (resolved.kind === 'external') unresolved.add(specifier);
      else if (resolved.kind === 'file') visit(resolved.path);
    }
  };
  visit(path);
  return [...unresolved];
}

/** The UNRESOLVED_IMPORT problem for each unresolved specifier. */
export function unresolvedImportProblems(
  specifiers: readonly string[],
  missing: ReadonlyMap<string, MissingImport>,
): ComponentProblem[] {
  return specifiers.map((specifier) => ({
    code: 'UNRESOLVED_IMPORT',
    message:
      missing.get(specifier) === 'file'
        ? `The file "${specifier}" isn't in the project, so the preview shows a placeholder.`
        : `The preview doesn't have the package "${specifier}", so it shows a placeholder. The component still exports normally.`,
    specifier,
  }));
}

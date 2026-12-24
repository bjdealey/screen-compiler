import {
  missingImports,
  type AppPath,
  type CompiledModule,
  type ComponentProblem,
  type ComponentSpec,
  type Diagnostic,
} from '@screen-compiler/shared';
import ts from '../typescript.mjs';
import {
  createAnalysisProgram,
  nodeFileSystem,
  type AnalysisInput,
  type RealFileSystem,
} from './host.ts';
import { compileModules, unresolvedImportProblems, unresolvedImportsOf } from './modules.ts';
import {
  findFunctionNode,
  MAX_DESCRIPTION_LENGTH,
  readProps,
  truncate,
  unwrap,
  type ReadProps,
} from './props.ts';
import { isJsxLike } from './reactTypes.ts';

export interface ComponentsResult {
  /** Sorted by name, then by file. */
  components: ComponentSpec[];
  /** The syntax errors of the uploaded files. */
  diagnostics: Diagnostic[];
}

/** "sign-in_card.tsx" gives "SignInCard". */
function pascalCase(fileName: string): string {
  const base = fileName.split('/').pop() ?? fileName;
  const stem = base.replace(/\..*$/, '');
  return stem
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== '')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
}

function expressionHasJsx(expression: ts.Expression): boolean {
  const node = unwrap(expression);
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
    return true;
  }
  if (ts.isConditionalExpression(node)) {
    return expressionHasJsx(node.whenTrue) || expressionHasJsx(node.whenFalse);
  }
  if (ts.isBinaryExpression(node)) {
    return expressionHasJsx(node.right) || expressionHasJsx(node.left);
  }
  return false;
}

/** True when a function returns JSX, read from the syntax (the fallback when types aren't there). */
function returnsJsxSyntactically(fn: ts.SignatureDeclaration): boolean {
  const body = (fn as { body?: ts.Node }).body;
  if (body === undefined) return false;
  if (!ts.isBlock(body)) return expressionHasJsx(body as ts.Expression);
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found || ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression !== undefined) {
      found = expressionHasJsx(node.expression);
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  return found;
}

function functionOf(declaration: ts.Declaration): ts.SignatureDeclaration | undefined {
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  let initializer: ts.Expression | undefined;
  if (ts.isVariableDeclaration(declaration)) initializer = declaration.initializer;
  else if (ts.isExportAssignment(declaration)) initializer = declaration.expression;
  if (initializer === undefined) return undefined;
  const expression = unwrap(initializer);
  return ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)
    ? expression
    : undefined;
}

/** The name of a default export: the function's, or else the file's base name in PascalCase. */
function defaultExportName(declaration: ts.Declaration, path: AppPath): string {
  const fallback = pascalCase(path);
  if (
    (ts.isFunctionDeclaration(declaration) || ts.isVariableDeclaration(declaration)) &&
    declaration.name !== undefined &&
    ts.isIdentifier(declaration.name)
  ) {
    return declaration.name.text;
  }
  if (ts.isExportAssignment(declaration)) {
    const expression = unwrap(declaration.expression);
    if (ts.isFunctionExpression(expression) && expression.name !== undefined) {
      return expression.name.text;
    }
    if (ts.isCallExpression(expression)) {
      for (const argument of expression.arguments) {
        const inner = unwrap(argument);
        if (ts.isFunctionExpression(inner) && inner.name !== undefined) return inner.name.text;
      }
    }
  }
  return fallback;
}

/** What a file TypeScript threw on is reported as. */
export function unreadableDiagnostic(path: AppPath): Diagnostic {
  return {
    path,
    line: 1,
    column: 1,
    severity: 'error',
    message:
      'TypeScript couldn’t read this file. Check it for unbalanced or very deeply nested code.',
  };
}

function documentation(checker: ts.TypeChecker, ...symbols: ts.Symbol[]): string | undefined {
  for (const symbol of symbols) {
    const text = ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim();
    if (text !== '') return truncate(text, MAX_DESCRIPTION_LENGTH);
  }
  return undefined;
}

function diagnosticOf(path: AppPath, sourceFile: ts.SourceFile, d: ts.Diagnostic): Diagnostic {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(d.start ?? 0);
  return {
    path,
    line: line + 1,
    column: character + 1,
    severity: 'error',
    message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
  };
}

/**
 * Every exported component of the uploaded source files: a capitalised exported function or
 * const that returns JSX or is typed as a React component, named or default. Each has its name,
 * import kind, description, props and children setting, and the problems of its file
 * (SOURCE_ERROR), its props type (NO_PROPS_TYPE) and its imports (UNRESOLVED_IMPORT, read from the
 * compiled modules), and REQUIRED_PROP_NEEDS_VALUE for a required prop with no default and no
 * value built from its type.
 */
export function findComponents(
  input: AnalysisInput,
  realFs: RealFileSystem = nodeFileSystem,
  modules: readonly CompiledModule[] = compileModules(input),
): ComponentsResult {
  const { program, toVirtual } = createAnalysisProgram(input, realFs);
  const checker = program.getTypeChecker();
  const components: ComponentSpec[] = [];
  const missing = missingImports(modules);
  const diagnostics: Diagnostic[] = [];

  /** Reads one file's syntax errors and exported components. */
  const readFile = (path: AppPath, sourceFile: ts.SourceFile): void => {
    const syntax = program
      .getSyntacticDiagnostics(sourceFile)
      .map((diagnostic) => diagnosticOf(path, sourceFile, diagnostic));
    diagnostics.push(...syntax);

    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    if (moduleSymbol === undefined || path.endsWith('.d.ts')) return;

    for (const exported of checker.getExportsOfModule(moduleSymbol)) {
      const target =
        exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      const declaration = target.valueDeclaration ?? target.declarations?.[0];
      if (!(target.flags & ts.SymbolFlags.Value) || declaration === undefined) continue;
      // A re-export belongs to the file that declares the component.
      if (declaration.getSourceFile() !== sourceFile) continue;

      const importKind = exported.name === 'default' ? 'default' : 'named';
      const name = importKind === 'default' ? defaultExportName(declaration, path) : exported.name;
      if (!/^[A-Z]/.test(name)) continue;

      const fn = functionOf(declaration);
      const type = checker.getNonNullableType(
        checker.getTypeOfSymbolAtLocation(target, declaration),
      );
      const signatures = type.getCallSignatures();
      const signature =
        signatures.find((candidate) => isJsxLike(checker.getReturnTypeOfSignature(candidate))) ??
        (fn !== undefined && returnsJsxSyntactically(fn) ? signatures[0] : undefined);
      if (signature === undefined) continue;

      const problems: ComponentProblem[] = [];
      let read: ReadProps = { props: [], children: 'none' };
      if (syntax.length > 0) {
        problems.push({
          code: 'SOURCE_ERROR',
          message: `${path} has a syntax error at line ${syntax[0]?.line ?? 1}: ${syntax[0]?.message ?? ''}`,
        });
      } else {
        const parameter = signature.getParameters()[0];
        const propsType =
          parameter === undefined
            ? undefined
            : checker.getTypeOfSymbolAtLocation(
                parameter,
                parameter.valueDeclaration ?? declaration,
              );
        if (
          propsType !== undefined &&
          propsType.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)
        ) {
          problems.push({
            code: 'NO_PROPS_TYPE',
            message: `The props type of ${name} can't be read, so it is treated as taking no props.`,
          });
        } else if (propsType !== undefined) {
          read = readProps(program, propsType, declaration, findFunctionNode(declaration));
        }
      }

      for (const prop of read.props) {
        if (prop.required && prop.default === undefined && prop.typeDefault === undefined) {
          problems.push({
            code: 'REQUIRED_PROP_NEEDS_VALUE',
            message: `The required prop ${prop.name} of ${name} has no value that can be built from its type (${prop.typeText}), so it needs one.`,
            prop: prop.name,
          });
        }
      }

      const unresolvedImports = unresolvedImportsOf(path, modules);
      problems.push(...unresolvedImportProblems(unresolvedImports, missing));

      const description = documentation(checker, exported, target);
      components.push({
        ref: { file: path, exportName: exported.name },
        name,
        importKind,
        ...(description === undefined ? {} : { description }),
        props: read.props,
        children: read.children,
        problems,
        unresolvedImports,
      });
    }
  };

  for (const file of input.files) {
    if (file.kind !== 'source') continue;
    const sourceFile = program.getSourceFile(toVirtual(file.path));
    if (sourceFile === undefined) continue;
    try {
      readFile(file.path, sourceFile);
    } catch {
      // The type checker recurses, so a long enough chain of declarations overflows it.
      diagnostics.push(unreadableDiagnostic(file.path));
    }
  }

  components.sort(
    (a, b) =>
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
      (a.ref.file < b.ref.file ? -1 : a.ref.file > b.ref.file ? 1 : 0),
  );
  return { components, diagnostics };
}

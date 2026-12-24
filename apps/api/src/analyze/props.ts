import type { JsonValue, PropKind, PropSpec, PropValue } from '@screen-compiler/shared';
import ts from '../typescript.mjs';
import {
  ELEMENT_TYPES,
  isJsxLike,
  isReactSymbol,
  members,
  REACT_TYPES,
  STRICT_ELEMENT_TYPES,
} from './reactTypes.ts';
import { buildTypeDefault } from './typeDefaults.ts';

/** Standard classes whose values can't be written as literals. */
const UNWRITABLE_GLOBALS = new Set(['Date', 'Map', 'Set']);
/** Standard types that are searched: arrays, and the anonymous types of mapped types like Record. */
const SEARCHED_LIBRARY_TYPES = new Set(['Array', 'ReadonlyArray', '__type', '__object']);
/**
 * The longest description and type text the analysis answers with. Every component that shares
 * a props type repeats them, so an uncapped one is multiplied by the number of components.
 */
export const MAX_DESCRIPTION_LENGTH = 2_000;
export const MAX_TYPE_TEXT_LENGTH = 1_000;

/** `text`, cut short with an ellipsis when it's longer than `max`. */
export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** How deep an object's properties are searched for values that can't be written. */
const MAX_DEPTH = 6;

export type ChildrenSetting = 'none' | 'optional' | 'required';

export interface ReadProps {
  props: PropSpec[];
  children: ChildrenSetting;
}

export function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/** The function a component is written as, looking through `memo(...)` and `forwardRef(...)`. */
export function findFunctionNode(declaration: ts.Declaration): ts.SignatureDeclaration | undefined {
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  const fromExpression = (expression: ts.Expression): ts.SignatureDeclaration | undefined => {
    const node = unwrap(expression);
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return node;
    if (ts.isCallExpression(node)) {
      for (const argument of node.arguments) {
        const found = fromExpression(argument);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };
  if (ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined) {
    return fromExpression(declaration.initializer);
  }
  if (ts.isExportAssignment(declaration)) return fromExpression(declaration.expression);
  return undefined;
}

interface Context {
  program: ts.Program;
  checker: ts.TypeChecker;
}

function isLibrarySymbol(context: Context, symbol: ts.Symbol): boolean {
  return (symbol.declarations ?? []).some((declaration) =>
    context.program.isSourceFileDefaultLibrary(declaration.getSourceFile()),
  );
}

function hasCallSignature(type: ts.Type): boolean {
  return members(type).some((member) => member.getCallSignatures().length > 0);
}

/** True for a TypeScript enum, Date, Map, Set, symbol, bigint or class instance, or an object holding one. */
function holdsUnsupported(
  context: Context,
  type: ts.Type,
  seen: Set<ts.Type> = new Set(),
  depth = 0,
): boolean {
  if (depth > MAX_DEPTH || seen.has(type)) return false;
  seen.add(type);
  if (
    type.flags &
    (ts.TypeFlags.Enum |
      ts.TypeFlags.EnumLiteral |
      ts.TypeFlags.ESSymbol |
      ts.TypeFlags.UniqueESSymbol |
      ts.TypeFlags.BigInt |
      ts.TypeFlags.BigIntLiteral)
  ) {
    return true;
  }
  if (type.isUnionOrIntersection()) {
    return type.types.some((member) => holdsUnsupported(context, member, seen, depth + 1));
  }
  if (!(type.flags & ts.TypeFlags.Object) || type.getCallSignatures().length > 0) return false;

  const { checker } = context;
  const symbol = type.getSymbol();
  if (symbol !== undefined) {
    const library = isLibrarySymbol(context, symbol);
    if (library && UNWRITABLE_GLOBALS.has(symbol.name)) return true;
    if (symbol.flags & ts.SymbolFlags.Class) return true;
    // Other standard types (DOM, Promise, ...) are not searched.
    if (library && !SEARCHED_LIBRARY_TYPES.has(symbol.name)) return false;
  }
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    return checker
      .getTypeArguments(type as ts.TypeReference)
      .some((argument) => holdsUnsupported(context, argument, seen, depth + 1));
  }
  for (const property of checker.getPropertiesOfType(type)) {
    const declaration = property.valueDeclaration ?? property.declarations?.[0];
    const propertyType =
      declaration === undefined
        ? checker.getTypeOfSymbol(property)
        : checker.getTypeOfSymbolAtLocation(property, declaration);
    if (holdsUnsupported(context, propertyType, seen, depth + 1)) return true;
  }
  return checker
    .getIndexInfosOfType(type)
    .some((info) => holdsUnsupported(context, info.type, seen, depth + 1));
}

type Literal = string | number;

function literalValuesOf(type: ts.Type): Literal[] | undefined {
  const values: Literal[] = [];
  for (const member of members(type)) {
    if (member.flags & ts.TypeFlags.EnumLiteral) return undefined;
    if (!(member.flags & (ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral))) {
      return undefined;
    }
    const value = (member as ts.LiteralType).value;
    if (typeof value !== 'string' && typeof value !== 'number') return undefined;
    values.push(value);
  }
  return values;
}

/**
 * The literals of a union in the order they're written. The compiler orders a union by when each
 * member was first seen, so the type node is read instead, through aliases and nested unions.
 */
function writtenLiterals(
  context: Context,
  node: ts.TypeNode | undefined,
  into: Literal[],
  depth = 0,
): void {
  if (node === undefined || depth > 8) return;
  const { checker } = context;
  if (ts.isParenthesizedTypeNode(node)) {
    writtenLiterals(context, node.type, into, depth + 1);
  } else if (ts.isUnionTypeNode(node)) {
    for (const member of node.types) writtenLiterals(context, member, into, depth + 1);
  } else if (ts.isTypeReferenceNode(node)) {
    let symbol = checker.getSymbolAtLocation(node.typeName);
    if (symbol !== undefined && symbol.flags & ts.SymbolFlags.Alias) {
      symbol = checker.getAliasedSymbol(symbol);
    }
    const alias = symbol?.declarations?.find(ts.isTypeAliasDeclaration);
    if (alias !== undefined) {
      writtenLiterals(context, alias.type, into, depth + 1);
    }
  } else {
    const values = literalValuesOf(checker.getTypeFromTypeNode(node));
    if (values !== undefined) into.push(...values);
  }
}

function enumOptions(context: Context, type: ts.Type, node: ts.TypeNode | undefined): Literal[] {
  const fromType = literalValuesOf(type) ?? [];
  const written: Literal[] = [];
  writtenLiterals(context, node, written);
  const wanted = new Set(fromType);
  const ordered = [...new Set(written)].filter((value) => wanted.has(value));
  return ordered.length === wanted.size ? ordered : fromType;
}

interface Classified {
  kind: PropKind;
  options?: Literal[];
}

/** Applies the ten rules of interfaces.md to a prop's type, which has no undefined or null left. */
function classify(
  context: Context,
  declared: ts.Type,
  type: ts.Type,
  node: ts.TypeNode | undefined,
): Classified {
  if (hasCallSignature(type)) return { kind: 'function' };
  if (type.flags & ts.TypeFlags.String) return { kind: 'string' };
  if (type.flags & ts.TypeFlags.Number) return { kind: 'number' };
  if (type.flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) {
    return { kind: 'boolean' };
  }
  const literals = literalValuesOf(type);
  if (literals !== undefined && literals.length > 0) {
    return { kind: 'enum', options: enumOptions(context, type, node) };
  }
  const parts = members(type);
  const isReactNode =
    declared.aliasSymbol?.name === 'ReactNode' ||
    type.aliasSymbol?.name === 'ReactNode' ||
    (parts.some((part) => isReactSymbol(part.getSymbol(), ELEMENT_TYPES)) &&
      parts.some((part) => part.flags & ts.TypeFlags.String));
  if (isReactNode) return { kind: 'node' };
  if (parts.every((part) => isReactSymbol(part.getSymbol(), STRICT_ELEMENT_TYPES))) {
    return { kind: 'element' };
  }
  if (holdsUnsupported(context, type)) return { kind: 'unsupported' };
  return { kind: 'json' };
}

function jsonOf(expression: ts.Expression): JsonValue | undefined {
  const node = unwrap(expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)
  ) {
    return -Number(node.operand.text);
  }
  if (ts.isArrayLiteralExpression(node)) {
    const items: JsonValue[] = [];
    for (const element of node.elements) {
      const item = jsonOf(element);
      if (item === undefined) return undefined;
      items.push(item);
    }
    return items;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const result: Record<string, JsonValue> = {};
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property)) return undefined;
      const name = property.name;
      if (!ts.isIdentifier(name) && !ts.isStringLiteralLike(name) && !ts.isNumericLiteral(name)) {
        return undefined;
      }
      const value = jsonOf(property.initializer);
      if (value === undefined) return undefined;
      result[name.text] = value;
    }
    return result;
  }
  return undefined;
}

/** A parameter default written as a literal, as the prop's value, or undefined when it isn't one. */
function defaultValue(
  expression: ts.Expression,
  kind: PropKind,
  options: Literal[] | undefined,
): PropValue | undefined {
  const node = unwrap(expression);
  const value = jsonOf(node);
  switch (kind) {
    case 'string':
      return typeof value === 'string' ? { kind, value } : undefined;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? { kind, value } : undefined;
    case 'boolean':
      return typeof value === 'boolean' ? { kind, value } : undefined;
    case 'enum':
      return (typeof value === 'string' || typeof value === 'number') &&
        (options ?? []).includes(value)
        ? { kind, value }
        : undefined;
    case 'node':
      return typeof value === 'string' ? { kind, value } : undefined;
    case 'element':
      return ts.isJsxFragment(node) && node.children.length === 0 ? { kind } : undefined;
    case 'function':
      return (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
        node.body !== undefined &&
        ts.isBlock(node.body) &&
        node.body.statements.length === 0
        ? {
            kind,
            isAsync: (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Async) !== 0,
          }
        : undefined;
    case 'json':
      return value === undefined ? undefined : { kind, value };
    case 'unsupported':
      return undefined;
  }
}

/** The defaults in the parameter list's destructuring: `({ size = 'md' }) => ...`. */
function parameterDefaults(fn: ts.SignatureDeclaration | undefined): Map<string, ts.Expression> {
  const defaults = new Map<string, ts.Expression>();
  const pattern = fn?.parameters[0]?.name;
  if (pattern === undefined || !ts.isObjectBindingPattern(pattern)) return defaults;
  for (const element of pattern.elements) {
    if (element.dotDotDotToken !== undefined || element.initializer === undefined) continue;
    const key = element.propertyName ?? element.name;
    if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) {
      defaults.set(key.text, element.initializer);
    }
  }
  return defaults;
}

/** The names of the props that a mapped type (`Pick<Props, 'a'>`) gives the props type. */
function namesFromMappedTypes(checker: ts.TypeChecker, type: ts.Type): Set<string> {
  const names = new Set<string>();
  for (const part of type.isUnionOrIntersection() ? type.types : [type]) {
    if (
      part.flags & ts.TypeFlags.Object &&
      (part as ts.ObjectType).objectFlags & ts.ObjectFlags.Mapped
    ) {
      for (const property of checker.getPropertiesOfType(part)) names.add(property.name);
    }
  }
  return names;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The props of a component and its children setting, from the type of its first parameter.
 * Node-like `children` sets the setting and is left out of the props; `ref` and `key` from React's
 * own types are left out too.
 */
export function readProps(
  program: ts.Program,
  propsType: ts.Type,
  location: ts.Node,
  fn: ts.SignatureDeclaration | undefined,
): ReadProps {
  const checker = program.getTypeChecker();
  const context: Context = { program, checker };
  const defaults = parameterDefaults(fn);
  const mapped = namesFromMappedTypes(checker, propsType);
  const props: PropSpec[] = [];
  let children: ChildrenSetting = 'none';

  for (const property of checker.getPropertiesOfType(checker.getNonNullableType(propsType))) {
    const declaration = property.valueDeclaration ?? property.declarations?.[0];
    if (
      (property.name === 'ref' || property.name === 'key') &&
      (property.declarations ?? []).some((d) => REACT_TYPES.test(d.getSourceFile().fileName))
    ) {
      continue;
    }
    const declared = checker.getTypeOfSymbolAtLocation(property, declaration ?? location);
    const type = checker.getNonNullableType(declared);
    const required = (property.flags & ts.SymbolFlags.Optional) === 0;

    if (property.name === 'children' && isJsxLike(type)) {
      children = required ? 'required' : 'optional';
      continue;
    }

    const typeNode =
      declaration !== undefined && 'type' in declaration
        ? ((declaration as { type?: ts.TypeNode }).type ?? undefined)
        : undefined;
    const { kind, options } = classify(context, declared, type, typeNode);
    const initializer = defaults.get(property.name);
    const parameterDefault =
      initializer === undefined ? undefined : defaultValue(initializer, kind, options);
    const typeDefault = buildTypeDefault(context, {
      name: property.name,
      kind,
      options,
      type,
      node: typeNode,
    });
    // A prop picked or omitted through a mapped type (Pick, Omit) doesn't carry its JSDoc over.
    const description = mapped.has(property.name)
      ? ''
      : ts.displayPartsToString(property.getDocumentationComment(checker)).trim();

    props.push({
      name: property.name,
      required,
      kind,
      ...(options === undefined ? {} : { options }),
      ...(parameterDefault === undefined ? {} : { default: parameterDefault }),
      ...(typeDefault === undefined ? {} : { typeDefault }),
      ...(description === '' ? {} : { description: truncate(description, MAX_DESCRIPTION_LENGTH) }),
      typeText: truncate(
        collapse(
          typeNode?.getText() ??
            checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation),
        ),
        MAX_TYPE_TEXT_LENGTH,
      ),
    });
  }
  return { props, children };
}

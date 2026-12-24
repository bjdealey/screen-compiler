import type { JsonValue, PropKind, PropValue } from '@screen-compiler/shared';
import ts from '../typescript.mjs';
import { isJsxLike, members } from './reactTypes.ts';

/** How many levels of objects are filled in: the prop's own object is level 1. */
export const MAX_OBJECT_DEPTH = 4;
/** How far a written union is followed through aliases and parentheses. */
const MAX_NODE_DEPTH = 8;
/** Standard types that are built like plain objects: the anonymous types of mapped types like Record. */
const PLAIN_LIBRARY_TYPES = new Set(['__type', '__object']);
const PROMISE_TYPES = new Set(['Promise', 'PromiseLike']);
const NOTHING =
  ts.TypeFlags.Void |
  ts.TypeFlags.Never |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Unknown |
  ts.TypeFlags.Any;

export interface BuildContext {
  program: ts.Program;
  checker: ts.TypeChecker;
}

export interface BuildInput {
  /** The prop's name: the text a string is built as. */
  name: string;
  kind: PropKind;
  options?: (string | number)[];
  /** The prop's type with undefined and null removed. */
  type: ts.Type;
  /** The type as written, which gives a union its written order. */
  node?: ts.TypeNode;
}

function isLibraryType(context: BuildContext, type: ts.Type): boolean {
  return (type.getSymbol()?.declarations ?? []).some((declaration) =>
    context.program.isSourceFileDefaultLibrary(declaration.getSourceFile()),
  );
}

function declaredType(node: ts.Node | undefined): ts.TypeNode | undefined {
  if (node === undefined || !('type' in node)) return undefined;
  const type = (node as { type?: unknown }).type;
  return type !== undefined && type !== null && ts.isTypeNode(type as ts.Node)
    ? (type as ts.TypeNode)
    : undefined;
}

/** The types a type node writes, in the order it writes them, through aliases and nested unions. */
function writtenTypes(context: BuildContext, node: ts.TypeNode, into: ts.Type[], depth = 0): void {
  const { checker } = context;
  if (depth > MAX_NODE_DEPTH) return;
  if (ts.isParenthesizedTypeNode(node)) {
    writtenTypes(context, node.type, into, depth + 1);
  } else if (ts.isUnionTypeNode(node)) {
    for (const member of node.types) writtenTypes(context, member, into, depth + 1);
  } else {
    if (ts.isTypeReferenceNode(node) && node.typeArguments === undefined) {
      let symbol = checker.getSymbolAtLocation(node.typeName);
      if (symbol !== undefined && symbol.flags & ts.SymbolFlags.Alias) {
        symbol = checker.getAliasedSymbol(symbol);
      }
      const alias = symbol?.declarations?.find(ts.isTypeAliasDeclaration);
      if (alias !== undefined && alias.typeParameters === undefined) {
        writtenTypes(context, alias.type, into, depth + 1);
        return;
      }
    }
    into.push(...members(checker.getTypeFromTypeNode(node)));
  }
}

/** The members of a union in the order they're written; the compiler orders them by type id. */
function orderedMembers(context: BuildContext, type: ts.Type, node: ts.TypeNode | undefined) {
  const all = members(type);
  if (!type.isUnion() || node === undefined) return all;
  const written: ts.Type[] = [];
  writtenTypes(context, node, written);
  const wanted = new Set(all);
  const ordered = [...new Set(written)].filter((member) => wanted.has(member));
  return [...ordered, ...all.filter((member) => !ordered.includes(member))];
}

function isNothing(type: ts.Type): boolean {
  return members(type).every((member) => (member.flags & NOTHING) !== 0);
}

/** A value of a type that JSON can hold, or undefined when none can be built from it. */
function buildJson(
  context: BuildContext,
  type: ts.Type,
  node: ts.TypeNode | undefined,
  name: string,
  level: number,
): JsonValue | undefined {
  const { checker } = context;
  const { flags } = type;
  if (flags & ts.TypeFlags.StringLiteral) return (type as ts.StringLiteralType).value;
  if (flags & ts.TypeFlags.NumberLiteral) return (type as ts.NumberLiteralType).value;
  if (flags & ts.TypeFlags.BooleanLiteral) {
    return (type as unknown as { intrinsicName: string }).intrinsicName === 'true';
  }
  if (flags & ts.TypeFlags.String) return name;
  if (flags & ts.TypeFlags.Number) return 0;
  if (flags & ts.TypeFlags.Boolean) return false;
  if (flags & ts.TypeFlags.Null) return null;
  if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return undefined;

  // ReactNode text is valid as a value of its type, so it is built as empty text.
  const parts = members(type);
  if (
    isJsxLike(type) &&
    (type.aliasSymbol?.name === 'ReactNode' ||
      parts.some((part) => part.flags & ts.TypeFlags.String))
  ) {
    return '';
  }

  if (type.isUnion()) {
    for (const member of orderedMembers(context, type, node)) {
      const built = buildJson(context, member, node, name, level);
      if (built !== undefined) return built;
    }
    return undefined;
  }

  if (!(flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return undefined;
  if (type.isIntersection() && type.types.some((part) => !(part.flags & ts.TypeFlags.Object))) {
    return undefined;
  }
  if (type.getCallSignatures().length > 0) return undefined;

  if (checker.isArrayType(type)) return [];
  if (checker.isTupleType(type)) {
    if (level > MAX_OBJECT_DEPTH) return undefined;
    const target = (type as ts.TypeReference).target as ts.TupleType;
    const items: JsonValue[] = [];
    const elements = checker.getTypeArguments(type as ts.TypeReference);
    for (const element of elements.slice(0, target.minLength)) {
      const built = buildJson(context, element, undefined, name, level + 1);
      if (built === undefined) return undefined;
      items.push(built);
    }
    return items;
  }

  const symbol = type.getSymbol();
  if (symbol !== undefined) {
    if (symbol.flags & ts.SymbolFlags.Class) return undefined;
    if (isLibraryType(context, type) && !PLAIN_LIBRARY_TYPES.has(symbol.name)) return undefined;
  }
  if (level > MAX_OBJECT_DEPTH) return undefined;

  const result: Record<string, JsonValue> = {};
  for (const property of checker.getPropertiesOfType(type)) {
    if (property.flags & ts.SymbolFlags.Optional) continue;
    const declaration = property.valueDeclaration ?? property.declarations?.[0];
    const propertyType =
      declaration === undefined
        ? checker.getTypeOfSymbol(property)
        : checker.getTypeOfSymbolAtLocation(property, declaration);
    const built = buildJson(
      context,
      propertyType,
      declaredType(declaration),
      property.name,
      level + 1,
    );
    if (built === undefined) return undefined;
    result[property.name] = built;
  }
  return result;
}

function isPromise(context: BuildContext, type: ts.Type): boolean {
  const symbol = type.getSymbol();
  return symbol !== undefined && PROMISE_TYPES.has(symbol.name) && isLibraryType(context, type);
}

/** The value a function type returns, as `() => value`, or `() => {}` for one that returns nothing. */
function buildFunction(context: BuildContext, input: BuildInput): PropValue | undefined {
  const { checker } = context;
  const signature = members(input.type)
    .flatMap((member) => member.getCallSignatures())
    .at(0);
  if (signature === undefined) return undefined;

  let returned = checker.getReturnTypeOfSignature(signature);
  let node = declaredType(signature.declaration);
  const isAsync = isPromise(context, returned);
  if (isAsync) {
    if (node !== undefined && ts.isTypeReferenceNode(node)) {
      node = node.typeArguments?.length === 1 ? node.typeArguments[0] : undefined;
    } else {
      node = undefined;
    }
    returned = checker.getAwaitedType(returned) ?? returned;
  }

  if (isNothing(returned)) return { kind: 'function', isAsync };
  const returns = buildJson(context, returned, node, input.name, 1);
  return returns === undefined ? undefined : { kind: 'function', isAsync, returns };
}

/**
 * A value of the prop's type, or undefined when none can be built: an `unsupported` prop, an
 * object holding a `Date`, a union with no member that can be built, or objects nested deeper than
 * MAX_OBJECT_DEPTH.
 */
export function buildTypeDefault(context: BuildContext, input: BuildInput): PropValue | undefined {
  switch (input.kind) {
    case 'string':
      return { kind: 'string', value: input.name };
    case 'number':
      return { kind: 'number', value: 0 };
    case 'boolean':
      return { kind: 'boolean', value: false };
    case 'enum': {
      const first = input.options?.[0];
      return first === undefined ? undefined : { kind: 'enum', value: first };
    }
    case 'node':
      return { kind: 'node', value: '' };
    case 'element':
      return { kind: 'element' };
    case 'function':
      return buildFunction(context, input);
    case 'json': {
      const value = buildJson(context, input.type, input.node, input.name, 1);
      return value === undefined ? undefined : { kind: 'json', value };
    }
    case 'unsupported':
      return undefined;
  }
}

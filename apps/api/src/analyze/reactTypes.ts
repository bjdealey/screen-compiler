import ts from '../typescript.mjs';

export const REACT_TYPES = /[\\/]@types[\\/]react[\\/]/;
export const ELEMENT_TYPES = new Set(['Element', 'ReactElement', 'ReactPortal']);
export const STRICT_ELEMENT_TYPES = new Set(['Element', 'ReactElement']);

export function isReactSymbol(symbol: ts.Symbol | undefined, names: Set<string>): boolean {
  return (
    symbol !== undefined &&
    names.has(symbol.name) &&
    (symbol.declarations ?? []).some((declaration) =>
      REACT_TYPES.test(declaration.getSourceFile().fileName),
    )
  );
}

export function members(type: ts.Type): ts.Type[] {
  return type.isUnion() ? type.types : [type];
}

/** True for JSX.Element, ReactElement or ReactNode (which includes them), alone or in a union. */
export function isJsxLike(type: ts.Type): boolean {
  return members(type).some((member) => isReactSymbol(member.getSymbol(), ELEMENT_TYPES));
}

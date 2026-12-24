import {
  relativeImportPath,
  type AppPath,
  type ComponentRef,
  type LayoutNode,
} from '@screen-compiler/shared';
import type { ComponentName } from './jsx.ts';

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** One component's import binding. */
interface Binding {
  ref: ComponentRef;
  local: string;
}

/** The import statements for a screen, and the name each component is written as. */
export interface ScreenImports {
  /** One `import ... from "...";` per component file, in order of first use. */
  statements: string[];
  nameOf: ComponentName;
}

function refKey(ref: ComponentRef): string {
  return JSON.stringify([ref.file, ref.exportName]);
}

/** The distinct components a layout tree uses, in order of first appearance. */
function usedComponents(node: LayoutNode, found: Map<string, ComponentRef>): void {
  if (node.type === 'instance') {
    const key = refKey(node.component);
    if (!found.has(key)) found.set(key, node.component);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) usedComponents(child, found);
  }
}

/** PascalCase of the identifier-ish words in `text`. */
function pascal(text: string): string {
  return text
    .split(/[^A-Za-z0-9_$]+/)
    .filter((word) => word !== '')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
}

/**
 * A JSX-safe identifier from a wanted name: JSX treats a lowercase tag as a DOM element, so the
 * name starts with an uppercase letter, and it is a plain identifier.
 */
function jsxIdentifier(wanted: string): string {
  const cleaned = wanted.replace(/[^A-Za-z0-9_$]/g, '');
  const name = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  return /^[A-Z]/.test(name) ? name : `Component${name}`;
}

/** The name a default export is given: its file's name, or its folder's for an index file. */
function defaultExportName(file: AppPath): string {
  const segments = file.split('/');
  const base = (segments.pop() ?? '').replace(/\.[^.]+$/, '');
  const named = base === 'index' ? (segments.pop() ?? '') : base;
  return jsxIdentifier(pascal(named));
}

function specifierName(name: string): string {
  return IDENTIFIER.test(name) ? name : JSON.stringify(name);
}

/** `Default`, `{ A, B as C }` or both, from the bindings of one file. */
function importClause(bindings: Binding[]): string {
  const defaultBinding = bindings.find((binding) => binding.ref.exportName === 'default');
  const named = bindings
    .filter((binding) => binding !== defaultBinding)
    .map(({ ref, local }) =>
      ref.exportName === local ? local : `${specifierName(ref.exportName)} as ${local}`,
    );
  const parts: string[] = [];
  if (defaultBinding !== undefined) parts.push(defaultBinding.local);
  if (named.length > 0) parts.push(`{ ${named.join(', ')} }`);
  return parts.join(', ');
}

/**
 * Plans the imports of a screen file: each component is imported from the relative path
 * (without an extension) from the screen file to the component's file. A named export is a
 * named import, a default export a default import. A component whose name is already taken, by
 * another component or by the screen's own function, is imported under an alias (`Card2`).
 */
export function screenImports(
  screenFile: AppPath,
  screenComponent: string,
  root: LayoutNode,
): ScreenImports {
  const refs = new Map<string, ComponentRef>();
  usedComponents(root, refs);

  const taken = new Set<string>([screenComponent]);
  const bindings = new Map<string, Binding>();
  for (const [key, ref] of refs) {
    const wanted =
      ref.exportName === 'default' ? defaultExportName(ref.file) : jsxIdentifier(ref.exportName);
    let local = wanted;
    for (let n = 2; taken.has(local); n += 1) local = `${wanted}${n}`;
    taken.add(local);
    bindings.set(key, { ref, local });
  }

  const byFile = new Map<AppPath, Binding[]>();
  for (const binding of bindings.values()) {
    const group = byFile.get(binding.ref.file) ?? [];
    group.push(binding);
    byFile.set(binding.ref.file, group);
  }
  const statements = [...byFile].map(
    ([file, group]) =>
      `import ${importClause(group)} from ${JSON.stringify(relativeImportPath(screenFile, file))};`,
  );

  const nameOf: ComponentName = (ref) => {
    const binding = bindings.get(refKey(ref));
    if (binding === undefined) {
      throw new Error(`Component ${JSON.stringify(ref)} is not used by the screen`);
    }
    return binding.local;
  };
  return { statements, nameOf };
}

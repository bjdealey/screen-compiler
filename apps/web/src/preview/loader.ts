import type {
  AppPath,
  ComponentRef,
  CompiledModule,
  CompiledStyle,
  EditorToPreview,
  MissingImport,
  PreviewToEditor,
} from '@screen-compiler/shared';
import { missingImports, PREVIEW_PROTOCOL } from '@screen-compiler/shared';
import * as React from 'react';
import * as ReactDom from 'react-dom';
import * as JsxRuntime from 'react/jsx-runtime';
import { messageOf } from './errors.ts';
import { loadPackages, packagesOf, type LoadedPackages } from './packages.ts';
import type { StyleStarter } from './styles.ts';

// The module loader of the preview frame. It runs the owner's compiled components, which is
// untrusted code: the frame's sandbox is what contains it, not anything in here.

export type LoadMessage = Extract<EditorToPreview, { type: 'load' }>;

/** What the frame renders for a component. */
export type LoadedComponent =
  | { kind: 'component'; component: unknown }
  | { kind: 'placeholder'; component: React.ComponentType }
  | { kind: 'error'; message: string };

export interface Loader {
  /** The component a render should use for `ref`. */
  component(ref: ComponentRef): LoadedComponent;
  /** Whether the analysis the loader was given has this component. */
  has(ref: ComponentRef): boolean;
}

export interface LoaderHooks {
  /** Reports a message to the editor. */
  post(message: PreviewToEditor): void;
  /** Called the first time a module requires a css file, so the frame can apply it. */
  onStyleRequired?(path: AppPath): void;
}

/** Thrown when a module fails; carries the path of the module that failed first. */
class ModuleLoadError extends Error {
  readonly path: AppPath;
  constructor(path: AppPath, message: string) {
    super(message);
    this.path = path;
  }
}

const REACT_MODULES = {
  react: React,
  'react/jsx-runtime': JsxRuntime,
  'react-dom': ReactDom,
} as const;

/** Why something that imports these specifiers can't be previewed, as one sentence part. */
function whyMissing(specifiers: string[], kinds: ReadonlyMap<string, MissingImport>): string {
  const quoted = (kind: MissingImport): string[] =>
    specifiers.filter((s) => (kinds.get(s) ?? 'package') === kind).map((s) => `"${s}"`);
  const files = quoted('file');
  const packages = quoted('package');
  const parts: string[] = [];
  if (files.length === 1) parts.push(`the file ${files[0]} isn't in the project`);
  if (files.length > 1) parts.push(`the files ${files.join(', ')} aren't in the project`);
  if (packages.length > 0) {
    const noun = packages.length === 1 ? 'package' : 'packages';
    parts.push(`the preview doesn't have the ${noun} ${packages.join(', ')}`);
  }
  return parts.join(', and ');
}

function placeholderFor(
  name: string,
  missing: string[],
  kinds: ReadonlyMap<string, MissingImport>,
): React.ComponentType {
  const exportsAnyway = missing.every((specifier) => kinds.get(specifier) !== 'file');
  const text = `${name} can't be previewed: ${whyMissing(missing, kinds)}.${
    exportsAnyway ? ' It still exports normally.' : ''
  }`;
  const Placeholder = (): React.ReactElement =>
    React.createElement(
      'div',
      {
        'data-placeholder': name,
        style: {
          padding: 8,
          border: '1px dashed #b45309',
          background: '#fffbeb',
          color: '#78350f',
          font: '12px/1.4 system-ui, sans-serif',
        },
      },
      text,
    );
  Placeholder.displayName = `Placeholder(${name})`;
  return Placeholder;
}

const refKey = (ref: ComponentRef): string => JSON.stringify([ref.file, ref.exportName]);

/**
 * Builds the loader for one `load` message. Components that can be previewed have their modules
 * evaluated right away, so a module that throws is reported with `loadError` at once. A component
 * with unresolved imports gets a placeholder, and the file that hosts it is never evaluated: a
 * module that requires that file, or a sibling export in it, gets an error instead.
 *
 * `packages` holds every preview package the modules import, already fetched. One that failed is
 * reported once, under its own name, and throws when a module requires it.
 */
export function createLoader(
  message: LoadMessage,
  hooks: LoaderHooks,
  packages: LoadedPackages = new Map(),
): Loader {
  const modules = new Map<AppPath, CompiledModule>(message.modules.map((m) => [m.path, m]));
  const styles = new Map<AppPath, CompiledStyle>(message.styles.map((s) => [s.path, s]));
  const records = new Map<AppPath, { exports: unknown }>();
  const failures = new Map<AppPath, ModuleLoadError>();
  const appliedStyles = new Set<AppPath>();
  const missingKinds = missingImports(message.modules);

  // The files that host a component with unresolved imports, and what each is missing. Their code
  // never runs, whoever asks for it, so a placeholder's file can't be reached by a require or a
  // sibling export either.
  const placeholderFiles = new Map<AppPath, string[]>();
  for (const spec of message.components) {
    if (spec.unresolvedImports.length === 0) continue;
    const missing = placeholderFiles.get(spec.ref.file) ?? [];
    for (const specifier of spec.unresolvedImports) {
      if (!missing.includes(specifier)) missing.push(specifier);
    }
    placeholderFiles.set(spec.ref.file, missing);
  }
  const refusedReported = new Set<AppPath>();

  for (const [name, loaded] of packages) {
    if ('error' in loaded) {
      hooks.post({
        type: 'loadError',
        protocol: PREVIEW_PROTOCOL,
        path: name,
        message: loaded.error,
      });
    }
  }

  function evaluate(path: AppPath): unknown {
    const missing = placeholderFiles.get(path);
    if (missing !== undefined) {
      throw new Error(`${path} can't be previewed: ${whyMissing(missing, missingKinds)}`);
    }
    const done = records.get(path);
    if (done !== undefined) return done.exports;
    const failure = failures.get(path);
    if (failure !== undefined) throw failure;
    const compiled = modules.get(path);
    if (compiled === undefined) throw new ModuleLoadError(path, `There is no module ${path}`);

    const module = { exports: {} as unknown };
    // Recorded before it runs, so a require cycle sees the exports so far, as in CommonJS.
    records.set(path, module);
    const require = (specifier: string): unknown => requireFrom(compiled, specifier);
    try {
      new Function('require', 'module', 'exports', compiled.code)(require, module, module.exports);
    } catch (error) {
      records.delete(path);
      // An error from a module this one required was reported already, under that module's path.
      const failed =
        error instanceof ModuleLoadError ? error : new ModuleLoadError(path, messageOf(error));
      failures.set(path, failed);
      if (!(error instanceof ModuleLoadError)) {
        hooks.post({
          type: 'loadError',
          protocol: PREVIEW_PROTOCOL,
          path,
          message: failed.message,
        });
      }
      throw failed;
    }
    return module.exports;
  }

  function requireFrom(from: CompiledModule, specifier: string): unknown {
    const resolved = from.imports[specifier];
    if (resolved === undefined || resolved.kind === 'external') {
      throw new Error(`Cannot find module '${specifier}'`);
    }
    if (resolved.kind === 'react') return REACT_MODULES[resolved.module];
    if (resolved.kind === 'package') {
      const loaded = packages.get(resolved.name);
      if (loaded === undefined) throw new Error(`Cannot find module '${specifier}'`);
      if ('error' in loaded) throw new Error(loaded.error);
      return loaded.exports;
    }

    const { path } = resolved;
    if (modules.has(path)) return evaluate(path);
    const style = styles.get(path);
    if (style !== undefined) {
      if (!appliedStyles.has(path)) {
        appliedStyles.add(path);
        hooks.onStyleRequired?.(path);
      }
      return style.classMap ?? {};
    }
    const asset = message.assets[path];
    if (asset !== undefined) return asset;
    throw new Error(`Cannot find module '${specifier}'`);
  }

  const placeholders = new Map<string, React.ComponentType>();
  const components = new Map<string, LoadedComponent>();

  function resolve(ref: ComponentRef): LoadedComponent {
    let exports: unknown;
    try {
      exports = evaluate(ref.file);
    } catch (error) {
      return { kind: 'error', message: messageOf(error) };
    }
    const exported =
      typeof exports === 'object' && exports !== null
        ? (exports as Record<string, unknown>)[ref.exportName]
        : undefined;
    if (exported === undefined) {
      return { kind: 'error', message: `${ref.file} has no export named ${ref.exportName}` };
    }
    return { kind: 'component', component: exported };
  }

  for (const spec of message.components) {
    const key = refKey(spec.ref);
    if (spec.unresolvedImports.length > 0) {
      const placeholder = placeholderFor(spec.name, spec.unresolvedImports, missingKinds);
      placeholders.set(key, placeholder);
      components.set(key, { kind: 'placeholder', component: placeholder });
    }
  }
  for (const spec of message.components) {
    const key = refKey(spec.ref);
    if (placeholders.has(key)) continue;
    const result = resolve(spec.ref);
    components.set(key, result);
    // A missing export isn't a throw, so the module loaded; say what's wrong with it.
    if (result.kind === 'error' && !failures.has(spec.ref.file)) {
      // A placeholder's file is refused for each sibling that reaches it; say so once.
      if (placeholderFiles.has(spec.ref.file)) {
        if (refusedReported.has(spec.ref.file)) continue;
        refusedReported.add(spec.ref.file);
      }
      hooks.post({
        type: 'loadError',
        protocol: PREVIEW_PROTOCOL,
        path: spec.ref.file,
        message: result.message,
      });
    }
  }

  return {
    has: (ref) => components.has(refKey(ref)),
    component(ref) {
      return (
        components.get(refKey(ref)) ?? {
          kind: 'error',
          message: `${ref.file} has no component ${ref.exportName}`,
        }
      );
    },
  };
}

/**
 * Handles the messages the frame accepts. The `load` message is taken once per frame: it can only
 * follow `ready`, and a second one is dropped, so modules are never evaluated twice. With
 * `startStyles`, the global stylesheets are applied before any module runs, and the loader's
 * `onStyleRequired` applies the rest. The preview packages the modules import are fetched before any
 * module runs, so `onLoaded` is called later for a project that uses one, and at once for the rest.
 */
export function createMessageHandler(
  hooks: LoaderHooks,
  onLoaded: (loader: Loader) => void = () => {},
  startStyles?: StyleStarter,
  fetchPackages: typeof loadPackages = loadPackages,
): (message: EditorToPreview) => void {
  let loaded = false;
  return (message) => {
    if (message.type !== 'load' || loaded) return;
    loaded = true;
    const onStyleRequired = startStyles?.(message) ?? hooks.onStyleRequired;
    const finish = (packages?: LoadedPackages): void =>
      onLoaded(createLoader(message, { ...hooks, onStyleRequired }, packages));
    const names = packagesOf(message.modules);
    if (names.length === 0) finish();
    else void fetchPackages(names).then(finish);
  };
}

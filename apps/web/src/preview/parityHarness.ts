import {
  defaultSettings,
  type CompiledModule,
  type ComponentRef,
  type NodeId,
  type Screen,
} from '@screen-compiler/shared';
import { createElement, type ElementType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { findComponents } from '../../../api/src/analyze/components.ts';
import { fixtureRequest } from '../../../api/src/analyze/fixtureFiles.ts';
import { compileModules, unresolvedImportsOf } from '../../../api/src/analyze/modules.ts';
import { analyzeStyles } from '../../../api/src/analyze/styles.ts';
import { screenFile } from '../../../api/src/export/screenFile.ts';
import { createLoader, type LoadMessage } from './loader.ts';
import { screenElement } from './render.tsx';

// What the markup parity test needs: the markup of a screen's compiled export, and of its clean
// preview. Both sides get the fixture components the way the preview frame does, through the
// analyzer's compiled modules and CSS-module class maps, so their class names match.

/**
 * `Chart` imports an outside package, which a real app has installed. The preview would show a
 * placeholder for it, so this stands in for the package on both sides and a screen that uses it
 * can be compared. It is the part of `clsx` that the fixtures use.
 */
const CLSX_PATH = 'node_modules/clsx/index.js';
const CLSX_CODE = `
function clsx() {
  var classes = [];
  for (var i = 0; i < arguments.length; i++) {
    var input = arguments[i];
    if (!input) continue;
    if (typeof input === 'string' || typeof input === 'number') classes.push(String(input));
    else if (Array.isArray(input)) classes.push(clsx.apply(null, input));
    else for (var key in input) if (input[key]) classes.push(key);
  }
  return classes.filter(Boolean).join(' ');
}
exports.clsx = clsx;
exports.default = clsx;
`;
const OUTSIDE_PACKAGES: Record<string, string> = { clsx: CLSX_PATH };

const settings = defaultSettings();
const request = fixtureRequest();
const { styles } = analyzeStyles(request.files, request.assetPaths, request.aliases);
const { components } = findComponents(request);
const assets = Object.fromEntries(request.assetPaths.map((path) => [path, `/${path}`]));

/** Gives every import of an outside package the stand-in module. */
function withOutsidePackages(modules: CompiledModule[]): CompiledModule[] {
  const provided = modules.map((module) => ({
    ...module,
    imports: Object.fromEntries(
      Object.entries(module.imports).map(([specifier, resolved]) => {
        const path = OUTSIDE_PACKAGES[specifier];
        return [
          specifier,
          resolved.kind === 'external' && path !== undefined
            ? { kind: 'file' as const, path }
            : resolved,
        ];
      }),
    ),
  }));
  return [...provided, { path: CLSX_PATH, code: CLSX_CODE, imports: {} }];
}

export interface ParityResult {
  /** The export's file, as the API writes it. */
  exportSource: string;
  /** Whatever went wrong while loading or rendering, on either side. Empty when all is well. */
  errors: string[];
  /** `renderToStaticMarkup` of the clean preview. */
  preview: string;
  /** `renderToStaticMarkup` of the compiled export. */
  exported: string;
}

export interface ParityOptions {
  /** Changes the export's source before it is compiled. */
  changeExport?(source: string): string;
  /** Changes the screen the clean preview draws, but not the one that is exported. */
  changePreview?(screen: Screen): Screen;
}

/** What the preview draws in place of a component it can't run. */
const FALLBACK_MARKS = ['data-placeholder', 'data-render-error', 'data-missing-component'];

/**
 * The markup of `screen` from its compiled export and from the clean preview. The export is
 * compiled together with the fixture files, so its imports resolve as they would in an app.
 */
export async function parityOf(screen: Screen, options: ParityOptions = {}): Promise<ParityResult> {
  const file = await screenFile(settings, screen);
  const exportSource = options.changeExport?.(file.content) ?? file.content;
  const modules = withOutsidePackages(
    compileModules({
      ...request,
      files: [...request.files, { kind: 'source', path: file.path, content: exportSource }],
    }),
  );
  const exportRef: ComponentRef = { file: file.path, exportName: file.componentName };
  const errors: string[] = [];
  const message: LoadMessage = {
    type: 'load',
    protocol: 1,
    modules,
    styles,
    globalStyles: [],
    assets,
    // Outside packages are provided, so none of these is left unresolved.
    components: [
      ...components.map(({ ref, name }) => ({ ref, name })),
      { ref: exportRef, name: file.componentName },
    ].map((spec) => ({ ...spec, unresolvedImports: unresolvedImportsOf(spec.ref.file, modules) })),
    tailwind: false,
  };
  const loader = createLoader(message, {
    post: (posted) => errors.push(JSON.stringify(posted)),
  });

  const loaded = loader.component(exportRef);
  if (loaded.kind !== 'component') {
    errors.push(`the export did not load: ${JSON.stringify(loaded)}`);
    return { exportSource, errors, preview: '', exported: '' };
  }
  const exported = renderToStaticMarkup(createElement(loaded.component as ElementType));
  const onError = (nodeId: NodeId, text: string): void => {
    errors.push(`${nodeId}: ${text}`);
  };
  const preview = renderToStaticMarkup(
    screenElement(
      {
        type: 'render',
        protocol: 1,
        revision: 1,
        screen: options.changePreview?.(screen) ?? screen,
        mode: 'clean',
      },
      loader,
      onError,
    ),
  );
  for (const mark of FALLBACK_MARKS) {
    if (exported.includes(mark) || preview.includes(mark)) errors.push(`${mark} in the markup`);
  }
  return { exportSource, errors, preview, exported };
}

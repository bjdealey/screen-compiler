import {
  defaultSettings,
  type AnalyzeRequest,
  type CompiledModule,
  type CompiledStyle,
  type ComponentRef,
  type ComponentSpec,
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
import { loadPackages, packagesOf } from './packages.ts';
import { screenElement } from './render.tsx';

// What the markup parity test needs: the markup of a screen's compiled export, and of its clean
// preview. Both sides get the fixture components the way the preview frame does, through the
// analyzer's compiled modules and CSS-module class maps, so their class names match.

/**
 * `Chart` imports an outside package, which a real app has installed. The preview would show a
 * placeholder for it, so this stands in for the package on both sides and a screen that uses it
 * can be compared. It is the part of `date-fns` that the fixtures use.
 */
const DATE_FNS_PATH = 'node_modules/date-fns/index.js';
const DATE_FNS_CODE = `
exports.weeksToDays = function (weeks) {
  return Math.trunc(weeks * 7);
};
`;
const OUTSIDE_PACKAGES: Record<string, string> = { 'date-fns': DATE_FNS_PATH };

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
  return [...provided, { path: DATE_FNS_PATH, code: DATE_FNS_CODE, imports: {} }];
}

interface Analyzed {
  request: AnalyzeRequest;
  styles: CompiledStyle[];
  components: ComponentSpec[];
}

export interface ParityResult {
  /** The export's file, as the API writes it. */
  exportSource: string;
  /** Whatever went wrong while loading or rendering, on either side. Empty when all is well. */
  errors: string[];
  /** `renderToStaticMarkup` of the clean preview, with its generated ids renumbered. */
  preview: string;
  /** The same of the compiled export. */
  exported: string;
}

export interface ParityOptions {
  /** Changes the export's source before it is compiled. */
  changeExport?(source: string): string;
  /** Changes the screen the clean preview draws, but not the one that is exported. */
  changePreview?(screen: Screen): Screen;
}

/**
 * What the preview draws in place of a component it can't run. A placeholder's mark has the
 * component's name; Base UI has a `data-placeholder` of its own, which is empty.
 */
const FALLBACK_MARK = /\s(data-placeholder(?=="[^"])|data-render-error|data-missing-component)="/;

/** React's generated ids, which Base UI puts inside its own. */
const GENERATED_ID = /_[rR]_[0-9a-zA-Z]+_/g;

/**
 * The markup with React's generated ids numbered in order of appearance. They come from a
 * component's place in the React tree, and the preview has wrappers there that the export doesn't.
 * An id that is used twice, as by a label and its input, still has to be on both sides alike.
 */
export function renumberIds(markup: string): string {
  const numbers = new Map<string, string>();
  return markup.replace(GENERATED_ID, (id) => {
    const known = numbers.get(id) ?? `_id${numbers.size + 1}_`;
    numbers.set(id, known);
    return known;
  });
}

export type ParityCheck = (screen: Screen, options?: ParityOptions) => Promise<ParityResult>;

/** A parity check of screens built from the files in `request`. */
export function parityCheck(request: AnalyzeRequest): ParityCheck {
  const { styles } = analyzeStyles(request.files, request.assetPaths, request.aliases);
  const { components } = findComponents(request);
  return (screen, options = {}) => compare({ request, styles, components }, screen, options);
}

/**
 * The markup of `screen` from its compiled export and from the clean preview. The export is
 * compiled together with the project's files, so its imports resolve as they would in an app.
 */
async function compare(
  { request, styles, components }: Analyzed,
  screen: Screen,
  options: ParityOptions,
): Promise<ParityResult> {
  const settings = { ...defaultSettings(), aliases: request.aliases };
  const assets = Object.fromEntries(request.assetPaths.map((path) => [path, `/${path}`]));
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
  const loader = createLoader(
    message,
    { post: (posted) => errors.push(JSON.stringify(posted)) },
    await loadPackages(packagesOf(modules)),
  );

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
  for (const markup of [exported, preview]) {
    const mark = FALLBACK_MARK.exec(markup)?.[1];
    if (mark !== undefined) errors.push(`${mark} in the markup`);
  }
  return {
    exportSource,
    errors,
    preview: renumberIds(preview),
    exported: renumberIds(exported),
  };
}

/** The parity check of the screens in `fixtures/screens`. */
export const parityOf: ParityCheck = parityCheck(fixtureRequest());

import type { AppPath, CompiledStyle } from '@screen-compiler/shared';
import type { LoadMessage } from './loader.ts';

// Applies the owner's CSS in the preview frame. Global stylesheets go in first, in their set
// order; every other file goes in once, the first time a module requires it, after the files it
// @imports. With Tailwind on, the files that contain `@import "tailwindcss"` go to the Tailwind
// runtime as `<style type="text/tailwindcss">` instead of plain CSS.

/** Starts the styles of one `load` message and returns what to call when a module requires css. */
export type StyleStarter = (message: LoadMessage) => (path: AppPath) => void;

export interface StyleOptions {
  /** Loads the Tailwind runtime. Called at most once per frame, and only when it's needed. */
  loadTailwind?: () => Promise<unknown>;
  /** Called when the runtime fails to load. */
  onTailwindError?: (message: string) => void;
}

const TAILWIND_TYPE = 'text/tailwindcss';

// url( "x" ) | url( 'x' ) | url( x ): the reference is group 1, 2 or 3.
const URL_FUNCTION = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)\s"']*))\s*\)/g;

const defaultLoadTailwind = (): Promise<unknown> => import('./tailwind.ts');

/** A CSS string literal, so that any data URL is a safe `url()` argument. */
function cssString(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&').replace(/\r?\n/g, '\\a ')}"`;
}

/**
 * The css of `style` with each `url()` placeholder swapped for its asset's data URL. A reference
 * whose path is null, or whose asset isn't there, stays as written.
 */
export function resolveUrls(style: CompiledStyle, assets: Record<AppPath, string>): string {
  const replacements = new Map<string, string>();
  for (const { placeholder, path } of style.urls) {
    if (path === null) continue;
    const dataUrl = assets[path];
    if (dataUrl !== undefined) replacements.set(placeholder, dataUrl);
  }
  if (replacements.size === 0) return style.css;
  return style.css.replace(URL_FUNCTION, (whole, double, single, bare) => {
    const reference: string = double ?? single ?? bare ?? '';
    const dataUrl = replacements.get(reference);
    return dataUrl === undefined ? whole : `url(${cssString(dataUrl)})`;
  });
}

/** The styles of the frame, in `doc`. */
export function createStyleStarter(doc: Document, options: StyleOptions = {}): StyleStarter {
  const loadTailwind = options.loadTailwind ?? defaultLoadTailwind;
  let tailwindRequested = false;

  const requestTailwind = (): void => {
    if (tailwindRequested) return;
    tailwindRequested = true;
    loadTailwind().catch((error: unknown) => {
      options.onTailwindError?.(error instanceof Error ? error.message : String(error));
    });
  };

  return (message) => {
    const styles = new Map<AppPath, CompiledStyle>(message.styles.map((s) => [s.path, s]));
    const applied = new Set<AppPath>();

    const insert = (style: CompiledStyle): void => {
      const element = doc.createElement('style');
      element.textContent = resolveUrls(style, message.assets);
      element.setAttribute('data-path', style.path);
      if (message.tailwind && style.tailwind) {
        element.setAttribute('type', TAILWIND_TYPE);
        doc.head.appendChild(element);
        requestTailwind();
      } else {
        doc.head.appendChild(element);
      }
    };

    // Marked before its imports, so an @import cycle ends.
    const apply = (path: AppPath): void => {
      if (applied.has(path)) return;
      applied.add(path);
      const style = styles.get(path);
      if (style === undefined) return;
      for (const imported of style.imports) apply(imported);
      insert(style);
    };

    for (const path of message.globalStyles) apply(path);
    return apply;
  };
}

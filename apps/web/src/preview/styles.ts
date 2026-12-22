import type { AppPath, CompiledStyle } from '@screen-compiler/shared';
import type { LoadMessage } from './loader.ts';

// Applies the owner's CSS in the preview frame. Global stylesheets go in first, in their set
// order; every other file goes in once, the first time a module requires it, after the files it
// @imports. With Tailwind on, the files that contain `@import "tailwindcss"` go to the Tailwind
// runtime as `<style type="text/tailwindcss">` instead of plain CSS.

/** Starts the styles of one `load` message and returns what to call when a module requires css. */
export type StyleStarter = (message: LoadMessage) => (path: AppPath) => void;

export interface StyleOptions {
  /**
   * Loads the Tailwind runtime and resolves to the `<style>` it wrote to the head, or null if it
   * wrote none. Called at most once per frame, and only when it's needed.
   */
  loadTailwind?: () => Promise<Element | null>;
  /** Called when the runtime fails to load. */
  onTailwindError?: (message: string) => void;
  /** Called with a file's path when part of it can't run in the preview and was dropped. */
  onStyleError?: (path: AppPath, message: string) => void;
}

const TAILWIND_TYPE = 'text/tailwindcss';
// Holds the place of the CSS the Tailwind runtime generates, which it appends to the end of the
// head on its own.
const OUTPUT_ANCHOR = 'data-tailwind-output';

// url( "x" ) | url( 'x' ) | url( x ): the reference is group 1, 2 or 3.
const URL_FUNCTION = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)\s"']*))\s*\)/g;

// What the browser build of Tailwind can't take, found outside comments and strings: an at-rule's
// prelude (strings kept whole) up to its `;` or its flat `{ ... }` block. Comments and strings
// match first so that an at-rule inside one is left alone.
const SKIPPED = /\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/;
const UNSUPPORTED_RULE = new RegExp(
  `${SKIPPED.source}|@(import|plugin|config)\\b((?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|[^;{"'])*)(;|\\{[^}]*\\})`,
  'g',
);
const FIRST_STRING = /^\s*(?:"([^"]*)"|'([^']*)')/;
const BROWSER_IMPORT = /^tailwindcss(?:\/(?:preflight|theme|utilities)(?:\.css)?)?$/;

/**
 * Loads the Tailwind runtime, which starts when it is imported, and resolves to the `<style>` it
 * wrote to the head, or null if it wrote none. The import names `@tailwindcss/browser` itself, so
 * that the build's manifest can tell the runtime's chunk from the preview's own (the bundle budget
 * leaves it out). The package can't be wrapped to report its sheet, so a MutationObserver, started
 * before the import, sees what reaches the head meanwhile. The runtime ends with
 * `document.head.append(sheet)`, so its sheet is the last `<style>` added that is neither
 * `ignore`d (the anchor and the project's files) nor one that a module or React added earlier.
 */
function importTailwindRuntime(
  doc: Document,
  ignore: (element: Element) => boolean,
): Promise<Element | null> {
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((batch) => records.push(...batch));
  observer.observe(doc.head, { childList: true });
  return import('@tailwindcss/browser').then(
    () => {
      records.push(...observer.takeRecords());
      observer.disconnect();
      const added = records
        .flatMap((record) => [...record.addedNodes])
        .filter(
          (node): node is HTMLStyleElement =>
            node instanceof Element && node.tagName === 'STYLE' && !ignore(node),
        );
      return added.findLast((element) => element.isConnected) ?? null;
    },
    (error: unknown) => {
      observer.disconnect();
      throw error;
    },
  );
}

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

/**
 * The css of a Tailwind file without the at-rules the browser build rejects: every `@import`
 * except `tailwindcss` and its preflight, theme and utilities entries, plus `@plugin` and
 * `@config`. One of them fails the whole stylesheet, so they're dropped and named in `removed`.
 */
export function stripUnsupportedTailwind(css: string): { css: string; removed: string[] } {
  const removed: string[] = [];
  const stripped = css.replace(
    UNSUPPORTED_RULE,
    (whole, name: string | undefined, prelude: string | undefined) => {
      if (name === undefined || prelude === undefined) return whole;
      if (name === 'import') {
        const match = FIRST_STRING.exec(prelude);
        const target = match?.[1] ?? match?.[2];
        if (target !== undefined && BROWSER_IMPORT.test(target)) return whole;
      }
      removed.push(`@${name}${prelude}`.replace(/\s+/g, ' ').trim());
      return '';
    },
  );
  return { css: stripped, removed };
}

/** The styles of the frame, in `doc`. */
export function createStyleStarter(doc: Document, options: StyleOptions = {}): StyleStarter {
  let tailwindRequested = false;

  // The runtime appends the sheet it writes to the end of the head, after every component css
  // file. The real app loads its Tailwind entry first, so the sheet is moved into the anchor's
  // place: right after the first file marked tailwind, or after the globals if none is.
  const anchor = doc.createElement('style');
  anchor.setAttribute(OUTPUT_ANCHOR, '');
  let anchoredToEntry = false;
  const loadTailwind =
    options.loadTailwind ??
    (() =>
      importTailwindRuntime(
        doc,
        (element) => element === anchor || element.hasAttribute('data-path'),
      ));

  const requestTailwind = (): void => {
    if (tailwindRequested) return;
    tailwindRequested = true;
    loadTailwind().then(
      (sheet) => {
        // Only the sheet the runtime itself reports moves: any other style that reached the head
        // meanwhile (a hoisted `<style precedence>`, a module's own) stays where it is.
        if (sheet !== null) anchor.replaceWith(sheet);
      },
      (error: unknown) => {
        options.onTailwindError?.(error instanceof Error ? error.message : String(error));
      },
    );
  };

  return (message) => {
    const styles = new Map<AppPath, CompiledStyle>(message.styles.map((s) => [s.path, s]));
    const applied = new Set<AppPath>();

    const insert = (style: CompiledStyle): void => {
      const element = doc.createElement('style');
      let css = resolveUrls(style, message.assets);
      element.setAttribute('data-path', style.path);
      if (message.tailwind && style.tailwind) {
        const { css: supported, removed } = stripUnsupportedTailwind(css);
        css = supported;
        element.setAttribute('type', TAILWIND_TYPE);
        if (removed.length > 0) {
          options.onStyleError?.(
            style.path,
            `The preview can't load ${removed.join(', ')}, so it was left out`,
          );
        }
      }
      element.textContent = css;
      doc.head.appendChild(element);
      if (message.tailwind && style.tailwind && !anchoredToEntry) {
        anchoredToEntry = true;
        element.after(anchor);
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
    if (message.tailwind && !anchor.isConnected) doc.head.appendChild(anchor);
    // With Tailwind on, the runtime loads even when no file is marked: it defaults to
    // `@import "tailwindcss"` and picks up marked files inserted later.
    if (message.tailwind) requestTailwind();
    return apply;
  };
}

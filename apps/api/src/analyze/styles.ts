import type {
  AppPath,
  CompiledStyle,
  Diagnostic,
  PathAlias,
  TextFile,
} from '@screen-compiler/shared';
import { resolveImport } from '@screen-compiler/shared';
import { transform } from 'lightningcss';
import { MAX_CSS_DEPTH, nestsTooDeeply } from './cssDepth.ts';

export interface StylesResult {
  styles: CompiledStyle[]; // one for every css file, in the order given
  diagnostics: Diagnostic[]; // a css file that doesn't parse
}

const TAILWIND_SPECIFIER = 'tailwindcss';
const MODULE_SUFFIX = '.module.css';
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** The placeholder that stands for the n-th distinct asset in a file's url() references. */
function placeholderFor(index: number): string {
  return `__SC_URL_${index}__`;
}

/**
 * Resolves a reference written in CSS (`url()` or `@import`) against a set of uploaded files.
 * CSS reads a bare "image.png" as relative to the file, unlike a JS import, so that form is
 * tried relative to the file. Anything with a scheme, a leading "/" or a lone "#fragment" is
 * never an uploaded file. The query and fragment of an asset reference are ignored.
 */
function resolveReference(
  reference: string,
  from: AppPath,
  filePaths: ReadonlySet<AppPath>,
  aliases: PathAlias[],
): AppPath | null {
  const trimmed = reference.trim();
  if (
    trimmed === '' ||
    SCHEME.test(trimmed) ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('#')
  ) {
    return null;
  }
  const specifier = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (specifier === '') return null;

  const isAliased = aliases.some((alias) => specifier.startsWith(alias.prefix));
  const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
  const written = isAliased || isRelative ? specifier : `./${specifier}`;
  const resolved = resolveImport(written, from, filePaths, aliases);
  return resolved.kind === 'file' ? resolved.path : null;
}

interface ParseFailure {
  message: string;
  line: number;
  column: number;
}

function parseFailure(error: unknown): ParseFailure {
  const loc = (error as { loc?: { line?: unknown; column?: unknown } } | null)?.loc;
  const line = typeof loc?.line === 'number' && loc.line >= 1 ? loc.line : 1;
  const column = typeof loc?.column === 'number' && loc.column >= 1 ? loc.column : 1;
  const message = error instanceof Error ? error.message : 'The CSS could not be parsed';
  return { message, line, column };
}

/**
 * Compiles each uploaded CSS file for the preview. lightningcss scopes `.module.css` files and
 * gives their class map; every `url()` that reaches an uploaded asset becomes a placeholder the
 * preview swaps for the asset's data URL; an `@import` of an uploaded CSS file is taken out and
 * listed in `imports`; a file with `@import "tailwindcss"` is flagged and keeps that import.
 *
 * A reference to anything that wasn't uploaded stays as written. For a `url()` its placeholder is
 * the reference itself, so "replacing" it changes nothing.
 */
export function analyzeStyles(
  files: TextFile[],
  assetPaths: AppPath[],
  aliases: PathAlias[],
): StylesResult {
  const cssFiles = files.filter((file) => file.kind === 'css');
  const cssPaths = new Set<AppPath>(cssFiles.map((file) => file.path));
  const assets = new Set<AppPath>(assetPaths);
  const diagnostics: Diagnostic[] = [];

  const styles = cssFiles.map((file): CompiledStyle => {
    const isModule = file.path.endsWith(MODULE_SUFFIX);
    const urls: CompiledStyle['urls'] = [];
    const placeholderByAsset = new Map<AppPath, string>();
    const imports: AppPath[] = [];
    let tailwind = false;

    /** Reports a file that wasn't processed, and leaves it as written. */
    const unprocessed = (failure: ParseFailure): CompiledStyle => {
      diagnostics.push({ path: file.path, severity: 'error', ...failure });
      // The preview can still apply what the browser can read of it.
      return { path: file.path, css: file.content, urls: [], imports: [], tailwind: false };
    };

    if (nestsTooDeeply(file.content)) {
      return unprocessed({
        message: `The CSS nests more than ${MAX_CSS_DEPTH} blocks deep, so it wasn’t processed.`,
        line: 1,
        column: 1,
      });
    }

    try {
      const result = transform({
        filename: file.path,
        code: Buffer.from(file.content),
        cssModules: isModule ? { pattern: '[hash]_[local]' } : false,
        visitor: {
          Url(url) {
            const path = resolveReference(url.url, file.path, assets, aliases);
            if (path === null) {
              // Not an uploaded asset: its placeholder is the reference, so it stays as written.
              if (!urls.some((entry) => entry.placeholder === url.url)) {
                urls.push({ placeholder: url.url, path: null });
              }
              return url;
            }
            let placeholder = placeholderByAsset.get(path);
            if (placeholder === undefined) {
              placeholder = placeholderFor(placeholderByAsset.size);
              placeholderByAsset.set(path, placeholder);
              urls.push({ placeholder, path });
            }
            return { ...url, url: placeholder };
          },
          Rule: {
            import(rule) {
              const specifier = rule.value.url;
              if (specifier === TAILWIND_SPECIFIER) {
                tailwind = true;
                return undefined; // Tailwind reads this file as written
              }
              const path = resolveReference(specifier, file.path, cssPaths, aliases);
              if (path === null || path === file.path) return undefined;
              if (!imports.includes(path)) imports.push(path);
              return []; // applied ahead of this file instead
            },
          },
        },
      });

      const style: CompiledStyle = {
        path: file.path,
        css: result.code.toString(),
        urls,
        imports,
        tailwind,
      };
      if (isModule) {
        const classMap: Record<string, string> = {};
        for (const [local, exported] of Object.entries(result.exports ?? {})) {
          // A composed local class is part of the name, as in `className={styles.main}`.
          const composed = exported.composes
            .filter((entry) => entry.type !== 'dependency')
            .map((entry) => entry.name);
          classMap[local] = [exported.name, ...composed].join(' ');
        }
        style.classMap = classMap;
      }
      return style;
    } catch (error) {
      return unprocessed(parseFailure(error));
    }
  });

  return { styles, diagnostics };
}

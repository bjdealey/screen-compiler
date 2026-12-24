import type { PathAlias } from '@screen-compiler/shared';
import ts from '../typescript.mjs';

/**
 * The compiler settings an export is checked with: Vite's defaults for a React app. The API's
 * check and the compile test both use these, with `paths` added from the project's aliases by
 * `exportCompilerOptions`.
 */
export const EXPORT_COMPILER_OPTIONS: ts.CompilerOptions = {
  strict: true,
  jsx: ts.JsxEmit.ReactJSX,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ES2022,
  noEmit: true,
  skipLibCheck: true,
  allowImportingTsExtensions: true,
};

/** `EXPORT_COMPILER_OPTIONS` plus `paths`: `@/*` maps to `src/*` for the alias `@/` to `src/`. */
export function exportCompilerOptions(aliases: readonly PathAlias[]): ts.CompilerOptions {
  if (aliases.length === 0) return { ...EXPORT_COMPILER_OPTIONS };
  const paths: Record<string, string[]> = {};
  for (const alias of aliases) paths[`${alias.prefix}*`] = [`${alias.target}*`];
  return { ...EXPORT_COMPILER_OPTIONS, paths };
}

/** Image and font imports are the file's URL. */
export const ASSET_EXTENSIONS = [
  'svg',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'woff2',
  'woff',
  'ttf',
  'otf',
] as const;

/**
 * The ambient declarations an export is checked with, as the text of a `.d.ts` file:
 *
 * - `*.module.css` is `Record<string, string>` (declared before `*.css`, which would otherwise
 *   also match it);
 * - `*.css` is imported for its side effect only;
 * - each image and font extension is a `string`;
 * - every external specifier (a package outside the upload) is `any`.
 */
export function ambientDeclarations(externalSpecifiers: Iterable<string> = []): string {
  const lines = [
    "declare module '*.module.css' {",
    '  const classes: Record<string, string>;',
    '  export default classes;',
    '}',
    "declare module '*.css' {}",
    ...ASSET_EXTENSIONS.flatMap((extension) => [
      `declare module '*.${extension}' {`,
      '  const url: string;',
      '  export default url;',
      '}',
    ]),
    ...[...new Set(externalSpecifiers)].map(
      (specifier) => `declare module ${JSON.stringify(specifier)};`,
    ),
  ];
  return `${lines.join('\n')}\n`;
}

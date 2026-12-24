import fs from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveImport,
  type AnalyzeRequest,
  type AppPath,
  type ResolvedImport,
} from '@screen-compiler/shared';
import ts from '../typescript.mjs';

/**
 * Uploaded files live in memory under this folder. Nothing under it is ever read from disk, so an
 * uploaded path can't reach a real file, and a real file can't be mistaken for an uploaded one.
 */
export const APP_ROOT = '/__app__';

/** What the compiler host may read from the real file system: React's types and TypeScript's libs. */
export interface RealFileSystem {
  fileExists(path: string): boolean;
  directoryExists(path: string): boolean;
  readFile(path: string): string | undefined;
  realpath(path: string): string;
}

export const nodeFileSystem: RealFileSystem = {
  fileExists: (path) => fs.statSync(path, { throwIfNoEntry: false })?.isFile() ?? false,
  directoryExists: (path) => fs.statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false,
  readFile: (path) => {
    try {
      return fs.readFileSync(path, 'utf8');
    } catch {
      return undefined;
    }
  },
  realpath: (path) => {
    try {
      return fs.realpathSync(path).replaceAll('\\', '/');
    } catch {
      return path;
    }
  },
};

export type AnalysisInput = Pick<AnalyzeRequest, 'files' | 'assetPaths' | 'aliases'>;

export const ANALYSIS_COMPILER_OPTIONS: ts.CompilerOptions = {
  strict: true,
  jsx: ts.JsxEmit.ReactJSX,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ES2022,
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
  types: [], // no automatic @types lookups: the only real types read are the ones imported
  noEmit: true,
  skipLibCheck: true,
  allowImportingTsExtensions: true,
};

/** Image, font and CSS imports have no source to read, so each extension is declared as a module. */
const ASSET_EXTENSIONS = [
  'css',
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
];
export const AMBIENT_FILE = `${APP_ROOT}/__ambient__.d.ts`;
/** Where React's types are looked for from: this package's own node_modules. */
const ANCHOR_FILE = fileURLToPath(import.meta.url).replaceAll('\\', '/');

const toSlashes = (path: string): string => path.replaceAll('\\', '/');

/** The folder of the package a resolved file belongs to, found from its `node_modules/<name>` part. */
function packageRootOf(fileName: string, name: string): string | undefined {
  const marker = `/node_modules/${name}/`;
  const at = fileName.lastIndexOf(marker);
  return at === -1 ? undefined : fileName.slice(0, at + marker.length - 1);
}

/** A path and, when it's a link, the real path it leads to. */
function withRealPath(path: string): string[] {
  try {
    return [path, toSlashes(fs.realpathSync(path))];
  } catch {
    return [path];
  }
}

/**
 * The only real folders the analysis may read: TypeScript's libs, `@types/react` and the packages
 * it depends on. Uploaded source is untrusted, so anything else (a `/// <reference path>` to a
 * real file, an absolute import) is refused before it reaches the real file system.
 */
function findAllowedRoots(): string[] {
  const roots = new Set<string>(
    withRealPath(
      toSlashes(ts.getDefaultLibFilePath(ANALYSIS_COMPILER_OPTIONS)).replace(/\/[^/]*$/, ''),
    ),
  );
  // A package is reached through its link in node_modules and through where the link leads.
  const addPackage = (
    specifier: string,
    containingFile: string,
    name: string,
  ): string | undefined => {
    let first: string | undefined;
    for (const preserveSymlinks of [false, true]) {
      const options = { ...ANALYSIS_COMPILER_OPTIONS, preserveSymlinks };
      const resolved = ts.resolveModuleName(
        specifier,
        containingFile,
        options,
        ts.sys,
      ).resolvedModule;
      const root =
        resolved === undefined
          ? undefined
          : packageRootOf(toSlashes(resolved.resolvedFileName), name);
      if (root === undefined) continue;
      first ??= root;
      for (const path of withRealPath(root)) roots.add(path);
    }
    return first;
  };
  const reactRoot = addPackage('react', ANCHOR_FILE, '@types/react');
  if (reactRoot === undefined) return [...roots];
  try {
    const manifest = JSON.parse(fs.readFileSync(`${reactRoot}/package.json`, 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      addPackage(name, `${reactRoot}/index.d.ts`, name);
    }
  } catch {
    // no manifest to read: only React's own types are allowed
  }
  return [...roots];
}

let allowedRoots: string[] | undefined;

function insideRoot(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

/** Type declarations and package manifests inside an allowed root. */
function isAllowedFile(path: string): boolean {
  allowedRoots ??= findAllowedRoots();
  const clean = posix.normalize(toSlashes(path));
  return (
    clean === toSlashes(path) &&
    /(\.d\.[cm]?ts|\/package\.json)$/.test(clean) &&
    allowedRoots.some((root) => insideRoot(clean, root))
  );
}

/** An allowed root, a folder inside one, or a folder above one (resolution walks up through them). */
function isAllowedDirectory(path: string): boolean {
  allowedRoots ??= findAllowedRoots();
  const clean = posix.normalize(toSlashes(path));
  return (
    clean === toSlashes(path) &&
    allowedRoots.some((root) => insideRoot(clean, root) || insideRoot(root, clean))
  );
}

/** The real file system, narrowed to what the analysis may read. */
export function allowlistedFileSystem(realFs: RealFileSystem): RealFileSystem {
  return {
    fileExists: (path) => isAllowedFile(path) && realFs.fileExists(path),
    directoryExists: (path) => isAllowedDirectory(path) && realFs.directoryExists(path),
    readFile: (path) => (isAllowedFile(path) ? realFs.readFile(path) : undefined),
    realpath: (path) =>
      isAllowedFile(path) || isAllowedDirectory(path) ? realFs.realpath(path) : path,
  };
}

/**
 * Blanks the `/// <reference path>` and `/// <reference types>` lines of uploaded source, keeping
 * every position, so a directive can't make the compiler look for a file the upload names.
 */
export function withoutReferenceDirectives(content: string): string {
  return content.replace(
    /^[ \t]*\/\/\/[ \t]*<reference\s+(?:path|types)\b[^\n]*/gm,
    (line) => `//${' '.repeat(Math.max(0, line.length - 2))}`,
  );
}

// Source files of real files (TypeScript's libs, React's types) are the same for every request,
// so they're parsed once and shared by every program.
const realSourceFiles = new Map<string, ts.SourceFile>();

export interface AnalysisProgram {
  program: ts.Program;
  /** The in-memory path of an uploaded file. */
  toVirtual(path: AppPath): string;
  /** The uploaded file's path, or undefined for a file that isn't an uploaded one. */
  toAppPath(fileName: string): AppPath | undefined;
}

function isVirtual(fileName: string): boolean {
  return fileName === APP_ROOT || fileName.startsWith(`${APP_ROOT}/`);
}

function extensionOf(path: string): ts.Extension | undefined {
  if (path.endsWith('.d.ts')) return ts.Extension.Dts;
  if (path.endsWith('.tsx')) return ts.Extension.Tsx;
  if (path.endsWith('.ts')) return ts.Extension.Ts;
  return undefined;
}

/** The module specifiers a source file imports, found without a program. */
function specifiersOf(content: string): string[] {
  return ts.preProcessFile(content, true, true).importedFiles.map((file) => file.fileName);
}

/** The compiler host over the uploaded files: in memory, except for React's types and libs. */
export function createCompilerHost(
  input: AnalysisInput,
  unguardedFs: RealFileSystem = nodeFileSystem,
): { host: ts.CompilerHost; rootNames: string[] } {
  const realFs = allowlistedFileSystem(unguardedFs);
  const toVirtual = (path: AppPath): string => `${APP_ROOT}/${path}`;
  const memory = new Map<string, string>();
  const filePaths = new Set<AppPath>(input.assetPaths);
  for (const file of input.files) {
    filePaths.add(file.path);
    if (extensionOf(file.path) !== undefined)
      memory.set(toVirtual(file.path), withoutReferenceDirectives(file.content));
  }

  // The real file system is only ever asked about paths outside APP_ROOT.
  const real: ts.ModuleResolutionHost = {
    fileExists: (path) => !isVirtual(path) && realFs.fileExists(path),
    directoryExists: (path) => !isVirtual(path) && realFs.directoryExists(path),
    readFile: (path) => (isVirtual(path) ? undefined : realFs.readFile(path)),
    realpath: (path) => (isVirtual(path) ? path : realFs.realpath(path)),
    getCurrentDirectory: () => APP_ROOT,
  };

  /** An uploaded TypeScript file, React's types, or nothing (assets, outside packages). */
  const resolve = (
    specifier: string,
    containingFile: string,
    options: ts.CompilerOptions,
  ): ts.ResolvedModuleFull | undefined => {
    if (!isVirtual(containingFile)) {
      return ts.resolveModuleName(specifier, containingFile, options, real).resolvedModule;
    }
    const from = containingFile.slice(APP_ROOT.length + 1);
    const resolved: ResolvedImport = resolveImport(specifier, from, filePaths, input.aliases);
    if (resolved.kind === 'react') {
      return ts.resolveModuleName(specifier, ANCHOR_FILE, options, real).resolvedModule;
    }
    if (resolved.kind === 'file') {
      const extension = extensionOf(resolved.path);
      const fileName = toVirtual(resolved.path);
      if (extension !== undefined && memory.has(fileName)) {
        return { resolvedFileName: fileName, extension, isExternalLibraryImport: false };
      }
    }
    return undefined;
  };

  // Outside packages are typed `any`, so their types never raise errors in the analysis.
  const ambient = new Set<string>();
  for (const file of input.files) {
    if (!memory.has(toVirtual(file.path))) continue;
    for (const specifier of specifiersOf(file.content)) {
      const relative = specifier.startsWith('.');
      if (
        !relative &&
        resolve(specifier, toVirtual(file.path), ANALYSIS_COMPILER_OPTIONS) === undefined
      ) {
        ambient.add(specifier);
      }
    }
  }
  memory.set(
    AMBIENT_FILE,
    [
      ...ASSET_EXTENSIONS.map((extension) => `declare module '*.${extension}';`),
      ...[...ambient].map((specifier) => `declare module ${JSON.stringify(specifier)};`),
    ].join('\n') + '\n',
  );

  const sourceNames = [...memory.keys()];
  const host: ts.CompilerHost = {
    getSourceFile: (fileName, languageVersionOrOptions) => {
      const content = memory.get(fileName);
      if (content !== undefined) {
        return ts.createSourceFile(fileName, content, languageVersionOrOptions, true);
      }
      if (isVirtual(fileName)) return undefined;
      const cached = realSourceFiles.get(fileName);
      if (cached !== undefined) return cached;
      const text = realFs.readFile(fileName);
      if (text === undefined) return undefined;
      const sourceFile = ts.createSourceFile(fileName, text, languageVersionOrOptions, true);
      realSourceFiles.set(fileName, sourceFile);
      return sourceFile;
    },
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options).replaceAll('\\', '/'),
    getDefaultLibLocation: () =>
      ts
        .getDefaultLibFilePath(ANALYSIS_COMPILER_OPTIONS)
        .replaceAll('\\', '/')
        .replace(/\/[^/]*$/, ''),
    writeFile: () => undefined,
    getCurrentDirectory: () => APP_ROOT,
    getCanonicalFileName: (fileName) => fileName,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (fileName) => memory.has(fileName) || real.fileExists(fileName),
    readFile: (fileName) => memory.get(fileName) ?? real.readFile(fileName),
    directoryExists: (directory) =>
      isVirtual(directory)
        ? directory === APP_ROOT || sourceNames.some((name) => name.startsWith(`${directory}/`))
        : (real.directoryExists?.(directory) ?? false),
    getDirectories: () => [],
    realpath: (path) => real.realpath?.(path) ?? path,
    resolveModuleNameLiterals: (literals, containingFile, _redirected, options) =>
      literals.map((literal) => ({
        resolvedModule: resolve(literal.text, containingFile, options),
      })),
  };
  return { host, rootNames: sourceNames };
}

/** A type-checked program over the uploaded files, built in memory and kept for one request. */
export function createAnalysisProgram(
  input: AnalysisInput,
  realFs: RealFileSystem = nodeFileSystem,
): AnalysisProgram {
  const { host, rootNames } = createCompilerHost(input, realFs);
  const program = ts.createProgram({
    rootNames,
    options: ANALYSIS_COMPILER_OPTIONS,
    host,
  });
  return {
    program,
    toVirtual: (path) => `${APP_ROOT}/${path}`,
    toAppPath: (fileName) =>
      isVirtual(fileName) && fileName !== AMBIENT_FILE
        ? fileName.slice(APP_ROOT.length + 1)
        : undefined,
  };
}

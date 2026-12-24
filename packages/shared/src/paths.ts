import { isPreviewPackage } from './previewPackages.ts';
import type { CompiledModule, CompiledStyle, MissingImport, ResolvedImport } from './api.ts';
import {
  appPathSchema,
  type AppPath,
  type GroupNode,
  type LayoutNode,
  type PathAlias,
  type Project,
  type ProjectSettings,
  type Screen,
} from './project.ts';

export type SkipReason = 'EXTENSION' | 'TEST_OR_STORY' | 'IGNORED_FOLDER' | 'BAD_PATH';

const UPLOAD_EXTENSIONS = new Set([
  'ts',
  'tsx',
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
]);
const IGNORED_FOLDERS = new Set(['node_modules', '__tests__']);
const TEST_OR_STORY = /\.(?:test|spec|stories)\./;

function isValidAppPath(path: string): boolean {
  return appPathSchema.safeParse(path).success;
}

/**
 * Where uploaded files land. Folder uploads drop the selected folder's own name; picked files
 * (no `relativePath`) go straight into the target folder.
 */
export function uploadPaths(
  targetDir: AppPath,
  files: { name: string; relativePath?: string }[],
): {
  accepted: { index: number; path: AppPath }[];
  skipped: { index: number; reason: SkipReason }[];
} {
  const accepted: { index: number; path: AppPath }[] = [];
  const skipped: { index: number; reason: SkipReason }[] = [];
  const dir = targetDir.replace(/\/+$/, '');

  files.forEach((file, index) => {
    const skip = (reason: SkipReason): void => {
      skipped.push({ index, reason });
    };
    const segments =
      file.relativePath !== undefined && file.relativePath !== ''
        ? file.relativePath.split('/')
        : [file.name];
    const name = segments[segments.length - 1] ?? file.name;

    const dot = name.lastIndexOf('.');
    const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
    if (!UPLOAD_EXTENSIONS.has(extension)) return skip('EXTENSION');
    if (TEST_OR_STORY.test(name)) return skip('TEST_OR_STORY');
    if (segments.slice(0, -1).some((segment) => IGNORED_FOLDERS.has(segment))) {
      return skip('IGNORED_FOLDER');
    }

    // A folder upload starts with the selected folder's name; that name isn't kept.
    const kept = segments.length > 1 ? segments.slice(1) : segments;
    const path = [...(dir === '' ? [] : [dir]), ...kept].join('/');
    if (!isValidAppPath(path)) return skip('BAD_PATH');
    accepted.push({ index, path });
  });

  return { accepted, skipped };
}

function renameInNode(node: LayoutNode, from: AppPath, to: AppPath): LayoutNode {
  if (node.type === 'group') {
    return { ...node, children: node.children.map((child) => renameInNode(child, from, to)) };
  }
  const children = Array.isArray(node.children)
    ? node.children.map((child) => renameInNode(child, from, to))
    : node.children;
  return {
    ...node,
    component: node.component.file === from ? { ...node.component, file: to } : node.component,
    children,
  };
}

/** Renames or moves a file, and updates every ComponentRef that points at it. */
export function renameFile(project: Project, from: AppPath, to: AppPath): Project {
  if (from === to || !isValidAppPath(to)) return project;
  if (!project.files.some((file) => file.path === from)) return project;
  if (project.files.some((file) => file.path === to)) return project;

  const globalStyles = project.settings.globalStyles;
  return {
    ...project,
    settings: {
      ...project.settings,
      globalStyles:
        globalStyles === 'auto' ? 'auto' : globalStyles.map((path) => (path === from ? to : path)),
    },
    files: project.files.map((file) => (file.path === from ? { ...file, path: to } : file)),
    screens: project.screens.map((screen) => ({
      ...screen,
      root: renameInNode(screen.root, from, to) as GroupNode,
    })),
  };
}

/** Joins path segments and resolves "." and ".."; null when it leaves the app or is malformed. */
function normalize(segments: string[]): AppPath | null {
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === '') return null;
    if (segment === '.') continue;
    if (segment === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(segment);
    }
  }
  return out.length === 0 ? null : out.join('/');
}

function directoryOf(file: AppPath): string[] {
  return file.split('/').slice(0, -1);
}

const REACT_MODULES = new Set(['react', 'react/jsx-runtime', 'react-dom']);
const FILE_SUFFIXES = ['', '.tsx', '.ts', '.css', '/index.tsx', '/index.ts'];

function findFile(candidate: AppPath | null, filePaths: ReadonlySet<AppPath>): AppPath | null {
  if (candidate === null) return null;
  for (const suffix of FILE_SUFFIXES) {
    if (filePaths.has(candidate + suffix)) return candidate + suffix;
  }
  return null;
}

/**
 * Resolves an import specifier the way the preview does, in order: React, relative path, alias,
 * then exact file, `.tsx`, `.ts`, `.css`, `/index.tsx`, `/index.ts`, then one of the preview's own
 * packages; anything else is external.
 * A relative or alias specifier that finds nothing names a missing file; the rest name a package.
 * Paths compare case-sensitively.
 */
export function resolveImport(
  specifier: string,
  from: AppPath,
  filePaths: ReadonlySet<AppPath>,
  aliases: PathAlias[],
): ResolvedImport {
  if (REACT_MODULES.has(specifier)) {
    return { kind: 'react', module: specifier as 'react' | 'react/jsx-runtime' | 'react-dom' };
  }

  const candidates: (AppPath | null)[] = [];
  let missing: MissingImport = 'package';
  if (
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../')
  ) {
    missing = 'file';
    candidates.push(normalize([...directoryOf(from), ...specifier.split('/')]));
  } else {
    for (const alias of aliases) {
      if (specifier.startsWith(alias.prefix)) {
        missing = 'file';
        const rest = specifier.slice(alias.prefix.length);
        candidates.push(normalize((alias.target + rest).split('/')));
      }
    }
  }

  for (const candidate of candidates) {
    const found = findFile(candidate, filePaths);
    if (found !== null) return { kind: 'file', path: found };
  }
  if (isPreviewPackage(specifier)) return { kind: 'package', name: specifier };
  return { kind: 'external', missing };
}

/** What each unresolved specifier in the modules names. */
export function missingImports(modules: readonly CompiledModule[]): Map<string, MissingImport> {
  const missing = new Map<string, MissingImport>();
  for (const { imports } of modules) {
    for (const [specifier, resolved] of Object.entries(imports)) {
      if (resolved.kind === 'external') missing.set(specifier, resolved.missing);
    }
  }
  return missing;
}

/** The import path from one file to another, without an extension: "../components/Button". */
export function relativeImportPath(fromFile: AppPath, toFile: AppPath): string {
  const fromDir = directoryOf(fromFile);
  const target = toFile.split('/');
  const base = (target.pop() ?? '').replace(/\.[^.]+$/, '');
  let common = 0;
  while (common < fromDir.length && common < target.length && fromDir[common] === target[common]) {
    common += 1;
  }
  const up = fromDir.length - common;
  const parts = [...Array<string>(up).fill('..'), ...target.slice(common), base];
  const path = parts.join('/');
  return up === 0 ? `./${path}` : path;
}

/** "sign in" and "sign-in" both give "SignInScreen"; a name already ending in Screen isn't doubled. */
export function screenComponentName(screenName: string): string {
  const pascal = screenName
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== '')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  return pascal.endsWith('Screen') ? pascal : `${pascal}Screen`;
}

/** Where a screen exports to: `<screens folder>/<ScreenName>.tsx`. */
export function screenFilePath(settings: ProjectSettings, screen: Screen): AppPath {
  const dir = settings.screensDir.replace(/\/+$/, '');
  const file = `${screenComponentName(screen.name)}.tsx`;
  return dir === '' ? file : `${dir}/${file}`;
}

const IMPORT_KEYWORD = /\b(?:import|export)\b/g;
const TYPE_ONLY = /\s+type\b/y;
const CLAUSE_STOP = /['"`;]/g;
const QUOTED = /'([^'\n]*)'|"([^"\n]*)"/y;
const IMPORT_CALL = /\b(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g;

/** How far past an import/export keyword a specifier is looked for. */
const IMPORT_CLAUSE_LIMIT = 2000;

function isSpace(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13);
}

/** True when the text before `end` (back to `start`) is empty or ends in a `from` keyword. */
function endsInFrom(source: string, start: number, end: number): boolean {
  let j = end;
  while (j > start && isSpace(source.charCodeAt(j - 1))) j--;
  if (j === start) return true;
  if (j - 4 < start || source.slice(j - 4, j) !== 'from') return false;
  return j - 4 === start || /[\s{},*]/.test(source.charAt(j - 5));
}

/**
 * The module specifiers of static imports and exports, plus require() and import() calls. Each
 * keyword looks at the text up to the next quote or semicolon, found with a cursor that only moves
 * forward and a one-entry cache of the quoted string, so the scan is linear in the source length.
 */
function importedSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  let stop = -1;
  let quoted: string | undefined;
  for (const match of source.matchAll(IMPORT_KEYWORD)) {
    const start = match.index + match[0].length;
    if (stop !== Infinity && stop < start) {
      CLAUSE_STOP.lastIndex = start;
      stop = CLAUSE_STOP.exec(source)?.index ?? Infinity;
      quoted = undefined;
      if (stop !== Infinity) {
        QUOTED.lastIndex = stop;
        const found = QUOTED.exec(source);
        quoted = found?.[1] ?? found?.[2];
      }
    }
    if (stop - start > IMPORT_CLAUSE_LIMIT || quoted === undefined || quoted === '') continue;
    TYPE_ONLY.lastIndex = start;
    if (TYPE_ONLY.test(source)) continue;
    if (endsInFrom(source, start, stop)) specifiers.push(quoted);
  }
  for (const match of source.matchAll(IMPORT_CALL)) {
    if (match[1] !== undefined) specifiers.push(match[1]);
  }
  return specifiers;
}

/**
 * The CSS files applied to every screen. An explicit list is returned as is. 'auto' is every
 * CSS file that no style @imports and no uploaded source file imports, sorted by path.
 */
export function globalStylesheets(project: Project, styles: CompiledStyle[]): AppPath[] {
  if (project.settings.globalStyles !== 'auto') return project.settings.globalStyles;

  const imported = new Set<AppPath>();
  for (const style of styles) {
    for (const path of style.imports) imported.add(path);
  }

  const filePaths = new Set(project.files.map((file) => file.path));
  for (const file of project.files) {
    if (file.kind !== 'source') continue;
    for (const specifier of importedSpecifiers(file.content)) {
      const resolved = resolveImport(specifier, file.path, filePaths, project.settings.aliases);
      if (resolved.kind === 'file') imported.add(resolved.path);
    }
  }

  return styles
    .map((style) => style.path)
    .filter((path) => !imported.has(path))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

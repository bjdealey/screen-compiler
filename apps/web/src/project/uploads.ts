import {
  LIMITS,
  appPathSchema,
  checkLimits,
  serializeProject,
  uploadPaths,
  type AppPath,
  type Limits,
  type Project,
  type ProjectFile,
  type SkipReason,
} from '@screen-compiler/shared';
import { reportError } from '../sentry.ts';

/** One file the owner chose, read lazily so a refused upload never loads what it won't use. */
export interface UploadInput {
  name: string;
  /** "components/forms/Input.tsx" for a folder upload; absent for a picked file. */
  relativePath?: string;
  /** Bytes, when known, so an oversized file is refused before it is read. */
  size?: number;
  readBytes: () => Promise<Uint8Array>;
}

export interface SkippedFile {
  /** What the owner picked: the folder-relative path, or the file's name. */
  name: string;
  reason: SkipReason;
}

export interface PreparedUpload {
  /** What would be added, each with its app path. */
  files: ProjectFile[];
  skipped: SkippedFile[];
  /** Why this upload can't go ahead. Empty when it can. */
  refused: string[];
}

const ASSET_TYPES: Record<string, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

/** Room for "data:<mime>;base64," in front of an asset's encoded bytes. */
const DATA_URL_PREFIX_BYTES = 40;

const PASTE_EXTENSIONS = new Set(['ts', 'tsx', 'css']);

export const SKIP_MESSAGES: Record<SkipReason, string> = {
  EXTENSION: 'not a source, CSS, image or font file',
  TEST_OR_STORY: 'a test, spec or stories file',
  IGNORED_FOLDER: 'inside node_modules or __tests__',
  BAD_PATH: "its path isn't a valid app path",
};

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function toProjectFile(path: AppPath, bytes: Uint8Array): ProjectFile {
  const extension = extensionOf(path);
  const mime = ASSET_TYPES[extension];
  if (mime !== undefined) {
    return { kind: 'asset', path, dataUrl: `data:${mime};base64,${toBase64(bytes)}` };
  }
  const content = new TextDecoder().decode(bytes);
  return { kind: extension === 'css' ? 'css' : 'source', path, content };
}

/** What a file will take once stored: a data URL is a third larger than the bytes it holds. */
function estimatedStoredSize(input: UploadInput, path: AppPath): number {
  if (input.size === undefined) return 0;
  return ASSET_TYPES[extensionOf(path)] !== undefined
    ? Math.ceil(input.size / 3) * 4 + DATA_URL_PREFIX_BYTES
    : input.size;
}

/** Why one file is too big to even read, or null. */
function tooBig(input: UploadInput, path: AppPath, limits: Limits): string | null {
  if (input.size === undefined) return null;
  const isAsset = ASSET_TYPES[extensionOf(path)] !== undefined;
  // A data URL is a third larger than the bytes it holds.
  const stored = isAsset ? Math.ceil(input.size / 3) * 4 : input.size;
  const limit = isAsset ? limits.maxProjectBytes : limits.maxFileBytes;
  if (stored <= limit) return null;
  if (isAsset) {
    return `${path} would be ${formatSize(stored)} as a data URL; a project can be at most ${formatSize(limit)}.`;
  }
  return `${path} is ${formatSize(stored)}; a text file can be at most ${formatSize(limit)}.`;
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;
}

/**
 * Gives each chosen file its app path, drops what isn't wanted (and says why), and reads the
 * rest: text as text, images and fonts as data URLs. If two files get the same path, the later
 * one wins. A file at a path the project already has replaces it, so `project` (the project as
 * it is now) is judged without the files this upload replaces.
 */
export async function prepareUpload(
  inputs: UploadInput[],
  targetDir: AppPath,
  limits: Limits = LIMITS,
  project?: Project,
): Promise<PreparedUpload> {
  const { accepted, skipped } = uploadPaths(
    targetDir,
    inputs.map(({ name, relativePath }) => ({ name, relativePath })),
  );
  const skippedFiles = skipped.map(({ index, reason }) => {
    const input = inputs[index]!;
    return { name: input.relativePath || input.name, reason };
  });

  // Nothing is read until every file has passed: one that is too big alone, then all of them
  // together against the project limit. A later file at the same path replaces an earlier one,
  // so only the one that stays is judged.
  const refused: string[] = [];
  const wanted = new Map<AppPath, UploadInput>();
  for (const { index, path } of accepted) wanted.set(path, inputs[index]!);
  for (const [path, input] of wanted) {
    const problem = tooBig(input, path, limits);
    if (problem !== null) refused.push(problem);
  }
  if (refused.length === 0) {
    const sizes = [...wanted].map(([path, input]) => ({
      path,
      bytes: estimatedStoredSize(input, path),
    }));
    const added = sizes.reduce((sum, { bytes }) => sum + bytes, 0);
    const replaced = (project?.files ?? [])
      .filter((file) => wanted.has(file.path))
      .reduce((sum, file) => sum + storedSize(file), 0);
    const current =
      project === undefined ? 0 : new TextEncoder().encode(serializeProject(project)).length;
    const total = current - replaced + added;
    if (total > limits.maxProjectBytes) {
      const largest = sizes.sort((a, b) => b.bytes - a.bytes).map(({ path }) => path);
      refused.push(
        `Adding ${nameFiles(largest)} would take the project past a limit: The project would be about ${formatSize(total)} when saved; it can be at most ${formatSize(limits.maxProjectBytes)}.`,
      );
    }
  }
  if (refused.length > 0) return { files: [], skipped: skippedFiles, refused };

  const byPath = new Map<AppPath, ProjectFile>();
  for (const [path, input] of wanted) {
    let bytes: Uint8Array;
    try {
      bytes = await input.readBytes();
    } catch (error) {
      reportError('A file chosen for upload could not be read.', error);
      refused.push(`${path} couldn't be read.`);
      continue;
    }
    byPath.set(path, toProjectFile(path, bytes));
  }

  return {
    files: refused.length > 0 ? [] : [...byPath.values()],
    skipped: skippedFiles,
    refused,
  };
}

/** The path a pasted file starts with: the first of Untitled.tsx, Untitled-2.tsx… that is free. */
export function defaultPastePath(
  componentsDir: AppPath,
  files: readonly { path: AppPath }[],
): AppPath {
  const taken = new Set(files.map((file) => file.path));
  const base = `${componentsDir.replace(/\/+$/, '')}/Untitled`;
  let path = `${base}.tsx`;
  for (let n = 2; taken.has(path); n += 1) path = `${base}-${n}.tsx`;
  return path;
}

/** A target folder as typed: trimmed, without a trailing slash, and a valid app path. */
export function parseTargetDir(
  text: string,
): { ok: true; dir: AppPath } | { ok: false; error: string } {
  const dir = text.trim().replace(/\/+$/, '');
  if (!appPathSchema.safeParse(dir).success) {
    return {
      ok: false,
      error: 'The target folder must be a relative path such as src/components.',
    };
  }
  return { ok: true, dir };
}

/** A pasted file at the full path the owner typed. */
export function pastedFile(
  path: string,
  content: string,
): { ok: true; file: ProjectFile } | { ok: false; error: string } {
  const trimmed = path.trim();
  if (!appPathSchema.safeParse(trimmed).success) {
    return { ok: false, error: `"${trimmed}" isn't a valid app path.` };
  }
  if (!PASTE_EXTENSIONS.has(extensionOf(trimmed))) {
    return { ok: false, error: 'Pasted source must be a .ts, .tsx or .css file.' };
  }
  // Same rules as an upload. The first segment stands in for the folder that gets dropped.
  const base = trimmed.slice(trimmed.lastIndexOf('/') + 1);
  const { accepted, skipped } = uploadPaths('', [
    { name: base, relativePath: `pasted/${trimmed}` },
  ]);
  const skip = skipped[0];
  if (skip !== undefined)
    return { ok: false, error: `${trimmed} is ${SKIP_MESSAGES[skip.reason]}.` };
  const path0 = accepted[0]!.path;
  return {
    ok: true,
    file: { kind: extensionOf(path0) === 'css' ? 'css' : 'source', path: path0, content },
  };
}

/** The project with `files` added; one at an app path that's taken replaces what was there. */
export function withFiles(project: Project, files: ProjectFile[]): Project {
  const incoming = new Map(files.map((file) => [file.path, file]));
  const replaced = project.files.map((file) => incoming.get(file.path) ?? file);
  const existing = new Set(project.files.map((file) => file.path));
  return {
    ...project,
    files: [...replaced, ...[...incoming.values()].filter((file) => !existing.has(file.path))],
  };
}

/** How many uploaded files a message lists before it says "and N more". */
const NAMED_FILES = 3;

function storedSize(file: ProjectFile): number {
  return file.kind === 'asset'
    ? file.dataUrl.length
    : new TextEncoder().encode(file.content).length;
}

/** "a.css", "a.css and b.css", or "a.css, b.css, c.css and 4 more". */
function nameFiles(paths: string[]): string {
  const shown = paths.slice(0, NAMED_FILES);
  const more = paths.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/**
 * Everything wrong with the project as it would be after the upload, one message each. Empty
 * when the upload fits. A file-level problem names the file. A project-level one names the
 * uploaded files that caused it: the text files for a file count, the largest for the size.
 */
export function checkUpload(
  project: Project,
  files: ProjectFile[],
  limits: Limits = LIMITS,
): string[] {
  const uploaded = new Set(files.map((file) => file.path));
  const wholeProject = (message: string, culprits: ProjectFile[]): string => {
    const named = nameFiles(culprits.map((file) => file.path));
    return named === ''
      ? `This upload would break a limit: ${message}`
      : `Adding ${named} would take the project past a limit: ${message}`;
  };
  return checkLimits(withFiles(project, files), limits).map((problem) => {
    if (problem.target !== undefined && uploaded.has(problem.target)) return problem.message;
    if (problem.kind === 'TOO_MANY_FILES') {
      return wholeProject(
        problem.message,
        files.filter((file) => file.kind !== 'asset'),
      );
    }
    if (problem.kind === 'PROJECT_TOO_LARGE') {
      return wholeProject(
        problem.message,
        [...files].sort((a, b) => storedSize(b) - storedSize(a)),
      );
    }
    return `This upload would break a limit: ${problem.message}`;
  });
}

/** A file from a file input or a drop, as an upload input. */
export function fromBrowserFile(file: File): UploadInput {
  return {
    name: file.name,
    relativePath: file.webkitRelativePath === '' ? undefined : file.webkitRelativePath,
    size: file.size,
    readBytes: async () => new Uint8Array(await file.arrayBuffer()),
  };
}

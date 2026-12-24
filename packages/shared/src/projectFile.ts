import { LIMITS } from './limits.ts';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  projectSchema,
  type LayoutNode,
  type Project,
  type ProjectFile,
} from './project.ts';

export type ParseFailure = 'NOT_JSON' | 'NOT_A_PROJECT' | 'NEWER_VERSION' | 'INVALID' | 'TOO_LARGE';

export type ParseResult =
  { ok: true; project: Project } | { ok: false; reason: ParseFailure; message: string };

export type LimitProblemKind =
  'TOO_MANY_FILES' | 'FILE_TOO_LARGE' | 'PROJECT_TOO_LARGE' | 'TOO_MANY_NODES' | 'TOO_DEEP';

/** One way a project is over the limits. `target` names the file path or screen it is about. */
export interface LimitProblem {
  kind: LimitProblemKind;
  message: string;
  target?: string;
}

export type Limits = { [K in keyof typeof LIMITS]: number };

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).length;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${+(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${+(bytes / 1024).toFixed(1)} kB`;
  return `${bytes} bytes`;
}

/** The project as JSON text with a 2-space indent: the content of a `.screens.json` file. */
export function serializeProject(project: Project): string {
  return JSON.stringify(project, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(reason: ParseFailure, message: string): ParseResult {
  return { ok: false, reason, message };
}

/**
 * Reads a project file (or the IndexedDB copy): size, JSON, format, version, then the schema.
 * Never throws.
 */
export function parseProjectFile(text: string, limits: Limits = LIMITS): ParseResult {
  // Characters are at least one byte each, so a longer string is certainly too large.
  if (text.length > limits.maxProjectBytes || byteLength(text) > limits.maxProjectBytes) {
    return fail(
      'TOO_LARGE',
      `This file is larger than the ${formatBytes(limits.maxProjectBytes)} a project can be.`,
    );
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('NOT_JSON', 'This file is not valid JSON, so it can’t be a project.');
  }

  if (!isRecord(data) || data.format !== PROJECT_FORMAT) {
    return fail('NOT_A_PROJECT', 'This file is not a Screen Compiler project.');
  }

  if (typeof data.version === 'number' && data.version > PROJECT_VERSION) {
    return fail(
      'NEWER_VERSION',
      `This project was saved by a newer version of Screen Compiler (format version ${data.version}). This editor reads version ${PROJECT_VERSION}.`,
    );
  }

  const result = projectSchema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue && issue.path.length > 0 ? ` at ${issue.path.join('.')}` : '';
    const why = issue ? `: ${issue.message}` : '';
    return fail('INVALID', `This project file has invalid content${where}${why}.`);
  }
  return { ok: true, project: result.data };
}

/** Counts a screen's nodes and finds its depth, without recursion. */
function measureTree(root: LayoutNode): { nodes: number; depth: number } {
  let nodes = 0;
  let depth = 0;
  const stack: { node: LayoutNode; depth: number }[] = [{ node: root, depth: 1 }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    nodes += 1;
    if (current.depth > depth) depth = current.depth;
    if (Array.isArray(current.node.children)) {
      for (const child of current.node.children) {
        stack.push({ node: child, depth: current.depth + 1 });
      }
    }
  }
  return { nodes, depth };
}

/** Everything about `project` that is over the limits. Empty when it is within them. */
export function checkLimits(project: Project, limits: Limits = LIMITS): LimitProblem[] {
  const problems: LimitProblem[] = [];

  const textFiles = project.files.filter(
    (file): file is Extract<ProjectFile, { content: string }> => file.kind !== 'asset',
  );
  if (textFiles.length > limits.maxTextFiles) {
    problems.push({
      kind: 'TOO_MANY_FILES',
      message: `The project has ${textFiles.length} source and CSS files; the most it can have is ${limits.maxTextFiles}.`,
    });
  }

  for (const file of textFiles) {
    const bytes = byteLength(file.content);
    if (bytes > limits.maxFileBytes) {
      problems.push({
        kind: 'FILE_TOO_LARGE',
        target: file.path,
        message: `${file.path} is ${formatBytes(bytes)}; a text file can be at most ${formatBytes(limits.maxFileBytes)}.`,
      });
    }
  }

  const projectBytes = byteLength(serializeProject(project));
  if (projectBytes > limits.maxProjectBytes) {
    problems.push({
      kind: 'PROJECT_TOO_LARGE',
      message: `The project is ${formatBytes(projectBytes)} when saved; it can be at most ${formatBytes(limits.maxProjectBytes)}.`,
    });
  }

  for (const screen of project.screens) {
    const { nodes, depth } = measureTree(screen.root);
    if (nodes > limits.maxNodes) {
      problems.push({
        kind: 'TOO_MANY_NODES',
        target: screen.name,
        message: `The screen "${screen.name}" has ${nodes} nodes; a screen can have at most ${limits.maxNodes}.`,
      });
    }
    if (depth > limits.maxDepth) {
      problems.push({
        kind: 'TOO_DEEP',
        target: screen.name,
        message: `The screen "${screen.name}" is nested ${depth} deep; a screen can be at most ${limits.maxDepth} deep.`,
      });
    }
  }

  return problems;
}

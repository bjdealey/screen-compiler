import './zodConfig.ts';
import { z } from 'zod';
import { LIMITS } from './limits.ts';
import { propValueSchema, type PropValue } from './props.ts';

export const PROJECT_FORMAT = 'screen-compiler/project';
export const PROJECT_VERSION = 1;

/** A POSIX path inside the owner's app, e.g. "src/components/Button.tsx". */
export type AppPath = string;
/** crypto.randomUUID() */
export type NodeId = string;
export type ScreenId = string;

export interface Project {
  format: typeof PROJECT_FORMAT;
  version: typeof PROJECT_VERSION;
  name: string; // 1–80 chars
  settings: ProjectSettings;
  files: ProjectFile[]; // unique by path
  screens: Screen[]; // order shown in the editor
}

export interface ProjectSettings {
  componentsDir: AppPath;
  screensDir: AppPath;
  aliases: PathAlias[];
  tailwind: 'auto' | 'on' | 'off';
  globalStyles: 'auto' | AppPath[];
}

export interface PathAlias {
  prefix: string; // ends with "/", e.g. "@/" or "~/"
  target: AppPath; // ends with "/", e.g. "src/"
}

export type ProjectFile =
  | { kind: 'source'; path: AppPath; content: string }
  | { kind: 'css'; path: AppPath; content: string }
  | { kind: 'asset'; path: AppPath; dataUrl: string };

export interface Screen {
  id: ScreenId;
  name: string;
  frame: { width: number; height: number };
  root: GroupNode;
}

export type LayoutNode = GroupNode | InstanceNode;

export interface GroupNode {
  type: 'group';
  id: NodeId;
  direction: 'row' | 'column';
  gap: number;
  padding: number;
  align: 'start' | 'center' | 'end' | 'stretch';
  justify: 'start' | 'center' | 'end' | 'space-between';
  wrap: boolean;
  grow: boolean;
  children: LayoutNode[];
}

export interface InstanceNode {
  type: 'instance';
  id: NodeId;
  component: ComponentRef;
  props: Record<string, PropValue>;
  children: LayoutNode[] | string | null;
  grow: boolean;
}

/** Identifies a component by the file that exports it and the export's name. */
export interface ComponentRef {
  file: AppPath;
  exportName: string; // "default" for a default export
}

const MAX_PATH_LENGTH = 260;

/** True when `path` is a valid AppPath: relative, `/`-separated, no `.`/`..`/empty segments. */
function isAppPath(path: string): boolean {
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) return false;
  if (path.startsWith('/') || path.includes('\\')) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

export const appPathSchema: z.ZodType<AppPath> = z.string().refine(isAppPath, {
  message:
    'must be a relative path of at most 260 characters with "/" separators and no ".", ".." or empty segments',
});

const idSchema = z.string().min(1).max(100);

export const pathAliasSchema: z.ZodType<PathAlias> = z.strictObject({
  prefix: z.string().min(1).max(MAX_PATH_LENGTH).endsWith('/'),
  target: z
    .string()
    .endsWith('/')
    .refine((target) => isAppPath(target.slice(0, -1)), {
      message: 'must be an app path followed by "/"',
    }),
});

export const projectSettingsSchema: z.ZodType<ProjectSettings> = z.strictObject({
  componentsDir: appPathSchema,
  screensDir: appPathSchema,
  aliases: z.array(pathAliasSchema),
  tailwind: z.enum(['auto', 'on', 'off']),
  globalStyles: z.union([z.literal('auto'), z.array(appPathSchema)]),
});

export function defaultSettings(): ProjectSettings {
  return {
    componentsDir: 'src/components',
    screensDir: 'src/screens',
    aliases: [{ prefix: '@/', target: 'src/' }],
    tailwind: 'auto',
    globalStyles: 'auto',
  };
}

export const projectFileSchema: z.ZodType<ProjectFile> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('source'), path: appPathSchema, content: z.string() }),
  z.strictObject({ kind: z.literal('css'), path: appPathSchema, content: z.string() }),
  z.strictObject({
    kind: z.literal('asset'),
    path: appPathSchema,
    dataUrl: z.string().startsWith('data:'),
  }),
]);

export const componentRefSchema: z.ZodType<ComponentRef> = z.strictObject({
  file: appPathSchema,
  exportName: z.string().min(1).max(200),
});

const gapSchema = z.number().int().min(0).max(256);

export const groupNodeSchema: z.ZodType<GroupNode> = z.lazy(() =>
  z.strictObject({
    type: z.literal('group'),
    id: idSchema,
    direction: z.enum(['row', 'column']),
    gap: gapSchema,
    padding: gapSchema,
    align: z.enum(['start', 'center', 'end', 'stretch']),
    justify: z.enum(['start', 'center', 'end', 'space-between']),
    wrap: z.boolean(),
    grow: z.boolean(),
    children: z.array(layoutNodeSchema),
  }),
);

/**
 * What a prop's name may be: a JSX attribute name (an identifier, hyphens allowed after the
 * first character). Project files are untrusted and the name is written raw into exported code.
 */
export const PROP_NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;

export const propNameSchema = z.string().regex(PROP_NAME_PATTERN);

export const instanceNodeSchema: z.ZodType<InstanceNode> = z.lazy(() =>
  z.strictObject({
    type: z.literal('instance'),
    id: idSchema,
    component: componentRefSchema,
    props: z.record(propNameSchema, propValueSchema),
    children: z.union([z.array(layoutNodeSchema), z.string(), z.null()]),
    grow: z.boolean(),
  }),
);

export const layoutNodeSchema: z.ZodType<LayoutNode> = z.lazy(() =>
  z.discriminatedUnion('type', [groupNodeSchema as never, instanceNodeSchema as never]),
);

/**
 * Walks an unparsed tree without recursion and reports whether it is over the node or depth
 * limit. Iterative on purpose: a hostile file nested thousands deep must not overflow the stack
 * before the limit is checked.
 */
function treeProblem(root: unknown): string | null {
  let count = 0;
  const stack: { node: unknown; depth: number }[] = [{ node: root, depth: 1 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (typeof node !== 'object' || node === null) continue;
    count += 1;
    if (count > LIMITS.maxNodes) return `a screen holds at most ${LIMITS.maxNodes} nodes`;
    if (depth > LIMITS.maxDepth) return `a screen nests at most ${LIMITS.maxDepth} deep`;
    const children = (node as { children?: unknown }).children;
    if (Array.isArray(children)) {
      for (const child of children) stack.push({ node: child, depth: depth + 1 });
    }
  }
  return null;
}

const screenRootSchema = z
  .unknown()
  .superRefine((root, ctx) => {
    const problem = treeProblem(root);
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, fatal: true });
  })
  .pipe(groupNodeSchema);

export const screenNameSchema = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[A-Za-z][A-Za-z0-9 _-]*$/, {
    message: 'must start with a letter and use only letters, digits, spaces, "-" and "_"',
  });

const frameSide = z.number().int().min(240).max(2560);

export const screenSchema: z.ZodType<Screen> = z.strictObject({
  id: idSchema,
  name: screenNameSchema,
  frame: z.strictObject({ width: frameSide, height: frameSide }),
  root: screenRootSchema as z.ZodType<GroupNode>,
});

/** A project's name: 1 to 80 characters. */
export const projectNameSchema = z
  .string()
  .min(1, { message: 'must be at least 1 character' })
  .max(80, { message: 'must be at most 80 characters' });

export const projectSchema: z.ZodType<Project> = z
  .strictObject({
    format: z.literal(PROJECT_FORMAT),
    version: z.literal(PROJECT_VERSION),
    name: projectNameSchema,
    settings: projectSettingsSchema,
    files: z.array(projectFileSchema),
    screens: z.array(screenSchema),
  })
  .superRefine((project, ctx) => {
    const seen = new Set<string>();
    project.files.forEach((file, index) => {
      if (seen.has(file.path)) {
        ctx.addIssue({
          code: 'custom',
          path: ['files', index, 'path'],
          // The path is not quoted: it is the client's string and a refine failure on it doesn't
          // stop this check, so it could be any length. The issue's path names the file.
          message: 'duplicates the path of an earlier file',
        });
      }
      seen.add(file.path);
    });
  });

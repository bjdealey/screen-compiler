import {
  LIMITS,
  checkLimits,
  initialProps,
  projectFileSchema,
  projectNameSchema,
  projectSettingsSchema,
  propNameSchema,
  propValueSchema,
  renameFile as renameProjectFile,
  screenComponentName,
  screenNameSchema,
  type AnalyzeResponse,
  type ComponentSpec,
  type GroupNode,
  type InstanceNode,
  type Limits,
  type LayoutNode,
  type NodeId,
  type Project,
  type ProjectFile,
  type ProjectSettings,
  type PropValue,
  type Screen,
  type ScreenId,
  type AppPath,
} from '@screen-compiler/shared';
import {
  canRedo,
  canUndo,
  createHistory,
  record,
  redo,
  undo,
  HISTORY_LIMIT,
  type History,
} from './history.ts';
import {
  deleteNode,
  insertNode,
  liftNode,
  moveNode,
  nestNode,
  wrapNodes,
  updateNode,
  type Placement,
  type TreeLimits,
  type TreeResult,
} from './treeOps.ts';
import { reconcileProject, type DroppedProp } from './reconcile.ts';
import { checkUpload, withFiles } from './uploads.ts';

/** What the editor shows. Replaced, never mutated, so selectors can compare by reference. */
export interface EditorState {
  project: Project;
  /** The screen on the canvas; null only while the project has no screens. */
  currentScreenId: ScreenId | null;
  /** Selected nodes of the current screen. */
  selection: NodeId[];
  /** The latest analysis of the project's files, or null before the first one. */
  analysis: AnalyzeResponse | null;
  canUndo: boolean;
  canRedo: boolean;
}

export type ActionResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; error: string };

/** The group settings the inspector edits. */
export type GroupSettingsPatch = Partial<
  Pick<GroupNode, 'direction' | 'gap' | 'padding' | 'align' | 'justify' | 'wrap'>
>;

const GROUP_OPTIONS = {
  direction: ['row', 'column'],
  align: ['start', 'center', 'end', 'stretch'],
  justify: ['start', 'center', 'end', 'space-between'],
} as const;
const MAX_SPACING = 256;

/** Why `patch` isn't a valid set of group settings, or null. */
function groupPatchProblem(patch: GroupSettingsPatch): string | null {
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'direction' || key === 'align' || key === 'justify') {
      const options: readonly unknown[] = GROUP_OPTIONS[key];
      if (!options.includes(value)) return `${key} must be one of ${options.join(', ')}`;
    } else if (key === 'gap' || key === 'padding') {
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX_SPACING) {
        return `${key} is a whole number from 0 to ${MAX_SPACING}`;
      }
    } else if (key === 'wrap') {
      if (typeof value !== 'boolean') return 'wrap is on or off';
    } else {
      return `"${key}" isn't a group setting`;
    }
  }
  return null;
}

export interface EditorStoreOptions {
  /** Makes node and screen ids. Defaults to `crypto.randomUUID`. */
  newId?: () => string;
  /** Node, depth, file and size limits. Whatever is missing comes from LIMITS. */
  limits?: TreeLimits & Partial<Limits>;
  /** How many changes undo reaches back. At least 100. */
  historyLimit?: number;
}

export interface EditorStore {
  getState: () => EditorState;
  /** Called once after each change, with the new state. Returns the way to stop listening. */
  subscribe: (listener: (state: EditorState) => void) => () => void;

  // Tree actions, on the current screen.
  insertInstance: (component: ComponentSpec, placement: Placement) => ActionResult<{ id: NodeId }>;
  insertGroup: (placement: Placement) => ActionResult<{ id: NodeId }>;
  moveNode: (id: NodeId, placement: Placement) => ActionResult;
  nestNode: (id: NodeId) => ActionResult;
  liftNode: (id: NodeId) => ActionResult;
  wrapNodes: (ids: NodeId[]) => ActionResult<{ id: NodeId }>;
  deleteNode: (id: NodeId) => ActionResult;

  // Edits to one node, on the current screen. Each is one undo step.
  /** Sets an instance's prop, or unsets it when `value` is null. */
  setProp: (id: NodeId, name: string, value: PropValue | null) => ActionResult;
  /** Sets an instance's node-like children to text; empty text leaves it an empty drop zone. */
  setChildrenText: (id: NodeId, text: string) => ActionResult;
  /** Changes a group's settings. */
  updateGroup: (id: NodeId, patch: GroupSettingsPatch) => ActionResult;
  setGrow: (id: NodeId, grow: boolean) => ActionResult;

  // Files and settings.
  /** Adds the file, or replaces the one at its path. */
  putFile: (file: ProjectFile) => ActionResult;
  /**
   * Adds all the files or none, as one undo step. A file at a taken path replaces it. When the
   * project would pass a limit, `error` has one line per problem. `globalStyle` is one of the files:
   * it also joins the end of the project's global stylesheets, when those are a chosen list.
   */
  putFiles: (files: ProjectFile[], options?: { globalStyle?: AppPath }) => ActionResult;
  removeFile: (path: AppPath) => ActionResult;
  renameFile: (from: AppPath, to: AppPath) => ActionResult;
  updateSettings: (patch: Partial<ProjectSettings>) => ActionResult;
  renameProject: (name: string) => ActionResult;

  // Screens.
  createScreen: (name: string, frame?: Screen['frame']) => ActionResult<{ id: ScreenId }>;
  renameScreen: (id: ScreenId, name: string) => ActionResult;
  duplicateScreen: (id: ScreenId) => ActionResult<{ id: ScreenId }>;
  /** Sets the screen's frame size: each side a whole number from 240 to 2560. One undo step. */
  setScreenFrame: (id: ScreenId, frame: Screen['frame']) => ActionResult;
  deleteScreen: (id: ScreenId) => ActionResult;
  /** Not a project change: it isn't undone. */
  switchScreen: (id: ScreenId) => ActionResult;

  // View state, which undo doesn't touch.
  select: (ids: NodeId[]) => void;
  setAnalysis: (analysis: AnalyzeResponse | null) => void;
  /**
   * Stores a new analysis and brings every instance in step with it (props that no longer exist
   * or changed kind are dropped), as one change that undo reverts. `dropped` lists what went.
   */
  applyAnalysis: (analysis: AnalyzeResponse) => ActionResult<{ dropped: DroppedProp[] }>;

  /** Puts a different project in (open, new). The history starts again. */
  replaceProject: (project: Project) => void;

  undo: () => void;
  redo: () => void;
}

const DEFAULT_FRAME = { width: 390, height: 844 };
const MAX_NAME_LENGTH = 60;
const MIN_SIDE = 240;
const MAX_SIDE = 2560;

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function emptyRoot(id: NodeId): GroupNode {
  return {
    type: 'group',
    id,
    direction: 'column',
    gap: 0,
    padding: 0,
    align: 'stretch',
    justify: 'start',
    wrap: false,
    grow: false,
    children: [],
  };
}

/** A copy of the node and its subtree with fresh ids. */
function withNewIds(node: LayoutNode, newId: () => string): LayoutNode {
  if (node.type === 'group') {
    return { ...node, id: newId(), children: node.children.map((c) => withNewIds(c, newId)) };
  }
  return {
    ...node,
    id: newId(),
    children: Array.isArray(node.children)
      ? node.children.map((c) => withNewIds(c, newId))
      : node.children,
  };
}

function nodeIds(node: LayoutNode, into: Set<NodeId>): Set<NodeId> {
  into.add(node.id);
  const children = node.children;
  if (Array.isArray(children)) for (const child of children) nodeIds(child, into);
  return into;
}

function sameList<T>(a: T[], b: T[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** "Home" -> "Home copy", then "Home copy 2", ... the first whose component name is free. */
function copyName(name: string, screens: Screen[]): string {
  const taken = new Set(screens.map((s) => screenComponentName(s.name)));
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? ' copy' : ` copy ${n}`;
    const candidate = name.slice(0, MAX_NAME_LENGTH - suffix.length).trimEnd() + suffix;
    if (!taken.has(screenComponentName(candidate))) return candidate;
  }
}

export function createEditorStore(initial: Project, options: EditorStoreOptions = {}): EditorStore {
  const newId = options.newId ?? (() => crypto.randomUUID());
  const limits = options.limits ?? LIMITS;
  const allLimits: Limits = { ...LIMITS, ...options.limits };
  const historyLimit = options.historyLimit ?? HISTORY_LIMIT;

  let history: History<Project> = createHistory(initial);
  let state: EditorState = {
    project: initial,
    currentScreenId: initial.screens[0]?.id ?? null,
    selection: [],
    analysis: null,
    canUndo: false,
    canRedo: false,
  };
  const listeners = new Set<(state: EditorState) => void>();

  /** The one place state changes: derives the rest from the history and tells listeners once. */
  function commit(next: Partial<Pick<EditorState, 'selection' | 'analysis' | 'currentScreenId'>>) {
    const project = history.present;
    let currentScreenId =
      next.currentScreenId !== undefined ? next.currentScreenId : state.currentScreenId;
    if (!project.screens.some((s) => s.id === currentScreenId)) {
      currentScreenId = project.screens[0]?.id ?? null;
    }
    const screen = project.screens.find((s) => s.id === currentScreenId);
    const present = screen ? nodeIds(screen.root, new Set()) : new Set<NodeId>();
    const wanted = next.selection ?? state.selection;
    const kept = wanted.filter((id) => present.has(id));
    const selection = sameList(kept, state.selection) ? state.selection : kept;
    const analysis = next.analysis !== undefined ? next.analysis : state.analysis;
    const flags = { canUndo: canUndo(history), canRedo: canRedo(history) };
    if (
      project === state.project &&
      currentScreenId === state.currentScreenId &&
      selection === state.selection &&
      analysis === state.analysis &&
      flags.canUndo === state.canUndo &&
      flags.canRedo === state.canRedo
    ) {
      return;
    }
    state = { project, currentScreenId, selection, analysis, ...flags };
    for (const listener of [...listeners]) listener(state);
  }

  /** Records `project` as the next undo step, unless nothing changed. */
  function change(
    project: Project,
    next: Partial<Pick<EditorState, 'selection' | 'currentScreenId' | 'analysis'>> = {},
  ) {
    history = record(history, project, historyLimit);
    commit(next);
  }

  function updateScreens(fn: (screens: Screen[]) => Screen[]): Project {
    return { ...state.project, screens: fn(state.project.screens) };
  }

  function currentScreen(): Screen | null {
    return state.project.screens.find((s) => s.id === state.currentScreenId) ?? null;
  }

  /** Applies a tree operation to the current screen's root. */
  function editTree(run: (root: GroupNode) => TreeResult, selectAfter?: NodeId): ActionResult {
    const screen = currentScreen();
    if (!screen) return fail('there is no screen open');
    const result = run(screen.root);
    if (!result.ok) return fail(result.error);
    if (result.root === screen.root) return { ok: true };
    change(
      updateScreens((screens) =>
        screens.map((s) => (s.id === screen.id ? { ...s, root: result.root } : s)),
      ),
      selectAfter !== undefined ? { selection: [selectAfter] } : {},
    );
    return { ok: true };
  }

  /**
   * Replaces one node of the current screen. `replace` returns the new node, the same node when
   * nothing changes, or a string saying why it can't.
   */
  function editNode(id: NodeId, replace: (node: LayoutNode) => LayoutNode | string): ActionResult {
    let refusal: string | null = null;
    const result = editTree((root) =>
      updateNode(root, id, (node) => {
        const next = replace(node);
        if (typeof next === 'string') {
          refusal = next;
          return node;
        }
        return next;
      }),
    );
    return refusal !== null ? fail(refusal) : result;
  }

  /** Why `name` can't be used for the screen `exceptId`, or null. */
  function nameProblem(name: string, exceptId: ScreenId | null): string | null {
    const parsed = screenNameSchema.safeParse(name);
    if (!parsed.success)
      return `a screen's name ${parsed.error.issues[0]?.message ?? 'is invalid'}`;
    const component = screenComponentName(name);
    const clash = state.project.screens.find(
      (s) => s.id !== exceptId && screenComponentName(s.name) === component,
    );
    return clash
      ? `"${name}" and "${clash.name}" both export as ${component}; choose a different name`
      : null;
  }

  function addScreen(screen: Screen): ActionResult<{ id: ScreenId }> {
    change(
      updateScreens((screens) => [...screens, screen]),
      {
        currentScreenId: screen.id,
        selection: [],
      },
    );
    return { ok: true, id: screen.id };
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    insertInstance(component, placement) {
      const id = newId();
      const node: InstanceNode = {
        type: 'instance',
        id,
        component: component.ref,
        props: initialProps(component),
        children: component.children === 'none' ? null : [],
        grow: false,
      };
      const result = editTree((root) => insertNode(root, node, placement, limits), id);
      return result.ok ? { ok: true, id } : result;
    },
    insertGroup(placement) {
      const id = newId();
      const result = editTree((root) => insertNode(root, emptyRoot(id), placement, limits), id);
      return result.ok ? { ok: true, id } : result;
    },
    moveNode: (id, placement) => editTree((root) => moveNode(root, id, placement, limits)),
    nestNode: (id) => editTree((root) => nestNode(root, id, limits)),
    liftNode: (id) => editTree((root) => liftNode(root, id, limits)),
    wrapNodes(ids) {
      const id = newId();
      const result = editTree((root) => wrapNodes(root, ids, id, limits), id);
      return result.ok ? { ok: true, id } : result;
    },
    deleteNode: (id) => editTree((root) => deleteNode(root, id, limits)),

    setProp(id, name, value) {
      if (!propNameSchema.safeParse(name).success) return fail(`"${name}" isn't a prop name`);
      if (value !== null) {
        const parsed = propValueSchema.safeParse(value);
        if (!parsed.success)
          return fail(`the value isn't valid: ${parsed.error.issues[0]?.message}`);
      }
      return editNode(id, (node) => {
        if (node.type !== 'instance') return "only a component's props can be set";
        const has = Object.prototype.hasOwnProperty.call(node.props, name);
        if (value === null) {
          if (!has) return node;
          const rest = { ...node.props };
          delete rest[name];
          return { ...node, props: rest };
        }
        if (has && JSON.stringify(node.props[name]) === JSON.stringify(value)) return node;
        return { ...node, props: { ...node.props, [name]: value } };
      });
    },
    setChildrenText(id, text) {
      return editNode(id, (node) => {
        if (node.type !== 'instance') return "only a component's children can be text";
        if (node.children === null) return "this component doesn't take children";
        if (Array.isArray(node.children) && node.children.length > 0) {
          return 'remove the nodes inside it before setting text';
        }
        const children = text === '' ? [] : text;
        if (children === node.children || (text === '' && Array.isArray(node.children))) {
          return node;
        }
        return { ...node, children };
      });
    },
    updateGroup(id, patch) {
      const problem = groupPatchProblem(patch);
      if (problem) return fail(problem);
      return editNode(id, (node) => {
        if (node.type !== 'group') return 'only a group has these settings';
        const changed = (Object.keys(patch) as (keyof GroupSettingsPatch)[]).some(
          (key) => node[key] !== patch[key],
        );
        return changed ? { ...node, ...patch } : node;
      });
    },
    setGrow(id, grow) {
      return editNode(id, (node) => (node.grow === grow ? node : { ...node, grow }));
    },

    putFile(input) {
      const parsed = projectFileSchema.safeParse(input);
      if (!parsed.success) {
        return fail(`the file isn't valid: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
      }
      const file = parsed.data;
      const files = state.project.files;
      const exists = files.some((f) => f.path === file.path);
      const next: Project = {
        ...state.project,
        files: exists ? files.map((f) => (f.path === file.path ? file : f)) : [...files, file],
      };
      const problem = checkLimits(next, allLimits).find(
        (p) =>
          p.kind === 'TOO_MANY_FILES' ||
          p.kind === 'FILE_TOO_LARGE' ||
          p.kind === 'PROJECT_TOO_LARGE',
      );
      if (problem) return fail(problem.message);
      change(next);
      return { ok: true };
    },
    putFiles(inputs, { globalStyle } = {}) {
      const files: ProjectFile[] = [];
      for (const input of inputs) {
        const parsed = projectFileSchema.safeParse(input);
        if (!parsed.success) {
          return fail(`the file isn't valid: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
        }
        files.push(parsed.data);
      }
      const problems = checkUpload(state.project, files, allLimits);
      if (problems.length > 0) return fail(problems.join('\n'));
      if (files.length === 0) return { ok: true };
      const next = withFiles(state.project, files);
      const { globalStyles } = next.settings;
      const joins =
        globalStyle !== undefined && globalStyles !== 'auto' && !globalStyles.includes(globalStyle);
      change(
        joins
          ? {
              ...next,
              settings: { ...next.settings, globalStyles: [...globalStyles, globalStyle] },
            }
          : next,
      );
      return { ok: true };
    },
    removeFile(path) {
      const files = state.project.files;
      if (!files.some((f) => f.path === path)) return fail(`no file "${path}"`);
      change({ ...state.project, files: files.filter((f) => f.path !== path) });
      return { ok: true };
    },
    renameFile(from, to) {
      const files = state.project.files;
      if (!files.some((f) => f.path === from)) return fail(`no file "${from}"`);
      if (from !== to && files.some((f) => f.path === to)) return fail(`"${to}" already exists`);
      const next = renameProjectFile(state.project, from, to);
      if (next === state.project) return fail(`"${to}" isn't a valid path`);
      change(next);
      return { ok: true };
    },
    updateSettings(patch) {
      const merged = projectSettingsSchema.safeParse({ ...state.project.settings, ...patch });
      if (!merged.success) {
        return fail(`the settings aren't valid: ${merged.error.issues[0]?.message ?? 'unknown'}`);
      }
      if (JSON.stringify(merged.data) === JSON.stringify(state.project.settings)) {
        return { ok: true };
      }
      change({ ...state.project, settings: merged.data });
      return { ok: true };
    },
    renameProject(name) {
      const parsed = projectNameSchema.safeParse(name);
      if (!parsed.success) {
        return fail(`the project's name ${parsed.error.issues[0]?.message ?? 'is invalid'}`);
      }
      if (name === state.project.name) return { ok: true };
      change({ ...state.project, name });
      return { ok: true };
    },

    createScreen(rawName, frame = DEFAULT_FRAME) {
      const name = rawName.trim();
      const problem = nameProblem(name, null);
      if (problem) return fail(problem);
      const sides = [frame.width, frame.height];
      if (sides.some((n) => !Number.isInteger(n) || n < MIN_SIDE || n > MAX_SIDE)) {
        return fail(`a frame side is a whole number from ${MIN_SIDE} to ${MAX_SIDE}`);
      }
      return addScreen({ id: newId(), name, frame: { ...frame }, root: emptyRoot(newId()) });
    },
    renameScreen(id, rawName) {
      const screen = state.project.screens.find((s) => s.id === id);
      if (!screen) return fail('no such screen');
      const name = rawName.trim();
      if (name === screen.name) return { ok: true };
      const problem = nameProblem(name, id);
      if (problem) return fail(problem);
      change(updateScreens((screens) => screens.map((s) => (s.id === id ? { ...s, name } : s))));
      return { ok: true };
    },
    setScreenFrame(id, frame) {
      const screen = state.project.screens.find((s) => s.id === id);
      if (!screen) return fail('no such screen');
      const sides = [frame.width, frame.height];
      if (sides.some((n) => !Number.isInteger(n) || n < MIN_SIDE || n > MAX_SIDE)) {
        return fail(`a frame side is a whole number from ${MIN_SIDE} to ${MAX_SIDE}`);
      }
      if (frame.width === screen.frame.width && frame.height === screen.frame.height) {
        return { ok: true };
      }
      const next = { width: frame.width, height: frame.height };
      change(
        updateScreens((screens) => screens.map((s) => (s.id === id ? { ...s, frame: next } : s))),
      );
      return { ok: true };
    },
    duplicateScreen(id) {
      const screen = state.project.screens.find((s) => s.id === id);
      if (!screen) return fail('no such screen');
      return addScreen({
        ...screen,
        id: newId(),
        name: copyName(screen.name, state.project.screens),
        frame: { ...screen.frame },
        root: withNewIds(screen.root, newId) as GroupNode,
      });
    },
    deleteScreen(id) {
      const screens = state.project.screens;
      const index = screens.findIndex((s) => s.id === id);
      if (index < 0) return fail('no such screen');
      const rest = screens.filter((s) => s.id !== id);
      const next = id === state.currentScreenId ? (rest[index] ?? rest[index - 1]) : undefined;
      change(
        { ...state.project, screens: rest },
        id === state.currentScreenId ? { currentScreenId: next?.id ?? null, selection: [] } : {},
      );
      return { ok: true };
    },
    switchScreen(id) {
      if (!state.project.screens.some((s) => s.id === id)) return fail('no such screen');
      if (id !== state.currentScreenId) commit({ currentScreenId: id, selection: [] });
      return { ok: true };
    },

    select: (ids) => commit({ selection: ids }),
    setAnalysis: (analysis) => commit({ analysis }),
    applyAnalysis(analysis) {
      const { project, dropped } = reconcileProject(state.project, analysis);
      change(project, { analysis });
      return { ok: true, dropped };
    },

    replaceProject(project) {
      history = createHistory(project);
      commit({ currentScreenId: project.screens[0]?.id ?? null, selection: [] });
    },

    undo() {
      history = undo(history);
      commit({});
    },
    redo() {
      history = redo(history);
      commit({});
    },
  };
}

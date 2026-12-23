import { describe, expect, test, vi } from 'vitest';
import {
  defaultSettings,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  type AnalyzeResponse,
  type ComponentSpec,
  type GroupNode,
  type InstanceNode,
  type ProjectFile,
  type Project,
  type Screen,
} from '@screen-compiler/shared';
import { createEditorStore, type EditorStore } from './store.ts';

function root(id: string, children: GroupNode['children'] = []): GroupNode {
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
    children,
  };
}

function screen(id: string, name: string, children: GroupNode['children'] = []): Screen {
  return { id, name, frame: { width: 390, height: 844 }, root: root(`${id}-root`, children) };
}

function project(screens: Screen[] = [screen('s1', 'Home')]): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Test',
    settings: defaultSettings(),
    files: [{ kind: 'source', path: 'src/components/Button.tsx', content: 'export {}' }],
    screens,
  };
}

const button: ComponentSpec = {
  ref: { file: 'src/components/Button.tsx', exportName: 'Button' },
  name: 'Button',
  importKind: 'named',
  props: [
    {
      name: 'label',
      required: true,
      kind: 'string',
      typeDefault: { kind: 'string', value: 'label' },
      typeText: 'string',
    },
    { name: 'size', required: false, kind: 'string', typeText: 'string' },
  ],
  children: 'optional',
  problems: [],
  unresolvedImports: [],
};

function counter() {
  let n = 0;
  return () => `id-${(n += 1)}`;
}

function make(p: Project = project(), options = {}): EditorStore {
  return createEditorStore(p, { newId: counter(), ...options });
}

function rootChildren(store: EditorStore) {
  const s = store.getState();
  return s.project.screens.find((x) => x.id === s.currentScreenId)!.root.children;
}

describe('tree actions', () => {
  test('insert uses treeOps and starts a new instance from initialProps', () => {
    const store = make();
    const result = store.insertInstance(button, { kind: 'inside', parent: 's1-root' });
    expect(result).toEqual({ ok: true, id: 'id-1' });
    const node = rootChildren(store)[0] as InstanceNode;
    expect(node.component).toEqual(button.ref);
    expect(node.props).toEqual({ label: { kind: 'string', value: 'label' } });
    expect(node.children).toEqual([]);
    expect(store.getState().selection).toEqual(['id-1']);
  });

  test('a component without node-like children gets none', () => {
    const store = make();
    store.insertInstance({ ...button, children: 'none' }, { kind: 'inside', parent: 's1-root' });
    expect((rootChildren(store)[0] as InstanceNode).children).toBeNull();
  });

  test('a failed tree action reports the error, changes nothing and does not notify', () => {
    const store = make();
    const listener = vi.fn();
    store.subscribe(listener);
    const result = store.insertGroup({ kind: 'inside', parent: 'nope' });
    expect(result).toEqual({ ok: false, error: 'no node "nope"' });
    expect(store.getState().canUndo).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });

  test('respects the limits it is given', () => {
    const store = make(project(), { limits: { maxNodes: 2, maxDepth: 64 } });
    expect(store.insertGroup({ kind: 'inside', parent: 's1-root' }).ok).toBe(true);
    const refused = store.insertGroup({ kind: 'inside', parent: 's1-root' });
    expect(refused).toEqual({ ok: false, error: 'a screen holds at most 2 nodes' });
  });

  test('move, nest, lift, wrap and delete go through treeOps', () => {
    const store = make();
    const a = store.insertGroup({ kind: 'inside', parent: 's1-root' });
    const b = store.insertGroup({ kind: 'inside', parent: 's1-root' });
    if (!a.ok || !b.ok) throw new Error('setup');
    expect(store.nestNode(b.id).ok).toBe(true);
    expect(rootChildren(store)).toHaveLength(1);
    expect(store.liftNode(b.id).ok).toBe(true);
    expect(rootChildren(store)).toHaveLength(2);
    expect(store.moveNode(b.id, { kind: 'before', target: a.id }).ok).toBe(true);
    expect(rootChildren(store).map((n) => n.id)).toEqual([b.id, a.id]);
    const wrapped = store.wrapNodes([a.id, b.id]);
    if (!wrapped.ok) throw new Error('wrap');
    expect(rootChildren(store).map((n) => n.id)).toEqual([wrapped.id]);
    expect(store.getState().selection).toEqual([wrapped.id]);
    expect(store.deleteNode(wrapped.id).ok).toBe(true);
    expect(rootChildren(store)).toEqual([]);
    expect(store.getState().selection).toEqual([]);
  });

  test('refuses tree actions while no screen is open', () => {
    const store = make(project([]));
    expect(store.insertGroup({ kind: 'inside', parent: 'x' })).toEqual({
      ok: false,
      error: 'there is no screen open',
    });
  });
});

describe('files and settings', () => {
  test('put adds and replaces a file by path', () => {
    const store = make();
    store.putFile({ kind: 'css', path: 'src/a.css', content: 'a{}' });
    store.putFile({ kind: 'css', path: 'src/a.css', content: 'b{}' });
    expect(store.getState().project.files).toHaveLength(2);
    expect(store.getState().project.files[1]).toMatchObject({ content: 'b{}' });
  });

  test('put refuses a path that is not an app path', () => {
    const store = make();
    const before = store.getState().project;
    for (const path of ['../x.css', '/abs.css', 'src/../../x.css', '']) {
      expect(store.putFile({ kind: 'css', path, content: '' }).ok).toBe(false);
    }
    expect(store.getState().project).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  test('put refuses a file that is not a project file', () => {
    const store = make();
    const bad = { kind: 'asset', path: 'a.png', dataUrl: 'http://x' } as never;
    expect(store.putFile(bad).ok).toBe(false);
  });

  test('put refuses a text file over the size limit, but not an asset', () => {
    const store = make(project(), { limits: { maxNodes: 2000, maxDepth: 64, maxFileBytes: 10 } });
    const result = store.putFile({ kind: 'css', path: 'src/big.css', content: 'x'.repeat(11) });
    expect(result.ok).toBe(false);
    expect(store.putFile({ kind: 'css', path: 'src/ok.css', content: 'x'.repeat(10) }).ok).toBe(
      true,
    );
    const asset = {
      kind: 'asset',
      path: 'a.png',
      dataUrl: `data:image/png;base64,${'A'.repeat(50)}`,
    };
    expect(store.putFile(asset as never).ok).toBe(true);
  });

  test('put refuses a file past the file count, but still replaces one', () => {
    const store = make(project(), { limits: { maxNodes: 2000, maxDepth: 64, maxTextFiles: 3 } });
    // the project starts with one text file
    expect(store.putFile({ kind: 'css', path: 'a.css', content: '' }).ok).toBe(true);
    expect(store.putFile({ kind: 'css', path: 'b.css', content: '' }).ok).toBe(true);
    const before = store.getState().project;
    expect(store.putFile({ kind: 'css', path: 'c.css', content: '' }).ok).toBe(false);
    expect(store.getState().project).toBe(before);
    expect(store.putFile({ kind: 'css', path: 'b.css', content: 'b{}' }).ok).toBe(true);
  });

  test('put refuses a file that takes the project past its size', () => {
    const store = make(project(), {
      limits: { maxNodes: 2000, maxDepth: 64, maxProjectBytes: 4000 },
    });
    const before = store.getState().project;
    const result = store.putFile({ kind: 'css', path: 'a.css', content: 'x'.repeat(5000) });
    expect(result.ok).toBe(false);
    expect(store.getState().project).toBe(before);
  });

  test('remove and rename', () => {
    const store = make();
    expect(store.removeFile('nope.css')).toEqual({ ok: false, error: 'no file "nope.css"' });
    expect(store.renameFile('nope.css', 'x.css').ok).toBe(false);
    store.putFile({ kind: 'css', path: 'src/a.css', content: '' });
    expect(store.renameFile('src/a.css', 'src/components/Button.tsx').ok).toBe(false);
    expect(store.renameFile('src/a.css', '../bad').ok).toBe(false);
    expect(store.renameFile('src/a.css', 'src/b.css').ok).toBe(true);
    expect(store.getState().project.files.map((f) => f.path)).toContain('src/b.css');
    expect(store.removeFile('src/b.css').ok).toBe(true);
    expect(store.getState().project.files).toHaveLength(1);
  });

  test('renaming a file updates the instances that use it', () => {
    const store = make();
    store.insertInstance(button, { kind: 'inside', parent: 's1-root' });
    store.renameFile('src/components/Button.tsx', 'src/components/Btn.tsx');
    expect((rootChildren(store)[0] as InstanceNode).component.file).toBe('src/components/Btn.tsx');
  });

  test('settings are validated and an unchanged patch is not a change', () => {
    const store = make();
    expect(store.updateSettings({ tailwind: 'on' }).ok).toBe(true);
    expect(store.getState().project.settings.tailwind).toBe('on');
    const refused = store.updateSettings({ componentsDir: '/abs' });
    expect(refused.ok).toBe(false);
    expect(store.getState().project.settings.componentsDir).toBe('src/components');
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.updateSettings({ tailwind: 'on' }).ok).toBe(true);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('renameProject', () => {
  test('renames within 1 to 80 characters, and undoes', () => {
    const store = make();
    expect(store.renameProject('Shop').ok).toBe(true);
    expect(store.getState().project.name).toBe('Shop');
    expect(store.renameProject('').ok).toBe(false);
    expect(store.renameProject('x'.repeat(81)).ok).toBe(false);
    expect(store.renameProject('x'.repeat(80)).ok).toBe(true);
    store.undo();
    expect(store.getState().project.name).toBe('Shop');
  });

  test('the same name is not a change', () => {
    const store = make();
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.renameProject('Test').ok).toBe(true);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('screens', () => {
  test('create switches to the new screen', () => {
    const store = make();
    const created = store.createScreen('  Settings ');
    expect(created).toEqual({ ok: true, id: 'id-1' });
    const s = store.getState();
    expect(s.currentScreenId).toBe('id-1');
    expect(s.project.screens.map((x) => x.name)).toEqual(['Home', 'Settings']);
    expect(s.project.screens[1]!.frame).toEqual({ width: 390, height: 844 });
  });

  test('create validates the name and the frame', () => {
    const store = make();
    expect(store.createScreen('9 lives').ok).toBe(false);
    expect(store.createScreen('').ok).toBe(false);
    expect(store.createScreen('Wide', { width: 5000, height: 800 }).ok).toBe(false);
    expect(store.createScreen('Wide', { width: 1280, height: 800 }).ok).toBe(true);
  });

  test('a name with the same screenComponentName as another screen is refused with a message', () => {
    const store = make(project([screen('s1', 'Sign in')]));
    const created = store.createScreen('sign-in');
    expect(created).toEqual({
      ok: false,
      error: '"sign-in" and "Sign in" both export as SignInScreen; choose a different name',
    });
    expect(store.createScreen('Sign in screen').ok).toBe(false);
    expect(store.getState().project.screens).toHaveLength(1);
  });

  test('setScreenFrame sets the frame as one undo step and refuses a bad size', () => {
    const store = make(project([screen('s1', 'Home')]));
    expect(store.setScreenFrame('s1', { width: 390, height: 844 }).ok).toBe(true);
    expect(store.getState().canUndo).toBe(false);
    expect(store.setScreenFrame('s1', { width: 768, height: 1024 }).ok).toBe(true);
    expect(store.getState().project.screens[0]!.frame).toEqual({ width: 768, height: 1024 });
    store.undo();
    expect(store.getState().project.screens[0]!.frame).toEqual({ width: 390, height: 844 });
    for (const frame of [
      { width: 239, height: 844 },
      { width: 390, height: 2561 },
      { width: 300.5, height: 400 },
    ]) {
      expect(store.setScreenFrame('s1', frame).ok).toBe(false);
    }
    expect(store.setScreenFrame('nope', { width: 300, height: 300 }).ok).toBe(false);
    expect(store.getState().project.screens[0]!.frame).toEqual({ width: 390, height: 844 });
  });

  test('rename refuses a clash, allows the same name and its own variant', () => {
    const store = make(project([screen('s1', 'Home'), screen('s2', 'About')]));
    const clash = store.renameScreen('s2', 'home');
    expect(clash.ok).toBe(false);
    expect(clash.ok ? '' : clash.error).toContain('HomeScreen');
    expect(store.renameScreen('s1', 'Home').ok).toBe(true);
    expect(store.getState().canUndo).toBe(false);
    expect(store.renameScreen('s1', 'home-page').ok).toBe(true);
    expect(store.getState().project.screens[0]!.name).toBe('home-page');
    expect(store.renameScreen('nope', 'X').ok).toBe(false);
    expect(store.renameScreen('s1', '1').ok).toBe(false);
  });

  test('duplicate copies the tree with new ids and a free name', () => {
    const inner: GroupNode = root('inner');
    const store = make(project([screen('s1', 'Home', [inner])]));
    const first = store.duplicateScreen('s1');
    const second = store.duplicateScreen('s1');
    if (!first.ok || !second.ok) throw new Error('setup');
    const screens = store.getState().project.screens;
    expect(screens.map((s) => s.name)).toEqual(['Home', 'Home copy', 'Home copy 2']);
    const copy = screens[1]!;
    expect(copy.root.id).not.toBe('s1-root');
    expect(copy.root.children[0]!.id).not.toBe('inner');
    expect(copy.root.children).toHaveLength(1);
    expect(store.getState().currentScreenId).toBe(second.id);
    expect(store.duplicateScreen('nope').ok).toBe(false);
  });

  test('duplicate re-ids instances and keeps names within 60 characters', () => {
    const long = 'A'.repeat(60);
    const inst: InstanceNode = {
      type: 'instance',
      id: 'i1',
      component: button.ref,
      props: {},
      children: [{ ...root('g'), id: 'g' }],
      grow: false,
    };
    const store = make(project([screen('s1', long, [inst])]));
    store.duplicateScreen('s1');
    const copy = store.getState().project.screens[1]!;
    expect(copy.name.length).toBeLessThanOrEqual(60);
    expect(copy.name.endsWith(' copy')).toBe(true);
    const node = copy.root.children[0] as InstanceNode;
    expect(node.id).not.toBe('i1');
    expect((node.children as GroupNode[])[0]!.id).not.toBe('g');
  });

  test('delete moves to a neighbour, and to none after the last', () => {
    const store = make(project([screen('s1', 'A'), screen('s2', 'B'), screen('s3', 'C')]));
    store.switchScreen('s2');
    store.deleteScreen('s2');
    expect(store.getState().currentScreenId).toBe('s3');
    store.deleteScreen('s3');
    expect(store.getState().currentScreenId).toBe('s1');
    store.deleteScreen('s1');
    expect(store.getState().currentScreenId).toBeNull();
    expect(store.deleteScreen('s1').ok).toBe(false);
  });

  test('deleting another screen keeps the current one and its selection', () => {
    const store = make(project([screen('s1', 'A'), screen('s2', 'B')]));
    const added = store.insertGroup({ kind: 'inside', parent: 's1-root' });
    store.deleteScreen('s2');
    expect(store.getState().currentScreenId).toBe('s1');
    expect(store.getState().selection).toEqual(added.ok ? [added.id] : []);
  });

  test('switch changes the screen, clears the selection and is not undone', () => {
    const store = make(project([screen('s1', 'A'), screen('s2', 'B')]));
    store.insertGroup({ kind: 'inside', parent: 's1-root' });
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.switchScreen('s2').ok).toBe(true);
    expect(store.getState().selection).toEqual([]);
    expect(store.switchScreen('s2').ok).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.switchScreen('nope').ok).toBe(false);
    store.undo();
    expect(store.getState().currentScreenId).toBe('s2');
  });
});

describe('undo and redo', () => {
  test('cover tree, file, settings and screen changes', () => {
    const store = make();
    const start = store.getState().project;
    store.insertGroup({ kind: 'inside', parent: 's1-root' });
    store.putFile({ kind: 'css', path: 'src/a.css', content: '' });
    store.renameFile('src/a.css', 'src/b.css');
    store.removeFile('src/b.css');
    store.updateSettings({ tailwind: 'off' });
    store.createScreen('Other');
    store.renameScreen('s1', 'Main');
    store.duplicateScreen('s1');
    store.deleteScreen('s1');
    const steps = 9;
    const states = [store.getState().project];
    for (let i = 0; i < steps; i += 1) {
      store.undo();
      states.push(store.getState().project);
    }
    expect(new Set(states).size).toBe(steps + 1);
    expect(store.getState().project).toBe(start);
    expect(store.getState().canUndo).toBe(false);
    for (let i = 0; i < steps; i += 1) store.redo();
    expect(store.getState().project).toBe(states[0]);
    expect(store.getState().canRedo).toBe(false);
  });

  test('keeps at least 100 steps', () => {
    const store = make();
    const start = store.getState().project;
    for (let i = 0; i < 150; i += 1) {
      store.putFile({ kind: 'css', path: `src/${i}.css`, content: '' });
    }
    for (let i = 0; i < 100; i += 1) store.undo();
    expect(store.getState().project.files).toHaveLength(51);
    expect(store.getState().project).not.toBe(start);
  });

  test('undo and redo do nothing, and notify nobody, when there is nothing to do', () => {
    const store = make();
    const listener = vi.fn();
    store.subscribe(listener);
    store.undo();
    store.redo();
    expect(listener).not.toHaveBeenCalled();
  });

  test('the selection drops nodes that are gone, and a gone screen falls back', () => {
    const store = make();
    const g = store.insertGroup({ kind: 'inside', parent: 's1-root' });
    expect(store.getState().selection).toEqual(g.ok ? [g.id] : []);
    store.undo();
    expect(store.getState().selection).toEqual([]);
    store.redo();
    expect(store.getState().selection).toEqual([]);
    store.createScreen('Other');
    expect(store.getState().currentScreenId).toBe('id-2');
    store.undo();
    expect(store.getState().currentScreenId).toBe('s1');
    store.redo();
    expect(store.getState().project.screens).toHaveLength(2);
  });

  test('a new change after undo clears redo', () => {
    const store = make();
    store.insertGroup({ kind: 'inside', parent: 's1-root' });
    store.undo();
    expect(store.getState().canRedo).toBe(true);
    store.insertGroup({ kind: 'inside', parent: 's1-root' });
    expect(store.getState().canRedo).toBe(false);
  });

  test('analysis and selection are not project changes', () => {
    const store = make();
    const analysis: AnalyzeResponse = { components: [], modules: [], styles: [], diagnostics: [] };
    store.setAnalysis(analysis);
    store.select(['s1-root', 'missing']);
    expect(store.getState().analysis).toBe(analysis);
    expect(store.getState().selection).toEqual(['s1-root']);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('subscribers', () => {
  test('are told once per change, with the new state', () => {
    const store = make();
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.insertInstance(button, { kind: 'inside', parent: 's1-root' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(store.getState());
    store.createScreen('Other');
    expect(listener).toHaveBeenCalledTimes(2);
    store.undo();
    expect(listener).toHaveBeenCalledTimes(3);
    store.redo();
    expect(listener).toHaveBeenCalledTimes(4);
    store.updateSettings({ tailwind: 'on' });
    store.putFile({ kind: 'css', path: 'a.css', content: '' });
    expect(listener).toHaveBeenCalledTimes(6);
    stop();
    store.undo();
    expect(listener).toHaveBeenCalledTimes(6);
  });

  test('the state is replaced on change, so equal selectors can compare by reference', () => {
    const store = make();
    const before = store.getState();
    store.putFile({ kind: 'css', path: 'a.css', content: '' });
    const after = store.getState();
    expect(after).not.toBe(before);
    expect(after.project.screens).toBe(before.project.screens);
  });

  test('a listener may unsubscribe itself while being notified', () => {
    const store = make();
    const calls: string[] = [];
    const stopA = store.subscribe(() => {
      calls.push('a');
      stopA();
    });
    store.subscribe(() => calls.push('b'));
    store.putFile({ kind: 'css', path: 'a.css', content: '' });
    store.putFile({ kind: 'css', path: 'b.css', content: '' });
    expect(calls).toEqual(['a', 'b', 'b']);
  });
});

describe('replaceProject', () => {
  test('swaps the project, resets the history and the open screen', () => {
    const store = make();
    store.insertGroup({ kind: 'inside', parent: 's1-root' });
    const other = project([screen('x1', 'Other')]);
    store.replaceProject(other);
    const s = store.getState();
    expect(s.project).toBe(other);
    expect(s.currentScreenId).toBe('x1');
    expect(s.selection).toEqual([]);
    expect(s.canUndo).toBe(false);
  });

  test('a project without screens leaves none open', () => {
    const store = make();
    store.replaceProject(project([]));
    expect(store.getState().currentScreenId).toBeNull();
  });
});

describe('default ids', () => {
  test('use crypto.randomUUID', () => {
    const store = createEditorStore(project());
    const result = store.insertGroup({ kind: 'inside', parent: 's1-root' });
    expect(result.ok && result.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('node edits', () => {
  function withButton() {
    const store = make();
    const placed = store.insertInstance(button, { kind: 'inside', parent: 's1-root' });
    const group = store.insertGroup({ kind: 'inside', parent: 's1-root' });
    if (!placed.ok || !group.ok) throw new Error('setup');
    return { store, button: placed.id, group: group.id };
  }
  const find = (store: EditorStore, id: string) => rootChildren(store).find((n) => n.id === id);
  const inst = (store: EditorStore, id: string) => find(store, id) as InstanceNode;
  const grp = (store: EditorStore, id: string) => find(store, id) as GroupNode;

  test('setProp sets and unsets a prop as one undo step each', () => {
    const { store, button: id } = withButton();
    expect(store.setProp(id, 'size', { kind: 'string', value: 'lg' })).toEqual({ ok: true });
    expect(inst(store, id).props.size).toEqual({ kind: 'string', value: 'lg' });
    expect(store.setProp(id, 'size', null).ok).toBe(true);
    expect(inst(store, id).props).toEqual({ label: { kind: 'string', value: 'label' } });
    store.undo();
    expect(inst(store, id).props.size).toEqual({ kind: 'string', value: 'lg' });
  });

  test('setProp changing nothing is not an undo step and does not notify', () => {
    const { store, button: id } = withButton();
    const listener = vi.fn();
    store.setProp(id, 'size', { kind: 'string', value: 'lg' });
    store.subscribe(listener);
    store.setProp(id, 'size', { kind: 'string', value: 'lg' });
    store.setProp(id, 'missing', null);
    expect(listener).not.toHaveBeenCalled();
  });

  test('setProp refuses a bad name, a bad value, a group and an unknown node', () => {
    const { store, button: id, group } = withButton();
    expect(store.setProp(id, 'not valid', { kind: 'boolean', value: true }).ok).toBe(false);
    expect(store.setProp(id, 'n', { kind: 'number', value: Number.NaN }).ok).toBe(false);
    expect(store.setProp(group, 'n', { kind: 'boolean', value: true }).ok).toBe(false);
    expect(store.setProp('nope', 'n', { kind: 'boolean', value: true })).toEqual({
      ok: false,
      error: 'no node "nope"',
    });
  });

  test('setChildrenText sets text, and empty text goes back to an empty drop zone', () => {
    const { store, button: id, group } = withButton();
    expect(store.setChildrenText(id, 'Hi').ok).toBe(true);
    expect(inst(store, id).children).toBe('Hi');
    expect(store.setChildrenText(id, 'Hi there').ok).toBe(true);
    expect(inst(store, id).children).toBe('Hi there');
    expect(store.setChildrenText(id, '').ok).toBe(true);
    expect(inst(store, id).children).toEqual([]);
    expect(store.setChildrenText(group, 'x').ok).toBe(false);
  });

  test('setChildrenText refuses when there are nodes inside or no children at all', () => {
    const { store, button: id } = withButton();
    store.insertGroup({ kind: 'inside', parent: id });
    expect(store.setChildrenText(id, 'x').ok).toBe(false);
    const bare = make();
    const placed = bare.insertInstance(
      { ...button, children: 'none' },
      { kind: 'inside', parent: 's1-root' },
    );
    if (!placed.ok) throw new Error('setup');
    expect(bare.setChildrenText(placed.id, 'x').ok).toBe(false);
  });

  test('updateGroup changes settings and validates them', () => {
    const { store, group } = withButton();
    expect(store.updateGroup(group, { direction: 'row', gap: 12, wrap: true }).ok).toBe(true);
    expect(grp(store, group)).toMatchObject({ direction: 'row', gap: 12, wrap: true });
    expect(store.updateGroup(group, { padding: 256 }).ok).toBe(true);
    for (const bad of [
      { gap: -1 },
      { padding: 257 },
      { gap: 1.5 },
      { align: 'middle' },
      { direction: 'diagonal' },
      { wrap: 'yes' },
      { grow: true },
    ]) {
      expect(store.updateGroup(group, bad as never).ok).toBe(false);
    }
    expect(grp(store, group).padding).toBe(256);
  });

  test('updateGroup refuses an instance, and a same-value patch is not a change', () => {
    const { store, button: id, group } = withButton();
    expect(store.updateGroup(id, { gap: 1 }).ok).toBe(false);
    const listener = vi.fn();
    store.subscribe(listener);
    store.updateGroup(group, { gap: 0 });
    expect(listener).not.toHaveBeenCalled();
  });

  test('setGrow works on any node', () => {
    const { store, button: id, group } = withButton();
    expect(store.setGrow(id, true).ok).toBe(true);
    expect(store.setGrow(group, true).ok).toBe(true);
    expect(inst(store, id).grow).toBe(true);
    expect(grp(store, group).grow).toBe(true);
    expect(store.setGrow(id, false).ok).toBe(true);
    expect(inst(store, id).grow).toBe(false);
  });
});

describe('putFiles', () => {
  const css = (path: string, content = ''): ProjectFile => ({ kind: 'css', path, content });

  test('adds every file as one undo step', () => {
    const store = createEditorStore({ ...project(), files: [] });
    expect(store.putFiles([css('a.css'), css('b.css')]).ok).toBe(true);
    expect(store.getState().project.files.map((f) => f.path)).toEqual(['a.css', 'b.css']);
    store.undo();
    expect(store.getState().project.files).toEqual([]);
  });

  test('replaces a file at a taken path', () => {
    const store = createEditorStore({ ...project(), files: [] });
    store.putFiles([css('a.css', 'old')]);
    store.putFiles([css('a.css', 'new'), css('b.css')]);
    expect(store.getState().project.files).toEqual([css('a.css', 'new'), css('b.css')]);
  });

  test('adds a global stylesheet to the end of a chosen list, in the same undo step', () => {
    const store = createEditorStore({ ...project(), files: [css('a.css')] });
    const chosen = () => store.getState().project.settings.globalStyles;
    store.putFiles([css('b.css')], { globalStyle: 'b.css' });
    expect(chosen()).toBe('auto');

    store.updateSettings({ globalStyles: ['a.css'] });
    store.putFiles([css('c.css')], { globalStyle: 'c.css' });
    expect(chosen()).toEqual(['a.css', 'c.css']);
    store.putFiles([css('c.css', 'new')], { globalStyle: 'c.css' });
    expect(chosen()).toEqual(['a.css', 'c.css']);
    store.undo();
    store.undo();
    expect(chosen()).toEqual(['a.css']);
    expect(store.getState().project.files.map((f) => f.path)).toEqual(['a.css', 'b.css']);
  });

  test('adds nothing when one file is over a limit, and names it', () => {
    const store = createEditorStore(
      { ...project(), files: [] },
      { limits: { maxNodes: 100, maxDepth: 10, maxFileBytes: 10 } },
    );
    const result = store.putFiles([css('ok.css'), css('big.css', 'x'.repeat(11))]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('big.css');
    expect(store.getState().project.files).toEqual([]);
    expect(store.getState().canUndo).toBe(false);
  });

  test('adds nothing when the files would pass the file count', () => {
    const store = createEditorStore(
      { ...project(), files: [] },
      { limits: { maxNodes: 100, maxDepth: 10, maxTextFiles: 2 } },
    );
    expect(store.putFiles([css('a.css'), css('b.css'), css('c.css')]).ok).toBe(false);
    expect(store.getState().project.files).toEqual([]);
  });

  test('adds nothing when a file is not valid', () => {
    const store = createEditorStore({ ...project(), files: [] });
    expect(store.putFiles([css('a.css'), css('../b.css')]).ok).toBe(false);
    expect(store.getState().project.files).toEqual([]);
  });
});

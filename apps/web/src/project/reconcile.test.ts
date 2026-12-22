import { describe, expect, test } from 'vitest';
import {
  defaultSettings,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  type AnalyzeResponse,
  type ComponentSpec,
  type GroupNode,
  type InstanceNode,
  type LayoutNode,
  type Project,
  type PropSpec,
} from '@screen-compiler/shared';
import { reconcileProject } from './reconcile.ts';
import { createEditorStore } from './store.ts';

const FILE = 'src/components/Button.tsx';

const prop = (name: string, kind: PropSpec['kind']): PropSpec => ({
  name,
  required: false,
  kind,
  typeText: kind,
});

function spec(props: PropSpec[], extra: Partial<ComponentSpec> = {}): ComponentSpec {
  return {
    ref: { file: FILE, exportName: 'Button' },
    name: 'Button',
    importKind: 'named',
    props,
    children: 'optional',
    problems: [],
    unresolvedImports: [],
    ...extra,
  };
}

const analysis = (...components: ComponentSpec[]): AnalyzeResponse => ({
  components,
  modules: [],
  styles: [],
  diagnostics: [],
});

function instance(id: string, props: InstanceNode['props'], file = FILE): InstanceNode {
  return {
    type: 'instance',
    id,
    component: { file, exportName: 'Button' },
    props,
    children: [],
    grow: false,
  };
}

function group(id: string, children: LayoutNode[]): GroupNode {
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

function project(...children: LayoutNode[]): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Test',
    settings: defaultSettings(),
    files: [{ kind: 'source', path: FILE, content: 'export {}' }],
    screens: [
      { id: 's1', name: 'Home', frame: { width: 390, height: 844 }, root: group('r1', children) },
    ],
  };
}

const label = { kind: 'string', value: 'Hi' } as const;
const size = { kind: 'string', value: 'md' } as const;

function instanceIn(p: Project, screenId: string, id: string): InstanceNode {
  const find = (node: LayoutNode): InstanceNode | undefined => {
    if (node.type === 'instance' && node.id === id) return node;
    if (!Array.isArray(node.children)) return undefined;
    for (const child of node.children) {
      const found = find(child);
      if (found) return found;
    }
    return undefined;
  };
  return find(p.screens.find((s) => s.id === screenId)!.root)!;
}

describe('reconcileProject', () => {
  test('keeps props that still exist and drops one that is gone', () => {
    const p = project(instance('a', { label, size }));
    const result = reconcileProject(p, analysis(spec([prop('label', 'string')])));
    expect(instanceIn(result.project, 's1', 'a').props).toEqual({ label });
    expect(result.dropped).toContainEqual({
      screenId: 's1',
      screenName: 'Home',
      nodeId: 'a',
      component: 'Button',
      prop: 'size',
      reason: 'REMOVED',
    });
  });

  test('drops a prop whose kind changed and says so', () => {
    const p = project(instance('a', { label, size }));
    const result = reconcileProject(
      p,
      analysis(spec([prop('label', 'string'), prop('size', 'number')])),
    );
    expect(instanceIn(result.project, 's1', 'a').props).toEqual({ label });
    expect(result.dropped.map((d) => [d.prop, d.reason])).toEqual([['size', 'KIND_CHANGED']]);
  });

  test('reaches instances nested in groups, on every screen', () => {
    const base = project(group('g1', [instance('a', { label })]));
    const p: Project = {
      ...base,
      screens: [
        ...base.screens,
        {
          id: 's2',
          name: 'Detail',
          frame: { width: 390, height: 844 },
          root: group('r2', [
            group('g', [instance('deep', { gone: { kind: 'string', value: 'x' } })]),
          ]),
        },
      ],
    };
    const result = reconcileProject(p, analysis(spec([prop('label', 'string')])));
    expect(result.dropped).toEqual([
      expect.objectContaining({ screenName: 'Detail', nodeId: 'deep', prop: 'gone' }),
    ]);
    expect(instanceIn(result.project, 's2', 'deep').props).toEqual({});
  });

  test('returns the same project when every prop still fits', () => {
    const p = project(instance('a', { label }));
    const fitting = analysis(spec([prop('label', 'string'), prop('gone', 'string')]));
    const result = reconcileProject(p, fitting);
    expect(result.project).toBe(p);
    expect(result.dropped).toEqual([]);
  });

  test('leaves an instance of a vanished component alone, and it recovers with the file', () => {
    const p = project(instance('a', { label, size }));
    const missing = reconcileProject(p, analysis());
    expect(missing.project).toBe(p);
    expect(missing.dropped).toEqual([]);
    const back = reconcileProject(missing.project, analysis(spec([prop('label', 'string')])));
    expect(instanceIn(back.project, 's1', 'a').props).toEqual({ label });
    const restored = reconcileProject(
      missing.project,
      analysis(spec([prop('label', 'string'), prop('size', 'string')])),
    );
    expect(restored.dropped).toEqual([]);
    expect(instanceIn(restored.project, 's1', 'a').props).toEqual({ label, size });
  });

  test("keeps props when the analysis couldn't read the component's props", () => {
    const p = project(instance('a', { label }));
    for (const code of ['NO_PROPS_TYPE', 'SOURCE_ERROR'] as const) {
      const result = reconcileProject(
        p,
        analysis(spec([], { problems: [{ code, message: 'm' }] })),
      );
      expect(instanceIn(result.project, 's1', 'a').props).toEqual({ label });
    }
  });

  test('matches a component by file and export name', () => {
    const p = project(instance('a', { label }, 'src/other/Button.tsx'));
    const result = reconcileProject(p, analysis(spec([])));
    expect(result.project).toBe(p);
  });
});

describe('store.applyAnalysis', () => {
  test('stores the analysis and the reconciled project as one undoable change', () => {
    const p = project(instance('a', { label, size }));
    const store = createEditorStore(p);
    const next = analysis(spec([prop('label', 'string')]));
    const notified: boolean[] = [];
    store.subscribe((s) => notified.push(s.analysis === next));

    const result = store.applyAnalysis(next);

    expect(result.ok && result.dropped.map((d) => d.prop)).toContain('size');
    expect(notified).toEqual([true]);
    expect(store.getState().analysis).toBe(next);
    expect(instanceIn(store.getState().project, 's1', 'a').props).toEqual({ label });
    store.undo();
    expect(store.getState().project).toBe(p);
    expect(instanceIn(store.getState().project, 's1', 'a').props).toEqual({ label, size });
    expect(store.getState().canUndo).toBe(false);
  });

  test('adds no undo step when nothing is dropped', () => {
    const store = createEditorStore(project(instance('a', { label })));
    const next = analysis();
    const result = store.applyAnalysis(next);
    expect(result).toEqual({ ok: true, dropped: [] });
    expect(store.getState().analysis).toBe(next);
    expect(store.getState().canUndo).toBe(false);
  });
});

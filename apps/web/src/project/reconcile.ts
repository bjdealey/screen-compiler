import type {
  AnalyzeResponse,
  ComponentSpec,
  GroupNode,
  InstanceNode,
  LayoutNode,
  NodeId,
  Project,
  Screen,
  ScreenId,
} from '@screen-compiler/shared';

export type DroppedReason = 'REMOVED' | 'KIND_CHANGED';

/** One prop an instance lost because the latest analysis no longer supports it. */
export interface DroppedProp {
  screenId: ScreenId;
  screenName: string;
  nodeId: NodeId;
  /** The component's name as the analysis last knew it. */
  component: string;
  prop: string;
  reason: DroppedReason;
}

export interface Reconciled {
  /** The same object when nothing changed. */
  project: Project;
  dropped: DroppedProp[];
}

const sameRef = (a: InstanceNode['component'], b: InstanceNode['component']) =>
  a.file === b.file && a.exportName === b.exportName;

/**
 * True when the analysis couldn't read this component's props, so what it lists says nothing
 * about which props exist: the instances keep theirs until a readable analysis comes.
 */
const propsUnknown = (spec: ComponentSpec) =>
  spec.problems.some((p) => p.code === 'NO_PROPS_TYPE' || p.code === 'SOURCE_ERROR');

/**
 * Brings every instance in step with the analysis: a prop that no longer exists, or whose kind
 * changed, is removed; props that still fit stay. An instance whose component isn't in the
 * analysis is left exactly as it is (it shows as missing, and recovers if the component returns).
 */
export function reconcileProject(project: Project, analysis: AnalyzeResponse): Reconciled {
  const dropped: DroppedProp[] = [];

  const specFor = (ref: InstanceNode['component']) =>
    analysis.components.find((c) => sameRef(c.ref, ref));

  function walk(node: LayoutNode, screen: Screen): LayoutNode {
    const children = node.children;
    let nextChildren = children;
    if (Array.isArray(children)) {
      const mapped = children.map((child) => walk(child, screen));
      if (mapped.some((child, i) => child !== children[i])) nextChildren = mapped;
    }
    let next: LayoutNode = node;
    if (nextChildren !== children) next = { ...node, children: nextChildren } as LayoutNode;
    if (next.type !== 'instance') return next;

    const spec = specFor(next.component);
    if (!spec || propsUnknown(spec)) return next;
    const props: InstanceNode['props'] = {};
    let changed = false;
    for (const [name, value] of Object.entries(next.props)) {
      const known = spec.props.find((p) => p.name === name);
      if (known && known.kind === value.kind) {
        props[name] = value;
        continue;
      }
      changed = true;
      dropped.push({
        screenId: screen.id,
        screenName: screen.name,
        nodeId: next.id,
        component: spec.name,
        prop: name,
        reason: known ? 'KIND_CHANGED' : 'REMOVED',
      });
    }
    return changed ? { ...next, props } : next;
  }

  const screens = project.screens.map((screen) => {
    const root = walk(screen.root, screen) as GroupNode;
    return root === screen.root ? screen : { ...screen, root };
  });
  if (dropped.length === 0 && screens.every((s, i) => s === project.screens[i])) {
    return { project, dropped };
  }
  return { project: { ...project, screens }, dropped };
}

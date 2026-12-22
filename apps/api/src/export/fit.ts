import type {
  ComponentRef,
  ComponentSpec,
  GroupNode,
  InstanceNode,
  LayoutNode,
  NodeId,
  PropValue,
} from '@screen-compiler/shared';
import { truncate } from '../analyze/props.ts';
import { ApiFailure } from '../errors.ts';

/** The longest prop name a warning repeats: the client picks it. */
const MAX_NAME = 100;

export interface FittedScreen {
  /** The screen's layout with only what its components take. */
  root: GroupNode;
  /** One message for each prop left out, in the tree's order. */
  warnings: string[];
}

const refKey = (ref: ComponentRef): string => JSON.stringify([ref.file, ref.exportName]);

/** The ids of the instances, in the tree's order, whose component isn't one of `known`. */
function unknownInstances(node: LayoutNode, known: ReadonlySet<string>, into: NodeId[]): void {
  if (node.type === 'instance' && !known.has(refKey(node.component))) into.push(node.id);
  if (Array.isArray(node.children)) {
    for (const child of node.children) unknownInstances(child, known, into);
  }
}

/**
 * Fits a screen to the components the analysis found. An instance of a component that doesn't
 * exist refuses the whole screen with UNKNOWN_COMPONENT. A prop the component doesn't have, or
 * whose kind doesn't match, is left out with a warning, as are children given to a component
 * that takes none.
 */
export function fitScreen(root: GroupNode, components: readonly ComponentSpec[]): FittedScreen {
  const specs = new Map(
    components.map((spec) => [
      refKey(spec.ref),
      { spec, kinds: new Map(spec.props.map((prop) => [prop.name, prop.kind])) },
    ]),
  );

  const nodeIds: NodeId[] = [];
  unknownInstances(root, new Set(specs.keys()), nodeIds);
  if (nodeIds.length > 0) {
    throw new ApiFailure(
      'UNKNOWN_COMPONENT',
      'The screen uses a component that isn’t in the uploaded files.',
      { nodeIds },
    );
  }

  const warnings: string[] = [];

  function fitInstance(node: InstanceNode): InstanceNode {
    const { spec, kinds } = specs.get(refKey(node.component))!;
    const kept: [string, PropValue][] = [];
    for (const [name, value] of Object.entries(node.props)) {
      if (value === undefined) continue;
      const kind = kinds.get(name);
      if (kind === value.kind) {
        kept.push([name, value]);
        continue;
      }
      const reason =
        kind === undefined
          ? `${spec.name} has no prop of that name`
          : `${spec.name} doesn’t take a ${value.kind} value there`;
      warnings.push(`The prop "${truncate(name, MAX_NAME)}" was left out: ${reason}.`);
    }

    let { children } = node;
    const given = typeof children === 'string' || (children !== null && children.length > 0);
    if (spec.children === 'none' && given) {
      warnings.push(`The children of ${spec.name} were left out: it takes none.`);
      children = null;
    }
    // fromEntries defines own properties, so a prop named __proto__ is a prop like any other.
    return {
      ...node,
      props: Object.fromEntries(kept),
      children: Array.isArray(children) ? children.map(fit) : children,
    };
  }

  // Recursive: a validated screen nests at most 64 deep.
  function fit(node: LayoutNode): LayoutNode {
    return node.type === 'group'
      ? { ...node, children: node.children.map(fit) }
      : fitInstance(node);
  }

  return { root: fit(root) as GroupNode, warnings };
}

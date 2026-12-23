import type {
  ComponentSpec,
  GroupNode,
  InstanceNode,
  LayoutNode,
  NodeId,
} from '@screen-compiler/shared';
import type { EditorState } from '../project/store.ts';
import { Empty, EmptyDescription, EmptyTitle } from '../ui/empty.tsx';
import { useEditorState, useEditorStore } from './EditorContext.tsx';
import { CheckboxField, TextField } from './fields.tsx';
import { GroupSettings } from './GroupSettings.tsx';
import { PropControl } from './PropControl.tsx';

function findNode(root: LayoutNode, id: NodeId): LayoutNode | null {
  const stack: LayoutNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.id === id) return node;
    if (Array.isArray(node.children)) stack.push(...node.children);
  }
  return null;
}

/** The one selected node of the current screen, or null. */
function selectedNode(state: EditorState): LayoutNode | null {
  if (state.selection.length !== 1) return null;
  const screen = state.project.screens.find((s) => s.id === state.currentScreenId);
  return screen ? findNode(screen.root, state.selection[0]!) : null;
}

function specFor(state: EditorState, node: LayoutNode | null): ComponentSpec | null {
  if (node?.type !== 'instance') return null;
  const { file, exportName } = node.component;
  return (
    state.analysis?.components.find(
      (c) => c.ref.file === file && c.ref.exportName === exportName,
    ) ?? null
  );
}

/** The right-hand panel: the props of the selected component, or the settings of the selected group. */
export function Inspector() {
  const node = useEditorState(selectedNode);
  const selected = useEditorState((s) => s.selection.length);
  const spec = useEditorState((s) => specFor(s, selectedNode(s)));

  if (!node) {
    return (
      <Empty>
        <EmptyTitle>
          {selected > 1
            ? `${selected} nodes are selected.`
            : 'Select a component or group on the canvas or in the layers to edit it.'}
        </EmptyTitle>
        <EmptyDescription>
          {selected > 1
            ? 'Select one to edit it.'
            : 'Pick a layer to see its props or its layout here.'}
        </EmptyDescription>
      </Empty>
    );
  }
  // The key restarts half-typed text when the selection moves to another node.
  return node.type === 'group' ? (
    <GroupInspector key={node.id} group={node} />
  ) : (
    <InstanceInspector key={node.id} node={node} spec={spec} />
  );
}

function Grow({ id, grow }: { id: NodeId; grow: boolean }) {
  const store = useEditorStore();
  return (
    <CheckboxField
      label="Grow to fill the space"
      checked={grow}
      onChange={(next) => store.setGrow(id, next)}
    />
  );
}

function GroupInspector({ group }: { group: GroupNode }) {
  const store = useEditorStore();
  return (
    <section className="inspector" aria-labelledby="inspector-title">
      <h2 id="inspector-title">Group</h2>
      <GroupSettings group={group} onChange={(patch) => store.updateGroup(group.id, patch)} />
      <Grow id={group.id} grow={group.grow} />
    </section>
  );
}

function InstanceInspector({ node, spec }: { node: InstanceNode; spec: ComponentSpec | null }) {
  const store = useEditorStore();
  const takesChildren = spec ? spec.children !== 'none' : node.children !== null;
  const needing = new Set(
    spec?.problems.flatMap((p) => (p.code === 'REQUIRED_PROP_NEEDS_VALUE' ? [p.prop] : [])),
  );

  return (
    <section className="inspector" aria-labelledby="inspector-title">
      <h2 id="inspector-title">{spec?.name ?? node.component.exportName}</h2>
      {spec?.description ? <p className="inspector-description">{spec.description}</p> : null}
      {spec ? null : (
        <p className="inspector-problem">
          {node.component.exportName} isn&apos;t in the project&apos;s files, so its props
          can&apos;t be shown.
        </p>
      )}
      <Grow id={node.id} grow={node.grow} />
      {takesChildren ? <ChildrenText node={node} /> : null}
      {spec && spec.props.length > 0 ? (
        <ul className="inspector-props" aria-label="Props">
          {spec.props.map((prop) => (
            <PropControl
              key={prop.name}
              spec={prop}
              value={node.props[prop.name]}
              needsValue={needing.has(prop.name) && node.props[prop.name] === undefined}
              onChange={(value) => store.setProp(node.id, prop.name, value)}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ChildrenText({ node }: { node: InstanceNode }) {
  const store = useEditorStore();
  if (Array.isArray(node.children) && node.children.length > 0) {
    return (
      <p className="inspector-description">
        Holds {node.children.length} {node.children.length === 1 ? 'node' : 'nodes'}. Remove them to
        give it text instead.
      </p>
    );
  }
  return (
    <TextField
      label="Children (text)"
      value={typeof node.children === 'string' ? node.children : ''}
      onChange={(text) => store.setChildrenText(node.id, text)}
    />
  );
}

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import type { ComponentSpec, GroupNode, NodeId } from '@screen-compiler/shared';
import type { ActionResult, EditorState } from '../project/store.ts';
import type { Placement } from '../project/treeOps.ts';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';
import { Empty, EmptyDescription, EmptyTitle } from '../ui/empty.tsx';
import { NativeSelect } from '../ui/fields.tsx';
import { useEditorState, useEditorStore } from './EditorContext.tsx';
import {
  isComponentDrag,
  isNodeDrag,
  readDraggedComponent,
  readDraggedNode,
  setDraggedNode,
  endNodeDrag,
} from './dragPayload.ts';
import {
  actionForKey,
  dropPlacement,
  dropPosition,
  flattenTree,
  type LayerRow,
} from './layersKeys.ts';

type DropPosition = 'before' | 'after' | 'inside';

const currentRoot = (state: EditorState): GroupNode | null =>
  state.project.screens.find((s) => s.id === state.currentScreenId)?.root ?? null;

const componentKey = (ref: ComponentSpec['ref']) => `${ref.file}#${ref.exportName}`;

const LABELS: ((c: ComponentSpec) => string)[] = [
  (c) => c.name,
  (c) => `${c.name} (${c.ref.file.replace(/^.*\/|\.tsx?$/g, '')})`,
  // Files of the same name in two folders, then two exports of one file.
  (c) => `${c.name} (${c.ref.file})`,
  (c) => `${c.name} (${c.ref.file}, ${c.ref.exportName})`,
];

/** What to call each component, by key: its name, with its file's name too when others share it. */
function componentNames(components: ComponentSpec[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const label of LABELS) {
    const uses = new Map<string, number>();
    for (const c of components) uses.set(label(c), (uses.get(label(c)) ?? 0) + 1);
    for (const c of components) {
      const key = componentKey(c.ref);
      if (!names.has(key) && uses.get(label(c)) === 1) names.set(key, label(c));
    }
  }
  return names;
}

function labelOf(row: LayerRow, names: Map<string, string>): string {
  const { node } = row;
  if (node.type === 'group') return row.parentId === null ? 'Screen' : `Group (${node.direction})`;
  return names.get(componentKey(node.component)) ?? `${node.component.exportName} (missing)`;
}

/** Where new nodes go: inside the selected node when it can hold them, else just after it. */
function addPlacement(rows: LayerRow[], selected: NodeId | undefined): Placement | null {
  const row = rows.find((r) => r.id === selected) ?? rows[0];
  if (!row) return null;
  return row.canHold ? { kind: 'inside', parent: row.id } : { kind: 'after', target: row.id };
}

/** The layers panel: the screen's tree as an outline to select in, drag in and edit by keyboard. */
export function Layers() {
  const store = useEditorStore();
  const root = useEditorState(currentRoot);
  const selection = useEditorState((s) => s.selection);
  const analysis = useEditorState((s) => s.analysis);
  const components = useMemo(() => analysis?.components ?? [], [analysis]);
  const names = useMemo(() => componentNames(components), [components]);
  const rows = useMemo(() => (root ? flattenTree(root) : []), [root]);

  const [message, setMessage] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: NodeId; position: DropPosition } | null>(null);
  const [chosen, setChosen] = useState('');
  const toolbarRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef(new Map<NodeId, HTMLDivElement>());
  const refocus = useRef<NodeId | null>(null);

  // After a keyboard change the focused row may have been replaced or removed: put focus back.
  useLayoutEffect(() => {
    const id = refocus.current;
    if (id === null) return;
    refocus.current = null;
    itemRefs.current.get(id)?.focus();
  });

  const report = (result: ActionResult): boolean => {
    setMessage(result.ok ? null : result.error);
    return result.ok;
  };

  const tabStop = rows.find((r) => r.id === selection[0])?.id ?? rows[0]?.id;
  const addable = components.find((c) => componentKey(c.ref) === chosen) ?? components[0];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
    const id = item?.dataset.nodeId;
    if (event.key === 'Escape') {
      toolbarRef.current?.focus();
      return;
    }
    if (id === undefined) return;
    const action = actionForKey(event, rows, id);
    if (!action) return;
    // Tab and Shift+Tab only belong to the panel while they nest or lift: otherwise focus moves on.
    const isTab = event.key === 'Tab';
    let done = true;
    switch (action.kind) {
      case 'select':
        store.select([action.id]);
        setMessage(null);
        refocus.current = action.id;
        break;
      case 'move':
        done = report(store.moveNode(action.id, action.placement));
        break;
      case 'nest':
        done = report(store.nestNode(action.id));
        break;
      case 'lift':
        done = report(store.liftNode(action.id));
        break;
      case 'wrap': {
        const ids = selection.includes(id) ? selection : [id];
        const result = store.wrapNodes(ids);
        done = report(result);
        if (result.ok) refocus.current = result.id;
        break;
      }
      case 'delete':
        done = report(store.deleteNode(action.id));
        if (done) {
          store.select(action.next ? [action.next] : []);
          refocus.current = action.next;
        }
        break;
    }
    if (isTab && !done) {
      setMessage(null);
      return;
    }
    event.preventDefault();
    if (done && action.kind !== 'select' && action.kind !== 'delete' && action.kind !== 'wrap') {
      refocus.current = id;
    }
  };

  const onClick = (event: MouseEvent, id: NodeId) => {
    setMessage(null);
    if (event.ctrlKey || event.metaKey) {
      store.select(selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id]);
    } else {
      store.select([id]);
    }
  };

  const fractionOf = (event: DragEvent, element: HTMLElement): number => {
    const rect = element.getBoundingClientRect();
    return rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
  };

  const accepts = (event: DragEvent) =>
    isComponentDrag(event.dataTransfer) || isNodeDrag(event.dataTransfer);

  const onDragOverRow = (event: DragEvent<HTMLDivElement>, row: LayerRow) => {
    if (!accepts(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = isNodeDrag(event.dataTransfer) ? 'move' : 'copy';
    const position = dropPosition(fractionOf(event, event.currentTarget), row);
    setDrop((now) =>
      now?.id === row.id && now.position === position ? now : { id: row.id, position },
    );
  };

  const land = (data: DataTransfer, placement: Placement) => {
    setDrop(null);
    const nodeId = readDraggedNode(data);
    if (nodeId !== null) {
      report(store.moveNode(nodeId, placement));
      return;
    }
    const ref = readDraggedComponent(data);
    if (!ref) return;
    const spec = components.find(
      (c) => c.ref.file === ref.file && c.ref.exportName === ref.exportName,
    );
    if (!spec) {
      setMessage(`${ref.exportName} isn't in the library`);
      return;
    }
    report(store.insertInstance(spec, placement));
  };

  const onDropRow = (event: DragEvent<HTMLDivElement>, row: LayerRow) => {
    if (!accepts(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const position = dropPosition(fractionOf(event, event.currentTarget), row);
    land(event.dataTransfer, dropPlacement(position, row.id));
  };

  const rootId = rows[0]?.id;
  const onDropTree = (event: DragEvent<HTMLDivElement>) => {
    if (!accepts(event) || rootId === undefined) return;
    event.preventDefault();
    land(event.dataTransfer, { kind: 'inside', parent: rootId });
  };

  const addGroup = () => {
    const placement = addPlacement(rows, selection[0]);
    if (placement) report(store.insertGroup(placement));
  };
  const addComponent = () => {
    const placement = addPlacement(rows, selection[0]);
    if (placement && addable) report(store.insertInstance(addable, placement));
  };

  return (
    <div className="layers">
      <div className="layers-toolbar">
        <Button ref={toolbarRef} variant="outline" size="sm" onClick={addGroup} disabled={!root}>
          Add group
        </Button>
        <NativeSelect
          className="min-w-36 flex-1"
          aria-label="Component to add"
          value={addable ? componentKey(addable.ref) : ''}
          disabled={components.length === 0}
          onChange={(event) => setChosen(event.target.value)}
        >
          {components.length === 0 ? <option value="">No components</option> : null}
          {components.map((c) => (
            <option key={componentKey(c.ref)} value={componentKey(c.ref)}>
              {names.get(componentKey(c.ref))}
            </option>
          ))}
        </NativeSelect>
        <Button variant="outline" size="sm" onClick={addComponent} disabled={!root || !addable}>
          Add component
        </Button>
      </div>
      <p className="layers-help">
        Arrows select. Alt+Up and Alt+Down move. Tab nests, Shift+Tab lifts. Ctrl+G groups. Delete
        removes. Escape goes back to the buttons above.
      </p>
      {message ? (
        <Alert variant="error" className="layers-problem">
          {message}
        </Alert>
      ) : null}
      {root ? (
        <div
          role="tree"
          aria-label="Layer outline"
          aria-multiselectable="true"
          className="layers-tree"
          onKeyDown={onKeyDown}
          onDragOver={(event) => {
            if (!accepts(event)) return;
            event.preventDefault();
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null);
          }}
          onDrop={onDropTree}
        >
          {rows.map((row) => {
            const selected = selection.includes(row.id);
            return (
              <div
                key={row.id}
                ref={(element) => {
                  if (element) itemRefs.current.set(row.id, element);
                  else itemRefs.current.delete(row.id);
                }}
                role="treeitem"
                aria-level={row.depth}
                aria-posinset={row.index + 1}
                aria-setsize={row.siblings}
                aria-selected={selected}
                aria-expanded={
                  Array.isArray(row.node.children) && row.node.children.length > 0
                    ? true
                    : undefined
                }
                tabIndex={row.id === tabStop ? 0 : -1}
                data-node-id={row.id}
                data-drop={drop?.id === row.id ? drop.position : undefined}
                className="layers-row"
                style={{ paddingLeft: `${(row.depth - 1) * 1 + 0.25}rem` }}
                draggable={row.parentId !== null}
                onClick={(event) => onClick(event, row.id)}
                onDragStart={(event) => setDraggedNode(event.dataTransfer, row.id)}
                onDragEnd={() => {
                  endNodeDrag();
                  setDrop(null);
                }}
                onDragOver={(event) => onDragOverRow(event, row)}
                onDrop={(event) => onDropRow(event, row)}
              >
                {labelOf(row, names)}
              </div>
            );
          })}
        </div>
      ) : (
        <Empty>
          <EmptyTitle>There is no screen open.</EmptyTitle>
          <EmptyDescription>Create a screen, or pick one from the list above.</EmptyDescription>
        </Empty>
      )}
    </div>
  );
}

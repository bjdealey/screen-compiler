import type { ComponentProblem, ComponentSpec, PropSpec } from '@screen-compiler/shared';
import { setDraggedComponent } from './dragPayload.ts';

const problemLabel: Record<ComponentProblem['code'], string> = {
  NO_PROPS_TYPE: 'No props type',
  UNRESOLVED_IMPORT: 'Unresolved import',
  REQUIRED_PROP_NEEDS_VALUE: 'Required prop needs a value',
  SOURCE_ERROR: 'Source error',
};

function PropItem({ prop }: { prop: PropSpec }) {
  return (
    <li>
      {prop.name}
      {prop.required ? ' (required)' : ''}: {prop.typeText}
    </li>
  );
}

/** The components found in the files, each draggable, with its props and its problems. */
export function ComponentList({ components }: { components: ComponentSpec[] }) {
  if (components.length === 0) return <p className="library-empty">No components.</p>;
  return (
    <ul className="library-list" aria-label="Components">
      {components.map((component) => (
        <li
          key={`${component.ref.file}#${component.ref.exportName}`}
          className="library-row"
          draggable
          data-component={component.name}
          onDragStart={(event) => setDraggedComponent(event.dataTransfer, component.ref)}
        >
          <strong>{component.name}</strong>{' '}
          <span className="library-path">{component.ref.file}</span>
          {component.props.length > 0 ? (
            <ul aria-label={`Props of ${component.name}`}>
              {component.props.map((prop) => (
                <PropItem key={prop.name} prop={prop} />
              ))}
            </ul>
          ) : (
            <p className="library-note">No props</p>
          )}
          {component.problems.length > 0 ? (
            <ul aria-label={`Problems with ${component.name}`} className="library-problems">
              {component.problems.map((problem) => (
                <li key={`${problem.code}:${problem.message}`}>
                  {problemLabel[problem.code]}: {problem.message}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

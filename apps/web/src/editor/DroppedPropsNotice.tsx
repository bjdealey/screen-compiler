import type { DroppedProp } from '../project/reconcile.ts';

const WHY = {
  REMOVED: 'no longer exists',
  KIND_CHANGED: 'changed type',
} as const;

/** Lists the props a re-analysis took off instances, by screen and component. */
export function DroppedPropsNotice({
  dropped,
  onDismiss,
}: {
  dropped: DroppedProp[];
  onDismiss: () => void;
}) {
  if (dropped.length === 0) return null;
  return (
    <div role="status" className="editor-banner editor-banner-warning" data-banner="dropped-props">
      <div>
        <p>
          {dropped.length === 1 ? '1 prop was' : `${dropped.length} props were`} dropped because the
          components changed:
        </p>
        <ul>
          {dropped.map((d) => (
            <li key={`${d.nodeId}/${d.prop}`}>
              {d.screenName}: {d.component} {d.prop} ({WHY[d.reason]})
            </li>
          ))}
        </ul>
      </div>
      <button type="button" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

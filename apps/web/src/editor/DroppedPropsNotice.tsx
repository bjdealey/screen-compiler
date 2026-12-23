import type { DroppedProp } from '../project/reconcile.ts';
import { Alert, AlertAction } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';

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
    <Alert
      role="status"
      className="editor-banner rounded-none border-x-0 border-t-0"
      data-banner="dropped-props"
    >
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
      <AlertAction>
        <Button variant="outline" size="sm" onClick={onDismiss}>
          Dismiss
        </Button>
      </AlertAction>
    </Alert>
  );
}

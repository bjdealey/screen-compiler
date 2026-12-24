import { useCallback, useSyncExternalStore } from 'react';
import type { Persistence } from '../project/persistence.ts';
import type { TabState } from '../project/tabLock.ts';

const EDITING: TabState = { mode: 'editing', reason: null };
const noSubscription = () => () => {};

/** The save warning, or null, kept up to date. */
export function useSaveWarning(persistence: Persistence | undefined): string | null {
  const subscribe = useCallback(
    (onChange: () => void) =>
      persistence ? persistence.subscribeWarning(() => onChange()) : noSubscription(),
    [persistence],
  );
  return useSyncExternalStore(subscribe, () => persistence?.storage.getWarning() ?? null);
}

/** Whether this tab holds the editing lock, kept up to date. Without persistence it always does. */
export function useTabState(persistence: Persistence | undefined): TabState {
  const subscribe = useCallback(
    (onChange: () => void) =>
      persistence ? persistence.lock.subscribe(() => onChange()) : noSubscription(),
    [persistence],
  );
  return useSyncExternalStore(subscribe, () => persistence?.lock.getState() ?? EDITING);
}

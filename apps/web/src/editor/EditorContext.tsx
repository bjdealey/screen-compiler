import {
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { EditorState, EditorStore } from '../project/store.ts';

const EditorStoreContext = createContext<EditorStore | null>(null);

/** Gives every panel below it the editor's store. */
export function EditorStoreProvider({
  store,
  children,
}: {
  store: EditorStore;
  children: ReactNode;
}) {
  return <EditorStoreContext.Provider value={store}>{children}</EditorStoreContext.Provider>;
}

export function useEditorStore(): EditorStore {
  const store = useContext(EditorStoreContext);
  if (!store) throw new Error('useEditorStore needs an EditorStoreProvider above it');
  return store;
}

/**
 * Reads part of the editor's state and re-renders only when that part changes. The selector
 * must return a value that stays the same (===) while the state it reads hasn't changed.
 */
export function useEditorState<T>(selector: (state: EditorState) => T): T {
  const store = useEditorStore();
  const subscribe = useCallback(
    (onChange: () => void) => store.subscribe(() => onChange()),
    [store],
  );
  return useSyncExternalStore(subscribe, () => selector(store.getState()));
}

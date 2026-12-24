import { holdEditingLock, type TabLock } from './tabLock.ts';
import {
  createAnalysisCache,
  createMetaStorage,
  createProjectStorage,
  openKeyValueStore,
  type AnalysisCache,
  type KeyValueStore,
  type MetaStorage,
  type ProjectStorage,
} from './storage.ts';

/** Everything the editor keeps in the browser: the project, the analysis cache and the tab lock. */
export interface Persistence {
  storage: ProjectStorage;
  analysisCache: AnalysisCache;
  /** When the project was last downloaded. */
  meta: MetaStorage;
  lock: TabLock;
  /** The release the editor was built from; part of the analysis cache's key. */
  release: string;
  /** Called when the save warning appears or clears. Returns the way to stop listening. */
  subscribeWarning: (listener: (message: string | null) => void) => () => void;
}

export interface PersistenceOptions {
  /** The key-value store, or how to open it. Defaults to the IndexedDB database. */
  store?: KeyValueStore | (() => Promise<KeyValueStore>);
  /** The editing lock. Defaults to the Web Lock `screen-compiler-project`, taken now. */
  lock?: TabLock;
  release: string;
  persist?: () => Promise<unknown>;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

/** A store that opens on first use, so a failure to open is a failed read or write. */
function lazyStore(open: () => Promise<KeyValueStore>): KeyValueStore {
  let opened: Promise<KeyValueStore> | null = null;
  const ready = () =>
    (opened ??= open().catch((error: unknown) => {
      opened = null;
      throw error;
    }));
  return {
    get: async (key) => (await ready()).get(key),
    set: async (key, value) => (await ready()).set(key, value),
  };
}

export function createPersistence(options: PersistenceOptions): Persistence {
  const source = options.store ?? openKeyValueStore;
  const store = typeof source === 'function' ? lazyStore(source) : source;
  const lock = options.lock ?? holdEditingLock();
  const listeners = new Set<(message: string | null) => void>();
  const storage = createProjectStorage({
    store,
    persist: options.persist,
    setTimer: options.setTimer,
    clearTimer: options.clearTimer,
    canWrite: () => lock.getState().mode === 'editing',
    onWarning: (message) => {
      for (const listener of [...listeners]) listener(message);
    },
  });
  return {
    storage,
    analysisCache: createAnalysisCache(store),
    meta: createMetaStorage(store),
    lock,
    release: options.release,
    subscribeWarning(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

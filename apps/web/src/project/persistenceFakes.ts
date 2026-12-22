import { createPersistence, type Persistence } from './persistence.ts';
import type { KeyValueStore } from './storage.ts';
import { READ_ONLY_REASON, type TabLock, type TabMode, type TabState } from './tabLock.ts';

/** An in-memory key-value store for tests: it logs writes and can be told to fail. */
export function memoryStore(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial));
  const writes: { key: string; value: unknown }[] = [];
  const state = { failWrites: false, failReads: false };
  const store: KeyValueStore = {
    async get(key) {
      if (state.failReads) throw new Error('read refused');
      return data.get(key);
    },
    async set(key, value) {
      if (state.failWrites) throw new Error('quota exceeded');
      data.set(key, value);
      writes.push({ key, value });
    },
  };
  return { store, data, writes, state };
}

/** A tab lock a test moves between modes by hand. */
export function manualLock(mode: TabMode = 'editing') {
  let state: TabState = {
    mode,
    reason: mode === 'read-only' ? READ_ONLY_REASON : null,
  };
  const listeners = new Set<(state: TabState) => void>();
  const lock: TabLock = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    release() {},
  };
  return {
    lock,
    set(next: TabMode) {
      state = { mode: next, reason: next === 'read-only' ? READ_ONLY_REASON : null };
      for (const listener of [...listeners]) listener(state);
    },
  };
}

/** Persistence over an in-memory store, with writes that follow a change at once. */
export function fakePersistence(
  options: {
    initial?: Record<string, unknown>;
    mode?: TabMode;
    release?: string;
    setTimer?: (callback: () => void, ms: number) => unknown;
  } = {},
): ReturnType<typeof memoryStore> & {
  persistence: Persistence;
  tab: ReturnType<typeof manualLock>;
} {
  const memory = memoryStore(options.initial);
  const tab = manualLock(options.mode);
  const persistence = createPersistence({
    store: memory.store,
    lock: tab.lock,
    release: options.release ?? 'test-release',
    persist: async () => true,
    setTimer: options.setTimer ?? ((callback) => setTimeout(callback, 0)),
  });
  return { ...memory, persistence, tab };
}

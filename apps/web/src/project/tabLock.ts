import { reportError } from '../sentry.ts';

/** The Web Lock the editor holds while it is open: only the tab that has it edits. */
export const PROJECT_LOCK_NAME = 'screen-compiler-project';

export const READ_ONLY_REASON =
  'This project is open for editing in another tab, so this tab is read-only. ' +
  'It becomes editable when the other tab is closed.';

export type TabMode =
  /** Waiting for the first answer from the browser. */
  | 'checking'
  | 'editing'
  /** Another tab holds the lock. `reason` says so. */
  | 'read-only'
  /** `release()` was called. */
  | 'released';

export interface TabState {
  mode: TabMode;
  /** Why the tab is read-only; null in every other mode. */
  reason: string | null;
}

export interface TabLock {
  getState: () => TabState;
  /** Called after each change of state. Returns the way to stop listening. */
  subscribe: (listener: (state: TabState) => void) => () => void;
  /** Lets go of the lock, or stops waiting for it. */
  release: () => void;
}

/** The part of `navigator.locks` this uses, so tests can pass a fake. */
export interface LockManagerLike {
  request(
    name: string,
    options: { ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: object | null) => Promise<unknown>,
  ): Promise<unknown>;
}

/** Resolves with the state as soon as the browser has said whether this tab may edit. */
export function whenSettled(lock: TabLock): Promise<TabState> {
  return new Promise((resolve) => {
    const now = lock.getState();
    if (now.mode !== 'checking') {
      resolve(now);
      return;
    }
    const stop = lock.subscribe((state) => {
      stop();
      resolve(state);
    });
  });
}

function browserLocks(): LockManagerLike | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator.locks as LockManagerLike);
}

/**
 * Takes the editing lock if it is free. If another tab has it, this one is read-only and queues
 * for the lock, taking it when the other tab lets go. Without Web Locks (an old or insecure
 * context) nothing can tell the tabs apart, so the tab edits.
 */
export function holdEditingLock(locks: LockManagerLike | undefined = browserLocks()): TabLock {
  let state: TabState = { mode: 'checking', reason: null };
  const listeners = new Set<(state: TabState) => void>();
  const abort = new AbortController();
  let finish = () => {};
  const released = new Promise<void>((resolve) => {
    finish = resolve;
  });

  const setState = (next: TabState) => {
    if (state.mode === 'released' || state.mode === next.mode) return;
    state = next;
    for (const listener of [...listeners]) listener(state);
  };
  const edit = async () => {
    setState({ mode: 'editing', reason: null });
    await released;
  };

  const waitForLock = async () => {
    if (!locks) {
      await edit();
      return;
    }
    try {
      await locks.request(PROJECT_LOCK_NAME, { ifAvailable: true }, async (lock) => {
        if (lock) {
          await edit();
          return;
        }
        setState({ mode: 'read-only', reason: READ_ONLY_REASON });
        await locks.request(PROJECT_LOCK_NAME, { signal: abort.signal }, edit);
      });
    } catch (error) {
      if (abort.signal.aborted) return; // released while waiting
      reportError('The browser refused the editing lock.', error);
      // The browser refused the lock (for example in an insecure context): don't lock the
      // owner out of their own project.
      await edit();
    }
  };
  void waitForLock();

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    release() {
      if (state.mode === 'released') return;
      abort.abort();
      finish();
      setState({ mode: 'released', reason: null });
    },
  };
}

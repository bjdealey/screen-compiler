import { describe, expect, test } from 'vitest';
import {
  PROJECT_LOCK_NAME,
  READ_ONLY_REASON,
  holdEditingLock,
  whenSettled,
  type LockManagerLike,
  type TabState,
} from './tabLock.ts';

/** A lock manager with the semantics of navigator.locks for one name: exclusive, FIFO. */
function fakeLocks() {
  const names: string[] = [];
  let held = false;
  const queue: (() => void)[] = [];
  const grant = async (callback: (lock: object | null) => Promise<unknown>) => {
    held = true;
    try {
      return await callback({});
    } finally {
      held = false;
      queue.shift()?.();
    }
  };
  const manager: LockManagerLike = {
    async request(name, options, callback) {
      names.push(name);
      await Promise.resolve(); // the browser answers asynchronously
      if (options.ifAvailable) {
        return held ? callback(null) : grant(callback);
      }
      return new Promise((resolve, reject) => {
        const start = () => {
          if (options.signal?.aborted) {
            // The lock was handed on to a request that no longer wants it.
            queue.shift()?.();
            return;
          }
          grant(callback).then(resolve, reject);
        };
        options.signal?.addEventListener('abort', () => {
          const index = queue.indexOf(start);
          if (index >= 0) queue.splice(index, 1);
          reject(new DOMException('aborted', 'AbortError'));
        });
        if (held) queue.push(start);
        else start();
      });
    },
  };
  return { manager, names };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function track(lock: { subscribe: (l: (s: TabState) => void) => () => void }) {
  const modes: string[] = [];
  lock.subscribe((state) => modes.push(state.mode));
  return modes;
}

describe('holdEditingLock', () => {
  test('the first tab edits, under the name screen-compiler-project', async () => {
    const { manager, names } = fakeLocks();
    const lock = holdEditingLock(manager);
    expect(lock.getState().mode).toBe('checking');
    await settle();
    expect(lock.getState()).toEqual({ mode: 'editing', reason: null });
    expect(names).toEqual([PROJECT_LOCK_NAME]);
    expect(PROJECT_LOCK_NAME).toBe('screen-compiler-project');
  });

  test('a second tab is read-only, says why, and takes over when the first lets go', async () => {
    const { manager } = fakeLocks();
    const first = holdEditingLock(manager);
    await settle();
    const second = holdEditingLock(manager);
    const modes = track(second);
    await settle();
    expect(second.getState()).toEqual({ mode: 'read-only', reason: READ_ONLY_REASON });
    expect(READ_ONLY_REASON).toMatch(/another tab/);
    expect(first.getState().mode).toBe('editing');

    first.release();
    await settle();
    expect(first.getState().mode).toBe('released');
    expect(second.getState()).toEqual({ mode: 'editing', reason: null });
    expect(modes).toEqual(['read-only', 'editing']);
  });

  test('only one of three tabs edits at a time, and they take turns', async () => {
    const { manager } = fakeLocks();
    const a = holdEditingLock(manager);
    await settle();
    const b = holdEditingLock(manager);
    const c = holdEditingLock(manager);
    await settle();
    expect([a, b, c].map((l) => l.getState().mode)).toEqual(['editing', 'read-only', 'read-only']);
    a.release();
    await settle();
    expect([b, c].map((l) => l.getState().mode)).toEqual(['editing', 'read-only']);
    b.release();
    await settle();
    expect(c.getState().mode).toBe('editing');
  });

  test('a read-only tab that closes stops waiting and never takes the lock', async () => {
    const { manager } = fakeLocks();
    const first = holdEditingLock(manager);
    await settle();
    const second = holdEditingLock(manager);
    await settle();
    second.release();
    await settle();
    first.release();
    await settle();
    expect(second.getState().mode).toBe('released');
    const third = holdEditingLock(manager);
    await settle();
    expect(third.getState().mode).toBe('editing');
  });

  test('released before the browser answers still gives the lock back', async () => {
    const { manager } = fakeLocks();
    const first = holdEditingLock(manager);
    first.release();
    await settle();
    const second = holdEditingLock(manager);
    await settle();
    expect(second.getState().mode).toBe('editing');
  });

  test('without Web Locks the tab edits', async () => {
    const lock = holdEditingLock(undefined);
    await settle();
    expect(lock.getState().mode).toBe('editing');
  });

  test('a browser that refuses the lock does not lock the owner out', async () => {
    const lock = holdEditingLock({
      request: () => Promise.reject(new DOMException('insecure', 'SecurityError')),
    });
    await settle();
    expect(lock.getState()).toEqual({ mode: 'editing', reason: null });
  });

  test('stops telling a listener that unsubscribed', async () => {
    const { manager } = fakeLocks();
    const lock = holdEditingLock(manager);
    const seen: string[] = [];
    const stop = lock.subscribe((s) => seen.push(s.mode));
    stop();
    await settle();
    expect(seen).toEqual([]);
  });
});

describe('whenSettled', () => {
  test('waits for the browser to say whether this tab may edit', async () => {
    const { manager } = fakeLocks();
    const lock = holdEditingLock(manager);
    expect(lock.getState().mode).toBe('checking');
    expect((await whenSettled(lock)).mode).toBe('editing');
    expect((await whenSettled(lock)).mode).toBe('editing');
  });

  test('says read-only when another tab has the lock', async () => {
    const { manager } = fakeLocks();
    const first = holdEditingLock(manager);
    await whenSettled(first);
    const second = holdEditingLock(manager);
    const state = await whenSettled(second);
    expect(state).toEqual({ mode: 'read-only', reason: READ_ONLY_REASON });
  });
});

/** Undo and redo over immutable snapshots. Every function returns a new history. */
export interface History<T> {
  past: T[]; // oldest first
  present: T;
  future: T[]; // the next redo first
}

/** The spec asks for at least the last 100 changes; this keeps a little more. */
export const HISTORY_LIMIT = 200;
export const MIN_HISTORY_LIMIT = 100;

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

/** Makes `next` the present. The old present becomes an undo step and redo is cleared. */
export function record<T>(history: History<T>, next: T, limit = HISTORY_LIMIT): History<T> {
  if (Object.is(next, history.present)) return history;
  const keep = Math.max(limit, MIN_HISTORY_LIMIT);
  const past = [...history.past, history.present];
  return {
    past: past.length > keep ? past.slice(past.length - keep) : past,
    present: next,
    future: [],
  };
}

export function canUndo<T>(history: History<T>): boolean {
  return history.past.length > 0;
}

export function canRedo<T>(history: History<T>): boolean {
  return history.future.length > 0;
}

export function undo<T>(history: History<T>): History<T> {
  if (history.past.length === 0) return history;
  const past = history.past.slice(0, -1);
  return {
    past,
    present: history.past[history.past.length - 1]!,
    future: [history.present, ...history.future],
  };
}

export function redo<T>(history: History<T>): History<T> {
  if (history.future.length === 0) return history;
  const [next, ...future] = history.future as [T, ...T[]];
  return { past: [...history.past, history.present], present: next, future };
}

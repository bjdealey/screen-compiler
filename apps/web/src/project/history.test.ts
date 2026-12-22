import { describe, expect, test } from 'vitest';
import { canRedo, canUndo, createHistory, record, redo, undo } from './history.ts';

describe('history', () => {
  test('starts with nothing to undo or redo', () => {
    const h = createHistory(0);
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
  });

  test('undoes and redoes in order', () => {
    let h = createHistory(0);
    h = record(h, 1);
    h = record(h, 2);
    h = undo(h);
    expect(h.present).toBe(1);
    h = undo(h);
    expect(h.present).toBe(0);
    h = redo(h);
    h = redo(h);
    expect(h.present).toBe(2);
    expect(canRedo(h)).toBe(false);
  });

  test('a new change clears redo', () => {
    let h = record(createHistory(0), 1);
    h = undo(h);
    h = record(h, 5);
    expect(canRedo(h)).toBe(false);
    expect(undo(h).present).toBe(0);
  });

  test('recording the present value is not a step', () => {
    const h = createHistory('a');
    expect(record(h, 'a')).toBe(h);
  });

  test('keeps at least 100 steps, even when asked for fewer, and drops the oldest past the limit', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 150; i += 1) h = record(h, i, 5);
    expect(h.past).toHaveLength(100);
    for (let i = 0; i < 100; i += 1) h = undo(h);
    expect(h.present).toBe(50);
    expect(canUndo(h)).toBe(false);
  });

  test('honours a limit above 100', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 130; i += 1) h = record(h, i, 120);
    expect(h.past).toHaveLength(120);
  });
});

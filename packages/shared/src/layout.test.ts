import { describe, expect, it } from 'vitest';
import { groupStyle, growWrapperStyle, type GroupNode } from './index.ts';

function group(overrides: Partial<GroupNode> = {}): GroupNode {
  return {
    type: 'group',
    id: 'g',
    direction: 'column',
    gap: 0,
    padding: 0,
    align: 'start',
    justify: 'start',
    wrap: false,
    grow: false,
    children: [],
    ...overrides,
  };
}

describe('groupStyle', () => {
  it('maps every field to a flex style', () => {
    expect(
      groupStyle(
        group({
          direction: 'row',
          gap: 8,
          padding: 16,
          align: 'end',
          justify: 'space-between',
          wrap: true,
        }),
      ),
    ).toEqual({
      display: 'flex',
      flexDirection: 'row',
      gap: 8,
      padding: 16,
      alignItems: 'flex-end',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
    });
  });

  it.each([
    ['start', 'flex-start'],
    ['center', 'center'],
    ['end', 'flex-end'],
    ['stretch', 'stretch'],
  ] as const)('maps align %s to %s', (align, expected) => {
    expect(groupStyle(group({ align })).alignItems).toBe(expected);
  });

  it.each([
    ['start', 'flex-start'],
    ['center', 'center'],
    ['end', 'flex-end'],
    ['space-between', 'space-between'],
  ] as const)('maps justify %s to %s', (justify, expected) => {
    expect(groupStyle(group({ justify })).justifyContent).toBe(expected);
  });

  it('does not wrap by default, and grows only when asked', () => {
    const plain = groupStyle(group());
    expect(plain.flexWrap).toBe('nowrap');
    expect(plain).not.toHaveProperty('flex');
    expect(groupStyle(group({ grow: true })).flex).toBe(1);
  });
});

describe('growWrapperStyle', () => {
  it('grows and may shrink below its content', () => {
    expect(growWrapperStyle).toEqual({ flex: 1, minWidth: 0 });
  });
});

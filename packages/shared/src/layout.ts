import type { CSSProperties } from 'react';
import type { GroupNode } from './project.ts';

const alignMap = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  stretch: 'stretch',
} as const satisfies Record<GroupNode['align'], CSSProperties['alignItems']>;

const justifyMap = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  'space-between': 'space-between',
} as const satisfies Record<GroupNode['justify'], CSSProperties['justifyContent']>;

/** The inline style a group renders with, in the preview and in the export alike. */
export function groupStyle(group: GroupNode): CSSProperties {
  return {
    display: 'flex',
    flexDirection: group.direction,
    gap: group.gap,
    padding: group.padding,
    alignItems: alignMap[group.align],
    justifyContent: justifyMap[group.justify],
    flexWrap: group.wrap ? 'wrap' : 'nowrap',
    ...(group.grow ? { flex: 1 } : {}),
  };
}

/**
 * The style of the `<div>` around a growing component instance. A component may not take a
 * `style` prop, so the wrapper grows instead. `minWidth: 0` lets wide content shrink.
 */
export const growWrapperStyle: CSSProperties = { flex: 1, minWidth: 0 };

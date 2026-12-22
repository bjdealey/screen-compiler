import { forwardRef } from 'react';

export interface CounterProps {
  /** The value the counter shows first. */
  start: number;
  /** How much each step adds. */
  step?: number;
  /** Turns the current value into the text shown. */
  format: (value: number) => string;
  /** Text shown before the value. */
  label?: string;
}

/** A counter that passes its ref to the outer element. */
export const Counter = forwardRef<HTMLDivElement, CounterProps>(function Counter(
  { start, step = 1, format, label },
  ref,
) {
  return (
    <div ref={ref}>
      {label ? <span>{label} </span> : null}
      <output>{format(start + step)}</output>
    </div>
  );
});

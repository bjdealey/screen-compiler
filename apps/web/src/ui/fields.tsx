// From coss ui (cosscom/ui at 30e2d2b), MIT: see LICENSE beside this file and ADR-0009.
// Changed here: focus, invalid and placeholder colours are solid, so they meet WCAG 2.2 AA; the
// search input keeps the browser's clear button; and the text controls are plain elements. Select,
// Radio and Range are the browser's own controls in the same style.
import { Checkbox as CheckboxPrimitive } from '@base-ui/react/checkbox';
import type * as React from 'react';
import { cn } from './utils.ts';

const FOCUS_RING =
  'outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background';

/** The box round a text control: it shows the focus and the error of the control inside it. */
const TEXT_BOX =
  'relative w-full rounded-lg border border-input bg-background text-[0.8125rem] shadow-xs/5 transition-shadow not-has-[:disabled,:focus-visible,[aria-invalid]]:hover:border-foreground has-focus-visible:border-ring has-focus-visible:ring-1 has-focus-visible:ring-ring has-aria-invalid:border-destructive has-focus-visible:has-aria-invalid:ring-destructive has-disabled:opacity-64 has-[:disabled,:focus-visible,[aria-invalid]]:shadow-none';
const TEXT_CONTROL =
  'w-full min-w-0 rounded-[inherit] bg-transparent px-[calc(--spacing(2.5)-1px)] text-foreground outline-none placeholder:text-muted-foreground placeholder-shown:text-ellipsis';

/** `className` goes to the box, everything else to the input. */
export function Input({ className, ...props }: React.ComponentProps<'input'>): React.ReactElement {
  return (
    <span className={cn(TEXT_BOX, 'inline-flex', className)} data-slot="input-control">
      <input
        className={cn(
          TEXT_CONTROL,
          'h-6.5',
          props.type === 'file' &&
            'py-0.75 text-muted-foreground file:me-3 file:font-medium file:text-foreground',
        )}
        data-slot="input"
        {...props}
      />
    </span>
  );
}

/** `className` goes to the box, everything else to the text area. */
export function Textarea({
  className,
  ...props
}: React.ComponentProps<'textarea'>): React.ReactElement {
  return (
    <span className={cn(TEXT_BOX, 'inline-grid', className)} data-slot="textarea-control">
      <textarea
        className={cn(TEXT_CONTROL, 'field-sizing-content min-h-16.5 py-[calc(--spacing(1)-1px)]')}
        data-slot="textarea"
        {...props}
      />
    </span>
  );
}

export function Checkbox({
  className,
  ...props
}: CheckboxPrimitive.Root.Props): React.ReactElement {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        'relative inline-flex size-4 shrink-0 items-center justify-center rounded-[.25rem] border border-input bg-background shadow-xs/5 transition-shadow not-aria-invalid:not-data-disabled:hover:border-foreground not-data-disabled:active:bg-accent aria-invalid:border-destructive data-disabled:cursor-not-allowed data-disabled:opacity-64 [[data-disabled],[data-checked],[aria-invalid]]:shadow-none',
        FOCUS_RING,
        className,
      )}
      data-slot="checkbox"
      {...props}
    >
      <CheckboxPrimitive.Indicator
        className="absolute -inset-px flex items-center justify-center rounded-[.25rem] text-primary-foreground data-checked:bg-primary data-unchecked:hidden"
        data-slot="checkbox-indicator"
      >
        <svg
          aria-hidden="true"
          className="size-3"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="3"
          viewBox="0 0 24 24"
        >
          <path d="M5.252 12.7 10.2 18.63 18.748 5.37" />
        </svg>
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/** The browser's own select, so its keyboard behaviour and its list are the browser's. */
export function NativeSelect({
  className,
  ...props
}: React.ComponentProps<'select'>): React.ReactElement {
  return (
    <select
      className={cn(
        'h-7 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-[0.8125rem] text-foreground shadow-xs/5 transition-shadow not-aria-invalid:enabled:hover:border-foreground enabled:active:bg-accent aria-invalid:border-destructive disabled:opacity-64 disabled:shadow-none',
        FOCUS_RING,
        className,
      )}
      data-slot="select"
      {...props}
    />
  );
}

type NativeInputProps = Omit<React.ComponentProps<'input'>, 'type'>;

export function Radio({ className, ...props }: NativeInputProps): React.ReactElement {
  return (
    <input
      className={cn(
        'size-4 shrink-0 appearance-none rounded-full border border-input bg-background shadow-xs/5 enabled:hover:border-foreground enabled:active:bg-accent checked:border-[5px] checked:border-primary disabled:opacity-64',
        FOCUS_RING,
        className,
      )}
      data-slot="radio"
      {...props}
      type="radio"
    />
  );
}

/** A slider. The track and the thumb each need a rule per browser engine. */
export function Range({ className, ...props }: NativeInputProps): React.ReactElement {
  return (
    <input
      className={cn(
        'h-4 w-32 cursor-pointer appearance-none rounded-full bg-transparent disabled:cursor-default disabled:opacity-64',
        '[&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-input',
        '[&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-input',
        '[&::-webkit-slider-thumb]:-mt-1.5 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-input [&::-webkit-slider-thumb]:bg-background',
        '[&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:box-border [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-input [&::-moz-range-thumb]:bg-background',
        'enabled:hover:[&::-webkit-slider-thumb]:border-foreground enabled:active:[&::-webkit-slider-thumb]:bg-input',
        'enabled:hover:[&::-moz-range-thumb]:border-foreground enabled:active:[&::-moz-range-thumb]:bg-input',
        FOCUS_RING,
        className,
      )}
      data-slot="range"
      {...props}
      type="range"
    />
  );
}

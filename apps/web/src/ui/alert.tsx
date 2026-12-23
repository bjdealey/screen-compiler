// From coss ui (cosscom/ui at 30e2d2b), MIT: see LICENSE beside this file and ADR-0009.
// Changed here: compact, with error and warning text in their readable foreground tokens. Pass
// `role="status"` for a message that isn't urgent.
import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from './utils.ts';

const alertVariants = cva(
  'relative grid w-full items-start gap-x-2 gap-y-0.5 rounded-lg border px-3 py-2 text-card-foreground text-[0.8125rem] has-data-[slot=alert-action]:grid-cols-[1fr_auto]',
  {
    defaultVariants: {
      variant: 'default',
    },
    variants: {
      variant: {
        default: 'bg-transparent',
        error: 'border-destructive/32 bg-destructive/4 text-destructive-foreground',
        info: 'border-info/32 bg-info/4',
        success: 'border-success/32 bg-success/4',
        warning: 'border-warning/32 bg-warning/4 text-warning-foreground',
      },
    },
  },
);

export function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>): React.ReactElement {
  return (
    <div
      className={cn(alertVariants({ variant }), className)}
      data-slot="alert"
      role="alert"
      {...props}
    />
  );
}

export function AlertAction({
  className,
  ...props
}: React.ComponentProps<'div'>): React.ReactElement {
  return (
    <div
      className={cn('col-start-2 row-start-1 flex gap-1 self-center', className)}
      data-slot="alert-action"
      {...props}
    />
  );
}

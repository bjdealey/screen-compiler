// From coss ui (cosscom/ui at 30e2d2b), MIT: see LICENSE beside this file and ADR-0009.
// Changed here: sized for a side panel, and without the media and content parts.
import type React from 'react';
import { cn } from './utils.ts';

export function Empty({ className, ...props }: React.ComponentProps<'div'>): React.ReactElement {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-balance px-3 py-4 text-center',
        className,
      )}
      data-slot="empty"
      {...props}
    />
  );
}

export function EmptyTitle({
  className,
  ...props
}: React.ComponentProps<'div'>): React.ReactElement {
  return (
    <div
      className={cn('font-medium text-[0.8125rem]', className)}
      data-slot="empty-title"
      {...props}
    />
  );
}

export function EmptyDescription({
  className,
  ...props
}: React.ComponentProps<'p'>): React.ReactElement {
  return (
    <div
      className={cn(
        'text-muted-foreground text-xs [&>a:hover]:text-primary [&>a]:underline [&>a]:underline-offset-4',
        className,
      )}
      data-slot="empty-description"
      {...props}
    />
  );
}

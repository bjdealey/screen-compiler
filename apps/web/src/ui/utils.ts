// From coss ui (cosscom/ui at 30e2d2b), MIT: see LICENSE beside this file and ADR-0009.
import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

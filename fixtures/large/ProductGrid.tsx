import type { ReactNode } from 'react';

export interface ProductGridProps {
  columns?: 2 | 3 | 4;
  children: ReactNode;
}

/** Products side by side. */
export function ProductGrid({ columns = 3, children }: ProductGridProps) {
  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(' + columns + ', 1fr)' }}>
      {children}
    </div>
  );
}

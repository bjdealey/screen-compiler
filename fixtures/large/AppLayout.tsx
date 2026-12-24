import type { ReactElement, ReactNode } from 'react';

export interface AppLayoutProps {
  sidebar: ReactElement;
  children: ReactNode;
  wide?: boolean;
}

/** A sidebar beside the page. */
export function AppLayout({ sidebar, children, wide = false }: AppLayoutProps) {
  return (
    <div className="flex min-h-screen" data-wide={wide}>
      {sidebar}
      <main className="flex-1 p-4">{children}</main>
    </div>
  );
}

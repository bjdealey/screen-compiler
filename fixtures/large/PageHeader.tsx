import type { ReactNode } from 'react';
import { Breadcrumbs, type BreadcrumbsProps } from './Breadcrumbs';

export interface PageHeaderProps {
  title: string;
  trail?: BreadcrumbsProps['trail'];
  actions?: ReactNode;
}

/** The top of a page. */
export function PageHeader({ title, trail = [], actions }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-2 border-b p-4">
      <Breadcrumbs trail={trail} />
      <h1 className="text-2xl font-semibold">{title}</h1>
      {actions}
    </header>
  );
}

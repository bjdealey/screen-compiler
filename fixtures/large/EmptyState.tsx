import type { ReactElement, ReactNode } from 'react';
import styles from './EmptyState.module.css';

export interface EmptyStateProps {
  heading: string;
  hint?: string;
  icon?: ReactElement;
  action?: ReactNode;
}

/** What a list shows when it has nothing. */
export function EmptyState({ heading, hint = 'Nothing here yet.', icon, action }: EmptyStateProps) {
  return (
    <div className={styles.root}>
      {icon}
      <h3 className={styles.title}>{heading}</h3>
      <p>{hint}</p>
      {action}
    </div>
  );
}

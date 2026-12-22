import type { ReactNode } from 'react';
import styles from './Toolbar.module.css';

export interface ToolbarProps {
  name: string;
  dense?: boolean;
  children: ReactNode;
}

/** A row of actions. */
export function Toolbar({ name, dense = false, children }: ToolbarProps) {
  return (
    <div role="toolbar" aria-label={name} className={styles.root} data-dense={dense}>
      {children}
    </div>
  );
}

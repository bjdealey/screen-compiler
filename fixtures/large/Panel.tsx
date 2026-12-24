import type { ReactNode } from 'react';
import styles from './Panel.module.css';

export interface PanelProps {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}

/** A titled box. */
export function Panel({ title, actions, children }: PanelProps) {
  return (
    <section className={styles.root}>
      <h2 className={styles.title}>{title}</h2>
      {actions}
      {children}
    </section>
  );
}

import type { ReactNode } from 'react';
import styles from './Card.module.css';

interface CardProps {
  /** The heading shown at the top of the card. */
  title: string;
  /** Pads the card's content. */
  padded?: boolean;
  /** How far the card lifts off the page. */
  elevation?: 0 | 1 | 2;
  /** Shown under the content. */
  footer?: ReactNode;
  /** What the card holds. */
  children: ReactNode;
}

/** A titled box that holds other components. Its CSS is a CSS module. */
export default function Card({ title, padded = true, elevation = 1, footer, children }: CardProps) {
  return (
    <section className={`${styles.card} ${styles[`elevation${elevation}`]}`}>
      <h2 className={styles.title}>{title}</h2>
      <div className={padded ? styles.padded : undefined}>{children}</div>
      {footer ? <footer className={styles.footer}>{footer}</footer> : null}
    </section>
  );
}

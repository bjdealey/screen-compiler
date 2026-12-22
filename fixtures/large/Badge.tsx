import type { Tone } from './lib/types';
import styles from './Badge.module.css';

export interface BadgeProps {
  /** The words shown. */
  label: string;
  tone?: Tone;
  outlined?: boolean;
}

/** A short status label. */
export function Badge({ label, tone = 'neutral', outlined = false }: BadgeProps) {
  return (
    <span className={styles.root} data-tone={tone} data-outlined={outlined}>
      {label}
    </span>
  );
}

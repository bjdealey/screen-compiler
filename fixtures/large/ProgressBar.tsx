import styles from './ProgressBar.module.css';

export interface ProgressBarProps {
  label: string;
  value: number;
  max?: number;
}

/** How far along something is. */
export function ProgressBar({ label, value, max = 100 }: ProgressBarProps) {
  return (
    <label className={styles.root}>
      {label}
      <progress value={value} max={max} />
    </label>
  );
}

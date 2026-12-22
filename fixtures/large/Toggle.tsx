import styles from './Toggle.module.css';

export interface ToggleProps {
  label: string;
  on?: boolean;
  onChange?: (on: boolean) => void;
}

/** An on or off switch. */
export function Toggle({ label, on = false, onChange }: ToggleProps) {
  return (
    <label className={styles.root}>
      <input type="checkbox" checked={on} onChange={(event) => onChange?.(event.target.checked)} />
      {label}
    </label>
  );
}

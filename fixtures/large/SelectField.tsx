import styles from './SelectField.module.css';

export interface SelectFieldProps {
  label: string;
  choices: string[];
  chosen?: string;
  onChoose?: (choice: string) => void;
}

/** A labelled list of choices. */
export function SelectField({ label, choices, chosen = '', onChoose }: SelectFieldProps) {
  return (
    <label className={styles.root}>
      {label}
      <select value={chosen} onChange={(event) => onChoose?.(event.target.value)}>
        {choices.map((choice) => (
          <option key={choice}>{choice}</option>
        ))}
      </select>
    </label>
  );
}

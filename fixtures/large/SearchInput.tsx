import type { ComponentPropsWithoutRef } from 'react';
import styles from './SearchInput.module.css';

export interface SearchInputProps extends ComponentPropsWithoutRef<'input'> {
  /** The visible label. */
  label: string;
}

/** A labelled search box. */
export function SearchInput({ label, ...rest }: SearchInputProps) {
  return (
    <label className={styles.root}>
      {label}
      <input type="search" {...rest} />
    </label>
  );
}

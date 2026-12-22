import { initials } from './lib/format';
import type { Size } from './lib/types';
import styles from './Avatar.module.css';

export interface AvatarProps {
  name: string;
  size?: Size;
}

/** A person as their initials. */
export function Avatar({ name, size = 'md' }: AvatarProps) {
  return (
    <span className={styles.root} data-size={size} title={name}>
      {initials(name)}
    </span>
  );
}

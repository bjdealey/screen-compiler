import type { ComponentPropsWithoutRef } from 'react';
import type { Size } from './lib/types';
import { cx } from './lib/cx';
import styles from './ActionButton.module.css';

export interface ActionButtonProps extends ComponentPropsWithoutRef<'button'> {
  /** How big it is. */
  scale?: Size;
  busy?: boolean;
}

/** A button that takes every native button attribute. */
export function ActionButton({
  scale = 'md',
  busy = false,
  className,
  children,
  ...rest
}: ActionButtonProps) {
  return (
    <button {...rest} className={cx(styles.root, className)} data-scale={scale} aria-busy={busy}>
      {children}
    </button>
  );
}

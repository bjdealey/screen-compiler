import type { FC } from 'react';
import './Button.css';

export interface ButtonProps {
  /** The text on the button. */
  label: string;
  /** Visual style. */
  variant?: 'primary' | 'secondary' | 'danger';
  /** How big the button is. */
  size?: 'sm' | 'md' | 'lg';
  /** Stops the button reacting to the pointer. */
  disabled?: boolean;
  /** The number of times to repeat the label as a badge. */
  badgeCount?: number;
  /** Called when the button is pressed. */
  onPress?: () => void;
}

/** A plain button, styled by its own plain CSS file. */
export const Button: FC<ButtonProps> = ({
  label,
  variant = 'primary',
  size = 'md',
  disabled = false,
  badgeCount,
  onPress,
}) => (
  <button
    type="button"
    className={`fx-button fx-button--${variant} fx-button--${size}`}
    disabled={disabled}
    onClick={onPress}
  >
    {label}
    {badgeCount ? <span className="fx-button__badge">{badgeCount}</span> : null}
  </button>
);

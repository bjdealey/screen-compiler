import type { ReactNode } from 'react';
import { ActionButton } from './ActionButton';

export interface ModalProps {
  heading: string;
  open?: boolean;
  children: ReactNode;
  onClose: () => void;
}

/** A dialog over the page. */
export function Modal({ heading, open = true, children, onClose }: ModalProps) {
  return (
    <dialog open={open} aria-label={heading} className="rounded-lg p-4 shadow-lg">
      <h2>{heading}</h2>
      {children}
      <ActionButton onClick={onClose}>Close</ActionButton>
    </dialog>
  );
}

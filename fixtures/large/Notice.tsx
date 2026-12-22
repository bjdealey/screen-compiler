import type { Tone } from './lib/types';
import { ActionButton } from './ActionButton';
import styles from './Notice.module.css';

export interface NoticeProps {
  message: string;
  tone?: Tone;
  onDismiss?: () => void;
}

/** A message that can be dismissed. */
export function Notice({ message, tone = 'info', onDismiss }: NoticeProps) {
  return (
    <div role="status" className={styles.root} data-tone={tone}>
      <p>{message}</p>
      <ActionButton scale="sm" onClick={onDismiss}>
        Dismiss
      </ActionButton>
    </div>
  );
}

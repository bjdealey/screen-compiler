import type { Money, Tone } from './lib/types';
import { formatMoney } from './lib/format';
import styles from './Stat.module.css';

export interface StatProps {
  caption: string;
  value: Money;
  change?: number;
  tone?: Tone;
}

/** One headline number. */
export function Stat({ caption, value, change = 0, tone = 'info' }: StatProps) {
  return (
    <div className={styles.root} data-tone={tone}>
      <span>{caption}</span>
      <strong>{formatMoney(value)}</strong>
      <small>{change}%</small>
    </div>
  );
}

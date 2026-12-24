import type { Money } from './lib/types';
import { formatMoney } from './lib/format';

export interface BasketSummaryProps {
  lines: { title: string; quantity: number; price: Money }[];
  total: Money;
  note?: string;
}

/** What an order comes to. */
export function BasketSummary({ lines, total, note }: BasketSummaryProps) {
  return (
    <aside aria-label="Basket" className="rounded border p-4">
      <ul>
        {lines.map((line) => (
          <li key={line.title}>
            {line.quantity} × {line.title}: {formatMoney(line.price)}
          </li>
        ))}
      </ul>
      <strong>{formatMoney(total)}</strong>
      {note}
    </aside>
  );
}

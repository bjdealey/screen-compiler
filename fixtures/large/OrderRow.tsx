import type { Money, Tone } from './lib/types';
import { formatMoney } from './lib/format';
import { Badge } from './Badge';

export interface OrderRowProps {
  reference: string;
  customer: string;
  total: Money;
  state?: 'new' | 'paid' | 'sent' | 'returned';
  tone?: Tone;
}

/** One order in a table. */
export function OrderRow({
  reference,
  customer,
  total,
  state = 'new',
  tone = 'neutral',
}: OrderRowProps) {
  return (
    <tr className="border-b">
      <td>{reference}</td>
      <td>{customer}</td>
      <td className="text-right">{formatMoney(total)}</td>
      <td>
        <Badge label={state} tone={tone} />
      </td>
    </tr>
  );
}

import type { ReactElement } from 'react';
import type { Money } from './lib/types';
import { formatMoney } from './lib/format';
import { ActionButton } from './ActionButton';

export interface ProductCardProps {
  title: string;
  price: Money;
  stock?: number;
  image?: ReactElement;
  onAdd?: (quantity: number) => Promise<boolean>;
}

/** A product for sale. */
export function ProductCard({ title, price, stock = 0, image, onAdd }: ProductCardProps) {
  return (
    <article className="flex flex-col gap-2 rounded-lg border p-4">
      {image}
      <h3 className="font-semibold">{title}</h3>
      <p>{formatMoney(price)}</p>
      <ActionButton disabled={stock === 0} onClick={() => void onAdd?.(1)}>
        Add to order
      </ActionButton>
    </article>
  );
}

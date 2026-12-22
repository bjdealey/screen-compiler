import { OrderRow, type OrderRowProps } from './OrderRow';
import { EmptyState } from './EmptyState';

export interface OrderTableProps {
  caption: string;
  orders: OrderRowProps[];
}

/** The orders of a period. */
export function OrderTable({ caption, orders }: OrderTableProps) {
  return (
    <div className="p-2">
      {orders.length === 0 ? (
        <EmptyState heading="No orders" />
      ) : (
        <table className="w-full">
          <caption>{caption}</caption>
          <tbody>
            {orders.map((order) => (
              <OrderRow key={order.reference} {...order} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

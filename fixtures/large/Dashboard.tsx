import { OrderTable, type OrderTableProps } from './OrderTable';
import { PageHeader } from './PageHeader';
import { StatStrip, type StatStripProps } from './StatStrip';
import { Notice } from './Notice';

export interface DashboardProps {
  stats: StatStripProps['stats'];
  orders: OrderTableProps['orders'];
  notice?: string;
}

/** The first page after signing in. */
export function Dashboard({ stats, orders, notice }: DashboardProps) {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Dashboard" />
      {notice ? <Notice message={notice} /> : null}
      <StatStrip stats={stats} />
      <OrderTable caption="Latest orders" orders={orders} />
    </div>
  );
}

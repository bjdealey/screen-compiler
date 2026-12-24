import { Stat, type StatProps } from './Stat';

export interface StatStripProps {
  stats: StatProps[];
  compact?: boolean;
}

/** A row of headline numbers. */
export function StatStrip({ stats, compact = false }: StatStripProps) {
  return (
    <div className="flex gap-4" data-compact={compact}>
      {stats.map((stat) => (
        <Stat key={stat.caption} {...stat} />
      ))}
    </div>
  );
}

import { weeksToDays } from 'date-fns';

interface ChartProps {
  /** The lengths to plot, in weeks. They are shown in days. */
  values: number[];
  /** Highlights the chart. */
  active?: boolean;
}

/** Imports a package that the preview doesn't have, so the preview shows a placeholder. */
export function Chart({ values, active = false }: ChartProps) {
  return (
    <div className={active ? 'fx-chart active' : 'fx-chart'}>
      {values.map((weeks) => weeksToDays(weeks)).join(' ')}
    </div>
  );
}

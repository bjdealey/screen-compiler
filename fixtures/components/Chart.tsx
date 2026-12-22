import { clsx } from 'clsx';

interface ChartProps {
  /** The values to plot. */
  values: number[];
  /** Highlights the chart. */
  active?: boolean;
}

/** Imports a package that isn't part of the upload, so the preview shows a placeholder. */
export function Chart({ values, active = false }: ChartProps) {
  return <div className={clsx('fx-chart', { active })}>{values.join(' ')}</div>;
}

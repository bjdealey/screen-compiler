export enum Status {
  Active,
  Paused,
}

interface ScheduleProps {
  /** The state of the schedule: a TypeScript enum, so it can't be written as a literal. */
  status: Status;
  /** When the schedule starts. */
  start: Date;
  /** A range that holds dates. */
  window: { from: Date; to: Date };
  /** An optional date, which stays unset. */
  end?: Date;
  /** A name for the schedule. */
  name?: string;
}

/** Every required prop here is one the analyzer can't build a value for. */
export function Schedule({ status, start, window, end, name = 'Schedule' }: ScheduleProps) {
  return (
    <p>
      {name}: {Status[status]} from {start.toISOString()} to {(end ?? window.to).toISOString()}
    </p>
  );
}

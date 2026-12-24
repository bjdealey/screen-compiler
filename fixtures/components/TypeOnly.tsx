import type { Duration } from 'date-fns';

interface TypeOnlyProps {
  /** The text shown. */
  text: string;
}

const shownFor: Duration = { days: 1 };

/** Only imports a type from the outside package, so it renders normally. */
export function TypeOnly({ text }: TypeOnlyProps) {
  return (
    <span className="fx-type-only" data-days={shownFor.days}>
      {text}
    </span>
  );
}

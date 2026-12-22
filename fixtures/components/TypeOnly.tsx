import type { ClassValue } from 'clsx';

interface TypeOnlyProps {
  /** The text shown. */
  text: string;
}

const className: ClassValue = 'fx-type-only';

/** Only imports a type from the outside package, so it renders normally. */
export function TypeOnly({ text }: TypeOnlyProps) {
  return <span className={String(className)}>{text}</span>;
}

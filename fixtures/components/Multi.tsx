import type { ReactNode } from 'react';

export const NOT_A_COMPONENT = 'a constant, not a component';

export function notAComponent(value: string): string {
  return value.toUpperCase();
}

/** The first of two named components in one file. */
export function Alpha({ text }: { text: string }) {
  return <span>{text}</span>;
}

/** The second named component, written as an arrow function. */
export const Beta = ({ note = 'none', children }: { note?: string; children?: ReactNode }) => (
  <aside title={note}>{children}</aside>
);

/** A component that takes no props at all. */
export function Divider() {
  return <hr />;
}

/** The file's default export, with a name that differs from the file's. */
export default function Gamma({ count }: { count: number }) {
  return <b>{count}</b>;
}

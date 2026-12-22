import type { JSX, ReactElement, ReactNode } from 'react';

/** Takes optional node children, so it's a drop zone and also accepts text. */
export function Stack({ children }: { children?: ReactNode }) {
  return <div>{children}</div>;
}

/** Takes required element children. */
export function Frame({ children, title }: { children: ReactElement; title?: string }) {
  return (
    <figure>
      {children}
      {title ? <figcaption>{title}</figcaption> : null}
    </figure>
  );
}

/** Takes required JSX.Element children. */
export function Wrapper({ children }: { children: JSX.Element }) {
  return <div>{children}</div>;
}

/** Its children are a render function, so they're an ordinary function prop, not a drop zone. */
export function RenderList({
  items,
  children,
}: {
  items: string[];
  children: (item: string) => ReactNode;
}) {
  return (
    <ul>
      {items.map((item) => (
        <li key={item}>{children(item)}</li>
      ))}
    </ul>
  );
}

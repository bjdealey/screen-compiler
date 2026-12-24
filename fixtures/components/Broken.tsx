// This file has a deliberate syntax error. ESLint and Prettier ignore it.
export function Broken({ text }: { text: string }) {
  return <div>{text}</span>;
}

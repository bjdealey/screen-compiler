import { greet } from '@/components/lib/greet';

interface GreetingProps {
  /** Who to greet. */
  name: string;
}

/** Imports a helper through the `@/` alias. */
export function Greeting({ name }: GreetingProps) {
  return <p>{greet(name)}</p>;
}

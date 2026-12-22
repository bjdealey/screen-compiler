import type { Person } from './lib/types';
import { PersonCard } from './PersonCard';

export interface TeamListProps {
  people: Person[];
  selectedEmail?: string;
}

/** The people who can sign in. */
export function TeamList({ people, selectedEmail }: TeamListProps) {
  return (
    <ul className="flex flex-col gap-2">
      {people.map((person) => (
        <li key={person.email}>
          <PersonCard person={person} selected={person.email === selectedEmail} />
        </li>
      ))}
    </ul>
  );
}

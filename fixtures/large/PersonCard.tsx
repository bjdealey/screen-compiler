import type { Person } from './lib/types';
import { Avatar } from './Avatar';
import { Badge } from './Badge';
import styles from './PersonCard.module.css';

export interface PersonCardProps {
  person: Person;
  selected?: boolean;
}

/** A person with their roles. */
export function PersonCard({ person, selected = false }: PersonCardProps) {
  return (
    <article className={styles.root} aria-current={selected}>
      <Avatar name={person.name} />
      <a href={'mailto:' + person.email}>{person.name}</a>
      {person.roles.map((role) => (
        <Badge key={role} label={role} />
      ))}
    </article>
  );
}

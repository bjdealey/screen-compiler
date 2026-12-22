import type { ReactElement } from 'react';

export interface ProfileProps {
  /** The person shown. */
  user: { name: string; age: number; address: { city: string; tags: string[] } };
  /** Recent scores, newest last. */
  scores: number[];
  /** A badge shown beside the name. */
  badge: ReactElement;
  /** Called with a user id, and says whether the user could be picked. */
  onSelect: (id: string) => Promise<boolean>;
  /** Extra text, by key. */
  meta?: Record<string, string>;
  /** Either a count or a label. */
  summary?: number | string[];
}

/** Shows one person, with a required object, array, element and function prop. */
export function Profile({ user, scores, badge, onSelect, meta, summary }: ProfileProps) {
  return (
    <article onClick={() => void onSelect(user.name)}>
      <h3>
        {user.name} {badge}
      </h3>
      <p>
        {user.address.city}: {scores.join(', ')}
      </p>
      {meta ? <pre>{JSON.stringify(meta)}</pre> : null}
      {summary === undefined ? null : <p>{JSON.stringify(summary)}</p>}
    </article>
  );
}

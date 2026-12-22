export interface TimelineProps {
  events: { at: string; what: string; who?: string }[];
  limit?: number;
}

/** What happened, newest first. */
export function Timeline({ events, limit = 10 }: TimelineProps) {
  return (
    <ol className="border-l pl-4">
      {events.slice(0, limit).map((event) => (
        <li key={event.at}>
          <time>{event.at}</time> {event.what} {event.who}
        </li>
      ))}
    </ol>
  );
}

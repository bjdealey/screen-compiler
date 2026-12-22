export interface SidebarProps {
  sections: { id: string; label: string; count?: number }[];
  current?: string;
  onSelect?: (id: string) => void;
}

/** The sections of the app. */
export function Sidebar({ sections, current = '', onSelect }: SidebarProps) {
  return (
    <nav aria-label="Sections" className="flex w-56 flex-col gap-1 p-2">
      {sections.map((section) => (
        <button
          key={section.id}
          type="button"
          aria-current={section.id === current}
          onClick={() => onSelect?.(section.id)}
        >
          {section.label} {section.count}
        </button>
      ))}
    </nav>
  );
}

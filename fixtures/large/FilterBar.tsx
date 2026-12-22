import { SearchInput } from './SearchInput';
import { SelectField } from './SelectField';
import { Toolbar } from './Toolbar';

export interface FilterBarProps {
  states: string[];
  query?: string;
  onQuery?: (query: string) => void;
}

/** Narrows a list. */
export function FilterBar({ states, query = '', onQuery }: FilterBarProps) {
  return (
    <Toolbar name="Filters">
      <SearchInput label="Search" value={query} onChange={(e) => onQuery?.(e.target.value)} />
      <SelectField label="State" choices={states} />
    </Toolbar>
  );
}

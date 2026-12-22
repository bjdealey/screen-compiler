import { ActionButton } from './ActionButton';
import styles from './Pagination.module.css';

export interface PaginationProps {
  page: number;
  pages: number;
  onPage?: (page: number) => void;
}

/** Moves through pages of results. */
export function Pagination({ page, pages, onPage }: PaginationProps) {
  return (
    <nav aria-label="Pages" className={styles.root}>
      <ActionButton disabled={page <= 1} onClick={() => onPage?.(page - 1)}>
        Previous
      </ActionButton>
      <span>
        {page} of {pages}
      </span>
      <ActionButton disabled={page >= pages} onClick={() => onPage?.(page + 1)}>
        Next
      </ActionButton>
    </nav>
  );
}

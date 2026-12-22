import styles from './Breadcrumbs.module.css';

export interface BreadcrumbsProps {
  trail: { label: string; href: string }[];
}

/** The way back up. */
export function Breadcrumbs({ trail }: BreadcrumbsProps) {
  return (
    <nav aria-label="Breadcrumbs" className={styles.root}>
      {trail.map((step) => (
        <a key={step.href} href={step.href}>
          {step.label}
        </a>
      ))}
    </nav>
  );
}

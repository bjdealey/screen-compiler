interface HeadingProps {
  /** The heading's text. */
  text: string;
  /** Which heading level to render. */
  level?: 1 | 2 | 3;
}

/** Styled by global CSS, which also loads the font. */
export function Heading({ text, level = 1 }: HeadingProps) {
  const Tag = `h${level}` as const;
  return <Tag className="fx-heading">{text}</Tag>;
}

import type { ReactElement } from 'react';
import { memo } from 'react';

type Tone = 'neutral' | 'info' | 'warn';

interface TagProps {
  /** The tag's text. */
  text: string;
  /** The colour family. */
  tone?: Tone;
  /** An icon shown before the text. */
  icon?: ReactElement;
}

/** A small label, wrapped in `memo`. */
export const Tag = memo(function Tag({ text, tone = 'neutral', icon }: TagProps) {
  return (
    <span data-tone={tone}>
      {icon}
      {text}
    </span>
  );
});

/** A second memo component in the same file, written as an arrow function. */
export const Pill = memo(({ text }: Pick<TagProps, 'text'>) => <span>{text}</span>);

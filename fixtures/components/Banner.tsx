interface BannerProps {
  /** The message shown. */
  message: string;
  /** Fills the height of the viewport. */
  tall?: boolean;
}

/** Styled with Tailwind classes, including the `brand` colour from an `@theme` block. */
export function Banner({ message, tall = false }: BannerProps) {
  return (
    <div className={`bg-brand p-4 text-white rounded-lg ${tall ? 'h-screen' : ''}`}>{message}</div>
  );
}

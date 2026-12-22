import avatarUrl from './assets/avatar.svg';

interface AvatarProps {
  /** The image's alternative text. */
  alt: string;
  /** The side length in pixels. */
  size?: number;
}

/** Shows an image the upload carries along. */
export function Avatar({ alt, size = 48 }: AvatarProps) {
  return <img src={avatarUrl} alt={alt} width={size} height={size} />;
}

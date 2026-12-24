/** Code shared by the apps in this repo. */
export const productName = 'Screen Compiler';

/** Turns a display name into a URL-safe slug. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export * from './limits.ts';
export * from './props.ts';
export * from './api.ts';
export * from './project.ts';
export * from './projectFile.ts';
export * from './messages.ts';
export * from './paths.ts';
export * from './previewPackages.ts';
export * from './layout.ts';

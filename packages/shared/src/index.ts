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

export * from './limits';
export * from './props';
export * from './api';
export * from './project';
export * from './projectFile';
export * from './messages';
export * from './paths';
export * from './layout';

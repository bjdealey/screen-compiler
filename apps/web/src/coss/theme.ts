import type { AppPath, PathAlias, ProjectFile } from '@screen-compiler/shared';
import { COSS_ALIAS } from './missing.ts';
import type { CossRegistry } from './registry.ts';

const COMMENT = /\/\*[\s\S]*?\*\//g;
const TAILWIND_IMPORT = /@import\s+(?:url\(\s*)?["']tailwindcss["']/;

type Project = { files: readonly ProjectFile[]; aliases: PathAlias[] };

/**
 * Where coss's stylesheet would go, or null when it isn't offered: a CSS file already imports
 * Tailwind, `@/` points nowhere, or both names are taken.
 */
export function themePath({ files, aliases }: Project): AppPath | null {
  const folder = aliases.find(({ prefix }) => prefix === COSS_ALIAS)?.target;
  if (folder === undefined) return null;
  const imports = (css: string) => TAILWIND_IMPORT.test(css.replace(COMMENT, ''));
  if (files.some((file) => file.kind === 'css' && imports(file.content))) return null;
  const taken = new Set(files.map((file) => file.path));
  const free = ['index.css', 'coss.css'].find((name) => !taken.has(folder + name));
  return free === undefined ? null : folder + free;
}

/** The project's files at `@/components/ui/<name>`, each with the coss key it could be. */
function uiFiles({ files, aliases }: Project): { key: string; content: string }[] {
  const folder = aliases.find(({ prefix }) => prefix === COSS_ALIAS)?.target;
  if (folder === undefined) return [];
  const base = `${folder}components/ui/`;
  return files.flatMap((file) =>
    file.kind === 'source' && file.path.startsWith(base)
      ? [{ key: `ui/${file.path.slice(base.length)}`, content: file.content }]
      : [],
  );
}

/** Whether the project has files that could be coss's and no Tailwind stylesheet: worth a look. */
export const mightNeedTheme = (project: Project): boolean =>
  uiFiles(project).length > 0 && themePath(project) !== null;

/** Whether the project has one of coss's `ui` files, unchanged. */
export const hasCossFile = (project: Project, registry: CossRegistry): boolean =>
  uiFiles(project).some(
    ({ key, content }) =>
      Object.hasOwn(registry.files, key) && registry.files[key]?.content === content,
  );

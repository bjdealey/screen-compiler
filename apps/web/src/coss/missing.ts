import {
  missingImports,
  resolveImport,
  type AppPath,
  type CompiledModule,
  type PathAlias,
  type ProjectFile,
} from '@screen-compiler/shared';
import type { CossKey, CossRegistry } from './registry.ts';

/** The alias coss's own files import each other through. */
export const COSS_ALIAS = '@/';
const COSS_PATH = /(?:^|\/)(components\/ui|lib|hooks)\/([\w-]+)$/;

export interface MissingCoss {
  /** The coss files the project's own imports name, such as "ui/accordion.tsx", sorted. */
  asked: CossKey[];
  /** Those files and every coss file they import in turn that isn't in the project. */
  files: ProjectFile[];
}

const NOTHING: MissingCoss = { asked: [], files: [] };

/** The path an alias import points at, without an extension, or null when no alias fits. */
function aliasPath(specifier: string, aliases: readonly PathAlias[]): AppPath | null {
  const alias = aliases.find(({ prefix }) => specifier.startsWith(prefix));
  return alias === undefined ? null : alias.target + specifier.slice(alias.prefix.length);
}

/** The alias specifiers in the modules that name a file the project doesn't have. */
export function missingAliasImports(
  modules: readonly CompiledModule[],
  aliases: readonly PathAlias[],
): string[] {
  return [...missingImports(modules)].flatMap(([specifier, missing]) =>
    missing === 'file' && aliasPath(specifier, aliases) !== null ? [specifier] : [],
  );
}

/** How coss's own files import `key`: "ui/button.tsx" is "@/components/ui/button". */
function specifierOf(key: CossKey): string {
  const base = key.replace(/\.tsx?$/, '');
  return COSS_ALIAS + (base.startsWith('ui/') ? `components/${base}` : base);
}

/**
 * The coss files that would resolve the project's missing imports. Each goes to the path its import
 * names, and the files those import go where `@/` points. A path the project has is never in it: an
 * import that already resolves is left alone, with everything behind it.
 */
export function missingCossFiles(
  project: { files: readonly { path: AppPath }[]; aliases: PathAlias[] },
  modules: readonly CompiledModule[],
  registry: CossRegistry,
): MissingCoss {
  const { aliases } = project;
  if (!aliases.some(({ prefix }) => prefix === COSS_ALIAS)) return NOTHING;

  const present = new Set(project.files.map((file) => file.path));
  const asked = new Set<CossKey>();
  const files = new Map<AppPath, ProjectFile>();

  const add = (key: CossKey, base: AppPath): void => {
    const file = registry.files[key];
    const path = base + key.slice(key.lastIndexOf('.'));
    if (file === undefined || present.has(path) || files.has(path)) return;
    files.set(path, { kind: 'source', path, content: file.content });
    for (const next of file.imports) {
      // Nearly all are `@/` imports; a relative one has to land beside the file that has it.
      const beside = `./${next.replace(/^.*\/|\.tsx?$/g, '')}`;
      const relative = file.content.includes(`"${beside}"`);
      const specifier = relative ? beside : specifierOf(next);
      const target = relative
        ? base.slice(0, base.lastIndexOf('/') + 1) + beside.slice(2)
        : aliasPath(specifier, aliases);
      const resolved = resolveImport(specifier, path, present, aliases);
      if (target !== null && resolved.kind !== 'file') add(next, target);
    }
  };

  for (const specifier of missingAliasImports(modules, aliases)) {
    const base = aliasPath(specifier, aliases);
    const match = base === null ? null : COSS_PATH.exec(base);
    if (base === null || match === null) continue;
    const folder = match[1] === 'components/ui' ? 'ui' : match[1];
    const key = [`${folder}/${match[2]}.tsx`, `${folder}/${match[2]}.ts`].find((candidate) =>
      Object.hasOwn(registry.files, candidate),
    );
    // The analysis can be older than the project: the file may have arrived since.
    if (key === undefined || resolveImport(specifier, base, present, aliases).kind === 'file') {
      continue;
    }
    asked.add(key);
    add(key, base);
  }
  return { asked: [...asked].sort(), files: [...files.values()] };
}

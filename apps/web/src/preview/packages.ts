import type { CompiledModule, PreviewPackage } from '@screen-compiler/shared';
import { messageOf } from './errors.ts';
import type { PackageLoaders } from './packageLoaders.ts';

/** What `require` gives for a package, or why it couldn't be fetched. */
export type LoadedPackage = { exports: object } | { error: string };
export type LoadedPackages = ReadonlyMap<PreviewPackage, LoadedPackage>;

/** The packages the modules import, each once. */
export function packagesOf(modules: readonly CompiledModule[]): PreviewPackage[] {
  const names = new Set<PreviewPackage>();
  for (const { imports } of modules) {
    for (const resolved of Object.values(imports)) {
      if (resolved.kind === 'package') names.add(resolved.name);
    }
  }
  return [...names];
}

/** The loaders are a chunk of their own too: a project that uses no package doesn't fetch them. */
const importLoaders = (): Promise<PackageLoaders> =>
  import('./packageLoaders.ts').then((module) => module.packageLoaders);

/** Fetches the packages side by side. One that fails doesn't stop the others. */
export async function loadPackages(
  names: readonly PreviewPackage[],
  getLoaders: () => Promise<PackageLoaders> = importLoaders,
): Promise<LoadedPackages> {
  const loaders = getLoaders();
  const loaded = await Promise.all(
    names.map(async (name): Promise<[PreviewPackage, LoadedPackage]> => {
      try {
        // Compiled code asks `__esModule` whether `default` is a real default export. A module
        // namespace doesn't carry it, and can't be given it, so this is a copy that does.
        const exports = { ...(await (await loaders)[name]()) };
        Object.defineProperty(exports, '__esModule', { value: true });
        return [name, { exports }];
      } catch (error) {
        return [name, { error: `The package '${name}' couldn't be loaded: ${messageOf(error)}` }];
      }
    }),
  );
  return new Map(loaded);
}

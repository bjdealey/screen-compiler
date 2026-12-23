import { PREVIEW_PACKAGES, type CompiledModule } from '@screen-compiler/shared';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { compileModules } from '../../../api/src/analyze/modules.ts';
import { createLoader } from './loader.ts';
import type { PackageLoaders } from './packageLoaders.ts';
import { loadPackages, packagesOf } from './packages.ts';

const moduleOf = (imports: CompiledModule['imports']): CompiledModule => ({
  path: 'src/a.tsx',
  code: '',
  imports,
});

describe('packagesOf', () => {
  it('lists each package once, and nothing else', () => {
    const clsx = { kind: 'package', name: 'clsx' } as const;
    expect(
      packagesOf([
        moduleOf({ clsx, react: { kind: 'react', module: 'react' } }),
        moduleOf({ clsx, 'lucide-react': { kind: 'package', name: 'lucide-react' } }),
        moduleOf({ zod: { kind: 'external', missing: 'package' } }),
      ]),
    ).toEqual(['clsx', 'lucide-react']);
  });
});

describe('loadPackages', () => {
  it('has every package on the shared list', async () => {
    const loaded = await loadPackages(PREVIEW_PACKAGES);
    expect([...loaded.keys()]).toEqual([...PREVIEW_PACKAGES]);
    for (const [name, result] of loaded) {
      expect('exports' in result && Object.keys(result.exports).length, name).toBeGreaterThan(0);
    }
  }, 30_000);

  it('calls only the loaders it is asked for, and one failure leaves the others', async () => {
    const loaders = Object.fromEntries(
      PREVIEW_PACKAGES.map((name) => [name, vi.fn(() => Promise.resolve({ ok: true }))]),
    ) as unknown as PackageLoaders;
    loaders.clsx = () => Promise.reject(new Error('offline'));
    const loaded = await loadPackages(['clsx', 'tailwind-merge'], () => Promise.resolve(loaders));
    expect(loaded.get('clsx')).toEqual({
      error: "The package 'clsx' couldn't be loaded: offline",
    });
    expect(loaded.get('tailwind-merge')).toEqual({ exports: { ok: true } });
    expect(loaders['lucide-react']).not.toHaveBeenCalled();
  });

  it('reports every package when the loaders themselves cannot be fetched', async () => {
    const loaded = await loadPackages(['clsx', 'lucide-react'], () =>
      Promise.reject(new Error('offline')),
    );
    expect([...loaded.values()].every((result) => 'error' in result)).toBe(true);
  });

  it('gives compiled code its named, namespace and default imports', async () => {
    const modules = compileModules({
      files: [
        {
          kind: 'source',
          path: 'src/a.ts',
          content: `import join, { clsx } from 'clsx';
import * as merge from 'tailwind-merge';
import { cva } from 'class-variance-authority';
import { Accordion } from '@base-ui/react/accordion';
import { ChevronDownIcon } from 'lucide-react';
export const Result = [join('a', 'b'), clsx({ c: true }), merge.twMerge('p-1 p-2'), typeof cva, typeof Accordion.Root, typeof ChevronDownIcon];`,
        },
      ],
      assetPaths: [],
      aliases: [],
    });
    const loader = createLoader(
      {
        type: 'load',
        protocol: 1,
        modules,
        styles: [],
        globalStyles: [],
        assets: {},
        components: [
          {
            ref: { file: 'src/a.ts', exportName: 'Result' },
            name: 'Result',
            unresolvedImports: [],
          },
        ],
        tailwind: false,
      },
      { post: vi.fn() },
      await loadPackages(packagesOf(modules)),
    );
    expect(loader.component({ file: 'src/a.ts', exportName: 'Result' })).toEqual({
      kind: 'component',
      component: ['a b', 'c', 'p-2', 'function', expect.any(String), 'object'],
    });
  });

  it('works with the preview’s React: a component that uses hooks renders', async () => {
    const loaded = (await loadPackages(['@base-ui/react/accordion'])).get(
      '@base-ui/react/accordion',
    );
    if (loaded === undefined || 'error' in loaded) throw new Error('not loaded');
    const { Accordion } = loaded.exports as { Accordion: { Root: React.ElementType } };
    // With another copy of React, its hooks throw.
    const markup = renderToStaticMarkup(React.createElement(Accordion.Root, null, 'inside'));
    expect(markup).toContain('inside');
  });
});

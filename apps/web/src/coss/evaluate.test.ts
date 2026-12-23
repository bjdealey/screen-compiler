import { missingImports, type TextFile } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { cossRegistry } from '../../../../fixtures/coss/fixture.ts';
import { compileModules } from '../../../api/src/analyze/modules.ts';
import { createLoader } from '../preview/loader.ts';
import { loadPackages, packagesOf } from '../preview/packages.ts';

// Every file of the coss copy, compiled by the real analyzer and run by the real preview loader.
const keys = Object.keys(cossRegistry.files);
const pathOf = (key: string) => `src/${key.startsWith('ui/') ? `components/${key}` : key}`;
const probeOf = (key: string) => `src/probes/${key.replace(/\W/g, '_')}.ts`;

const files = keys.flatMap((key): TextFile[] => {
  const specifier = `@/${pathOf(key)
    .slice('src/'.length)
    .replace(/\.tsx?$/, '')}`;
  return [
    { kind: 'source', path: pathOf(key), content: cossRegistry.files[key]!.content },
    // The loader gives a file's component by name; this one has all the file exports.
    {
      kind: 'source',
      path: probeOf(key),
      content: `import * as all from '${specifier}';\nexport const Probe = all;`,
    },
  ];
});
const modules = compileModules({
  files,
  assetPaths: [],
  aliases: [{ prefix: '@/', target: 'src/' }],
});

describe('the coss copy in the preview', () => {
  it('only misses the date picker’s package', () => {
    expect([...missingImports(modules)]).toEqual([['@daypicker/react', 'package']]);
  });

  it('evaluates without an error, except calendar', async () => {
    const posted: unknown[] = [];
    const loader = createLoader(
      {
        type: 'load',
        protocol: 1,
        modules,
        styles: [],
        globalStyles: [],
        assets: {},
        components: keys.map((key) => ({
          ref: { file: probeOf(key), exportName: 'Probe' },
          name: key,
          unresolvedImports: [],
        })),
        tailwind: false,
      },
      { post: (message) => posted.push(message) },
      await loadPackages(packagesOf(modules)),
    );
    const failed = keys.filter(
      (key) => loader.component({ file: probeOf(key), exportName: 'Probe' }).kind !== 'component',
    );
    expect(failed).toEqual(['ui/calendar.tsx']);
    expect(posted).toEqual([
      expect.objectContaining({
        path: 'src/components/ui/calendar.tsx',
        message: "Cannot find module '@daypicker/react'",
      }),
    ]);
    const accordion = loader.component({ file: probeOf('ui/accordion.tsx'), exportName: 'Probe' });
    expect(accordion).toMatchObject({
      component: { AccordionTrigger: expect.any(Function) as unknown },
    });
  }, 30_000);
});

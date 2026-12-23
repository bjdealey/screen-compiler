import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const source = (file: string) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');

const schemaModules = fs
  .readdirSync(new URL('.', import.meta.url))
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && file !== 'zodConfig.ts')
  .filter((file) => /from 'zod'/.test(source(`./${file}`)));

describe('the Zod setting for a policy without unsafe-eval', () => {
  it('turns the JIT, and with it the eval probe, off', async () => {
    await import('./zodConfig.ts');

    expect(z.config().jitless).toBe(true);
  });

  // Zod tries `new Function` when an object schema is built, so the setting has to come first.
  it('is the first import of every module that builds a schema', () => {
    const firstImports = schemaModules.map((file) => [
      file,
      /^import .*$/m.exec(source(`./${file}`))?.[0],
    ]);

    expect(firstImports).toEqual(
      ['api.ts', 'messages.ts', 'project.ts', 'props.ts'].map((file) => [
        file,
        "import './zodConfig.ts';",
      ]),
    );
  });
});

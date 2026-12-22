import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AnalyzeRequest } from '@screen-compiler/shared';

const FIXTURES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../fixtures/components',
);

/** The fixture components as the owner's upload would send them: under `src/components/`. */
export function fixtureRequest(): AnalyzeRequest {
  const request: AnalyzeRequest = {
    files: [],
    assetPaths: [],
    aliases: [{ prefix: '@/', target: 'src/' }],
  };
  const walk = (dir: string, prefix: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const appPath = `${prefix}/${entry.name}`;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, appPath);
      } else if (/\.tsx?$/.test(entry.name)) {
        request.files.push({
          kind: 'source',
          path: appPath,
          content: fs.readFileSync(full, 'utf8'),
        });
      } else if (entry.name.endsWith('.css')) {
        request.files.push({ kind: 'css', path: appPath, content: fs.readFileSync(full, 'utf8') });
      } else if (!entry.name.endsWith('.md')) {
        request.assetPaths.push(appPath);
      }
    }
  };
  walk(FIXTURES, 'src/components');
  return request;
}

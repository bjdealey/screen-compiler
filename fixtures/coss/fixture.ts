import fs from 'node:fs';
import path from 'node:path';
import { compileModules } from '../../apps/api/src/analyze/modules.ts';
import { missingCossFiles } from '../../apps/web/src/coss/missing.ts';
import type { CossRegistry } from '../../apps/web/src/coss/registry.ts';
import {
  defaultSettings,
  screenSchema,
  type ProjectSettings,
  type Screen,
  type TextFile,
} from '../../packages/shared/src/index.ts';

const dir = import.meta.dirname;

/** The editor's copy of coss. */
export const cossRegistry = JSON.parse(
  fs.readFileSync(path.join(dir, '../../apps/web/src/coss/registry.json'), 'utf8'),
) as CossRegistry;

/**
 * The project the owner has after pasting the particles in `components/` and pressing the button in
 * the library's coss notice: the particles, the coss files they need, and coss's theme.
 */
export function cossFixture(): { files: TextFile[]; screen: Screen; settings: ProjectSettings } {
  const settings = defaultSettings();
  const particles = fs
    .readdirSync(path.join(dir, 'components'))
    .sort()
    .map((name): TextFile => {
      const content = fs.readFileSync(path.join(dir, 'components', name), 'utf8');
      return { kind: 'source', path: `src/components/${name}`, content };
    });
  const { aliases } = settings;
  const modules = compileModules({ files: particles, assetPaths: [], aliases });
  const missing = missingCossFiles({ files: particles, aliases }, modules, cossRegistry);
  return {
    files: [
      ...particles,
      ...missing.files.flatMap((file) => (file.kind === 'asset' ? [] : [file])),
      { kind: 'css', path: 'src/index.css', content: cossRegistry.theme },
    ],
    screen: screenSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, 'screen.json'), 'utf8'))),
    settings,
  };
}

// Builds the fixture app with Vite: node fixtures/app/build.mjs
//
// It copies fixtures/components to src/components (the app path the screens import from), writes
// each fixture screen's export to src/screens, then runs `vite build` into dist. The export is the
// file the API's /api/export writes, so the build checks what the owner would get. The coss fixture
// is a second app, in coss/: its theme restyles the whole page.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { screenFile } from '../../apps/api/src/export/screenFile.ts';
import {
  defaultSettings,
  screenComponentName,
  screenSchema,
} from '../../packages/shared/src/index.ts';
import { cossFixture } from '../coss/fixture.ts';

const appDir = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(appDir, '..');

/** The fixture screens, parsed. */
export function fixtureScreens() {
  const dir = path.join(fixturesDir, 'screens');
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => {
      const screen = screenSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')));
      return { file: name, screen, exportName: screenComponentName(screen.name) };
    });
}

/** Writes src/components and src/screens. Returns the export file written for each screen. */
export async function writeSources() {
  const components = path.join(appDir, 'src/components');
  fs.rmSync(components, { recursive: true, force: true });
  fs.cpSync(path.join(fixturesDir, 'components'), components, {
    recursive: true,
    // Broken.tsx is a deliberate syntax error, for the analyzer.
    filter: (source) => path.basename(source) !== 'Broken.tsx',
  });

  const screens = path.join(appDir, 'src/screens');
  fs.rmSync(screens, { recursive: true, force: true });
  fs.mkdirSync(screens, { recursive: true });
  const written = [];
  for (const { screen } of fixtureScreens()) {
    const file = await screenFile(defaultSettings(), screen);
    fs.writeFileSync(path.join(appDir, file.path), file.content);
    written.push(file);
  }
  return written;
}

/** Writes the coss fixture's files and its screen's export to coss/src, an app of its own. */
export async function writeCossSources() {
  const { files, screen, settings } = cossFixture();
  const exported = await screenFile(settings, screen);
  for (const folder of ['components', 'lib', 'hooks', 'screens', 'index.css']) {
    fs.rmSync(path.join(appDir, 'coss/src', folder), { recursive: true, force: true });
  }
  for (const file of [...files, exported]) {
    const target = path.join(appDir, 'coss', file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content);
  }
}

/** Writes the sources and builds them into fixtures/app/dist, the coss app into dist/coss. */
export async function buildFixtureApp() {
  await writeSources();
  await writeCossSources();
  await build({ root: appDir, logLevel: 'warn' });
  const coss = path.join(appDir, 'coss');
  await build({
    root: coss,
    configFile: path.join(appDir, 'vite.config.mjs'),
    base: './',
    resolve: { alias: { '@': path.join(coss, 'src') } },
    build: { outDir: path.join(appDir, 'dist/coss'), emptyOutDir: false },
    logLevel: 'warn',
  });
  return path.join(appDir, 'dist');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`built ${await buildFixtureApp()}`);
}

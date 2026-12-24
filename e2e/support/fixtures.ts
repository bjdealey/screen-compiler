import fs from 'node:fs';
import path from 'node:path';
import { cossFixture } from '../../fixtures/coss/fixture.ts';
import {
  defaultSettings,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  screenComponentName,
  screenSchema,
  type AnalyzeRequest,
  type LayoutNode,
  type Project,
  type ProjectFile,
  type Screen,
} from '../../packages/shared/src/index.ts';

const root = path.resolve(import.meta.dirname, '../../fixtures');

/** The components the fixture screens are built from. */
export const COMPONENTS_DIR = path.join(root, 'components');
/** The 50-file fixture that analysis is timed on. */
export const LARGE_DIR = path.join(root, 'large');

const MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

export interface FixtureScreen {
  file: string;
  screen: Screen;
  /** The name of the export's component, which the fixture app is asked for. */
  exportName: string;
}

export function fixtureScreens(): FixtureScreen[] {
  const dir = path.join(root, 'screens');
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((file) => {
      const screen = screenSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
      return { file, screen, exportName: screenComponentName(screen.name) };
    });
}

/** A folder's files, as they are after uploading it into the default components folder. */
export function readFixtureFiles(dir: string): ProjectFile[] {
  const files: ProjectFile[] = [];
  const walk = (folder: string, prefix: string): void => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const appPath = `${prefix}/${entry.name}`;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        walk(full, appPath);
      } else if (/\.tsx?$/.test(entry.name)) {
        files.push({ kind: 'source', path: appPath, content: fs.readFileSync(full, 'utf8') });
      } else if (entry.name.endsWith('.css')) {
        files.push({ kind: 'css', path: appPath, content: fs.readFileSync(full, 'utf8') });
      } else {
        const mime = MIME[path.extname(entry.name)] ?? 'application/octet-stream';
        const data = fs.readFileSync(full).toString('base64');
        files.push({ kind: 'asset', path: appPath, dataUrl: `data:${mime};base64,${data}` });
      }
    }
  };
  walk(dir, 'src/components');
  return files;
}

/** The project the owner would have after uploading fixtures/components and building the screens. */
export function fixtureProject(screens: Screen[]): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Fixtures',
    settings: defaultSettings(),
    files: readFixtureFiles(COMPONENTS_DIR),
    screens,
  };
}

/** The project the owner has after pasting coss's particles and adding the files they need. */
export function cossProject(): { project: Project; screen: Screen; exportName: string } {
  const { files, screen, settings } = cossFixture();
  return {
    project: {
      format: PROJECT_FORMAT,
      version: PROJECT_VERSION,
      name: 'Coss',
      settings,
      files,
      screens: [screen],
    },
    screen,
    exportName: screenComponentName(screen.name),
  };
}

/** The body of POST /api/analyze for these files. An asset's data never goes to the API. */
export function analyzeRequest(files: ProjectFile[]): AnalyzeRequest {
  return {
    files: files.filter((file) => file.kind !== 'asset'),
    assetPaths: files.filter((file) => file.kind === 'asset').map((file) => file.path),
    aliases: defaultSettings().aliases,
  };
}

function countNodes(node: LayoutNode): number {
  const children = Array.isArray(node.children) ? node.children : [];
  return children.reduce((total, child) => total + countNodes(child), 1);
}

/** The screen with the most nodes. */
export function largestScreen(screens: Screen[]): Screen {
  const [first] = [...screens].sort((a, b) => countNodes(b.root) - countNodes(a.root));
  if (first === undefined) throw new Error('there are no screens');
  return first;
}

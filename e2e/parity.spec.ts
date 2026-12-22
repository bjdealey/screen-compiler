import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import {
  defaultSettings,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  screenComponentName,
  screenSchema,
  serializeProject,
  type Project,
  type ProjectFile,
  type Screen,
} from '../packages/shared/src/index.ts';
import { answerAnalysis } from './support/analyzeRoute.ts';
import { comparePngs, MAX_DIFFERING_RATIO, type PixelComparison } from './support/pixels.ts';

// Visual parity (spec: Testing Strategy). Each fixture screen is shown in the editor's clean
// preview, and its export, built into fixtures/app with Vite, is shown at the same frame size.
// The screenshots must match to within 0.1% of pixels. That covers what the markup parity test
// can't see: global CSS, CSS modules, Tailwind, images, fonts and `100vh`.

const root = path.resolve(import.meta.dirname, '..');
const fixtures = path.join(root, 'fixtures');
const APP_BUILD = path.join(fixtures, 'app', 'build.mjs');
const APP_DIST = path.join(fixtures, 'app', 'dist');

/** Time for the preview's Tailwind runtime, images and fonts to settle, and the API to analyze. */
const SETTLE_MS = 20_000;

/**
 * A screen that uses an outside package can't match: the preview can't run a package that wasn't
 * uploaded, so it draws a labelled placeholder where the export draws the component. The markup
 * parity test covers it with a stand-in for the package. Here the placeholder is what's checked.
 */
const OUTSIDE_PACKAGE_SCREENS = new Set(['outside-package.json']);

const MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

interface FixtureScreen {
  file: string;
  screen: Screen;
  /** The name of the export's component, which the fixture app is asked for. */
  exportName: string;
}

function fixtureScreens(): FixtureScreen[] {
  const dir = path.join(fixtures, 'screens');
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((file) => {
      const screen = screenSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
      return { file, screen, exportName: screenComponentName(screen.name) };
    });
}

/** The project the owner would have after uploading fixtures/components and building the screens. */
function fixtureProject(screens: Screen[]): Project {
  const files: ProjectFile[] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const appPath = `${prefix}/${entry.name}`;
      const full = path.join(dir, entry.name);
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
  walk(path.join(fixtures, 'components'), 'src/components');
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Fixtures',
    settings: defaultSettings(),
    files,
    screens,
  };
}

/** Serves the built fixture app, as any static host would. */
function serveDirectory(dir: string): Promise<http.Server> {
  const types: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
  };
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    const file = path.join(dir, pathname === '/' ? 'index.html' : pathname);
    if (!file.startsWith(dir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'text/plain' });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Waits until the page's fonts are loaded and every image is decoded. */
const settle = async (): Promise<void> => {
  await document.fonts.ready;
  await Promise.all(Array.from(document.images, (image) => image.decode().catch(() => undefined)));
};

/** Opens the fixture project in the editor and shows `screen` in the clean preview. */
async function openCleanPreview(page: Page, projectFile: string, screen: Screen): Promise<Locator> {
  await answerAnalysis(page);
  await page.goto('/');
  await page.getByLabel('Project file').setInputFiles(projectFile);
  await page.getByRole('button', { name: screen.name, exact: true }).click();
  const toggle = page.getByRole('button', { name: 'Clean preview' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  return page.locator('iframe[title="Screen preview"]');
}

/** What the clean preview shows now, as a PNG, or why it isn't ready to be looked at. */
async function previewShot(frameElement: Locator, size: Screen['frame']): Promise<Buffer> {
  const box = await frameElement.boundingBox();
  // The frame is drawn at scale 1 only when the canvas is wide enough for it.
  if (box?.width !== size.width || box.height !== size.height) {
    throw new Error(`the preview frame is ${box?.width} x ${box?.height}, not drawn at scale 1`);
  }
  const frame = await (await frameElement.elementHandle())?.contentFrame();
  if (!frame) throw new Error('the preview frame has no page yet');
  await frame.evaluate(settle);
  const state = await frame.evaluate(() => ({
    children: document.getElementById('root')?.childElementCount ?? 0,
    fallbacks: document.querySelectorAll(
      '[data-placeholder], [data-render-error], [data-missing-component]',
    ).length,
  }));
  if (state.children === 0) throw new Error('the preview has not drawn the screen yet');
  if (state.fallbacks > 0) throw new Error('the preview drew a placeholder or an error');
  return frameElement.screenshot({ animations: 'disabled', caret: 'hide' });
}

/** What the export's page shows now, as a PNG, in a viewport the size of the frame. */
async function exportShot(page: Page): Promise<Buffer> {
  await page.evaluate(settle);
  const missing = await page.locator('[data-missing-screen]').count();
  if (missing > 0) throw new Error('the fixture app has no such screen');
  return page.screenshot({ animations: 'disabled', caret: 'hide' });
}

type Attempt =
  { comparison: PixelComparison; expected: Buffer; actual: Buffer } | { error: string };

async function attemptOnce(
  shoot: () => Promise<{ expected: Buffer; actual: Buffer }>,
): Promise<Attempt> {
  try {
    const { expected, actual } = await shoot();
    return { comparison: comparePngs(expected, actual), expected, actual };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Takes both screenshots again until they match or time runs out: the preview's Tailwind runtime
 * and the browser's image and font loading finish a little after the first paint. Returns the last
 * comparison, or the last reason a screenshot couldn't be taken.
 */
async function compareUntilMatch(
  shoot: () => Promise<{ expected: Buffer; actual: Buffer }>,
  timeoutMs = SETTLE_MS,
): Promise<Attempt> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const attempt = await attemptOnce(shoot);
    const matched = 'comparison' in attempt && attempt.comparison.ratio <= MAX_DIFFERING_RATIO;
    if (matched || Date.now() >= deadline) return attempt;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function attach(info: TestInfo, name: string, body: Buffer): Promise<void> {
  await info.attach(name, { body, contentType: 'image/png' });
}

async function newPage(browser: Browser, viewport: { width: number; height: number }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  return { context, page: await context.newPage() };
}

// Text is anti-aliased differently in a layer of its own (the editor draws the preview frame in one)
// than on a page. Plain grayscale text and no hinting make the two the same on every platform.
test.use({ launchOptions: { args: ['--disable-lcd-text', '--font-render-hinting=none'] } });

const screens = fixtureScreens();
let server: http.Server;
let appUrl: string;
let projectFile: string;

test.beforeAll(async () => {
  execFileSync(process.execPath, [APP_BUILD], { cwd: root, stdio: 'inherit' });
  server = await serveDirectory(APP_DIST);
  appUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  projectFile = test.info().outputPath('fixtures.screens.json');
  fs.mkdirSync(path.dirname(projectFile), { recursive: true });
  fs.writeFileSync(projectFile, serializeProject(fixtureProject(screens.map((s) => s.screen))));
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('there are fixture screens to compare', () => {
  expect(screens.length).toBeGreaterThan(0);
});

for (const { file, screen, exportName } of screens) {
  if (OUTSIDE_PACKAGE_SCREENS.has(file)) continue;

  test(`${file}: the export matches the clean preview to within 0.1% of pixels`, async ({
    browser,
  }, info) => {
    test.setTimeout(90_000);
    const editor = await newPage(browser, { width: 2200, height: 1400 });
    const app = await newPage(browser, screen.frame);
    try {
      const frameElement = await openCleanPreview(editor.page, projectFile, screen);
      await app.page.goto(`${appUrl}/?screen=${exportName}`);

      const result = await compareUntilMatch(async () => ({
        expected: await previewShot(frameElement, screen.frame),
        actual: await exportShot(app.page),
      }));
      if ('error' in result) throw new Error(result.error);
      const { comparison, expected, actual } = result;
      if (comparison.ratio > MAX_DIFFERING_RATIO) {
        await attach(info, `${file}-preview.png`, expected);
        await attach(info, `${file}-export.png`, actual);
        await attach(info, `${file}-diff.png`, comparison.diffPng);
      }
      expect(comparison.sameSize).toBe(true);
      expect(
        comparison.ratio,
        `${comparison.differing} of ${comparison.total} pixels differ`,
      ).toBeLessThanOrEqual(MAX_DIFFERING_RATIO);
    } finally {
      await editor.context.close();
      await app.context.close();
    }
  });
}

test('a screen with an outside package shows a placeholder in the preview, so it is not compared', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const outside = screens.filter(({ file }) => OUTSIDE_PACKAGE_SCREENS.has(file));
  expect(outside.length).toBeGreaterThan(0);
  const editor = await newPage(browser, { width: 2200, height: 1400 });
  try {
    for (const { screen } of outside) {
      const frameElement = await openCleanPreview(editor.page, projectFile, screen);
      const frame = (await (await frameElement.elementHandle())?.contentFrame()) ?? null;
      expect(frame).not.toBeNull();
      await expect
        .poll(async () => frame?.locator('[data-placeholder]').count(), { timeout: SETTLE_MS })
        .toBeGreaterThan(0);
    }
  } finally {
    await editor.context.close();
  }
});

test('a difference between the export and the preview is found', async ({ browser }) => {
  test.setTimeout(90_000);
  const [first] = screens.filter(({ file }) => !OUTSIDE_PACKAGE_SCREENS.has(file));
  if (first === undefined) throw new Error('no fixture screens');
  const editor = await newPage(browser, { width: 2200, height: 1400 });
  const app = await newPage(browser, first.screen.frame);
  try {
    // The same flow as the parity tests above: the preview against the export.
    const frameElement = await openCleanPreview(editor.page, projectFile, first.screen);
    await app.page.goto(`${appUrl}/?screen=${first.exportName}`);
    const shoot = async () => ({
      expected: await previewShot(frameElement, first.screen.frame),
      actual: await exportShot(app.page),
    });

    const before = await compareUntilMatch(shoot);
    if ('error' in before) throw new Error(before.error);
    expect(before.comparison.ratio).toBeLessThanOrEqual(MAX_DIFFERING_RATIO);

    // What a different layout would do: the whole exported screen moves 8 px.
    await app.page.addStyleTag({ content: '#root { margin-left: 8px; }' });
    const after = await compareUntilMatch(shoot, 3000);
    if ('error' in after) throw new Error(after.error);
    expect(after.comparison.sameSize).toBe(true);
    expect(after.comparison.ratio).toBeGreaterThan(MAX_DIFFERING_RATIO);
  } finally {
    await editor.context.close();
    await app.context.close();
  }
});

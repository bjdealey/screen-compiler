import fs from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { COMPONENTS_DIR } from './support/fixtures.ts';

// What the editor specs do to the product, all through its own controls.

/** Room for the three columns and a phone frame drawn at scale 1. */
export const EDITOR_VIEWPORT = { width: 1440, height: 1000 };

/** The names fixtures/components exports, as fixtures/README.md lists them, in sorted order. */
export const FIXTURE_COMPONENTS = [
  'Alpha',
  'Avatar',
  'Banner',
  'Beta',
  'Broken',
  'Button',
  'Card',
  'Chart',
  'Counter',
  'Divider',
  'Frame',
  'Gamma',
  'Greeting',
  'Heading',
  'Pill',
  'Profile',
  'RenderList',
  'Schedule',
  'Stack',
  'Tag',
  'TypeOnly',
  'Wrapper',
];

/**
 * The layers outline of the screen the specs build: each row's depth and label. A column (the
 * screen) holds a row of three components, and a card holding one more in its children slot.
 */
export const BUILT_OUTLINE = [
  '1 Screen',
  '2 Group (row)',
  '3 Heading',
  '3 Greeting',
  '3 Button',
  '2 Card',
  '3 Button',
];

export const library = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'Library' });
export const layers = (page: Page): Locator => page.getByRole('complementary', { name: 'Layers' });
export const inspector = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'Inspector' });
export const rows = (page: Page): Locator =>
  layers(page).getByRole('tree', { name: 'Layer outline' }).getByRole('treeitem');
export const canvasBoxes = (page: Page): Locator => page.locator('.canvas-overlay-box');
export const preview = (page: Page) => page.frameLocator('iframe[title="Screen preview"]');

export async function outline(page: Page): Promise<string[]> {
  return rows(page).evaluateAll((items) =>
    items.map((item) => `${item.getAttribute('aria-level')} ${item.textContent}`),
  );
}

export async function componentNames(page: Page): Promise<string[]> {
  const names = await library(page)
    .locator('[data-component]')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-component') ?? ''));
  return names.sort();
}

/** Uploads fixtures/components as a folder, and waits for the analysis to list its components. */
export async function uploadFixtures(page: Page): Promise<void> {
  await library(page).getByRole('button', { name: 'Upload', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add files to the project' });
  await dialog.getByLabel('Upload a folder').setInputFiles(COMPONENTS_DIR);
  await expect(dialog.getByRole('status')).toHaveText(/^Added \d+ files\.$/);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => componentNames(page), { timeout: 30_000 }).toEqual(FIXTURE_COMPONENTS);
}

/** A point of a box, as fractions of its width and height. */
export interface Point {
  x: number;
  y: number;
}

/**
 * Drags a component from the library to a point of the node shown in layers row `row`, or, with no
 * row, to the middle of the frame. Then waits for the canvas to have drawn the new node.
 */
export async function dragOntoCanvas(
  page: Page,
  component: string,
  row: number | null,
  at: Point = { x: 0.5, y: 0.5 },
): Promise<void> {
  const before = await rows(page).count();
  await expect(canvasBoxes(page)).toHaveCount(before);
  const canvas = page.getByTestId('canvas-drop');
  const frame = await canvas.boundingBox();
  let target = frame;
  if (row !== null) {
    const id = await rows(page).nth(row).getAttribute('data-node-id');
    target = await page.locator(`.canvas-overlay-box[data-node-id="${id}"]`).boundingBox();
  }
  if (!frame || !target) throw new Error('the canvas has no box to drop on');
  await library(page)
    .locator(`[data-component="${component}"]`)
    .dragTo(canvas, {
      sourcePosition: { x: 8, y: 8 },
      targetPosition: {
        x: target.x - frame.x + target.width * at.x,
        y: target.y - frame.y + target.height * at.y,
      },
    });
  await expect(rows(page)).toHaveCount(before + 1);
  await expect(canvasBoxes(page)).toHaveCount(before + 1);
}

/**
 * Builds BUILT_OUTLINE on a new screen by dragging components onto the canvas. The row is a group
 * made around the first of its components (Ctrl+G), then turned into a row in the inspector.
 */
export async function buildByDragging(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New screen' }).click();
  await expect(rows(page)).toHaveCount(1);

  await dragOntoCanvas(page, 'Card', null);
  await dragOntoCanvas(page, 'Button', 1);
  // The top edge of the card: before it, in the screen's column.
  await dragOntoCanvas(page, 'Heading', 1, { x: 0.5, y: 0.04 });
  await expect.poll(() => outline(page)).toEqual(['1 Screen', '2 Heading', '2 Card', '3 Button']);

  await rows(page).nth(1).press('Control+g');
  await inspector(page).getByLabel('Direction').selectOption('row');
  await expect(rows(page).nth(1)).toHaveText('Group (row)');
  await expect(canvasBoxes(page)).toHaveCount(5);

  // The right half of the last component of the row: after it.
  await dragOntoCanvas(page, 'Greeting', 2, { x: 0.8, y: 0.5 });
  await dragOntoCanvas(page, 'Button', 3, { x: 0.8, y: 0.5 });
  await expect.poll(() => outline(page)).toEqual(BUILT_OUTLINE);
}

/** Downloads the project from the project menu and returns the file's text. */
export async function downloadProject(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download project' }).click(),
  ]);
  return fs.readFileSync(await download.path(), 'utf8');
}

/** The text saved under key `project` in database screen-compiler, or null. */
export async function savedProject(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      new Promise<string | null>((resolve, reject) => {
        const open = indexedDB.open('screen-compiler');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const get = db.transaction('kv').objectStore('kv').get('project');
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            db.close();
            resolve((get.result as string | undefined) ?? null);
          };
        };
      }),
  );
}

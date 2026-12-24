import { expect, test, type Frame, type Page } from '@playwright/test';
import {
  BUILT_OUTLINE,
  buildByDragging,
  canvasBoxes,
  componentNames,
  downloadProject,
  EDITOR_VIEWPORT,
  FIXTURE_COMPONENTS,
  inspector,
  layers,
  library,
  outline,
  preview,
  rows,
  savedProject,
  uploadFixtures,
} from './helpers.ts';

// Building a screen in the editor (spec: Success Criteria 1, 3, 4 and 7), against the whole
// product: the fixture folder is analyzed and the screen exported by the real API.

test.use({ viewport: EDITOR_VIEWPORT });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('uploading fixtures/components lists every component', async ({ page }) => {
  await uploadFixtures(page);
  expect(await componentNames(page)).toEqual(FIXTURE_COMPONENTS);
  await expect(library(page).getByRole('list', { name: 'Files' })).toContainText(
    'src/components/styles/tailwind.css',
  );
});

test('a screen is built by dragging, exports with no errors, and a reload restores it exactly', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await uploadFixtures(page);
  await buildByDragging(page);

  // The card is the sixth row. Its new title reaches the frame and the export.
  await rows(page).nth(5).click();
  await inspector(page).getByRole('textbox', { name: 'title' }).fill('Account');
  await expect(preview(page).getByRole('heading', { name: 'Account' })).toBeVisible();

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export Screen 1' });
  await expect(dialog.getByRole('status')).toHaveText('Export ready.', { timeout: 30_000 });
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.locator('[data-severity="error"]')).toHaveCount(0);
  const code = dialog.getByRole('region', { name: 'Exported code' });
  await expect(code).toContainText('export function Screen1Screen()');
  await expect(code).toContainText('"Account"');
  const exported = await code.textContent();
  await dialog.getByRole('button', { name: 'Close' }).click();

  const before = await downloadProject(page);
  await expect.poll(() => savedProject(page), { timeout: 5000 }).toBe(before);

  await page.reload();
  await expect.poll(() => outline(page), { timeout: 30_000 }).toEqual(BUILT_OUTLINE);
  await expect.poll(() => componentNames(page)).toEqual(FIXTURE_COMPONENTS);
  await expect(preview(page).getByRole('heading', { name: 'Account' })).toBeVisible({
    timeout: 30_000,
  });
  expect(await downloadProject(page)).toBe(before);

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Exported code' })).toHaveText(exported ?? '', {
    timeout: 30_000,
  });
});

/**
 * Picks the component to add, from the focused select, with the keys a select takes: Home for the
 * first option, then down to the one wanted.
 */
async function chooseByKeyboard(page: Page, component: string): Promise<void> {
  const select = layers(page).getByRole('combobox', { name: 'Component to add' });
  await expect(select).toBeFocused();
  const names = await select.locator('option').allTextContents();
  await page.keyboard.press('Home');
  for (let i = 0; i < names.indexOf(component); i += 1) await page.keyboard.press('ArrowDown');
  await expect(select.locator('option:checked')).toHaveText(component);
}

/** From the "Add group" button: Tab to the component select, pick, Tab to "Add component". */
async function addByKeyboard(page: Page, component: string): Promise<void> {
  await expect(layers(page).getByRole('button', { name: 'Add group' })).toBeFocused();
  await page.keyboard.press('Tab');
  await chooseByKeyboard(page, component);
  await page.keyboard.press('Tab');
  await expect(layers(page).getByRole('button', { name: 'Add component' })).toBeFocused();
  await page.keyboard.press('Enter');
}

test('the same arrangement is built using only the keyboard in the layers panel', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await uploadFixtures(page);
  await page.getByRole('button', { name: 'New screen' }).press('Enter');
  const addGroup = layers(page).getByRole('button', { name: 'Add group' });

  await addGroup.press('Enter');
  await inspector(page).getByLabel('Direction').press('r');
  await expect(rows(page).nth(1)).toHaveText('Group (row)');

  // Into the selected group, then after each new component in turn.
  for (const component of ['Heading', 'Greeting', 'Button', 'Card']) {
    await addGroup.focus();
    await addByKeyboard(page, component);
  }
  // The card landed in the row: Tab to it in the tree, and Shift+Tab lifts it out.
  await page.keyboard.press('Tab');
  await expect(rows(page).nth(5)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(rows(page).nth(5)).toHaveAttribute('aria-level', '2');

  // Escape goes back to the buttons; the card is still selected, so this goes into its slot.
  await page.keyboard.press('Escape');
  await addByKeyboard(page, 'Button');

  await expect.poll(() => outline(page)).toEqual(BUILT_OUTLINE);
  await expect(canvasBoxes(page)).toHaveCount(BUILT_OUTLINE.length);
});

/**
 * Notes, in the preview frame, when each new text of the screen is about to be painted, as a time
 * that can be compared with one taken in the editor's page.
 */
async function watchFrame(frame: Frame): Promise<void> {
  await frame.evaluate(() => {
    const painted: Record<string, number> = {};
    Object.assign(window, { painted });
    const root = document.getElementById('root')!;
    new MutationObserver(() => {
      const text = root.textContent ?? '';
      requestAnimationFrame(() => {
        painted[text] ??= performance.timeOrigin + performance.now();
      });
    }).observe(root, { subtree: true, childList: true, characterData: true });
  });
}

test('changing a text prop shows in the frame within 100 ms of the keystroke @verify', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await uploadFixtures(page);
  await page.getByRole('button', { name: 'New screen' }).click();
  await layers(page).getByRole('combobox', { name: 'Component to add' }).selectOption({
    label: 'Greeting',
  });
  await layers(page).getByRole('button', { name: 'Add component' }).click();
  await expect(preview(page).getByText('Hello, name')).toBeVisible({ timeout: 30_000 });

  const element = await page.locator('iframe[title="Screen preview"]').elementHandle();
  const frame = await element?.contentFrame();
  if (!frame) throw new Error('the preview frame has no page');
  await watchFrame(frame);
  await page.evaluate(() => {
    window.addEventListener(
      'keydown',
      (event) => Object.assign(window, { pressedAt: performance.timeOrigin + event.timeStamp }),
      { capture: true },
    );
  });

  const field = inspector(page).getByRole('textbox', { name: 'name' });
  await field.click();
  await field.press('End');
  let typed = 'name';
  const delays: number[] = [];
  for (const key of 'smith') {
    typed += key;
    await page.keyboard.press(key);
    const pressedAt = await page.evaluate(
      () => (window as unknown as { pressedAt: number }).pressedAt,
    );
    const handle = await frame.waitForFunction(
      (text) => (window as unknown as { painted: Record<string, number> }).painted[text],
      `Hello, ${typed}`,
    );
    delays.push(Number(await handle.jsonValue()) - pressedAt);
  }

  test.info().annotations.push({
    type: 'keystroke to frame, ms',
    description: delays.map((ms) => ms.toFixed(1)).join(', '),
  });
  expect(delays).toHaveLength(5);
  // A time before its keystroke would mean the two pages' clocks can't be compared.
  expect(Math.min(...delays)).toBeGreaterThan(0);
  expect(Math.max(...delays)).toBeLessThan(100);
});

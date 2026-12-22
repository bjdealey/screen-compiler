import { expect, test, type Page } from '@playwright/test';
import {
  BUILT_OUTLINE,
  buildByDragging,
  componentNames,
  downloadProject,
  EDITOR_VIEWPORT,
  FIXTURE_COMPONENTS,
  outline,
  preview,
  rows,
  savedProject,
  uploadFixtures,
} from './helpers.ts';

// Keeping a project (spec: Success Criterion 7): as a downloaded file, and in the browser, where
// only one tab may write it.

test.use({ viewport: EDITOR_VIEWPORT });

const screenButton = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function renameScreen(page: Page, from: string, to: string): Promise<void> {
  await page.getByRole('button', { name: `Rename ${from}`, exact: true }).click();
  await page.getByLabel(`New name for ${from}`).fill(to);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
}

test('a downloaded project opened in a fresh browser restores it exactly', async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await uploadFixtures(page);
  await buildByDragging(page);
  // Things that aren't the defaults: a second screen, a name and another frame size.
  await page.getByRole('button', { name: 'New screen' }).click();
  await renameScreen(page, 'Screen 2', 'Sign in');
  await page.getByRole('button', { name: 'Tablet 768 × 1024' }).click();
  const downloaded = await downloadProject(page);

  const context = await browser.newContext({ viewport: EDITOR_VIEWPORT });
  try {
    const fresh = await context.newPage();
    await fresh.goto('/');
    await expect(screenButton(fresh, 'Screen 1')).toHaveCount(0);
    await fresh.getByRole('button', { name: 'Project', exact: true }).click();
    await fresh.getByRole('button', { name: 'Open project…' }).click();
    const [chooser] = await Promise.all([
      fresh.waitForEvent('filechooser'),
      fresh.getByRole('button', { name: 'Choose a file to open' }).click(),
    ]);
    await chooser.setFiles({
      name: 'untitled.screens.json',
      mimeType: 'application/json',
      buffer: Buffer.from(downloaded),
    });

    await expect.poll(() => componentNames(fresh), { timeout: 30_000 }).toEqual(FIXTURE_COMPONENTS);
    await expect.poll(() => outline(fresh)).toEqual(BUILT_OUTLINE);
    await expect(preview(fresh).getByText('Hello, name')).toBeVisible({ timeout: 30_000 });
    expect(await downloadProject(fresh)).toBe(downloaded);
    await screenButton(fresh, 'Sign in').click();
    await expect(fresh.getByRole('button', { name: 'Tablet 768 × 1024' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  } finally {
    await context.close();
  }
});

test('a second tab opens read-only and can’t overwrite the first', async ({ context, page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New screen' }).click();
  await expect
    .poll(async () => (await savedProject(page)) ?? '', { timeout: 5000 })
    .toContain('Screen 1');

  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByText(/open for editing in another tab/)).toBeVisible();
  await expect(second.locator('.editor-body')).toHaveAttribute('inert', '');
  await expect(second.getByRole('button', { name: 'Project', exact: true })).toBeDisabled();

  // The first tab goes on editing, so the second one now shows an older project.
  await renameScreen(page, 'Screen 1', 'Kept');
  await expect
    .poll(async () => (await savedProject(page)) ?? '', { timeout: 5000 })
    .toContain('Kept');
  const kept = await savedProject(page);

  // Trying to edit in the second tab changes nothing: its controls don't take the click.
  await second.getByRole('button', { name: 'New screen' }).click({ force: true });
  await second.keyboard.press('Control+z');
  await expect(screenButton(second, 'Screen 2')).toHaveCount(0);
  // Nor does it write its older copy as it goes away.
  await second.reload();
  await expect(second.getByText(/open for editing in another tab/)).toBeVisible();
  expect(await savedProject(page)).toBe(kept);

  // Once the first tab closes, the second takes over from what the first saved.
  await page.close();
  await expect(second.getByText(/open for editing in another tab/)).toBeHidden();
  await expect(screenButton(second, 'Kept')).toBeVisible();
  await second.getByRole('button', { name: 'New screen' }).click();
  await expect(rows(second)).toHaveCount(1);
  await expect
    .poll(async () => (await savedProject(second)) ?? '', { timeout: 5000 })
    .toMatch(/Kept[\s\S]*Screen 1/);
});

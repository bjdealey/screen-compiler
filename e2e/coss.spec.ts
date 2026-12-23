import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { EDITOR_VIEWPORT, layers, library, outline, preview, rows } from './helpers.ts';

// Pasting coss ui's particles (spec/SPEC-coss-preview.md, Success Criteria 1, 4, 5, 7 and 9),
// against the whole product.

test.use({ viewport: EDITOR_VIEWPORT });

const PARTICLES = path.resolve(import.meta.dirname, '../fixtures/coss/components');
const particle = (name: string) => fs.readFileSync(path.join(PARTICLES, `${name}.tsx`), 'utf8');

const FALLBACKS =
  '[data-placeholder]:not([data-placeholder=""]), [data-render-error], [data-missing-component]';
const notice = (page: Page) => library(page).getByRole('group', { name: 'coss ui files' });

/** Pastes each source at the path the dialog offers, as an owner would. */
async function paste(page: Page, ...sources: string[]): Promise<void> {
  await library(page).getByRole('button', { name: 'Upload', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add files to the project' });
  for (const source of sources) {
    await dialog.getByLabel('Pasted source', { exact: true }).fill(source);
    await dialog.getByRole('button', { name: 'Add pasted file' }).click();
    await expect(dialog.getByRole('status')).toHaveText('Added 1 file.');
  }
  await dialog.getByRole('button', { name: 'Close' }).click();
}

/** Adds the component the picker calls `label` to the end of the screen. */
async function place(page: Page, label: string): Promise<void> {
  const picker = layers(page).getByLabel('Component to add');
  await expect(picker.getByRole('option', { name: label, exact: true })).toHaveCount(1, {
    timeout: 30_000,
  });
  await picker.selectOption({ label });
  const before = await rows(page).count();
  await rows(page).first().click();
  await layers(page).getByRole('button', { name: 'Add component' }).click();
  await expect(rows(page)).toHaveCount(before + 1);
}

/** The scripts the preview's frames have asked for since this was called, by file name. */
function previewScripts(page: Page): () => string[] {
  const names = new Set<string>();
  page.on('request', (request) => {
    if (request.resourceType() !== 'script' || request.frame() === page.mainFrame()) return;
    names.add(path.posix.basename(new URL(request.url()).pathname));
  });
  return () => [...names].sort();
}

test('a pasted particle works after one click, and a second paste keeps both', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'New screen' }).click();
  await paste(page, particle('p-accordion-1'));

  await expect(notice(page)).toContainText('accordion isn’t in the project.', { timeout: 30_000 });
  await expect(notice(page).getByRole('checkbox')).toBeChecked();
  // The label has the row beside the box: it once shared a column with the hint, a letter wide.
  const label = await notice(page).getByText('Also add coss’s theme').boundingBox();
  expect(label!.width).toBeGreaterThan(120);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

  await notice(page).getByRole('button', { name: 'Add 3 coss files' }).click();
  await expect(notice(page)).toContainText('npx shadcn@latest add @coss/accordion');
  await expect(library(page).getByRole('list', { name: 'Files' })).toContainText('src/index.css');
  await notice(page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice(page)).toHaveCount(0);

  await place(page, 'Particle');
  const title = preview(page).getByRole('button', { name: 'What is Base UI?' });
  await expect(title).toBeVisible({ timeout: 30_000 });
  // coss's `flex` and `font-medium`: Tailwind ran with the classes of its files.
  await expect(title).toHaveCSS('display', 'flex');
  await expect(title).toHaveCSS('font-weight', '500');
  await expect(preview(page).locator(FALLBACKS)).toHaveCount(0);

  await page.getByRole('button', { name: 'Clean preview' }).click();
  const answer = preview(page).getByText('Base UI is a library of high-quality unstyled');
  await expect(answer).toHaveCount(0);
  await title.click();
  await expect(answer).toBeVisible();
  await page.getByRole('button', { name: 'Clean preview' }).click();

  await paste(page, particle('p-tabs-1'));
  await notice(page).getByRole('button', { name: 'Add 2 coss files' }).click({ timeout: 30_000 });
  await place(page, 'Particle (Untitled-2)');
  expect(await outline(page)).toEqual([
    '1 Screen',
    '2 Particle (Untitled)',
    '2 Particle (Untitled-2)',
  ]);
  await expect(preview(page).getByRole('tab', { name: 'Tab 1' })).toBeVisible({ timeout: 30_000 });
  await expect(title).toBeVisible();
  await expect(preview(page).locator(FALLBACKS)).toHaveCount(0);
});

/** A script's name without the hash the build gives it. */
const chunkName = (file: string) => file.replace(/-[\w-]{8}\.js$/, '');

const PLAIN = 'export function Plain() {\n  return <p>plain</p>;\n}\n';
const JOINED =
  "import clsx from 'clsx';\nexport function Joined() {\n  return <p className={clsx('a', 'b')}>joined</p>;\n}\n";

test('the preview fetches only the packages a project uses', async ({ page }) => {
  test.setTimeout(90_000);
  const scripts = previewScripts(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'New screen' }).click();
  await paste(page, PLAIN);
  await place(page, 'Plain');
  await expect(preview(page).getByText('plain')).toBeVisible({ timeout: 30_000 });
  const without = scripts();
  // The preview, its React, and packages/shared (`src`).
  expect(without.map(chunkName)).toEqual(['preview', 'react', 'rolldown-runtime', 'src']);

  await paste(page, JOINED);
  await place(page, 'Joined');
  await expect(preview(page).locator('p.a.b')).toHaveText('joined', { timeout: 30_000 });
  const added = scripts().filter((name) => !without.includes(name));
  expect(added.map(chunkName)).toEqual(['clsx', 'packageLoaders']);
});

test('a package that can’t be fetched stops only the component that needs it', async ({ page }) => {
  test.setTimeout(90_000);
  await page.route('**/assets/clsx-*.js', (route) =>
    route.request().frame() === page.mainFrame() ? route.continue() : route.abort(),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'New screen' }).click();
  await paste(page, PLAIN, JOINED);
  await place(page, 'Plain');
  await place(page, 'Joined');
  await expect(preview(page).getByText('plain')).toBeVisible({ timeout: 30_000 });
  await expect(preview(page).locator('[data-render-error]')).toContainText(
    "The package 'clsx' couldn't be loaded",
  );
});

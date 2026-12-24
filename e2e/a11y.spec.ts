import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { serializeProject } from '../packages/shared/src/index.ts';
import { fixtureProject, fixtureScreens } from './support/fixtures.ts';

// Accessibility of the editor (CONSTRAINTS.md, spec/SPEC-editor-design.md). CI runs the untagged
// tests on every pull request; Verify runs the tagged one against staging.

/** Opens the fixture project on its Cards screen and selects the Greeting in it. */
async function openWithNodeSelected(page: Page) {
  const screens = fixtureScreens().map((fixture) => fixture.screen);
  await page.goto('/');
  await page.getByLabel('Project file').setInputFiles({
    name: 'fixtures.screens.json',
    mimeType: 'application/json',
    buffer: Buffer.from(serializeProject(fixtureProject(screens))),
  });
  await page.getByRole('button', { name: 'Cards', exact: true }).click();

  // The analysis is done when the library lists the components and the preview has drawn them.
  await expect(
    page.getByRole('list', { name: 'Components', exact: true }).getByText('Greeting', {
      exact: true,
    }),
  ).toBeVisible({ timeout: 30_000 });
  const node = page
    .getByRole('tree', { name: 'Layer outline' })
    .getByRole('treeitem', { name: /^Greeting/ });
  await node.click();
  await expect(node).toHaveAttribute('aria-selected', 'true');
  // The inspector shows the node's props, and the canvas marks it.
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toContainText('name');
  await expect(page.locator('.canvas-overlay-box[data-selected="true"]')).toHaveCount(1, {
    timeout: 30_000,
  });
}

/** The critical and serious violations axe finds on the page as it is now. */
async function blockingViolations(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.passes.length).toBeGreaterThan(0);
  return results.violations
    .filter((violation) => violation.impact === 'critical' || violation.impact === 'serious')
    .map(({ id, impact, help, nodes }) => ({
      id,
      impact,
      help,
      targets: nodes.map((n) => n.target.join(' ')),
    }));
}

test('the editor has no critical or serious axe violations with a project loaded and a node selected @verify', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openWithNodeSelected(page);
  expect(await blockingViolations(page)).toEqual([]);
});

test('axe finds nothing critical or serious in an empty project', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('There is no screen open.')).toBeVisible();
  expect(await blockingViolations(page)).toEqual([]);
});

test('axe finds nothing critical or serious with a node selected, or Settings, Upload or Export open', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await openWithNodeSelected(page);
  expect(await blockingViolations(page), 'a node selected').toEqual([]);

  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.click();
  await expect(page.getByRole('region', { name: 'Project settings' })).toBeVisible();
  // The list of stylesheets has controls of its own.
  await page.getByRole('radio', { name: 'Choose files' }).check();
  expect(await blockingViolations(page), 'Settings open').toEqual([]);
  await settings.click();

  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const upload = page.getByRole('dialog', { name: 'Add files to the project' });
  await expect(upload).toBeVisible();
  expect(await blockingViolations(page), 'Upload open').toEqual([]);
  await upload.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Exported code' })).toBeVisible({
    timeout: 30_000,
  });
  expect(await blockingViolations(page), 'Export open').toEqual([]);
});

test('at 1024 x 768 the page doesn’t scroll sideways and Export is in view', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1024, height: 768 });
  await openWithNodeSelected(page);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(1024);
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeInViewport({
    ratio: 1,
  });
  // The header is one row: its first and last items are level.
  const title = await page.getByRole('heading', { level: 1 }).boundingBox();
  const exported = await page.getByRole('button', { name: 'Export', exact: true }).boundingBox();
  expect(
    Math.abs(title!.y + title!.height / 2 - (exported!.y + exported!.height / 2)),
  ).toBeLessThan(8);
});

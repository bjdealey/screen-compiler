import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { serializeProject } from '../packages/shared/src/index.ts';
import { fixtureProject, fixtureScreens } from './support/fixtures.ts';

// Accessibility of the editor (CONSTRAINTS.md): Verify runs this against staging.

test('the editor has no critical or serious axe violations with a project loaded and a node selected @verify', async ({
  page,
}) => {
  test.setTimeout(90_000);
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

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.passes.length).toBeGreaterThan(0);
  const blocking = results.violations
    .filter((violation) => violation.impact === 'critical' || violation.impact === 'serious')
    .map(({ id, impact, help, nodes }) => ({
      id,
      impact,
      help,
      targets: nodes.map((n) => n.target.join(' ')),
    }));
  expect(blocking).toEqual([]);
});

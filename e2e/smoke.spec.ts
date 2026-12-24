import { expect, test } from '@playwright/test';

// @smoke specs run after every release against the live URL (scripts/smoke-web.mjs), so keep
// them fast and free of side effects: they run against production.
test('home page loads @smoke', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Screen Compiler');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

// The API is stateless and the project lives in this browser context, which is thrown away, so
// this leaves nothing behind.
test('the editor analyzes a small file with the live service @smoke', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await page.getByLabel('Path for pasted source').fill('src/components/SmokeCheck.tsx');
  await page
    .getByLabel('Pasted source', { exact: true })
    .fill(
      'export function SmokeCheck({ label }: { label: string }) {\n  return <p>{label}</p>;\n}\n',
    );
  await page.getByRole('button', { name: 'Add pasted file' }).click();

  // Components are listed only from the API's answer to the analysis.
  await expect(
    page.getByRole('list', { name: 'Props of SmokeCheck' }).getByRole('listitem'),
  ).toHaveText('label (required): string', { timeout: 30_000 });
});

// The editor's policy has no 'unsafe-eval'. An eval that is tried and caught still raises the
// event (and Firefox logs it as a console error), so nothing may try one.
test('loading the editor raises no security policy violation', async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { cspViolations: seen });
    document.addEventListener('securitypolicyviolation', (event) => {
      seen.push(`${event.violatedDirective} ${event.blockedURI} in ${event.sourceFile}`);
    });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  const violations = await page.evaluate(
    () => (window as unknown as { cspViolations: string[] }).cspViolations,
  );
  expect(violations).toEqual([]);
});

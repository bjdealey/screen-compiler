import { expect, test, type Page } from '@playwright/test';

/** The record under key `project` in database screen-compiler, object store kv. */
async function storedProject(page: Page): Promise<{ version: number; text: unknown }> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('screen-compiler');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const version = db.version;
          if (!db.objectStoreNames.contains('kv')) {
            db.close();
            resolve({ version, text: null });
            return;
          }
          const get = db.transaction('kv').objectStore('kv').get('project');
          get.onerror = () => reject(get.error);
          get.onsuccess = () => {
            db.close();
            resolve({ version, text: get.result ?? null });
          };
        };
      }),
  );
}

test('the project is saved to IndexedDB, comes back on reload, and a second tab is read-only', async ({
  context,
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New screen' }).click();
  await expect(page.getByRole('button', { name: 'Screen 1', exact: true })).toBeVisible();

  // Saved within a second, to database screen-compiler v1.
  await expect
    .poll(async () => String((await storedProject(page)).text), { timeout: 2000 })
    .toContain('Screen 1');
  expect((await storedProject(page)).version).toBe(1);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Screen 1', exact: true })).toBeVisible();

  // A second tab can't edit while the first holds the lock, and takes over when it closes.
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByText(/open for editing in another tab/)).toBeVisible();
  await expect(second.getByRole('button', { name: 'Screen 1', exact: true })).toBeVisible();
  await expect(second.locator('.editor-body')).toHaveAttribute('inert', '');

  await page.close();
  await expect(second.getByText(/open for editing in another tab/)).toBeHidden();
  await expect(second.locator('.editor-body')).not.toHaveAttribute('inert', '');
});

test('a saved project that can’t be read is kept, not replaced', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('screen-compiler', 1);
        open.onupgradeneeded = () => {
          if (!open.result.objectStoreNames.contains('kv')) open.result.createObjectStore('kv');
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const put = db
            .transaction('kv', 'readwrite')
            .objectStore('kv')
            .put('not json', 'project');
          put.onerror = () => reject(put.error);
          put.onsuccess = () => {
            db.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await expect(page.getByRole('link', { name: /Download the saved copy/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /new project/ })).toBeEnabled();
  expect((await storedProject(page)).text).toBe('not json');
});

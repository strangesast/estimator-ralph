/**
 * E2e test helper — utilities for clearing IndexedDB and loading sample data
 * in Playwright browser context.
 */

/**
 * Clear all IndexedDB databases in the browser context.
 * Call via page.evaluate() before each test.
 * @param {import('@playwright/test').Page} page
 */
export async function clearIndexedDB(page) {
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    for (const db of dbs) {
      if (db.name) {
        indexedDB.deleteDatabase(db.name);
      }
    }
  });
}

/**
 * Load sample data by clicking the app's 'Load Sample Data' button.
 * Assumes the app is already loaded on the page.
 * @param {import('@playwright/test').Page} page
 */
export async function loadSampleData(page) {
  // Navigate to projects page which has the Load Sample Data button
  await page.goto('/#/projects');
  const loadBtn = page.getByRole('button', { name: /load sample data/i });
  if (await loadBtn.isVisible()) {
    await loadBtn.click();
    // Wait for data to load
    await page.waitForTimeout(1000);
  }
}

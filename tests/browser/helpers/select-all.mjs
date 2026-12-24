import { expect } from './test.mjs';

/**
 * Select all of the page's text from the keys, as a person does who meant the
 * cells (Ctrl/⌘+A selects a page's text), and see that it is selected: what is
 * pressed next lies in the selection.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function selectAllText(page) {
  await page.evaluate(() => { document.activeElement?.blur?.(); });
  await page.keyboard.press('ControlOrMeta+a');
  expect(await page.evaluate(() => document.getSelection().isCollapsed), 'the page\'s text is selected').toBe(false);
}

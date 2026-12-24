/** New field from this one (Color by): press a row's button and choose from its menu. */

import { expect } from './test.mjs';

/**
 * @param {import('@playwright/test').Page} page
 * @param {'categorical'|'continuous'|'gene'} row
 * @param {string} item - What the item's words begin with ("Duplicate")
 * @returns {Promise<import('@playwright/test').Locator>} The row's button
 */
export async function newFieldFrom(page, row, item) {
  const button = page.locator(`#new-field-from-${row}`);
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('menu').getByRole('menuitem', { name: new RegExp(`^${item}`) }).click();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  return button;
}

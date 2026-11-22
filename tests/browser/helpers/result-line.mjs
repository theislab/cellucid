/**
 * An analysis's result line (`app/analysis/ui/components/result-line.js`):
 * the one status line under its Run, and what its (i) holds, read as a
 * person reads it: the line, then the (i) opened by a click, its table's
 * rows by their labels and its buttons.
 */
import { expect } from './test.mjs';

/** The line itself, in an analysis's panel. */
export const resultLine = panel => panel.locator('.analysis-result-line');

/**
 * Open the line's (i) and read its table: `facts` by label, `tip` the open popover (its buttons are in it), and
 * `close`, which closes it with Escape.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} panel
 */
export async function resultFacts(page, panel) {
  await panel.getByRole('button', { name: 'About the result shown' }).click();
  const tip = page.getByRole('dialog', { name: 'About the result shown' });
  await expect(tip).toBeVisible();
  const labels = await tip.locator('.analysis-result-facts dt').allTextContents();
  const values = await tip.locator('.analysis-result-facts dd').allTextContents();
  return {
    tip,
    facts: Object.fromEntries(labels.map((label, at) => [label, values[at]])),
    close: async () => {
      await page.keyboard.press('Escape');
      await expect(tip).toBeHidden();
    },
  };
}

/**
 * The status lines a panel shows under its Run, as they read: every status line after the Run row in the page's
 * order that is shown and says something. The interface's rule is one; the rest is behind its (i).
 *
 * @param {import('@playwright/test').Locator} panel
 * @returns {Promise<string[]>}
 */
export const linesUnderRun = panel => panel.evaluate(root => {
  const run = root.querySelector('.analysis-run-row');
  return [...root.querySelectorAll('.status-line, .analysis-chip')]
    .filter(line => run === null || (run.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
    .filter(line => !run?.contains(line) && line.getClientRects().length > 0 && line.textContent.trim() !== '')
    .map(line => line.textContent.trim());
});

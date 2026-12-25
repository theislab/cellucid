/**
 * Ligand and receptor inference (`app/compute/methods/liana.js`), walked as
 * a person meets it in the Ligand-receptor row, on 400 cells of four types
 * and the suite's own library (`tests/fixtures/library/`).
 *
 * - The form opens on the field that names the cell types; a list's size,
 *   license and download stand under its button, and the price names what
 *   is downloaded first; once it is here, the price is from the least the
 *   run takes.
 * - Fewer than two cell types with enough cells are refused with what to
 *   do, before a run.
 * - The result colors nothing, so the form does not ask to show it: its row
 *   says how many interactions there are, how many of the list's pairs the
 *   data hold, and which list it was.
 * - It stands beside a table the file already holds under LIANA's name, and
 *   a cell type renamed does not put it out of date.
 *
 * Every state is held to the interface's rule at the sidebar's narrowest
 * and widest widths (`helpers/compute-rows.mjs` `look`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLUSTERING_CELLS } from './helpers/compute-first-class.mjs';
import { act, expectPriced, look, openRows } from './helpers/compute-rows.mjs';
import { idle, openRow, resultsOf } from './helpers/compute-workflow.mjs';
import { expect, test } from './helpers/test.mjs';

/** 60 genes named as human ones: four of the six the library's list names. */
const MARKED = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compute-clustering-first-class.h5ad');

test('the ligands and receptors the cell types express together are ranked from a list of the library, and the result says what was found', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openRows(page, 'compute-communication', { file: MARKED, cells: CLUSTERING_CELLS });
  // The library is out of reach at first: said, and Run stays on, as pressing it is the next try.
  const library = '**/fixtures/library/**';
  await page.route(library, route => route.abort());
  const row = await openRow(page, 'ligand-receptor');
  const status = row.locator('.compute-status');
  const run = row.locator('.compute-run');
  await expect(status).toContainText('The library cannot be reached');
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'out-of-reach', 'ligand-receptor');
  await run.click();
  await idle(page);
  await expect(status).toContainText('The library cannot be reached');
  await expect(run).toBeEnabled();
  await page.unroute(library);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(status).not.toContainText('The library cannot be reached');
  const about = row.locator('.compute-status-row .info-btn');
  const tip = page.locator('.info-tooltip:not([hidden])');
  const list = row.locator('.library-choice');
  await expect(row.locator('select[name="groupby"] option:checked')).toHaveText('Automatic: cell_type');
  // Automatic is the entry of the data's organism, which this small library has not.
  await expect(list).toHaveText('liana-consensus-human');
  await look(page, testInfo, 'automatic', 'ligand-receptor');

  await list.click();
  const menu = page.locator('.popup-menu');
  await expect(menu).toBeVisible();
  await look(page, testInfo, 'lists', 'ligand-receptor', { with: '.popup-menu' });
  await menu.getByText('Pairs', { exact: true }).click();
  await expect(list).toHaveText('Pairs, human');
  await expect(row.locator('.library-field')).toContainText(/5 pairs · CC-BY-4\.0 · \d+ B/);
  // The list is not here yet and what is expressed together not found: a time of neither the least nor the most.
  await expectPriced(status, { time: 'estimate', cells: CLUSTERING_CELLS });
  await about.click();
  await expect(tip.locator('.compute-status-steps')).toContainText('Downloaded first');
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);

  // Each type has 100 cells: one more, and there is none to take.
  await row.getByRole('button', { name: 'More options' }).click();
  const least = row.getByRole('spinbutton', { name: 'Min cells', exact: true });
  await least.fill('101');
  await least.press('Tab');
  await expect(run).toBeDisabled();
  await expect(run).toHaveAttribute('title', /lower Min cells/);
  await look(page, testInfo, 'too-few-cells', 'ligand-receptor');
  // A number the option refuses holds Run too, which goes to its box rather than running with the number before.
  await least.fill('5');
  await least.press('Tab');
  await least.fill('0');
  await least.press('Tab');
  await expect(status).toHaveText('A value needs correcting');
  await expect(status).toHaveAttribute('title', 'Min cells must be at least 1.');
  await run.click();
  await expect(least).toBeFocused();
  expect(await resultsOf(page)).toEqual({});
  await look(page, testInfo, 'refused-number', 'ligand-receptor');
  await least.fill('5');
  await least.press('Tab');
  await expectPriced(status, { time: 'estimate', cells: CLUSTERING_CELLS });
  // No view shows a table of pairs, so the form does not ask whether to show it.
  await expect(row.getByRole('switch', { name: 'Show when done' })).toHaveCount(0);
  await look(page, testInfo, 'priced', 'ligand-receptor');
  const colored = () => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);
  const before = await colored();
  await run.click();
  await idle(page);
  // The file holds a table LIANA's name is taken by: the result stands beside it.
  expect(await resultsOf(page)).toEqual({ 'uns/liana_res_2': 'ready' });
  expect(await colored()).toBe(before);
  await look(page, testInfo, 'ran', 'ligand-receptor');

  // The list is here now: another run of other options is priced from the least it takes, and the (i) says so.
  await least.fill('6');
  await least.press('Tab');
  await expectPriced(status, { time: 'floor', cells: CLUSTERING_CELLS });
  await about.click();
  await expect(tip.locator('.compute-status-steps')).toContainText('more by what it finds first');
  await look(page, testInfo, 'priced-from-the-least', 'ligand-receptor', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);

  const computed = await openRow(page, 'computed');
  await computed.locator('.compute-result-header').click();
  const details = computed.locator('.compute-result-details');
  await expect(details.locator('.fact-list').first()).toContainText(/Interactions\s*\d+\s*Cell types\s*4\s*.*Pairs of the list\s*5\s*Of them in the data\s*3/s);
  await expect(details).toContainText('pairs-human 1.0');
  await look(page, testInfo, 'result', 'computed');

  // The same cells under another name: the result is still theirs, and nothing asks for another run.
  await act(page, 'category.rename', { field: { source: 'obs', key: 'cell_type' }, category: 'Mono', name: 'Monocytes' });
  await idle(page);
  expect(await page.evaluate(() => window._cellucidCompute.results().map(({ result, state, stale }) => ({ result, state, stale })))).toEqual([{ result: 'uns/liana_res_2', state: 'ready', stale: false }]);
});

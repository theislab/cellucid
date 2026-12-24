/**
 * A perturbation screen read in the Perturbation row
 * (`app/compute/methods/edistance.js`, `mixscape.js`), as a person meets it
 * on a planted screen: a control, two knockouts that worked, in some of their
 * cells, and two that did not.
 *
 * - The control is found by its name, and the row says which it took before
 *   anything is computed.
 * - The finished run says how many perturbations differ from the control; its
 *   details draw a bar a perturbation, with the numbers in a table.
 * - A control chosen by hand may be several categories; a field with none
 *   named like a control takes the ones a person checks, and Run waits for it.
 * - Perturbed cells takes the same control and the replicates found by their
 *   name; the cells are then colored by whether each is perturbed, and the
 *   details draw each perturbation's share.
 *
 * Every state is held to the interface's rule at the sidebar's narrowest and
 * widest widths (`helpers/compute-rows.mjs` `look`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PERTURBATION_CELLS, PERTURBATION_FIXTURE } from './helpers/compute-first-class.mjs';
import { TIMED, act, expectPriced, look, openRows } from './helpers/compute-rows.mjs';
import { choose, chooseCategories, idle, openRow, resultsOf } from './helpers/compute-workflow.mjs';
import { expect, test } from './helpers/test.mjs';

const SCREEN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', PERTURBATION_FIXTURE);

test('a screen\'s control is found by its name, and the perturbations that differ from it are said, drawn and listed', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openRows(page, 'compute-perturbation', { file: SCREEN, cells: PERTURBATION_CELLS });
  const row = await openRow(page, 'perturbation');
  const run = row.locator('.compute-run');
  const control = row.locator('[data-option="control"]');
  await expect(control.getByRole('combobox', { name: 'Control', exact: true }).locator('option:checked')).toHaveText('Automatic: NT of gene_target');
  await expectPriced(row.locator('.compute-status'), { time: TIMED, cells: PERTURBATION_CELLS });
  await look(page, testInfo, 'found', 'perturbation');
  await row.getByRole('button', { name: 'More options' }).click();
  await look(page, testInfo, 'options', 'perturbation');
  await run.click();
  await idle(page);
  // The file stores pertpy's table under the usual name.
  expect(await resultsOf(page)).toEqual({ 'uns/edistance_2': 'ready' });
  const { summary, tables } = await act(page, 'compute.result', { result: 'uns/edistance_2' });
  expect([summary.perturbations, summary.differ]).toEqual([4, 2]);
  expect(new Set(tables[0].rows.slice(0, 2).map(([name]) => name))).toEqual(new Set(['STAT1', 'JAK2']));

  const computed = await openRow(page, 'computed');
  await computed.locator('.compute-result-header').click();
  const details = computed.locator('.compute-result-details');
  await expect(details.locator('.fact-list').first()).toContainText(/Cells of the control\s*180.*Perturbations\s*4/s);
  await expect(details.locator('.barlayer .point')).not.toHaveCount(0);
  await look(page, testInfo, 'result', 'computed');
});

test('a control chosen by hand is one or several categories of any field, and Run waits until one is checked', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openRows(page, 'compute-perturbation-control', { file: SCREEN, cells: PERTURBATION_CELLS });
  const row = await openRow(page, 'perturbation');
  const run = row.locator('.compute-run');
  const status = row.locator('.compute-status');
  // The field's own control is checked as the field is chosen; another guide that does nothing joins it.
  await chooseCategories(row, 'control', 'Control', 'gene_target', ['CD86']);
  await expectPriced(status, { time: TIMED, cells: PERTURBATION_CELLS });
  await look(page, testInfo, 'two-categories', 'perturbation');
  await run.click();
  await idle(page);
  const joined = await act(page, 'compute.result', { result: 'uns/edistance_2' });
  expect([joined.summary.control_cells, joined.summary.perturbations]).toEqual([240, 3]);

  // No replicate is named like a control: none is checked, and the row says what is missing.
  await choose(row, 'Control', 'categories');
  await row.locator('[data-option="control"]').getByRole('combobox', { name: 'Control: field' }).selectOption('replicate');
  await expect(status).toHaveText('Needs a category');
  await expect(run).toBeDisabled();
  await look(page, testInfo, 'none-checked', 'perturbation');
});

test('the perturbed cells of each knockout are colored, and drawn as its share, with those that have none said', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openRows(page, 'compute-perturbed-cells', { file: SCREEN, cells: PERTURBATION_CELLS });
  const row = await openRow(page, 'perturbation');
  await choose(row, 'Method', 'mixscape');
  await expect(row.locator('[data-option="control"]').getByRole('combobox', { name: 'Control', exact: true }).locator('option:checked')).toHaveText('Automatic: NT of gene_target');
  await expect(row.locator('[data-option="split_by"]').getByRole('combobox', { name: 'Replicates', exact: true }).locator('option:checked')).toHaveText('Automatic: replicate');
  await expectPriced(row.locator('.compute-status'), { time: /^(usual|ceiling)$/, cells: PERTURBATION_CELLS });
  await look(page, testInfo, 'cells-found', 'perturbation');
  await row.getByRole('button', { name: 'More options' }).click();
  await look(page, testInfo, 'cells-options', 'perturbation');
  await row.locator('.compute-run').click();
  await idle(page);
  // The file stores pertpy's classes under the usual names.
  expect(await page.evaluate(() => window._cellucidState.getActiveField()?.key)).toBe('mixscape_class_2_global');
  const { summary, tables } = await act(page, 'compute.result', { result: 'obs/mixscape_class_2_global' });
  expect([summary.perturbations, summary.found, summary.unchanged]).toEqual([4, 2, 2]);
  const share = tables[0].columns.indexOf('share');
  expect(tables[0].rows.map(row => [row[0], Number(row[share]) > 0]).sort()).toEqual([['CD86', false], ['JAK2', true], ['MYC', false], ['STAT1', true]]);

  const computed = await openRow(page, 'computed');
  await computed.locator('.compute-result-header').click();
  const details = computed.locator('.compute-result-details');
  await expect(details.locator('.fact-list').first()).toContainText(/With perturbed cells\s*2/);
  await expect(details.locator('.barlayer .point')).not.toHaveCount(0);
  await look(page, testInfo, 'cells-result', 'computed');
});

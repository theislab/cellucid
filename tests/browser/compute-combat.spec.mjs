/**
 * ComBat walked as a person walks it, on 400 cells of four samples, two of
 * each condition: the Integration row asks for a batch field before it runs,
 * says what a field to keep means for it (one the batches follow is refused
 * on the status line with why, and cannot be run), prices the run with the
 * gene selection it makes first, and lands components the next steps read in
 * place of the ones the file maps, which Undo brings back. Its result says
 * what was corrected and that the corrected values are not kept, and draws
 * the variance by component. The numbers are `compute-validation-combat`'s;
 * the same bytes in every engine, the determinism specs'.
 */
import { expect, test } from './helpers/test.mjs';
import { SAMPLES_CELLS, SAMPLES_FIXTURE, expectPriced, headStep, look, openRows, undoTo } from './helpers/compute-rows.mjs';
import { idle, openRow, resultsOf } from './helpers/compute-workflow.mjs';

/** What the next steps read (`DataState.getDataMapping`). */
const mapped = page => page.evaluate(() => {
  const { latent, knn } = window._cellucidState.getDataMapping();
  return { latent, knn };
});

/** The (i) of `at`, opened over the row and looked at, then closed. */
async function lookAtTip(page, testInfo, at, name) {
  const tip = page.locator('.info-tooltip:not([hidden])');
  await at.locator('.info-btn').first().click();
  await expect(tip).toBeVisible();
  await look(page, testInfo, name, 'integration', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
}

test('ComBat asks for a batch field, refuses to keep a field that follows the batches, and lands components the next steps read, which Undo takes back', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openRows(page, 'compute-combat', { file: SAMPLES_FIXTURE, cells: SAMPLES_CELLS });
  const before = await mapped(page);
  const region = await openRow(page, 'integration');
  await region.getByRole('combobox', { name: 'Method' }).selectOption('combat');
  const run = region.locator('.compute-run');
  const status = region.locator('.compute-status');
  await expect(status).toHaveAttribute('data-needs', 'batch_key');
  await expect(run).toBeDisabled();
  await look(page, testInfo, 'before-a-batch-field', 'integration');
  await lookAtTip(page, testInfo, region.locator('[data-option="batch_key"]'), 'what-it-does');

  await region.getByRole('combobox', { name: 'Batch field', exact: true }).selectOption('sample');
  await expectPriced(status, { first: 'highly-variable-genes' });
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'priced', 'integration');

  // Two samples a condition: the samples of one share no condition with those of the other.
  const kept = region.getByRole('combobox', { name: 'Keep differences between', exact: true });
  await kept.selectOption('condition');
  await expect(run).toBeDisabled();
  await expect(run).toHaveAttribute('title', /^"condition" follows the batches of "sample"/);
  await look(page, testInfo, 'follows-the-batches', 'integration');
  await lookAtTip(page, testInfo, region.locator('.compute-status-row'), 'follows-the-batches-why');

  // Several fields: the one held is on, and can be turned off.
  await kept.selectOption({ label: 'Several…' });
  const toggle = name => region.getByRole('group', { name: 'Keep differences between' }).getByRole('button', { name, exact: true });
  await toggle('cell_type').click();
  await toggle('condition').click();
  await expect(toggle('condition')).toHaveAttribute('aria-pressed', 'false');
  await expectPriced(status, { first: 'highly-variable-genes' });
  await look(page, testInfo, 'several-kept', 'integration');

  await kept.selectOption('cell_type');
  await expectPriced(status, { first: 'highly-variable-genes' });
  await lookAtTip(page, testInfo, region.locator('.compute-status-row'), 'price');
  const priced = await headStep(page);
  await run.click();
  await idle(page);
  expect(await resultsOf(page)).toMatchObject({ 'obsm/X_pca_combat': 'ready' });
  expect(await mapped(page)).toEqual({ latent: 'X_pca_combat', knn: null });

  const computed = await openRow(page, 'computed');
  const result = computed.locator('.compute-result', { hasText: 'obsm/X_pca_combat' });
  await result.locator('.compute-result-header').click();
  await expect(result.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
  await look(page, testInfo, 'result', 'computed', { at: '.compute-result[data-result="obsm/X_pca_combat"]' });

  await undoTo(page, priced);
  expect(await mapped(page)).toEqual(before);
});

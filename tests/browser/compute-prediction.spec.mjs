/**
 * Cell type prediction (`app/compute/methods/celltypist.js`), walked as a
 * person meets it in the Cell types row: a model of the library is
 * chosen, its terms and its download are said before the run, and the cells
 * are then colored by the types their clusters voted for.
 *
 * - Without a model the run is held, and the row says to choose one.
 * - Fine clusters are made first unless a field is named to vote within.
 * - The legend says which model gave the labels, and the card of a cell its
 *   own label, how sure the model is, and what came next; once a person
 *   renames a type the labels are theirs, and neither says so any more.
 * - The result's details say how many of the model's genes were found, show
 *   the vote of each cluster and the genes behind one's label, and offer the
 *   unsure cells as a highlight page.
 *
 * The library is the suite's own (`tests/fixtures/library/`). Every state is
 * held to the interface's rule at the sidebar's narrowest and widest widths
 * (`helpers/compute-rows.mjs` `look`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLUSTERING_CELLS } from './helpers/compute-first-class.mjs';
import { act, expectPriced, look, openRows } from './helpers/compute-rows.mjs';
import { idle, openRow, resultsOf } from './helpers/compute-workflow.mjs';
import { expect, test } from './helpers/test.mjs';

/** 60 genes named as human ones, the five the library's model names among them; it stores a `majority_voting`, so what a run writes is numbered. */
const MARKED = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compute-clustering-first-class.h5ad');

const coloredBy = page => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);

/** A point of the canvas over a cell, with what the model said of that cell. */
const cellUnderPointer = page => page.evaluate(async () => {
  const [state, viewer] = [window._cellucidState, window._cellucidViewer];
  const fields = state.getFields();
  const at = key => fields.findIndex(field => field.key === key);
  for (const key of ['predicted_labels_2', 'conf_score_2', 'second_label_2', 'second_score_2']) await state.ensureFieldLoaded(at(key), { silent: true });
  const [labels, sure, second, less] = ['predicted_labels_2', 'conf_score_2', 'second_label_2', 'second_score_2'].map(key => fields[at(key)]);
  for (let y = 80; y < innerHeight - 220; y += 4) {
    for (let x = 20; x < innerWidth - 20; x += 4) {
      if (document.elementFromPoint(x, y)?.id !== 'glcanvas') continue;
      const cell = viewer.pickCellRecordAtScreen(x, y)?.cellIndex;
      if (cell !== undefined) return { x, y, label: labels.categories[labels.codes[cell]], sure: sure.values[cell], second: second.categories[second.codes[cell]], less: less.values[cell] };
    }
  }
  return null;
});

test('a model of the library names the cell types, says so until they are renamed, and shows why a cluster has its label', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openRows(page, 'compute-prediction', { file: MARKED, cells: CLUSTERING_CELLS });
  const row = await openRow(page, 'cell-types');
  const status = row.locator('.compute-status');
  const run = row.locator('.compute-run');
  const model = row.locator('.library-choice');
  await row.getByRole('combobox', { name: 'Method', exact: true }).selectOption('celltypist');
  await expect(run).toBeDisabled();
  await look(page, testInfo, 'no-model', 'cell-types');

  await model.click();
  const list = page.locator('.popup-menu');
  await expect(list).toBeVisible();
  await look(page, testInfo, 'models', 'cell-types', { with: '.popup-menu' });
  await list.getByText('Cells', { exact: true }).click();
  await expect(model).toHaveText('Cells, human');
  await expect(row.locator('.library-field')).toContainText('Not for commercial use');
  await expectPriced(status, { first: 'leiden', time: /^(estimate|unknown)$/, cells: CLUSTERING_CELLS });
  await look(page, testInfo, 'fine-clusters-first', 'cell-types');

  await row.locator('select[name="over_clustering"]').selectOption({ label: 'cell_type' });
  await expectPriced(status, { time: /^(estimate|unknown)$/, cells: CLUSTERING_CELLS });
  // Nothing is downloaded to price a run: which of the model's genes the file holds is known once it is here.
  await expect(status).toHaveText(/^Up to 5 genes · /);
  await row.getByRole('button', { name: 'More options' }).click();
  await look(page, testInfo, 'priced', 'cell-types');
  await run.click();
  await idle(page);
  expect(await resultsOf(page)).toMatchObject({ 'obs/majority_voting_2': 'ready' });
  await expect.poll(() => coloredBy(page)).toBe('majority_voting_2');
  await look(page, testInfo, 'ran', 'cell-types');

  const said = page.locator('.legend-prediction');
  await expect(said).toHaveText('Predicted · cells-human');
  // Most of the model's genes are in the file, so nothing qualifies the labels.
  await expect(page.locator('.legend-prediction-limit')).toBeHidden();
  await expect(page.locator('.legend-item')).toHaveCount(3);
  const cell = await cellUnderPointer(page);
  expect(cell).not.toBeNull();
  const card = page.locator('#cell-info-card');
  await page.mouse.move(cell.x - 10, cell.y - 10);
  await page.mouse.move(cell.x, cell.y, { steps: 3 });
  await expect(card.locator('.cell-info-prediction')).toHaveText(`Predicted: ${cell.label} · ${Number(cell.sure.toPrecision(2))}, then ${cell.second} · ${Number(cell.less.toPrecision(2))}`);

  await act(page, 'category.rename', { field: { source: 'obs', key: 'majority_voting_2' }, category: 'T cells', name: 'T lymphocytes' });
  await expect(said).toBeHidden();
  await act(page, 'history.undo');
  await expect(said).toHaveText('Predicted · cells-human');

  const computed = await openRow(page, 'computed');
  await computed.locator('.compute-result-header').click();
  const details = computed.locator('.compute-result-details');
  await expect(details.locator('.fact-list').first()).toContainText(/Cell types found\s*3.*Clusters voted on\s*4.*Genes of the model\s*5\s*Of them in the data\s*5/s);
  await expect(details).toContainText('cells-human v1');
  await look(page, testInfo, 'result', 'computed');
});

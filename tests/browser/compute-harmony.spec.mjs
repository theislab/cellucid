/**
 * A lung atlas corrected for its samples by Harmony, as a person does it: He
 * (the developing human lung, 71,650 cells of 12 samples), from the
 * Integration row, whose first method Harmony is. The row asks for the
 * batch fields and nothing else, and computes the components it corrects
 * first, for the file holds none; the next steps read the corrected space;
 * its result says how the fit improved and how far each sample moved;
 * neighbors, run from their row with nothing named, are of the corrected
 * space; asked again, the row still means the uncorrected one; Undo brings
 * the mapping back. Every state is looked at at both widths of the sidebar.
 *
 * The numbers' agreement with harmonypy's is `compute-validation-harmony`'s;
 * the same bytes in every engine, the determinism specs'.
 */
import { expect, test } from './helpers/test.mjs';
import { act, headStep, look, undoTo } from './helpers/compute-rows.mjs';
import { idle, openRow, runFromRow } from './helpers/compute-workflow.mjs';
import { SAMPLES, serveDatasets, skipWithoutSample, stopServing } from './helpers/datasets-host.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { expectStarted } from './helpers/start.mjs';

const HE = Object.freeze({ id: 'he', cells: 71_650, batch: 'sample_ID', batches: 12 });
const LANDS = 'obsm/X_pca_harmony';
/** The neighbors made here, beside the graph the file stores. */
const NEIGHBORS = 'obsp/neighbors_2_connectivities';

/** What the next steps read: the latent space and the neighbor graph the data mapping names. */
const mapped = page => page.evaluate(() => {
  const { latent, knn } = window._cellucidState.getDataMapping();
  return { latent, knn };
});

/** The latent space the result `name` was computed from. */
const latentReadBy = (page, name) => page.evaluate(result => {
  const { id } = window._cellucidCompute.results().find(row => row.result === result);
  return window._cellucidComputed.value().results.find(each => each.id === id).recipe.inputs.find(input => input.role === 'rep').key;
}, name);

test('a lung atlas is corrected for its samples, and the next neighbors read the corrected space, which Undo takes back', async ({ page }, testInfo) => {
  skipWithoutSample(test, 'he');
  test.setTimeout(300_000);
  const server = await serveDatasets({ held: [SAMPLES.he] });
  try {
    await openSessionSectionsOnLoad(page);
    await page.goto(`/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=he&acceptance=compute-harmony`, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? null), { timeout: 120_000 }).toBe(HE.cells);
    await waitForHistory(page);
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    await openCollapsedPanels(page);
    const before = await mapped(page);

    const region = await openRow(page, 'integration');
    await expect(region.getByRole('combobox', { name: 'Method' })).toHaveValue('harmony');
    await expect(region.locator('.compute-status')).toHaveAttribute('data-needs', 'batch_key');
    await expect(region.locator('.compute-run')).toBeDisabled();
    await region.getByRole('button', { name: /^More options/ }).click();
    await look(page, testInfo, 'needs-batch-fields', 'integration');
    await region.getByRole('button', { name: /^More options/ }).click();
    await region.locator('[data-option="batch_key"] .info-btn').first().click();
    const tip = page.locator('.info-tooltip:not([hidden])');
    await expect(tip).toBeVisible();
    await look(page, testInfo, 'what-batch-fields-are', 'integration', { with: '.info-tooltip:not([hidden])' });
    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);

    const fill = async row => { await row.getByRole('combobox', { name: 'Batch fields', exact: true }).selectOption(HE.batch); };
    const start = await headStep(page);
    const run = await runFromRow(page, testInfo, {
      family: 'integration', method: 'harmony', type: 'compute.harmony', lands: LANDS, picture: 'harmony', params: { batch_key: [HE.batch] }, fill,
    });
    testInfo.annotations.push({ type: 'steps', description: `priced ${Math.round(run.priceMs)} ms, took ${run.ms} ms` });
    expect(await mapped(page)).toEqual({ latent: 'X_pca_harmony', knn: null });
    const { summary } = await act(page, 'compute.result', { result: LANDS });
    expect(summary).toMatchObject({ cells: HE.cells, batches: HE.batches, clusters: 100, settled: true, non_finite: 0 });
    expect(summary.improvement_by_iteration).toHaveLength(summary.iterations);

    const computed = await openRow(page, 'computed');
    const result = computed.locator(`.compute-result[data-result="${LANDS}"]`);
    await result.locator('.compute-result-header').click();
    for (const plot of ['Improvement by iteration', 'How far each batch moved']) {
      await result.getByRole('combobox', { name: 'Plot', exact: true }).selectOption({ label: plot });
      await expect(result.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
      await look(page, testInfo, plot === 'Improvement by iteration' ? 'result-iterations' : 'result-moved', 'computed', { at: `.compute-result[data-result="${LANDS}"]` });
    }

    // The next step, told nothing, reads the corrected space; Harmony itself never does.
    await runFromRow(page, testInfo, { family: 'neighbors', type: 'compute.neighbors', lands: NEIGHBORS, picture: 'neighbors-of-harmony' });
    expect(await latentReadBy(page, NEIGHBORS)).toBe('X_pca_harmony');
    await openRow(page, 'integration');
    await fill(region);
    await expect(region.locator('.compute-status')).toHaveAttribute('data-time', 'computed');
    await look(page, testInfo, 'computed-already', 'integration');

    await undoTo(page, start);
    await idle(page);
    expect(await mapped(page)).toEqual(before);
  } finally {
    await stopServing(server);
  }
});

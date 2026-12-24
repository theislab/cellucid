/**
 * The batches of a real dataset joined in one neighbor graph, as a person
 * does it: He (the developing human lung, 71,650 cells of 12 samples) by
 * its samples, from the Integration row. The row asks for the batch field
 * and nothing else; the run says what the next steps read; Leiden, run from
 * its row with nothing named, is then of that graph, and the latent space
 * is the one there was; Undo brings the mapping back. Every state is looked
 * at at both widths of the sidebar.
 *
 * The numbers' agreement with bbknn's is `compute-validation-bbknn`'s; the
 * same bytes in every engine, the determinism specs'.
 */
import { expect, test } from './helpers/test.mjs';
import { act, expectPriced, look } from './helpers/compute-rows.mjs';
import { idle, openRow, runFromRow } from './helpers/compute-workflow.mjs';
import { SAMPLES, serveDatasets, skipWithoutSample, stopServing } from './helpers/datasets-host.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

const HE = Object.freeze({ id: 'he', cells: 71_650, batch: 'sample_ID', batches: 12 });

/** What the next steps read: the latent space and the neighbor graph the data mapping names. */
const mapped = page => page.evaluate(() => {
  const { latent, knn } = window._cellucidState.getDataMapping();
  return { latent, knn };
});

/** The graph the result `name` was computed from. */
const graphReadBy = (page, name) => page.evaluate(result => {
  const { id } = window._cellucidCompute.results().find(row => row.result === result);
  return window._cellucidComputed.value().results.find(each => each.id === id).recipe.inputs.find(input => input.role === 'graph').key;
}, name);

test('the batches of a lung atlas are joined in one neighbor graph, which the next clusters read', async ({ page }, testInfo) => {
  skipWithoutSample(test, 'he');
  test.setTimeout(300_000);
  const server = await serveDatasets({ held: [SAMPLES.he] });
  try {
    await openSessionSectionsOnLoad(page);
    await page.goto(`/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=he&acceptance=compute-bbknn`, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
    await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? null), { timeout: 120_000 }).toBe(HE.cells);
    await waitForHistory(page);
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    await openCollapsedPanels(page);
    const before = await mapped(page);

    const region = await openRow(page, 'integration');
    await region.getByRole('combobox', { name: 'Method' }).selectOption('bbknn');
    const status = region.locator('.compute-status');
    await expect(status).toHaveText('Needs a batch field');
    await expect(region.locator('.compute-run')).toBeDisabled();
    await region.getByRole('button', { name: /^More options/ }).click();
    await look(page, testInfo, 'bbknn-needs-a-batch-field', 'integration');
    await region.getByRole('button', { name: /^More options/ }).click();

    const run = await runFromRow(page, testInfo, {
      family: 'integration', method: 'bbknn', type: 'compute.bbknn', lands: 'obsp/bbknn_connectivities', picture: 'bbknn',
      params: { batch_key: HE.batch },
      fill: async row => { await row.getByRole('combobox', { name: 'Batch field', exact: true }).selectOption(HE.batch); },
    });
    testInfo.annotations.push({ type: 'steps', description: `priced ${Math.round(run.priceMs)} ms, took ${run.ms} ms` });
    const joined = await mapped(page);
    expect(joined).toEqual({ latent: before.latent, knn: 'bbknn_connectivities' });
    const { summary } = await act(page, 'compute.result', { result: 'obsp/bbknn_connectivities' });
    expect(summary).toMatchObject({ cells: HE.cells, batches: HE.batches, neighbors: 3 * HE.batches, exact: false, non_finite: 0 });
    expect(summary.recall_mean).toBeGreaterThan(0.985);

    // The next step, told nothing: clusters of that graph, and of no other.
    await runFromRow(page, testInfo, { family: 'clustering', method: 'leiden', type: 'compute.leiden', lands: 'obs/leiden', picture: 'leiden-of-bbknn' });
    expect(await graphReadBy(page, 'obs/leiden')).toBe('bbknn_connectivities');
    const computed = await openRow(page, 'computed');
    await computed.getByRole('button', { name: /bbknn/ }).first().click();
    await look(page, testInfo, 'bbknn-computed', 'computed');

    // Undone back past both runs, step by step: the next steps read what they read before.
    while ((await mapped(page)).knn === 'bbknn_connectivities') {
      await page.locator('#history-undo-btn').click();
      await idle(page);
    }
    expect(await mapped(page)).toEqual(before);
  } finally {
    await stopServing(server);
  }
});

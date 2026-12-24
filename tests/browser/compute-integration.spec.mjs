/**
 * A correction for batches from beginning to end, as a person makes one, on
 * a real dataset: He (the developing human lung, 71,650 cells of 12 samples),
 * which stores a corrected latent space and no whole uncorrected one, with
 * components, a UMAP and clusters computed here first. ComBat is
 * run from the Integration row; Carry over, from its notification, computes
 * the neighbors, the UMAP and the clusters again beside the old ones; the
 * two UMAPs stand side by side; batch mixing compares the space before with
 * the one after by itself and answers with both pairs of numbers. Then the
 * other method: BBKNN on the same components, and Carry over from the line
 * above the results. After each carry nothing is offered any more, and
 * nothing that was there is replaced. Every state is looked at at both
 * widths of the sidebar.
 *
 * Which results are carried and how they are named is
 * `compute-carry-over-contract`'s; the numbers, the validations'.
 */
import { expect, test } from './helpers/test.mjs';
import { act, look } from './helpers/compute-rows.mjs';
import { idle, openRow, runFromRow } from './helpers/compute-workflow.mjs';
import { SAMPLES, serveDatasets, skipWithoutSample, stopServing } from './helpers/datasets-host.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

const HE = Object.freeze({ cells: 71_650, batch: 'sample_ID', labels: 'cell_type', components: 'pca_2' });

/** What the page computed: each element's name with the id of its result. */
const made = page => page.evaluate(() => Object.fromEntries(window._cellucidCompute.results().map(row => [row.result, row.id])));

/** The names Carry over offers in its dialog, each old one with its new one, for the correction titled `title`. */
const asked = (page, title) => page.getByRole('dialog', { name: `Carry over to ${title}` });

/** Press Carry over in the open dialog and wait until all of it is there: `names` beside what was, which stayed as it was. */
async function carry(page, dialog, names) {
  const before = await made(page);
  // (The dialog holds the cards while it is open, and a correction's own card offers the same.)
  await dialog.locator('.confirm-dialog-confirm').click();
  await expect.poll(async () => Object.keys(await made(page)), { timeout: 600_000 }).toEqual(expect.arrayContaining(names));
  await idle(page);
  await whenActionsDone(page);
  expect(await made(page)).toMatchObject(before);
  await expect(page.locator('.compute-carry')).toBeHidden();
}

test('a lung atlas is corrected by ComBat and by BBKNN: what was computed before is carried over beside the old, and batch mixing says what the correction did', async ({ page }, testInfo) => {
  skipWithoutSample(test, 'he');
  test.setTimeout(1_200_000);
  const server = await serveDatasets({ held: [SAMPLES.he] });
  try {
    await openSessionSectionsOnLoad(page);
    await page.goto(`/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=he&acceptance=compute-integration`, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
    await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? null), { timeout: 120_000 }).toBe(HE.cells);
    await waitForHistory(page);
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    await openCollapsedPanels(page);

    // What there was before any correction: components, and neighbors, a UMAP and clusters of them.
    for (const [type, params] of [
      ['compute.pca', {}],
      ['mapping.set', { latent: HE.components, knn: null }],
      ['compute.umap', { maxiter: 100, show: true }],
      ['compute.leiden', {}],
      ['color.by', { field: { source: 'obs', key: HE.batch } }],
    ]) expect((await act(page, type, params)).refused, type).toBeUndefined();

    await runFromRow(page, testInfo, {
      family: 'integration', method: 'combat', type: 'compute.combat', lands: 'obsm/X_pca_combat', picture: 'combat',
      params: { batch_key: HE.batch },
      fill: async row => {
        const field = row.getByRole('combobox', { name: 'Batch field', exact: true });
        const alike = batch => page.evaluate(batch_key => window._cellucidCompute.fieldsCaution('compute.combat', { batch_key }).then(said => said?.sentence ?? null), batch);
        // Another field of the atlas splits its cells as this one does; two repeat the samples' own names, which says nothing.
        await field.selectOption('sex');
        await expect(row.locator('.compute-status')).toContainText('Batches match another field');
        expect(await alike('sex')).toContain('sex_inferred');
        expect(await alike(HE.batch)).toBeNull();
        await field.selectOption(HE.batch);
      },
    });
    const said = page.locator('#notification-center .notification', { hasText: 'Next steps read X_pca_combat' });
    const computed = await openRow(page, 'computed');
    await expect(computed.locator('.compute-carry-line')).toHaveText('3 from before ComBat');
    await look(page, testInfo, 'combat-offers-carry-over', 'computed', { with: '#notification-center' });
    await said.getByRole('button', { name: 'Carry over' }).click();
    const toCombat = asked(page, 'ComBat');
    await expect(toCombat.locator('li')).toHaveText(['neighbors_2 → neighbors_combat', 'X_umap_2 → X_umap_combat', 'leiden → leiden_combat']);
    await look(page, testInfo, 'combat-carry-over-asked', 'computed', { with: 'dialog[open]' });
    await carry(page, toCombat, ['obsp/neighbors_combat_connectivities', 'obsm/X_umap_combat', 'obs/leiden_combat']);
    await look(page, testInfo, 'combat-carried', 'computed', { with: '#notification-center' });

    // Side by side: the old UMAP stays in the live view, the new one is shown in the kept view, the one acted on once it is asked for.
    expect((await act(page, 'view.keep', {})).refused).toBeUndefined();
    await page.locator('#notification-center .notification', { hasText: 'Carried over to ComBat' }).locator('.notification-action').click();
    const shown = () => page.evaluate(() => ['live', ...window._cellucidViewer.getSnapshotViews().map(({ id }) => id)].map(id => window._cellucidState.getViewEmbeddingRef(id).key));
    await expect.poll(shown).toEqual(['X_umap_2', 'X_umap_combat']);
    await whenActionsDone(page);

    // Before and after: the space it was corrected from is what batch mixing compares with, told nothing.
    await runFromRow(page, testInfo, {
      family: 'quality', method: 'batch-mixing', type: 'compute.batch-mixing', lands: `obs/${HE.batch}_lisi`, picture: 'batch-mixing',
      params: { batch_key: HE.batch, label_key: HE.labels },
      fill: async row => {
        await row.getByRole('combobox', { name: 'Batch field', exact: true }).selectOption(HE.batch);
        await row.getByRole('combobox', { name: 'Cell types', exact: true }).selectOption(HE.labels);
        await expect(row.getByRole('combobox', { name: 'Compare with', exact: true }).locator('option:checked')).toHaveText(`Automatic: ${HE.components}`);
      },
    });
    await expect(page.locator('#notification-center .notification', { hasText: /Batches \d\.\d\d → \d\.\d\d of \d+ · cell types \d\.\d\d → \d\.\d\d/ })).toBeVisible();
    await openRow(page, 'computed');
    await look(page, testInfo, 'batch-mixing-answered', 'computed', { with: '#notification-center' });

    // The other method corrects the same components: its graph has no neighbors to carry, which it takes the place of.
    await runFromRow(page, testInfo, {
      family: 'integration', method: 'bbknn', type: 'compute.bbknn', lands: 'obsp/bbknn_connectivities', picture: 'bbknn',
      params: { batch_key: HE.batch },
      fill: async row => { await row.getByRole('combobox', { name: 'Batch field', exact: true }).selectOption(HE.batch); },
    });
    await openRow(page, 'computed');
    await expect(computed.locator('.compute-carry-line')).toHaveText('2 from before BBKNN');
    await look(page, testInfo, 'bbknn-offers-carry-over', 'computed', { with: '#notification-center' });
    await computed.getByRole('button', { name: 'Carry over to BBKNN' }).click();
    const toBbknn = asked(page, 'BBKNN');
    await expect(toBbknn.locator('li')).toHaveText(['X_umap_2 → X_umap_bbknn', 'leiden → leiden_bbknn']);
    await look(page, testInfo, 'bbknn-carry-over-asked', 'computed', { with: 'dialog[open]' });
    await carry(page, toBbknn, ['obsm/X_umap_bbknn', 'obs/leiden_bbknn']);
    await look(page, testInfo, 'bbknn-carried', 'computed', { with: '#notification-center' });
    // Its own card still offers what the line has done: a press says so and makes nothing.
    const all = await made(page);
    await page.locator('#notification-center .notification', { hasText: 'Next steps read bbknn_connectivities' }).getByRole('button', { name: 'Carry over' }).click();
    await expect(page.locator('#notification-center .notification', { hasText: 'Nothing left to carry over' })).toBeVisible();
    await expect(toBbknn).toBeHidden();
    expect(await made(page)).toEqual(all);
  } finally {
    await stopServing(server);
  }
});

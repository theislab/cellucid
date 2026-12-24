/**
 * The first-class matrix on the tissue's fixture (`compute-tissue-first-class.h5ad`:
 * four planted sections that lie on top of each other, beside squidpy's own of
 * what each method over a tissue writes): a test a computation and the walks
 * that leave the page (`helpers/compute-first-class-walks.mjs`).
 *
 * Then Compute › Tissue as a person meets it:
 *
 * - The form names the section field it found and offers the tissue alone as
 *   the coordinates; Run joins each cell to those beside it in its own
 *   section and says how many and how far. With the scale of the tissue said,
 *   the distance asked is in micrometers, and so is the one answered.
 * - Which cell types lie beside which is counted over those neighbors, found
 *   by themselves, and its details draw every type by the types of its
 *   neighbors, the strongest and the least pair said.
 * - How far that reaches is drawn as curves against distance, each in the
 *   color its cells have in the view, of every type with itself or of one
 *   with all.
 * - Whether that differs between two conditions is asked with the field of the
 *   samples, which it never guesses, and tested across them: its details draw
 *   every two types, and one type's neighbors with a point a sample.
 * - Which genes follow the tissue is scored over them too: shown, the view is
 *   colored by the first, and a gene of the table beside its expanded plot
 *   colors it by that one.
 * - The niches color the view once made; their details draw what each is made
 *   of, by share and against all the cells, and a niche renamed is called so
 *   there too.
 * - A distance too short for any two cells is refused with what to do, and a
 *   dataset whose places are not marked as a tissue has the row ask for one;
 *   an agent that names a UMAP is told what to mark.
 */
import { expect, test } from './helpers/test.mjs';
import { TISSUE_CELLS, TISSUE_FIXTURE, fixturesOf } from './helpers/compute-first-class.mjs';
import { act, field, firstClassTests, fixturePath } from './helpers/compute-first-class-walks.mjs';
import { look, openRows } from './helpers/compute-rows.mjs';
import { choose, idle } from './helpers/compute-workflow.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';

firstClassTests(test, fixturesOf(import.meta.url));

/** The planted tissue opened, its row Compute › Tissue open: the row's region, its status line, its Run, and what a list of it says is chosen. */
async function tissueRow(page) {
  const { header, region } = await openRows(page, 'compute-tissue', { file: fixturePath(TISSUE_FIXTURE), cells: TISSUE_CELLS });
  await header('tissue').click();
  const tissue = region('tissue');
  return {
    header, region, tissue, status: tissue.locator('.compute-status'), run: tissue.locator('.compute-run'),
    chosen: name => tissue.getByRole('combobox', { name, exact: true }).locator('option:checked'),
  };
}

test('the Tissue row finds the sections, joins the cells within each, and says who lies beside whom, how far that reaches and whether it differs between two conditions', async ({ page }, testInfo) => {
  const { header, region, tissue, run, chosen } = await tissueRow(page);
  await tissue.getByRole('combobox', { name: 'Method' }).selectOption('tissue-neighbors');
  await expect(chosen('Section')).toHaveText(/section/);
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'neighbors-priced', 'tissue');
  await tissue.getByRole('button', { name: 'More options' }).click();
  await expect(tissue.getByRole('combobox', { name: 'Coordinates' }).locator('option')).toHaveText(['Automatic: spatial', 'spatial · 2D']);
  await look(page, testInfo, 'neighbors-more-options', 'tissue');

  await run.click();
  await idle(page);
  await whenActionsDone(page);
  const read = await act(page, 'compute.result', { result: 'obsp/spatial_2_connectivities' });
  expect(read.summary).toMatchObject({ cells: TISSUE_CELLS, sections: 4, without: 0, edges: 6 * TISSUE_CELLS, neighbors_median: 6, alone: 0, spots: false });
  await header('computed').click();
  const joined = region('computed').locator('.compute-result', { hasText: 'spatial_2_connectivities' });
  await joined.getByRole('button', { name: /^obsp\/spatial_2_connectivities/ }).click();
  await expect(joined.locator('.compute-result-details')).toContainText('Distance to a neighbor, median');
  await look(page, testInfo, 'neighbors-computed', 'computed');
  await joined.getByRole('button', { name: /^obsp\/spatial_2_connectivities/ }).click();

  // Who lies beside whom, over the neighbors just made.
  await header('tissue').click();
  await tissue.getByRole('combobox', { name: 'Method' }).selectOption('neighborhood-enrichment');
  await expect(chosen('Cell types')).toHaveText(/cell_type/);
  await expect(run).toBeEnabled();
  await tissue.getByRole('button', { name: 'More options' }).click();
  await expect(chosen('Tissue neighbors')).toHaveText('Automatic: spatial_2');
  await look(page, testInfo, 'enrichment-priced', 'tissue');
  await run.click();
  await idle(page);
  await whenActionsDone(page);
  await header('computed').click();
  const enriched = region('computed').locator('.compute-result', { hasText: 'cell_type_nhood_enrichment_2' });
  await enriched.getByRole('button', { name: /^uns\/cell_type_nhood_enrichment_2/ }).click();
  await expect(enriched.locator('.compute-result-details')).toContainText('Strongest: ');
  await expect(enriched.locator('.compute-diagnostic .js-plotly-plot .main-svg').first()).toBeVisible();
  await look(page, testInfo, 'enrichment-computed', 'computed', { at: '.compute-result-details' });
  await enriched.getByRole('button', { name: /^uns\/cell_type_nhood_enrichment_2/ }).click();

  // How far that reaches: a curve a type, in the color its cells have.
  await act(page, 'color.category', { field: field('cell_type'), category: 'T cell', color: '#0a7d3c' });
  await header('tissue').click();
  await tissue.getByRole('combobox', { name: 'Method' }).selectOption('co-occurrence');
  await expect(chosen('Cell types')).toHaveText(/cell_type/);
  await expect(tissue.getByLabel('Up to', { exact: true })).toHaveValue('');
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'curves-priced', 'tissue');
  await run.click();
  await idle(page);
  await whenActionsDone(page);
  await header('computed').click();
  const near = region('computed').locator('.compute-result', { hasText: 'cell_type_co_occurrence_2' });
  await near.getByRole('button', { name: /^uns\/cell_type_co_occurrence_2/ }).click();
  const curves = near.locator('.compute-diagnostic');
  await expect(curves.locator('.js-plotly-plot .main-svg').first()).toBeVisible();
  const drawn = () => curves.locator('.js-plotly-plot').evaluate(plot => plot.data.filter(trace => trace.mode === 'lines+markers').map(({ name, line }) => [name, line.color]).sort());
  expect(await drawn()).toHaveLength(4);
  expect(Object.fromEntries(await drawn())['T cell'].replaceAll(' ', '')).toBe('rgb(10,125,60)');
  await expect(near.locator('.compute-result-details')).toContainText('Most near their own: ');
  await look(page, testInfo, 'curves-computed', 'computed', { at: '.compute-result-details' });
  await curves.getByRole('combobox', { name: 'Cell type', exact: true }).selectOption('T cell');
  await expect(near.locator('.compute-result-details')).toContainText('near T cell: ');
  await look(page, testInfo, 'curves-of-one-type', 'computed', { at: '.compute-result-details' });
  await near.getByRole('button', { name: /expand/i }).click();
  await expect(page.locator('.analysis-modal .js-plotly-plot .annotation')).toHaveCount(4);
  await look(page, testInfo, 'curves-expanded', 'computed', { with: '.analysis-modal' });
  await page.keyboard.press('Escape');
  await expect(page.locator('.analysis-modal')).toBeHidden();
  await near.getByRole('button', { name: /^uns\/cell_type_co_occurrence_2/ }).click();

  // Whether that differs between the conditions: the samples are the person's word, and one type is read sample by sample.
  await header('tissue').click();
  await tissue.getByRole('combobox', { name: 'Method' }).selectOption('neighborhood-change');
  await choose(tissue, 'Condition', 'condition');
  await expect(tissue.getByRole('combobox', { name: 'Reference', exact: true })).toHaveValue('control');
  await expect(tissue.getByRole('combobox', { name: 'Test', exact: true })).toHaveValue('treated');
  await expect(run).toBeDisabled();
  await look(page, testInfo, 'change-asks-the-samples', 'tissue');
  await tissue.getByRole('combobox', { name: 'Sample field', exact: true }).selectOption('section');
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'change-priced', 'tissue');
  await run.click();
  await idle(page);
  await whenActionsDone(page);
  await header('computed').click();
  const changes = region('computed').locator('.compute-result', { hasText: 'cell_type_nhood_change_2' });
  await changes.getByRole('button', { name: /^uns\/cell_type_nhood_change_2/ }).click();
  const tested = changes.locator('.compute-diagnostic');
  await expect(tested.locator('.js-plotly-plot .main-svg').first()).toBeVisible();
  await look(page, testInfo, 'change-computed', 'computed', { at: '.compute-result-details' });
  await tested.getByRole('combobox', { name: 'Cell type', exact: true }).selectOption({ index: 1 });
  // A box a condition of each of the four neighbors.
  await expect(tested.locator('.js-plotly-plot .boxlayer .trace.boxes')).toHaveCount(2 * 4);
  await look(page, testInfo, 'change-of-one-type', 'computed', { at: '.compute-result-details' });
  await changes.getByRole('button', { name: /^uns\/cell_type_nhood_change_2/ }).click();
});

test('the Tissue row says which genes follow the tissue and which niches it has, and what to do where it cannot', async ({ page }, testInfo) => {
  const { header, region, tissue, status, run, chosen } = await tissueRow(page);
  // Which genes follow the tissue, over the neighbors the file holds: the view colored by the first, then by another of the table.
  await tissue.getByRole('combobox', { name: 'Method' }).selectOption('spatial-genes');
  await expect(run).toBeEnabled();
  await expect(tissue.getByRole('switch', { name: 'Show when done' })).toHaveAttribute('aria-checked', 'true');
  await look(page, testInfo, 'genes-priced', 'tissue');
  await run.click();
  await idle(page);
  await whenActionsDone(page);
  const coloredBy = () => page.evaluate(() => (window._cellucidState.activeFieldSource === 'var' ? window._cellucidState.getActiveField().key : null));
  const { genes } = await act(page, 'compute.result', { result: 'var/moranI_2', top: 3 });
  expect(genes.of).toBe(40);
  await expect.poll(coloredBy).toBe(genes.names[0]);
  await look(page, testInfo, 'genes-shown', 'tissue');
  await header('computed').click();
  const scored = region('computed').locator('.compute-result', { hasText: 'moranI_2' });
  await scored.getByRole('button', { name: /^var\/moranI_2/ }).click();
  await expect(scored.locator('.compute-diagnostic .js-plotly-plot .main-svg').first()).toBeVisible();
  await look(page, testInfo, 'genes-computed', 'computed', { at: '.compute-result-details' });
  await scored.getByRole('button', { name: /expand/i }).click();
  const expanded = page.locator('.analysis-modal');
  await expect(expanded.locator('.data-table tbody tr')).toHaveCount(40);
  await look(page, testInfo, 'genes-expanded', 'computed', { with: '.analysis-modal' });
  await expanded.locator('.data-table').getByRole('button', { name: genes.names[2], exact: true }).click();
  await expect.poll(coloredBy).toBe(genes.names[2]);
  await page.keyboard.press('Escape');
  await expect(expanded).toBeHidden();
  await scored.getByRole('button', { name: /^var\/moranI_2/ }).click();

  // The niches: the view colored by them, what each is made of, and the name one is given.
  await header('tissue').click();
  await tissue.getByRole('combobox', { name: 'Method' }).selectOption('niches');
  await expect(chosen('Cell types')).toHaveText(/cell_type/);
  await tissue.getByLabel('Niches', { exact: true }).fill('5');
  await tissue.getByLabel('Niches', { exact: true }).press('Tab');
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'niches-priced', 'tissue');
  await run.click();
  await idle(page);
  await whenActionsDone(page);
  await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField()?.key)).toBe('niche_2');
  await look(page, testInfo, 'niches-shown', 'tissue');
  await act(page, 'category.rename', { field: field('niche_2'), category: '0', name: 'Upper layer' });
  await whenActionsDone(page);
  await header('computed').click();
  const niches = region('computed').locator('.compute-result', { hasText: 'niche_2' });
  await niches.getByRole('button', { name: /^obs\/niche_2/ }).click();
  const made = niches.locator('.compute-diagnostic');
  await expect(made.locator('.js-plotly-plot .main-svg').first()).toBeVisible();
  await expect(made.locator('.ytick', { hasText: 'Upper layer' })).toBeVisible();
  await expect(niches.locator('.compute-result-details')).toContainText('What each niche is made of');
  await look(page, testInfo, 'niches-computed', 'computed', { at: '.compute-result-details' });
  await made.getByRole('combobox', { name: 'Colors' }).selectOption('fold');
  await expect(made.locator('.js-plotly-plot .main-svg').first()).toBeVisible();
  await look(page, testInfo, 'niches-against-all', 'computed', { at: '.compute-result-details' });
  await niches.getByRole('button', { name: /^obs\/niche_2/ }).click();

  // The scale said, a distance is in micrometers.
  await act(page, 'view.tissue.set', { key: 'spatial', micrometers: 0.5 });
  await header('tissue').click();
  await tissue.getByRole('combobox', { name: 'Method' }).selectOption('tissue-neighbors');
  await tissue.getByRole('combobox', { name: 'Neighbors are' }).selectOption('radius');
  const distance = tissue.getByLabel('Distance', { exact: true });
  await distance.fill('0.001');
  await distance.press('Tab');
  await expect(run).toBeEnabled();
  await run.click();
  await idle(page);
  await expect(status).toContainText('No two cells this near');
  await look(page, testInfo, 'none-this-near', 'tissue');
  await distance.fill('20');
  await distance.press('Tab');
  await expect(status).not.toContainText('No two cells this near');
  await run.click();
  await idle(page);
  await whenActionsDone(page);
  const within = await act(page, 'compute.result', { result: 'obsp/spatial_2_connectivities' });
  expect(within.recipe).toEqual(expect.arrayContaining([{ name: 'Distance', value: '20' }, { name: 'Micrometers of one unit', value: '0.5' }]));

  // A UMAP is no tissue, and with no tissue at all the row asks for one.
  expect((await act(page, 'compute.tissue-neighbors', { basis: 'X_umap' })).refused).toBe('not-a-tissue');
  await act(page, 'view.tissue.set', { key: 'spatial', tissue: false });
  await expect(status).toContainText('Needs a tissue');
  await expect(run).toBeDisabled();
  await look(page, testInfo, 'needs-a-tissue', 'tissue');
});

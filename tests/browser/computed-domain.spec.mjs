/**
 * Computed data in the real page (`app/compute/computed-data.js`, the
 * `computed` state domain): what a person does with a result once it has
 * landed, and what the history does with it. Every result here is made by
 * the product's own actions (`compute.neighbors`, `compute.leiden`,
 * `compute.umap`) on a file a person picked.
 *
 * - a computed column is in Color by at once, colors the cells, filters
 *   them from its legend, and comes and goes with undo and redo; another
 *   clustering under its key is another column, and the view colored by
 *   the first shows the second;
 * - a computed embedding is listed by the Data mapping panel at once and
 *   shown in the view from the view's picker; a computed graph is mapped
 *   in the panel and drawn; undo and redo cross each;
 * - a result computed and shown in one step is undone in one, and removed
 *   while it is shown the view leaves it first;
 * - the cells read again, on a share of them: the results are still the
 *   state's, the column colored by and filtered on the cells open;
 * - a move to a state that names a result this browser does not hold lists
 *   it all the same and computes nothing; the first read of its values has
 *   it made, once;
 * - a session restored onto a copy of the dataset saved with its results:
 *   the results are the file's own arrays, nothing is mounted over them and
 *   nothing is computed.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { keptCollected, workersKeepFiles } from './helpers/origin-storage.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { act, headOf, installComputed, move, moveTo } from './helpers/computed.mjs';
import { saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { clickLoadSession, whenSessionWhole } from './helpers/session-buttons.mjs';

// A file a person picks (300 cells; it stores a latent space `X_scVI` and a neighbor graph `connectivities`):
// its results are kept for later visits.
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'data-mapping-full.h5ad');
const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=computed-domain`;
const CELLS = 300;

function collectBrowserErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

async function openApp(page) {
  await openSessionSectionsOnLoad(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await keptCollected(page);
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), FIXTURE);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(CELLS);
  await waitForHistory(page, { dataset: 'data-mapping-full' });
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await installComputed(page);
}

const legendRow = (page, label) => page.locator('.legend-item', { has: page.locator('.legend-label-main', { hasText: new RegExp(`^${label}$`) }) });
const legendLabels = page => page.locator('.legend-item .legend-label-main').allTextContents();
const categoricalOptions = page => page.locator('#categorical-field option').allTextContents();
const visibleCells = page => page.evaluate(() => window._cellucidState.getFilteredCount().shown);
const settled = async page => {
  await whenActionsDone(page);
  await waitForPageAtRest(page);
};
/** The results the Computed list names, each with its state. */
const listed = async page => (await act(page, 'compute.list')).results.map(result => [result.result, result.state]);
/** What the view and the mapping show. */
const shownOf = page => page.evaluate(() => ({ layout: window._cellucidState.getViewLayoutKey('live'), mapping: JSON.stringify(window._cellucidState.getDataMapping()) }));
/** The key a run wrote in `slot`. */
const written = (outcome, slot, like = '') => outcome.arrays.find(array => array.slot === slot && array.key.includes(like)).key;
/** Whether the view is colored by the column `key` as the reader holds it now: each open cell in the cluster the column says. */
const coloredBy = (page, key) => page.evaluate(async name => {
  const state = window._cellucidState;
  const field = state.getActiveField();
  if (field?.key !== name || field.codes.length !== state.pointCount) return false;
  const column = await window.computedSpec.column(name);
  return column.length === state.pointCount && Array.from(field.codes).every((code, cell) => field.categories[code] === column[cell]);
}, key);
/** The cells of each cluster of the column `key`, by its label. */
const clusterSizes = (page, key) => page.evaluate(async name => {
  const sizes = {};
  for (const label of await window.computedSpec.column(name)) sizes[label] = (sizes[label] ?? 0) + 1;
  return sizes;
}, key);

test.describe('in a window whose storage lasts', () => {
  test.use({ persistentStorage: true });

  test('a computed column is colored by and filtered, comes and goes with undo and redo, and another clustering under its key is another column', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    const before = await categoricalOptions(page);
    expect(before).not.toContain('leiden');
    const opening = await headOf(page);

    // Clusters from the graph the file stores: one step, and the column is in Color by at once, after the file's.
    const first = await act(page, 'compute.leiden', { graph: 'connectivities' });
    expect(written(first, 'obs')).toBe('leiden');
    expect(await categoricalOptions(page)).toEqual([...before, 'leiden']);
    expect((await headOf(page)).depth).toBe(opening.depth + 1);
    expect(await listed(page)).toEqual([['obs/leiden', 'ready']]);

    // Colored by it: its clusters in the legend, each cell in the cluster the column says.
    await page.locator('#categorical-field').selectOption({ label: 'leiden' });
    await settled(page);
    const sizes = await clusterSizes(page, 'leiden');
    const clusters = Object.keys(sizes).sort((a, b) => Number(a) - Number(b));
    expect(clusters.length).toBe(first.clusters);
    await expect(page.locator('.legend-item')).toHaveCount(clusters.length);
    expect(await legendLabels(page)).toEqual(clusters);
    expect(await coloredBy(page, 'leiden')).toBe(true);
    const colored = await page.evaluate(() => Array.from(window._cellucidState.colorsArray.slice(0, 40)));

    // Filtered from its legend: the cluster's cells are hidden.
    const hidden = clusters[clusters.length - 1];
    await legendRow(page, hidden).locator('.legend-checkbox').uncheck();
    await settled(page);
    expect(await visibleCells(page)).toBe(CELLS - sizes[hidden]);

    // Undo across the filter, the coloring and the result; redo across each.
    await move(page, 'undo');
    expect(await visibleCells(page)).toBe(CELLS);
    await move(page, 'undo');
    expect(await page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null)).not.toBe('leiden');
    await move(page, 'undo');
    expect(await categoricalOptions(page)).toEqual(before);
    expect(await page.evaluate(() => window.computedSpec.presented())).toEqual([]);
    expect(await listed(page)).toEqual([]);
    expect(await headOf(page)).toEqual(opening);

    await move(page, 'redo');
    expect(await categoricalOptions(page)).toEqual([...before, 'leiden']);
    expect(await page.evaluate(() => window.computedSpec.presented())).toContain('obs/leiden');
    await move(page, 'redo');
    await settled(page);
    await expect(page.locator('.legend-item')).toHaveCount(clusters.length);
    expect(await legendLabels(page)).toEqual(clusters);
    expect(await page.evaluate(() => Array.from(window._cellucidState.colorsArray.slice(0, 40)))).toEqual(colored);
    await move(page, 'redo');
    await settled(page);
    expect(await visibleCells(page)).toBe(CELLS - sizes[hidden]);
    await expect(legendRow(page, hidden).locator('.legend-checkbox')).not.toBeChecked();
    expect(await page.evaluate(() => window.computedSpec.computed()), 'the moves computed nothing').toBe(1);

    // Another clustering of every cell under the key: another column. The view colored by the first shows the second,
    // and the filter of the first is gone with it.
    const second = await act(page, 'compute.leiden', { graph: 'connectivities', resolution: 0.1, key_added: 'leiden', cells: 'all' });
    await settled(page);
    expect(second.result).not.toBe(first.result);
    expect(await listed(page)).toEqual([['obs/leiden', 'ready']]);
    expect((await categoricalOptions(page)).filter(label => label === 'leiden')).toHaveLength(1);
    expect(await coloredBy(page, 'leiden'), 'the view is colored by the column that is under the key now').toBe(true);
    expect(await legendLabels(page)).toEqual(Object.keys(await clusterSizes(page, 'leiden')).sort((a, b) => Number(a) - Number(b)));
    expect(await visibleCells(page)).toBe(CELLS);
    // Undone in one step: the first clustering, colored and filtered as it was.
    await move(page, 'undo');
    await settled(page);
    expect(await clusterSizes(page, 'leiden')).toEqual(sizes);
    expect(await coloredBy(page, 'leiden')).toBe(true);
    expect(await visibleCells(page)).toBe(CELLS - sizes[hidden]);
    await move(page, 'redo');
    await settled(page);
    expect(await coloredBy(page, 'leiden')).toBe(true);
    expect(await visibleCells(page)).toBe(CELLS);
    expect(errors).toEqual([]);
  });

  test('a computed embedding is listed in the panel and shown from the picker, a computed graph is mapped and drawn, and undo and redo cross each', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    const opening = await shownOf(page);
    const openingDepth = (await headOf(page)).depth;
    const header = page.locator('#data-mapping-disclosure > .disclosure-header-row > .disclosure-header');
    if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
    const rowOf = name => page.locator('.data-mapping-row').filter({ has: page.locator('.data-mapping-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });

    // A graph of its own and a layout from it. The file's graph stays the mapped one, and the view shows what it showed.
    const neighbors = await act(page, 'compute.neighbors', { use_rep: 'X_scVI' });
    const graph = written(neighbors, 'obsp', 'connectivities');
    const umap = await act(page, 'compute.umap', { graph, maxiter: 30 });
    const embedding = written(umap, 'obsm');
    await settled(page);
    expect((await shownOf(page)).layout).toBe(opening.layout);
    expect(await page.evaluate(() => window._cellucidState.getDataMapping().knn)).toBe(JSON.parse(opening.mapping).knn);
    const drawn = () => page.evaluate(async key => {
      const state = window._cellucidState;
      const read = await window.computedSpec.adapter.getEmbeddingForRef({ key, columns: [0, 1] });
      const positions = await state.dimensionManager.getPositions(state.getViewLayoutKey('live'));
      return { ref: state.getViewEmbeddingRef('live'), drawn: positions.length === read.length && positions.every((value, i) => value === read[i]), finite: positions.every(Number.isFinite) };
    }, embedding);

    // The panel lists the computed array at once, on (a layout that landed is offered to every view's picker).
    const name = await page.evaluate(key => window._cellucidState.representationNameOf({ layoutKey: key, label: key, provenance: { key, columns: [0, 1] }, width: 2 }), embedding);
    await expect(rowOf(name)).toHaveCount(1);
    await expect(rowOf(name).locator('.data-mapping-enable')).toBeChecked();
    const layoutKey = await page.evaluate(key => window._cellucidState.dimensionManager.resolveRepresentation({ key, columns: [0, 1] }), embedding);
    await page.locator('#view-representation-select').selectOption(layoutKey);
    await settled(page);
    expect(await drawn()).toEqual({ ref: { key: embedding, columns: [0, 1] }, drawn: true, finite: true });

    // The computed graph is mapped as the neighbor graph in the panel, and its edges are drawn.
    const graphs = page.locator('[data-mapping-section="knn"] .disclosure-header');
    if ((await graphs.getAttribute('aria-expanded')) !== 'true') await graphs.click();
    await page.locator('#data-mapping-knn').selectOption(graph);
    await page.locator('#data-mapping-apply').click();
    await settled(page);
    expect(await page.evaluate(() => window._cellucidState.getDataMapping().knn)).toBe(graph);
    await page.locator('#toggle-connectivity').check();
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getEdgeSelectionStatsForView('live')?.shownCount ?? 0)).toBeGreaterThan(0);
    await settled(page);
    const shownState = await shownOf(page);
    const shownDepth = (await headOf(page)).depth;
    expect(shownDepth).toBeGreaterThanOrEqual(openingDepth + 5);

    // Undo across the edges shown, the graph's mapping, the view's embedding and both results.
    await moveTo(page, openingDepth);
    await settled(page);
    expect(await shownOf(page)).toEqual(opening);
    expect(await page.evaluate(() => window.computedSpec.presented())).toEqual([]);
    await expect(rowOf(name)).toHaveCount(0);
    expect(await page.evaluate(key => window._cellucidState.dimensionManager.hasLayout(key), layoutKey)).toBe(false);
    await expect(page.locator(`#data-mapping-knn option[value="${graph}"]`)).toHaveCount(0);

    // And redo across each: the view shows the computed embedding again, the graph is mapped again.
    await moveTo(page, shownDepth);
    await settled(page);
    expect(await shownOf(page)).toEqual(shownState);
    expect(await drawn()).toEqual({ ref: { key: embedding, columns: [0, 1] }, drawn: true, finite: true });
    expect(await page.evaluate(() => window.computedSpec.presented())).toEqual(expect.arrayContaining([`obsm/${embedding}`, `obsp/${graph}`]));
    await expect(rowOf(name).locator('.data-mapping-enable')).toBeChecked();
    expect(await page.evaluate(() => window.computedSpec.computed()), 'the moves computed nothing').toBe(2);
    expect(errors).toEqual([]);
  });

  test('a result computed and shown in one step is undone in one, and removed while it is shown the view leaves it first', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    const opening = await shownOf(page);
    const depth = (await headOf(page)).depth;
    const umap = await act(page, 'compute.umap', { graph: 'connectivities', maxiter: 30, show: true });
    const embedding = written(umap, 'obsm');
    await settled(page);
    const shows = () => page.evaluate(key => ({
      ref: window._cellucidState.getViewEmbeddingRef('live'), enabled: window._cellucidState.getDataMapping().embeddings.enabled.some(ref => ref.key === key),
    }), embedding);
    expect(await shows()).toEqual({ ref: { key: embedding, columns: [0, 1] }, enabled: true });
    expect((await headOf(page)).depth).toBe(depth + 1);

    // One Undo: the view leaves the embedding before the embedding leaves.
    await move(page, 'undo');
    await settled(page);
    expect(await shownOf(page)).toEqual(opening);
    expect(await page.evaluate(() => window.computedSpec.presented())).toEqual([]);
    await move(page, 'redo');
    await settled(page);
    expect(await shows()).toEqual({ ref: { key: embedding, columns: [0, 1] }, enabled: true });
    expect(await page.evaluate(async key => {
      const state = window._cellucidState;
      const positions = await state.dimensionManager.getPositions(state.getViewLayoutKey('live'));
      const read = await window.computedSpec.adapter.getEmbeddingForRef({ key, columns: [0, 1] });
      return positions.length === read.length && positions.every((value, i) => value === read[i]);
    }, embedding)).toBe(true);

    // Removed while it is shown: the mapping and the view move off it first.
    await act(page, 'compute.remove', { result: `obsm/${embedding}` });
    await settled(page);
    expect(await shownOf(page)).toEqual(opening);
    expect(await listed(page)).toEqual([]);
    await move(page, 'undo');
    await settled(page);
    expect(await shows()).toEqual({ ref: { key: embedding, columns: [0, 1] }, enabled: true });
    expect(await page.evaluate(() => window.computedSpec.computed())).toBe(1);
    expect(errors).toEqual([]);
  });

  test('the cells read again on a share of them: the results are still the state\'s, the computed column colored by and filtered on the cells open; undo opens every cell again', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    await act(page, 'compute.leiden', { graph: 'connectivities' });
    const embedding = written(await act(page, 'compute.umap', { graph: 'connectivities', maxiter: 30 }), 'obsm');
    await page.locator('#categorical-field').selectOption({ label: 'leiden' });
    await settled(page);
    const sizes = await clusterSizes(page, 'leiden');
    const hidden = Object.keys(sizes).sort((a, b) => Number(a) - Number(b)).at(-1);
    await legendRow(page, hidden).locator('.legend-checkbox').uncheck();
    await settled(page);
    const named = await listed(page);
    expect(named.map(([name]) => name)).toEqual(['obs/leiden', `obsm/${embedding}`]);
    const presented = await page.evaluate(() => window.computedSpec.presented());

    // Other cells, by a subsample of its own: the dataset is read again, and what was shown comes back on them.
    await act(page, 'cells.open', { mode: 'subsample', count: 150, method: 'uniform', seed: 1 });
    await settled(page);
    expect(await page.evaluate(() => window._cellucidState.pointCount)).toBe(150);
    expect((await listed(page)).map(([name]) => name)).toEqual(named.map(([name]) => name));
    expect(await page.evaluate(() => window.computedSpec.presented())).toEqual(presented);
    expect((await categoricalOptions(page)).filter(label => label === 'leiden')).toHaveLength(1);
    expect(await coloredBy(page, 'leiden')).toBe(true);
    await expect(legendRow(page, hidden).locator('.legend-checkbox')).not.toBeChecked();
    const open = await clusterSizes(page, 'leiden');
    expect(await visibleCells(page)).toBe(150 - (open[hidden] ?? 0));
    // The computed embedding is still an array of the dataset: the panel's choices list it.
    expect(await page.evaluate(key => window._cellucidState.getMappingCandidates().obsm.some(item => item.key === key), embedding)).toBe(true);

    await move(page, 'undo');
    await settled(page);
    expect(await page.evaluate(() => window._cellucidState.pointCount)).toBe(CELLS);
    expect(await coloredBy(page, 'leiden')).toBe(true);
    expect(await visibleCells(page)).toBe(CELLS - sizes[hidden]);
    expect((await listed(page)).map(([name]) => name)).toEqual(named.map(([name]) => name));
    expect(await page.evaluate(() => window.computedSpec.presented())).toEqual(presented);
    expect(await page.evaluate(() => window.computedSpec.computed()), 'reading the cells again computed nothing').toBe(2);
    expect(errors).toEqual([]);
  });

  test('a move to a state that names a result this browser does not hold lists it and computes nothing; its first read has it made once', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    const before = await categoricalOptions(page);
    const leiden = await act(page, 'compute.leiden', { graph: 'connectivities' });
    const column = await page.evaluate(() => window.computedSpec.column('leiden'));
    expect(await page.evaluate(() => window.computedSpec.computed())).toBe(1);

    // Away from the state that names it, its values leave this browser (room made, by a person or the browser).
    await move(page, 'undo');
    expect(await categoricalOptions(page)).toEqual(before);
    const removed = await page.evaluate(async id => {
      const [{ keptCatalog }, { removeComputedResults }] = await Promise.all([import('/assets/js/data/kept/catalog.js'), import('/assets/js/data/kept/computed-results.js')]);
      const record = (await keptCatalog().list()).find(each => each.id === id);
      return removeComputedResults([`result:${record.path}`]);
    }, leiden.result);
    expect(removed).toEqual({ removed: 1, held: 0 });

    // Back to the state: listed as any column, not made, and nothing was computed.
    await move(page, 'redo');
    await settled(page);
    expect(await categoricalOptions(page)).toEqual([...before, 'leiden']);
    expect(await listed(page)).toEqual([['obs/leiden', 'not-made']]);
    expect(await page.evaluate(id => window._cellucidComputed.statusOf(id).made, leiden.result)).toBe(false);
    expect(await page.evaluate(() => window.computedSpec.computed())).toBe(1);

    // Colored by it: its values are needed, so it is made, once, with the values it had, and the view is colored.
    await page.locator('#categorical-field').selectOption({ label: 'leiden' });
    await settled(page);
    await expect(page.locator('.legend-item')).toHaveCount(leiden.clusters);
    expect(await coloredBy(page, 'leiden')).toBe(true);
    expect(await page.evaluate(() => window.computedSpec.column('leiden'))).toEqual(column);
    expect(await page.evaluate(() => window.computedSpec.computed())).toBe(2);
    expect(await listed(page)).toEqual([['obs/leiden', 'ready']]);
    await move(page, 'undo');
    await move(page, 'redo');
    await settled(page);
    expect(await page.evaluate(() => window.computedSpec.computed())).toBe(2);
    expect(errors).toEqual([]);
  });

  test('a session restored onto a copy saved with its results: the results are the file\'s own, nothing is mounted over them and nothing is computed', async ({ page, browserName }, testInfo) => {
    test.setTimeout(240_000);
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    // Clusters and a layout, the view colored by the clusters and showing the layout.
    await act(page, 'compute.leiden', { graph: 'connectivities' });
    const embedding = written(await act(page, 'compute.umap', { graph: 'connectivities', maxiter: 30, show: true }), 'obsm');
    await page.locator('#categorical-field').selectOption({ label: 'leiden' });
    await settled(page);
    const column = await page.evaluate(() => window.computedSpec.column('leiden'));
    const named = await listed(page);
    const coordinates = await page.evaluate(async key => Array.from(await window.computedSpec.adapter.getEmbeddingForRef({ key, columns: [0, 1] })), embedding);

    // The session as a file (its results as recipes: nothing of their values travels in it), and the dataset saved with the state shown.
    const download = page.waitForEvent('download');
    await act(page, 'history.share', { results: 'recompute', intermediates: 'recompute' });
    const session = await readFile(await (await download).path());
    const copy = testInfo.outputPath('with-results.zarr.zip');
    await writeFile(copy, await saveAnnDataCopy(page, browserName));

    // The copy opened: the clusters and the layout are its own column and array, and no state names a result yet.
    await page.evaluate(() => { window.historyBefore = window._cellucidHistories.current(); });
    await chooseFiles(page.locator('#user-data-file-input'), copy);
    await page.waitForFunction(() => {
      const history = window._cellucidHistories?.current();
      return history != null && history !== window.historyBefore && history.active != null;
    });
    await settled(page);
    expect(await categoricalOptions(page)).toContain('leiden');
    expect(await listed(page)).toEqual([]);
    expect(await page.evaluate(() => window.computedSpec.column('leiden'))).toEqual(column);
    const computedBefore = await page.evaluate(() => window.computedSpec.computed());

    // The session restored onto it: its state names both results, and finds them in the file.
    const chooser = page.waitForEvent('filechooser');
    await clickLoadSession(page);
    await (await chooser).setFiles({ name: 'on-the-copy.cellucid-session', mimeType: 'application/octet-stream', buffer: session });
    // The results are listed before the view they color is back: both are read once the session is whole.
    await whenSessionWhole(page);
    await settled(page);
    expect(await listed(page)).toEqual(named);
    const presented = await page.evaluate(() => window.computedSpec.presented());
    expect(presented).not.toContain('obs/leiden');
    expect(presented).not.toContain(`obsm/${embedding}`);
    expect((await categoricalOptions(page)).filter(label => label === 'leiden')).toHaveLength(1);
    expect(await coloredBy(page, 'leiden')).toBe(true);
    expect(await page.evaluate(() => window.computedSpec.column('leiden'))).toEqual(column);
    expect(await page.evaluate(() => window._cellucidState.getViewEmbeddingRef('live'))).toEqual({ key: embedding, columns: [0, 1] });
    expect(await page.evaluate(async key => Array.from(await window.computedSpec.adapter.getEmbeddingForRef({ key, columns: [0, 1] })), embedding)).toEqual(coordinates);
    expect(await page.evaluate(() => window.computedSpec.computed()), 'nothing was computed').toBe(computedBefore);

    // A move to before the results and back: the file's arrays stay the file's, and the state names what each step says.
    const depth = (await headOf(page)).depth;
    await moveTo(page, 0);
    await settled(page);
    expect(await listed(page)).toEqual([]);
    expect(await categoricalOptions(page)).toContain('leiden');
    await moveTo(page, depth);
    await settled(page);
    expect(await listed(page)).toEqual(named);
    expect(await coloredBy(page, 'leiden')).toBe(true);
    expect(await page.evaluate(() => window.computedSpec.computed())).toBe(computedBefore);
    expect(errors).toEqual([]);
  });
});

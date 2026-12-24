/**
 * An embedding and a neighbor graph pushed from a notebook
 * (`embedding.push`, `graph.push`), walked as a person meets them: the
 * embedding pushed with "show" is what the view shows at once, with the
 * pushed coordinates cell for cell; the Data mapping panel lists it, on, as
 * an array of the dataset; the pushed graph is chosen as the neighbor graph
 * and its edges are drawn; the Computed list's rows name both; each push is
 * one step whose arrays the history keeps in the browser's storage; undo and
 * redo take the arrays away and bring them back; and a pushed embedding
 * whose stored copy the browser let go is made again, from the step's
 * arrays, when the view shows it. An embedding pushed without "show" while
 * the view shows none is what the view shows, and its push says it was
 * shown, as a computation's outcome does.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { keptCollected, workersKeepFiles } from './helpers/origin-storage.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForHistory } from './helpers/state-history.mjs';

// A file a person picks (300 cells): its results are kept for later visits.
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'data-mapping-full.h5ad');
const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=compute-pushes`;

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
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await keptCollected(page);
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), FIXTURE);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(300);
  await waitForHistory(page);
}

/**
 * Push, as a notebook's binary frame hands the arrays over (typed arrays):
 * an embedding whose row is a function of the cell's original position, and
 * a ring of neighbors. Resolves to each push's outcome.
 */
function pushBoth(page) {
  return page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const n = window._cellucidState.cellIdentity.nOriginal;
    const values = Float32Array.from({ length: n * 2 }, (_, i) => Math.fround(i & 1 ? Math.sin((i >> 1) / 9) * 4 : Math.cos((i >> 1) / 9) * 4));
    const embedding = await getActions().dispatch('embedding.push', { key: 'X_pushed', n_obs: n, cells: null, dimensions: 2, values, show: true });
    const indptr = Uint32Array.from({ length: n + 1 }, (_, row) => row * 2);
    const indices = new Uint32Array(n * 2);
    for (let row = 0; row < n; row++) indices.set([(row + 1) % n, (row + n - 1) % n], row * 2);
    const graph = await getActions().dispatch('graph.push', { key: 'pushed_graph', n_obs: n, cells: null, indptr, indices, data: new Float32Array(n * 2).fill(1) });
    return { embedding: embedding.outcome, graph: graph.outcome, steps: [embedding.step.label, graph.step.label] };
  });
}

const presented = page => page.evaluate(() => window._cellucidComputed.value().results.map(result => [result.method, result.elements[0].slot, result.elements[0].key]));

test.describe('in a window whose storage lasts', () => {
  test.use({ persistentStorage: true });

  test('a pushed embedding and a pushed graph are shown, listed, mapped, undone and made again as computed ones are', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');

    const pushed = await pushBoth(page);
    // Each outcome says what its landing did: the embedding pushed with show was shown as asked, with nothing to note; the graph
    // is beside the one the file stores, which the next steps read.
    expect(pushed.embedding).toMatchObject({ name: 'X_pushed', arrays: [{ slot: 'obsm', key: 'X_pushed' }], cells: 300, notes: [], shown: true });
    expect(pushed.graph).toMatchObject({ name: 'pushed_graph', arrays: [{ slot: 'obsp', key: 'pushed_graph' }], cells: 300, edges: 600, notes: [expect.stringMatching(/connectivities.*pushed_graph/)] });
    expect(pushed.steps).toEqual(['Added X_pushed', 'Added pushed_graph']);
    expect(await presented(page)).toEqual([['pushed', 'obsm', 'X_pushed'], ['pushed', 'obsp', 'pushed_graph']]);

    // Each step names its arrays; the history's pool holds them, and they leave page memory for IndexedDB.
    const kept = await page.evaluate(async () => {
      const history = window._cellucidHistories.current();
      const named = [...history.active.steps.values()].filter(step => /\.push$/.test(step.type ?? ''))
        .map(step => Object.keys(step.params).filter(key => typeof step.params[key]?.$array === 'string').sort());
      history.pool.trim(0);
      await history.pool.settled();
      return { named, stats: history.pool.stats() };
    });
    expect(kept.named).toEqual([['values'], ['data', 'indices', 'indptr']]);
    expect(kept.stats.refused).toBe(0);
    expect(kept.stats.outOfMemory).toBeGreaterThanOrEqual(4);

    // Shown: pushed with "show", it is what the view shows at once.
    const layoutKey = await page.evaluate(() => window._cellucidState.dimensionManager.resolveRepresentation({ key: 'X_pushed', columns: [0, 1] }));
    await expect.poll(() => page.evaluate(() => window._cellucidState.getViewLayoutKey('live'))).toBe(layoutKey);
    await expect(page.locator('#view-representation-select')).toHaveValue(layoutKey);
    // Listed with the computed results, each ready, neither with anything to run again.
    expect(await page.evaluate(() => window._cellucidCompute.results().map(row => [row.result, row.method, row.state, row.asked]))).toEqual([
      ['obsm/X_pushed', 'pushed', 'ready', null], ['obsp/pushed_graph', 'pushed', 'ready', null],
    ]);

    // Listed: the Data mapping panel has a row for the pushed embedding, as for a stored one, switched on by its landing.
    const header = page.locator('#data-mapping-disclosure > .disclosure-header-row > .disclosure-header');
    if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
    const name = await page.evaluate(() => window._cellucidState.representationNameOf({ layoutKey: 'X_pushed', label: 'X_pushed', provenance: { key: 'X_pushed', columns: [0, 1] }, width: 2 }));
    const row = page.locator('.data-mapping-row').filter({ has: page.locator('.data-mapping-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.data-mapping-enable')).toBeChecked();
    const graphs = page.locator('[data-mapping-section="knn"] .disclosure-header');
    if ((await graphs.getAttribute('aria-expanded')) !== 'true') await graphs.click();
    await page.locator('#data-mapping-knn').selectOption('pushed_graph');
    await page.locator('#data-mapping-apply').click();
    await expect.poll(() => page.evaluate(() => window._cellucidState.getDataMapping().knn)).toBe('pushed_graph');

    // It is drawn with the pushed coordinates, cell for cell.
    const drawnAsPushed = () => page.evaluate(async key => {
      const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
      const manager = getDataSourceManager();
      const adapter = manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter();
      const state = window._cellucidState;
      const stored = await adapter._loader.readObsmColumns('X_pushed', [0, 1]);
      const at = cell => { const position = state.cellIdentity.originalAt(cell); return [Math.fround(Math.cos(position / 9) * 4), Math.fround(Math.sin(position / 9) * 4)]; };
      const expected = Array.from({ length: state.pointCount }, (_, cell) => at(cell)).flat();
      const drawn = await state.dimensionManager.getPositions(key);
      const read = await adapter.getEmbeddingForRef({ key: 'X_pushed', columns: [0, 1] });
      return {
        stored: stored.length === expected.length && stored.every((value, i) => value === expected[i]),
        drawn: drawn.length === read.length && drawn.every((value, i) => value === read[i]),
        edges: (await adapter.getConnectivityEdges({ key: 'pushed_graph' })).nEdges,
      };
    }, layoutKey);
    expect(await drawnAsPushed()).toEqual({ stored: true, drawn: true, edges: 300 });

    // The pushed graph's edges are drawn.
    await page.locator('#toggle-connectivity').check();
    await expect(page.locator('#connectivity-sliders')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getEdgeSelectionStatsForView('live')?.shownCount ?? 0)).toBeGreaterThan(0);

    // Undone back to before the pushes, neither array is the dataset's; redone, both are again.
    const stepsBefore = await page.evaluate(() => window._cellucidHistories.current().active.steps.size);
    const before = await page.evaluate(async () => {
      const history = window._cellucidHistories.current();
      const first = [...history.active.steps.values()].find(step => step.type === 'embedding.push');
      const head = history.active.headId;
      await history.jump(first.parent);
      return head;
    });
    expect(await presented(page)).toEqual([]);
    expect(await page.evaluate(() => window._cellucidState.getMappingCandidates().obsm.some(item => item.key === 'X_pushed'))).toBe(false);
    expect(await page.evaluate(() => window._cellucidState.getDataMapping().knn)).not.toBe('pushed_graph');
    // While no state presents it, the browser lets the embedding's stored copy go (storage was short).
    expect(await page.evaluate(async id => {
      const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
      const { removeComputedResults } = await import('/assets/js/data/kept/computed-results.js');
      const record = (await keptCatalog().list()).find(each => each.id === id);
      return removeComputedResults([`result:${record.path}`]);
    }, pushed.embedding.result)).toEqual({ removed: 1, held: 0 });
    const readBefore = await page.evaluate(() => window._cellucidHistories.current().pool.stats().read);
    await page.evaluate(head => window._cellucidHistories.current().jump(head), before);
    expect(await presented(page)).toEqual([['pushed', 'obsm', 'X_pushed'], ['pushed', 'obsp', 'pushed_graph']]);
    await expect.poll(() => page.evaluate(() => window._cellucidState.getViewLayoutKey('live'))).toBe(layoutKey);
    expect(await page.evaluate(() => window._cellucidState.getDataMapping().knn)).toBe('pushed_graph');
    // The view shows it again: its values were stored again by the page's maker, from the step's arrays in IndexedDB.
    await expect.poll(() => page.evaluate(() => window._cellucidCompute.results().find(row => row.result === 'obsm/X_pushed').state)).toBe('ready');
    expect(await drawnAsPushed()).toEqual({ stored: true, drawn: true, edges: 300 });
    expect(await page.evaluate(() => window._cellucidHistories.current().pool.stats().read)).toBeGreaterThan(readBefore);
    expect(await page.evaluate(() => window._cellucidHistories.current().active.steps.size)).toBe(stepsBefore);
    expect(errors).toEqual([]);
  });

  test('an embedding pushed while the view shows none is what the view shows, and the push says it was shown, unasked', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');

    const outcomes = await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      // Every embedding switched off, with the vector fields the file binds to them: the view shows none.
      await getActions().dispatch('mapping.set', { embeddings: { enabled: [], defaults: { '1d': null, '2d': null, '3d': null } }, vector_fields: [] });
      const empty = window._cellucidState.getViewLayoutKey('live');
      const n = window._cellucidState.cellIdentity.nOriginal;
      const values = Float32Array.from({ length: n * 2 }, (_, i) => (i & 1 ? (i >> 1) % 17 : (i >> 1) % 13));
      // Pushed without show: a view that showed no embedding shows the first one that lands.
      const embedding = await getActions().dispatch('embedding.push', { key: 'X_pushed', n_obs: n, cells: null, dimensions: 2, values });
      // A graph changes no view: not asked to be shown, its push says nothing of showing.
      const indptr = Uint32Array.from({ length: n + 1 }, (_, row) => row * 2);
      const indices = new Uint32Array(n * 2);
      for (let row = 0; row < n; row++) indices.set([(row + 1) % n, (row + n - 1) % n], row * 2);
      const graph = await getActions().dispatch('graph.push', { key: 'pushed_graph', n_obs: n, cells: null, indptr, indices, data: new Float32Array(n * 2).fill(1) });
      return { empty, embedding: embedding.outcome, graph: graph.outcome };
    });
    expect(outcomes.empty).toBeNull();
    expect(outcomes.embedding).toMatchObject({ name: 'X_pushed', notes: [], shown: true });
    expect(outcomes.graph).not.toHaveProperty('shown');
    const layoutKey = await page.evaluate(() => window._cellucidState.dimensionManager.resolveRepresentation({ key: 'X_pushed', columns: [0, 1] }));
    expect(await page.evaluate(() => window._cellucidState.getViewLayoutKey('live'))).toBe(layoutKey);
    expect(errors).toEqual([]);
  });
});

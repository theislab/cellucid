/**
 * A long day of Compute in one page: many runs on a picked file, keys
 * replaced again and again, undo and redo across computed steps, a branch,
 * results removed with what was computed from them, a run stopped while it
 * lands, a result made again after its values left -- and then what the
 * page's memory and the browser's storage hold at the end, read from the
 * memory model (`data/memory-budget.js`) and the catalog of kept data
 * (`data/kept/catalog.js`), never from a clock:
 *
 * - while the dataset is open, this tab refers to every result a step of
 *   its history names, so each move finds its values; a result no step
 *   names (its landing was stopped) is no part of that;
 * - once the tab is gone, what stays is what the dataset's kept history
 *   refers to: the results a person asked for at every kept step, and what
 *   was computed on the way to them only where work goes on from (the head
 *   and the branch tips). The rest is removed: a graph that was replaced,
 *   the result that never landed;
 * - nothing of a run is counted in the page's working set once the queue is
 *   empty, however many ran;
 * - the cells of a scope are counted while a mounted result was computed on
 *   them and no longer: a result on some of the cells holds them, and a
 *   move away from it lets them go, though a step of the history still
 *   names it;
 * - the browser keeps the cells of exactly the scopes that something names:
 *   while the dataset is open, those of the results its history names; once
 *   the tab is gone, those of the results its kept history refers to. A run
 *   on a share of the cells that ended with no result leaves none, in the
 *   page's memory or the browser's storage.
 *
 * Only an engine keeps storage and its locks; the same day in a contract
 * test would hold the page's side alone.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { keptCollected, workersKeepFiles } from './helpers/origin-storage.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';

// A file a person picks (300 cells, a latent space of 10 columns, three graphs): its results are kept for later visits.
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'data-mapping-full.h5ad');
const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=compute-long-day`;

test.use({ persistentStorage: true });

async function openApp(page) {
  await openSessionSectionsOnLoad(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await keptCollected(page);
  await openCollapsedPanels(page);
}

async function pickFixture(page) {
  await chooseFiles(page.locator('#user-data-file-input'), FIXTURE);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(300);
  await page.waitForFunction(() => {
    const history = window._cellucidHistories?.current();
    return history?.dataset?.name === 'data-mapping-full' && history.active != null;
  });
  await whenActionsDone(page);
  await waitForPageAtRest(page);
}

/** Dispatch an action in the page and answer its outcome; a refusal or a cancellation as `{refused}`. */
const act = (page, type, params = {}) => page.evaluate(async ([actionType, actionParams]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  try {
    return (await getActions().dispatch(actionType, actionParams)).outcome;
  } catch (error) {
    return { refused: error?.message ?? String(error), code: error?.code ?? null };
  }
}, [type, params]);

/** The computed results this browser keeps, by id, each with whether a person asked for it. */
const kept = page => page.evaluate(async () => {
  const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
  return Object.fromEntries((await keptCatalog().list()).filter(record => record.kind === 'computed').map(record => [record.id, { final: record.rank === 1, method: record.method }]));
});

/**
 * What the open history's steps name: every result (the tab's), and what
 * its saved state keeps; and the scopes those results are computed on
 * (`tabScopes`, `keptScopes`: their digests, sorted, never every cell).
 */
const referred = page => page.evaluate(async () => {
  const { createComputedRefs } = await import('/assets/js/app/compute/refs.js');
  const refs = createComputedRefs({ refer: async () => 0, forget: async () => {} });
  const { tab, kept, scopes } = refs.resultsOf(window._cellucidHistories.current());
  const scopesOf = ids => [...new Set(ids.map(id => scopes.get(id) ?? null).filter(digest => digest !== null))].sort();
  return { tab, kept, tabScopes: scopesOf(tab), keptScopes: scopesOf(kept) };
});

/** The scopes whose cells this browser keeps (the catalog's), of every dataset something is kept or referred to of, sorted. */
const scopesKept = page => page.evaluate(async () => {
  const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
  const catalog = keptCatalog();
  const files = new Set([...(await catalog.list()).filter(record => record.kind === 'computed').map(record => record.fileKey), ...(await catalog.holders()).map(holder => holder.fileKey)]);
  const scopes = [];
  for (const fileKey of files) scopes.push(...await catalog.scopes(fileKey));
  return scopes.sort();
});

/**
 * The parts of the page's working set a computation counts, and what waits
 * in the queue: a run's chain (`compute`), what the reader holds while it
 * fills a run's arrays (`compute read`), the cells and placements of the
 * scopes of mounted results (`computed maps`) and the scopes told for a run
 * whose result is not written yet (`computed scopes`). A worker's part is
 * counted under the worker's name.
 */
const counted = page => page.evaluate(async () => {
  const { memoryReport } = await import('/assets/js/data/memory-budget.js');
  // A run's chain is closed just after its action ends: the queue says when.
  await window._cellucidCompute.queue.whenIdle();
  const own = part => part.replace(/^worker-\d+: /, '');
  const parts = Object.entries(memoryReport().workingSet).map(([part, bytes]) => [own(part), bytes])
    .filter(([part]) => part === 'compute' || part.startsWith('compute read') || part.startsWith('computed maps') || part === 'computed scopes');
  return { parts, queue: window._cellucidCompute.queue.state().runs.length };
});

const names = page => page.evaluate(() => window._cellucidCompute.results().map(row => row.result));

/** How many cells the reader of the dataset shown answers for a scope, as a saved session asks it; null when it knows none. */
const scopeCellCount = (page, digest) => page.evaluate(async scope => {
  const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
  const manager = getDataSourceManager();
  const adapter = manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter();
  return (await adapter.scopeCells(scope))?.length ?? null;
}, digest);

test('a long day of runs, replaced keys, moves and removals leaves the page\'s memory and the browser\'s storage where the rules say', async ({ page, context }) => {
  test.setTimeout(240_000);
  await openApp(page);
  test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
  await pickFixture(page);
  expect(await kept(page)).toEqual({});
  const start = await counted(page);
  expect(start).toEqual({ parts: [], queue: 0 });

  // Clusters at eight resolutions under one name: each replaces the one before it.
  for (const resolution of [0.3, 0.5, 0.8, 1, 1.3, 1.6, 2, 2.5]) {
    const outcome = await act(page, 'compute.leiden', { resolution, key_added: 'day' });
    expect(outcome.refused, outcome.refused).toBeUndefined();
    expect(outcome.arrays[0]).toEqual({ slot: 'obs', key: 'day' });
  }
  expect(await names(page)).toEqual(['obs/day']);
  // Neighbors of the latent space three times under one name, then a UMAP and clusters of the last graph.
  let graph = null;
  for (const count of [8, 15, 25]) {
    const outcome = await act(page, 'compute.neighbors', { n_neighbors: count, use_rep: 'X_scVI', key_added: 'own' });
    expect(outcome.refused, outcome.refused).toBeUndefined();
    graph = outcome.arrays.find(array => array.key.endsWith('connectivities')).key;
  }
  expect(graph).toBe('own_connectivities');
  const umap = await act(page, 'compute.umap', { graph, maxiter: 30 });
  expect(umap.arrays[0]).toEqual({ slot: 'obsm', key: 'X_umap_2' });
  const own = await act(page, 'compute.leiden', { graph, key_added: 'own_clusters', show: true });
  expect(own.cells).toBe(300);
  // The cells of two cell types alone: a scope of its own, shown as a legend with the other cells unlabeled.
  const types = await page.evaluate(() => window._cellucidState.getFields().find(field => field.key === 'cell_type').categories.slice(0, 2));
  const some = await act(page, 'compute.leiden', { cells: { field: 'cell_type', categories: types }, key_added: 'two_types' });
  expect(some.refused, some.refused).toBeUndefined();
  expect(some.cells).toBeLessThan(300);
  // While that result is mounted the reader holds its scope's cells, and nothing else of a run is counted.
  const withScope = await counted(page);
  expect(withScope.parts.map(([part]) => part.replace(/ \d+$/, ''))).toEqual(['computed maps']);
  expect(withScope.parts[0][1]).toBeGreaterThanOrEqual(some.cells * Uint32Array.BYTES_PER_ELEMENT);
  const someScope = await page.evaluate(() => window._cellucidComputed.value().results.find(result => result.elements.some(element => element.key === 'two_types')).recipe.scope.cells);
  expect(someScope).toMatch(/^[0-9a-f]{16}$/);
  expect(await names(page)).toEqual(['obs/day', 'obsp/own_connectivities', 'obsm/X_umap_2', 'obs/own_clusters', 'obs/two_types']);

  // Undo and redo across the day, and a branch: other clusters from before the UMAP.
  for (let moves = 0; moves < 4; moves++) await act(page, 'history.undo');
  expect(await names(page)).toEqual(['obs/day', 'obsp/own_connectivities']);
  // The result on some of the cells is mounted no more: its scope is let go, though a step still names it,
  // and a session saved now still finds the cells it was computed on.
  expect(await counted(page)).toEqual(start);
  expect(await scopeCellCount(page, someScope)).toBe(some.cells);
  expect(await counted(page)).toEqual(start);
  for (let moves = 0; moves < 2; moves++) await act(page, 'history.redo');
  const branch = await act(page, 'compute.leiden', { graph, resolution: 0.6, key_added: 'branch_clusters' });
  expect(branch.refused, branch.refused).toBeUndefined();
  // A result removed with what was computed from it.
  const refused = await act(page, 'compute.remove', { result: `obsp/${graph}` });
  expect(refused.code).toBe('has-dependents');
  const removed = await act(page, 'compute.remove', { result: `obsp/${graph}`, with_dependents: true });
  expect(removed.removed).toBe(3);
  expect(await names(page)).toEqual(['obs/day']);
  await act(page, 'history.undo');
  expect(await names(page)).toEqual(['obs/day', 'obsp/own_connectivities', 'obsm/X_umap_2', 'obs/branch_clusters']);

  // A run stopped while it lands: its result is kept in the store and named by no step.
  const dropped = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const { cancelled } = await import('/assets/js/utils/abort.js');
    const stop = new AbortController();
    const before = window._cellucidComputed.value().results.length;
    const off = window._cellucidComputed.subscribe(() => { if (window._cellucidComputed.value().results.length > before) stop.abort(cancelled('user', 'Stopped.')); });
    try {
      await getActions().dispatch('compute.leiden', { resolution: 3.3, key_added: 'never_landed' }, { signal: stop.signal });
      return 'landed';
    } catch (error) {
      return error?.name ?? String(error);
    } finally {
      off();
    }
  });
  expect(dropped).not.toBe('landed');
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  expect(await names(page)).not.toContain('obs/never_landed');

  // A run on one cell type alone that is refused once its cells were named (the key is one the file stores):
  // nothing of it is left.
  const never = await act(page, 'compute.leiden', { graph, cells: { field: 'cell_type', categories: types.slice(0, 1) }, key_added: 'cell_type' });
  expect(never.code).toBe('key-taken');

  // The end of the day, the dataset still open: the queue is empty and nothing of a run is counted
  // (the cells told for runs are handed back once no run prepares).
  await expect.poll(() => counted(page), { timeout: 60_000 }).toEqual(start);
  const held = await kept(page);
  const refs = await referred(page);
  // The cells kept are those of the scopes the history's results are computed on: the two cell types', no other.
  expect(refs.tabScopes).toEqual([someScope]);
  await expect.poll(() => scopesKept(page), { timeout: 60_000 }).toEqual(refs.tabScopes);
  // Every result a step names is here for a move to find; one more is the result that never landed.
  for (const id of refs.tab) expect(held[id], `the result ${id} a step names`).toBeDefined();
  expect(Object.keys(held).length).toBe(refs.tab.length + 1);
  expect(refs.kept.length).toBeLessThan(refs.tab.length);
  // What a person asked for is kept before what was computed on the way: every graph is an intermediate.
  for (const record of Object.values(held)) expect(record.final).toBe(record.method !== 'neighbors');

  // The tab gone and the page opened again: what the dataset's kept history refers to stays, the rest is removed.
  await page.evaluate(() => window._cellucidHistories.flush());
  const again = await context.newPage();
  await closePageWithApplicationRetirement(page);
  await openApp(again);
  await expect.poll(async () => Object.keys(await kept(again)).sort(), { timeout: 60_000 }).toEqual([...refs.kept].sort());
  // And of scopes, those of the results it refers to.
  await expect.poll(() => scopesKept(again), { timeout: 60_000 }).toEqual(refs.keptScopes);
  const left = await kept(again);
  expect(Object.values(left).filter(record => !record.final).length).toBeLessThan(Object.values(held).filter(record => !record.final).length);

  // The file picked again: its history continues with its results, none computed again.
  await pickFixture(again);
  expect(await counted(again)).toEqual(start);
});

test('a computation goes on while its tab is hidden, and lands when it is done', async ({ page }) => {
  await openApp(page);
  await pickFixture(page);
  const hidden = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const compute = window._cellucidCompute;
    const own = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    let hiddenAt = null;
    // The tab is hidden as the run starts, and shown again only once it has landed.
    const off = compute.queue.subscribe(event => {
      if (event.kind !== 'started') return;
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      hiddenAt = event.run.method;
    });
    try {
      const { outcome, step } = await getActions().dispatch('compute.umap', { maxiter: 150, key_added: 'X_hidden' });
      await compute.queue.whenIdle();
      return { hiddenAt, cells: outcome.cells, recorded: step !== null, state: compute.results().map(row => [row.result, row.state]) };
    } finally {
      off();
      if (own === undefined) delete document.visibilityState;
      else Object.defineProperty(document, 'visibilityState', own);
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
  expect(hidden).toEqual({ hiddenAt: 'umap', cells: 300, recorded: true, state: [['obsm/X_hidden', 'ready']] });
});

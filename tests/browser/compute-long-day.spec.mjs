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
 * A day of Prepare on a file of counts (600 cells, 300 genes, no
 * embedding) holds the rules of what a matrix pass and PCA leave behind:
 * nothing of a pass is counted once it ends, is stopped or lands (the
 * reader's `compute read <n>` part, the run's `compute` part); a stopped
 * pass keeps no arena and lands nothing; a gene selection run again under
 * its name replaces the first one whole; PCA is an intermediate kept below
 * every final, its cost to make again recorded, and its bytes are its
 * scores, its loadings and its record (no cells × genes array); PCA removed
 * from this browser and asked for again is made again, the same bytes.
 *
 * What a pass keeps in this browser is kept data like any other, counted in
 * the catalog of kept data, listed in Stored and removed when room is made
 * (`data/kept/room.js` `makeRoom`), never while a tab reads it: the bytes a
 * pass reads of a remote file with a version are written through to the
 * file's parts (`data/kept/kept-parts.js`), so a later visit's pass
 * downloads none of them; and a MatrixMarket folder's matrix share, which a
 * pass reads in place of the text (`data/anndata/transcode/matrix-market.js`
 * `hold`), is a kept transcode a later pass converts nothing again for.
 *
 * A Palantir run whose shortest paths the room does not hold keeps them
 * aside as scratch of the computed store while it runs: one stopped while it
 * keeps them and one run whole leave no scratch in the browser's storage,
 * nothing counted and nothing kept of the stopped one.
 *
 * Only an engine keeps storage and its locks; the same day in a contract
 * test would hold the page's side alone.
 */

import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { keptCollected, workersKeepFiles } from './helpers/origin-storage.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { waitForHistory, whenHistoryKept } from './helpers/state-history.mjs';
import { PREPARE_CELLS, PREPARE_FIXTURE } from './helpers/compute-rows.mjs';
import { readsKept, serveVersioned } from './helpers/versioned-host.mjs';
import { openZarrFolder } from './helpers/dataset-drop.mjs';
import { serveDatasets, skipWithoutSample, stopServing } from './helpers/datasets-host.mjs';

// A file a person picks (300 cells, a latent space of 10 columns, three graphs): its results are kept for later visits.
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'data-mapping-full.h5ad');
const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=compute-long-day`;

test.use({ persistentStorage: true });

async function openApp(page) {
  await openSessionSectionsOnLoad(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await keptCollected(page);
  await openCollapsedPanels(page);
}

async function pickFixture(page) {
  await chooseFiles(page.locator('#user-data-file-input'), FIXTURE);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(300);
  await waitForHistory(page, { dataset: 'data-mapping-full' });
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
  expect(refused.code).toBe('result-has-dependents');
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
  expect(never.code).toBe('compute-key-taken');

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
  await whenHistoryKept(page);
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

/** Every computed element the page shows, as `<slot>/<key>`, sorted. */
const elementNames = page => page.evaluate(() => window._cellucidComputed.value().results.flatMap(result => result.elements.map(element => `${element.slot}/${element.key}`)).sort());

/** The computed results this browser keeps, each with its method, rank, bytes and what making it again costs. */
const keptResults = page => page.evaluate(async () => {
  const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
  return (await keptCatalog().list()).filter(record => record.kind === 'computed')
    .map(record => ({ id: record.id, method: record.method, rank: record.rank, bytes: record.bytes, cost: record.cost ?? null }));
});

/** What the memory model's analysis share holds (a kept arena is counted there), in bytes. */
const analysisHeld = page => page.evaluate(async () => {
  const { memoryReport } = await import('/assets/js/data/memory-budget.js');
  return memoryReport().shares.analysis.heldBytes;
});

test('a day of Prepare on a file of counts: passes stopped and ended leave nothing counted, a selection run again replaces the first whole, and PCA is kept below the finals, small, and made again', async ({ page }) => {
  test.setTimeout(240_000);
  await openApp(page);
  test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
  await chooseFiles(page.locator('#user-data-file-input'), PREPARE_FIXTURE);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(PREPARE_CELLS);
  await waitForHistory(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  const start = await counted(page);
  expect(start).toEqual({ parts: [], queue: 0 });
  const ran = async (type, params) => {
    const outcome = await act(page, type, params);
    expect(outcome.refused, `${type}: ${outcome.refused}`).toBeUndefined();
    // Once a pass has ended, nothing of it is counted: no read of the reader's, no chain.
    expect(await counted(page), `after ${type}`).toEqual(start);
    return outcome;
  };

  await ran('compute.qc-metrics', {});
  await ran('compute.qc-flags', {});
  // A gene selection, then another flavour under the same name: the second replaces the first whole.
  await ran('compute.highly-variable-genes', { flavor: 'seurat_v3', n_top_genes: 60, key_added: 'day' });
  expect(await elementNames(page)).toEqual(expect.arrayContaining(['var/variances_norm_day', 'var/highly_variable_rank_day', 'uns/hvg_day']));
  await ran('compute.highly-variable-genes', { flavor: 'deviance', n_top_genes: 80, key_added: 'day' });
  const selection = (await elementNames(page)).filter(name => name.endsWith('_day'));
  expect(selection).toEqual(['uns/hvg_day', 'var/binomial_deviance_day', 'var/highly_variable_day']);

  const components = 20;
  await ran('compute.pca', { n_comps: components, mask_var: 'highly_variable_day' });
  await ran('compute.neighbors', { use_rep: 'X_pca', key_added: 'from_pca' });

  // A pass stopped while it reads: nothing lands, nothing of it is counted, and no arena is kept for it.
  const heldBefore = await analysisHeld(page);
  const stopped = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const { cancelled } = await import('/assets/js/utils/abort.js');
    const stop = new AbortController();
    const off = window._cellucidCompute.queue.subscribe(event => {
      if (event.run.step !== null && event.run.steps[event.run.step].state === 'running') stop.abort(cancelled('user', 'Stopped.'));
    });
    try {
      await getActions().dispatch('compute.qc-metrics', { percent_top: ['50'], key_added: 'stopped' }, { signal: stop.signal });
      return 'landed';
    } catch (error) {
      return error?.name ?? String(error);
    } finally {
      off();
    }
  });
  expect(stopped).not.toBe('landed');
  await whenActionsDone(page);
  await expect.poll(() => counted(page)).toEqual(start);
  expect(await analysisHeld(page)).toBeLessThanOrEqual(heldBefore);
  expect((await elementNames(page)).some(name => name.endsWith('_stopped'))).toBe(false);

  // What is kept: PCA (made on the way to the graph read from it, an intermediate) below every final, with what
  // making it again costs; its bytes its scores and loadings in float32 and its record, no cells × genes array.
  const results = await keptResults(page);
  const pca = results.find(record => record.method === 'pca');
  expect(pca, JSON.stringify(results)).toBeDefined();
  expect(pca.rank).toBe(0);
  for (const method of ['qc-metrics', 'qc-flags', 'highly-variable-genes']) expect(results.find(record => record.method === method)?.rank, method).toBe(1);
  expect(pca.cost?.ms).toBeGreaterThan(0);
  const genes = 300;
  expect(pca.bytes).toBeLessThanOrEqual(4 * PREPARE_CELLS * components + 4 * genes * components + 64 * 1024);

  // PCA removed from this browser while nothing shows it, then shown again: it is made again, the same bytes.
  const digestsOf = () => page.evaluate(id => window._cellucidComputed.statusOf(id)?.digests ?? null, pca.id);
  const before = await digestsOf();
  expect(before).not.toBeNull();
  await act(page, 'history.undo');
  await act(page, 'history.undo');
  expect(await elementNames(page)).not.toContain('obsm/X_pca');
  const removed = await page.evaluate(async () => {
    const { listComputedResults, removeComputedResults } = await import('/assets/js/data/kept/computed-results.js');
    return removeComputedResults((await listComputedResults()).filter(result => result.method === 'pca').map(result => result.id));
  });
  expect(removed).toEqual({ removed: 1, held: 0 });
  await act(page, 'history.redo');
  await whenActionsDone(page);
  await expect.poll(() => page.evaluate(id => window._cellucidComputed.statusOf(id)?.made ?? null, pca.id)).toBe(false);
  await page.evaluate(id => window._cellucidCompute.make(id), pca.id);
  await expect.poll(() => page.evaluate(id => window._cellucidComputed.statusOf(id)?.made ?? null, pca.id)).toBe(true);
  expect(await digestsOf()).toEqual(before);
  await expect.poll(() => counted(page)).toEqual(start);
});

/** The host the counts file is answered from as a remote one (`helpers/versioned-host.mjs`): what is read of it is kept. */
const REMOTE = 'https://data.compute-long-day.test';

/**
 * The records of the catalog of kept data (the space room is made in) of
 * `kind` (`parts`, `converted`, `computed`, …) of the dataset named `name`
 * (what the Stored dialog lists it under): each one's path, bytes and rank.
 */
const keptOf = (page, kind, name) => page.evaluate(async ([which, of]) => {
  const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
  return (await keptCatalog().list()).filter(record => record.kind === which && record.about?.name === of)
    .map(({ path: at, bytes, rank }) => ({ path: at, bytes, rank })).sort((a, b) => (a.path < b.path ? -1 : 1));
}, [kind, name]);

/**
 * What each of `records` (`keptOf`) takes in this browser's storage: the
 * bytes of every file of its directory in the origin-private file system,
 * beside what the catalog counts of it, as `{path, counted, stored}`.
 */
const takenOf = (page, records) => page.evaluate(async list => {
  const root = await navigator.storage.getDirectory();
  const taken = [];
  for (const record of list) {
    let folder = root;
    for (const part of record.path.split('/')) folder = await folder.getDirectoryHandle(part);
    let stored = 0;
    for await (const [, handle] of folder.entries()) if (handle.kind === 'file') stored += (await handle.getFile()).size;
    taken.push({ path: record.path, counted: record.bytes, stored });
  }
  return taken;
}, records);

/** Whether the catalog counts what each of `records` takes, file for file: `[]` when it does, else each that differs. */
const miscounted = async (page, records) => (await takenOf(page, records)).filter(record => record.counted !== record.stored);

/** What the Stored dialog lists of the dataset named `name` (`stored.list`): each item's kind, bytes and which tab uses it. */
const storedOf = async (page, name) => (await act(page, 'stored.list')).datasets
  .filter(dataset => dataset.name === name).flatMap(dataset => dataset.items.map(({ kind, bytes, in_use: inUse }) => ({ kind, bytes, inUse })));

/**
 * Wait until what `page` did to the dataset named `name` outlasts it: its history is kept, and a saved state names
 * every result kept of the dataset. That is told after the history's write, and a result only the tab names goes with it.
 */
async function whenResultsKept(page, name) {
  await whenHistoryKept(page);
  await expect.poll(() => page.evaluate(async of => {
    const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
    const [records, holders] = await Promise.all([keptCatalog().list(), keptCatalog().holders()]);
    return records.filter(record => record.kind === 'computed' && record.about?.name === of && !holders.some(
      holder => holder.kind === 'history' && holder.fileKey === record.fileKey && holder.ids.includes(record.id),
    )).map(record => record.path);
  }, name), { message: 'the results no saved state names' }).toEqual([]);
}

/** Make room for `bytes` in this browser's storage, in the one order room is made for new work; the bytes freed. */
const makeRoomFor = (page, bytes) => page.evaluate(async deficit => {
  const { makeRoom } = await import('/assets/js/data/kept/room.js');
  return makeRoom(globalThis, deficit);
}, bytes);

const total = records => records.reduce((sum, record) => sum + record.bytes, 0);

test('what a pass reads of a remote file is kept as the file\'s parts: a later visit\'s pass downloads none of it, and the parts are counted, listed and removed by makeRoom like any kept part', async ({ page, context }) => {
  test.setTimeout(240_000);
  const name = 'compute-counts.h5ad';
  const url = `${REMOTE}/compute-long-day/${name}`;
  const bytes = new Uint8Array(readFileSync(PREPARE_FIXTURE));
  const counter = { heads: 0, gets: 0, bytes: 0 };
  await context.route(url, route => serveVersioned(route, bytes, counter, { etag: '"compute-long-day-v1"' }));
  const openLink = async tab => {
    await tab.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => tab.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 60_000 }).toBe(PREPARE_CELLS);
    await waitForHistory(tab);
    await whenActionsDone(tab);
    await readsKept(tab, counter);
  };
  await openLink(page);
  test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
  const opened = { served: counter.bytes, parts: total(await keptOf(page, 'parts', name)) };

  // A pass over every cell's counts downloads the matrix, and every byte it fetches is written through.
  const qc = await act(page, 'compute.qc-metrics', {});
  expect(qc.refused, qc.refused).toBeUndefined();
  await readsKept(page, counter);
  expect(counter.bytes, 'the pass downloads the matrix').toBeGreaterThan(opened.served);
  const parts = await keptOf(page, 'parts', name);
  expect(total(parts), 'the file\'s parts grow by what the pass read').toBeGreaterThan(opened.parts);
  expect(await miscounted(page, parts), 'the kept-data space counts what the parts take').toEqual([]);
  expect(parts.every(record => record.rank === 0), 'parts only spare later work: they go first when room is made').toBe(true);
  // Listed in Stored, in use while this tab reads the file; room made for new work never takes them meanwhile.
  expect((await storedOf(page, name)).filter(item => item.kind === 'parts').map(item => item.inUse)).toEqual(['this-tab']);
  await makeRoomFor(page, total(parts));
  expect(await keptOf(page, 'parts', name)).toEqual(parts);

  // A later visit: its pass (another key, over the same counts) downloads none of what the first visit's read.
  await whenResultsKept(page, name);
  const later = await context.newPage();
  await closePageWithApplicationRetirement(page);
  await openLink(later);
  const before = { ...counter };
  const again = await act(later, 'compute.qc-metrics', { key_added: 'again' });
  expect(again.refused, again.refused).toBeUndefined();
  await readsKept(later, counter);
  expect(counter.gets - before.gets, 'no GET: the pass reads the kept parts').toBe(0);
  expect(counter.bytes - before.bytes).toBe(0);

  // The file closed (another dataset open), room made for what this browser keeps of copies that spare later
  // work: the parts go, and the results a person asked for stay.
  await whenResultsKept(later, name);
  await openApp(later);
  const results = await keptOf(later, 'computed', name);
  expect(results.length).toBeGreaterThan(0);
  const spare = (await keptOf(later, 'parts', name)).concat(await keptOf(later, 'gene-index', name));
  expect(await makeRoomFor(later, total(spare))).toBeGreaterThanOrEqual(total(spare));
  expect(await keptOf(later, 'parts', name)).toEqual([]);
  expect((await storedOf(later, name)).filter(item => item.kind === 'parts')).toEqual([]);
  expect(await keptOf(later, 'computed', name)).toEqual(results);
});

/**
 * A Cell Ranger-like MatrixMarket folder (features × cells, sorted by cell)
 * written under `directory`: large enough that its matrix is read after its
 * map, in shares (`transcode/matrix-market.js`).
 */
async function matrixMarketFolder(directory, cells, genes) {
  let state = 7;
  const next = () => ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296);
  const lines = [];
  for (let cell = 0; cell < cells; cell++) {
    const held = new Set();
    while (held.size < 6) held.add(Math.floor(next() * genes));
    for (const gene of [...held].sort((a, b) => a - b)) lines.push(`${gene + 1} ${cell + 1} ${1 + Math.floor(next() * 9)}`);
  }
  const barcodes = Array.from({ length: cells }, (_, i) => `CELL${i}-1`);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'matrix.mtx'), ['%%MatrixMarket matrix coordinate integer general', `${genes} ${cells} ${lines.length}`, ...lines].join('\n') + '\n');
  await writeFile(path.join(directory, 'features.tsv'), Array.from({ length: genes }, (_, g) => `ENSG${g}\tGENE${g}\tGene Expression`).join('\n') + '\n');
  await writeFile(path.join(directory, 'barcodes.tsv'), barcodes.join('\n') + '\n');
  await writeFile(path.join(directory, 'cells.csv'), ['barcode,UMAP_1,UMAP_2', ...barcodes.map((cell, i) => `${cell},${i % 17},${(i * 7) % 23}`)].join('\n') + '\n');
  return directory;
}

test('a MatrixMarket folder\'s matrix share, which a pass reads in place of the text, is kept data: counted, listed, never converted again by a later pass, and removed by makeRoom once no tab reads it', async ({ page, context, browserName }, testInfo) => {
  test.setTimeout(240_000);
  const cells = 3000;
  await openApp(page);
  test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
  const folder = await matrixMarketFolder(testInfo.outputPath('long-day-mtx'), cells, 30);
  const name = path.basename(folder);
  await openZarrFolder(page, browserName, folder);
  await expect(page.locator('#dataset-name')).toHaveText(name);
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 60_000 }).toBe(cells);
  await waitForHistory(page, { dataset: name });
  await whenActionsDone(page);
  /** QC metrics on every cell, under `key`: once its pass has ended, nothing of it is counted. */
  const qcPass = async key => {
    const qc = await act(page, 'compute.qc-metrics', key === null ? {} : { key_added: key });
    expect(qc.refused, qc.refused).toBeUndefined();
    expect(qc.cells).toBe(cells);
    // (The mounted result's map of a store in priority order is the result's, not the pass's.)
    await expect.poll(async () => {
      const { parts, queue } = await counted(page);
      return { pass: parts.filter(([part]) => !part.startsWith('computed maps')), queue };
    }).toEqual({ pass: [], queue: 0 });
  };

  // A pass reads the matrix from the folder's matrix share, read once from the text (by the opening or for the pass,
  // whichever comes first) and held for the pass: the share and the map are kept transcodes in the kept-data space.
  await qcPass(null);
  const converted = await keptOf(page, 'converted', name);
  expect(converted.length, JSON.stringify(converted)).toBe(2);
  expect(converted.every(record => record.rank === 1), 'a transcode is made again only by reading the folder again').toBe(true);
  expect(await miscounted(page, converted), 'the kept-data space counts what each transcode takes').toEqual([]);
  // A later pass converts nothing again.
  await qcPass('again');
  expect(await keptOf(page, 'converted', name)).toEqual(converted);
  // Listed in Stored, in use while this tab is open: room made meanwhile leaves them.
  const listed = (await storedOf(page, name)).filter(item => item.kind === 'converted');
  expect(listed.map(item => item.inUse)).toEqual(converted.map(() => 'this-tab'));
  await makeRoomFor(page, Number.MAX_SAFE_INTEGER);
  expect(await keptOf(page, 'converted', name)).toEqual(converted);

  // The tab gone, nothing reads them: room made for new work removes them like any kept transcode.
  await whenHistoryKept(page);
  const later = await context.newPage();
  await closePageWithApplicationRetirement(page);
  await openApp(later);
  expect(await keptOf(later, 'converted', name)).toEqual(converted);
  expect(await makeRoomFor(later, Number.MAX_SAFE_INTEGER)).toBeGreaterThanOrEqual(total(converted));
  expect(await keptOf(later, 'converted', name)).toEqual([]);
  expect((await storedOf(later, name)).filter(item => item.kind === 'converted')).toEqual([]);
});

/**
 * Install in the page `__runScratch()`: the files of the computed store's
 * run scratch (a spilled output stream's rows), by name.
 */
const installRunScratch = page => page.evaluate(() => {
  window.__runScratch = async () => {
    const names = [];
    try {
      for await (const [name] of (await (await navigator.storage.getDirectory()).getDirectoryHandle('cellucid-run-scratch')).entries()) names.push(name);
    } catch (error) {
      // No run ever kept scratch here.
      if (error?.name !== 'NotFoundError') throw error;
    }
    return names.sort();
  };
});

/**
 * Dispatch `type` with `params` in the page and wait until its run keeps an
 * array aside (a file of the run scratch); the run goes on, `endRun` ends it.
 */
async function startUntilScratch(page, type, params) {
  await page.evaluate(([actionType, actionParams]) => {
    const controller = new AbortController();
    const run = window._cellucidActions.dispatch(actionType, actionParams, { signal: controller.signal })
      .then(({ outcome }) => ({ ended: 'landed', arrays: outcome.arrays.map(array => `${array.slot}/${array.key}`), reached: outcome.reached }), error => ({ ended: error?.name ?? String(error) }));
    window.__longDayRun = { controller, run };
  }, [type, params]);
  await expect.poll(() => page.evaluate(async () => (await window.__runScratch()).length), { message: 'the room keeps the paths aside while the run reads them', intervals: [20], timeout: 60_000 }).toBeGreaterThan(0);
}

/** How the run `startUntilScratch` started ended: stopped first, or left to land. */
const endRun = (page, { stop }) => page.evaluate(async stopIt => {
  const { cancelled } = await import('/assets/js/utils/abort.js');
  const { controller, run } = window.__longDayRun;
  if (stopIt) controller.abort(cancelled('user', 'Stopped.'));
  return run;
}, stop);

/**
 * `room` bytes left for the next run's chain (the rest of the allowance
 * counted as held elsewhere), and `type` with `params` priced there: what it
 * says, on how many workers, and why it may not finish.
 */
const pricedInRoom = (page, room, type, params) => page.evaluate(async ([roomBytes, actionType, actionParams]) => {
  const { memoryReport, setWorkingSet } = await import('/assets/js/data/memory-budget.js');
  setWorkingSet('elsewhere', 0);
  const { allowanceBytes, workingSetBytes } = memoryReport();
  setWorkingSet('elsewhere', Math.max(0, allowanceBytes - workingSetBytes - roomBytes));
  const price = await window._cellucidCompute.priceRun(actionType, actionParams);
  return { words: price.words, workers: price.workers, limit: price.limit };
}, [room, type, params]);

/**
 * Run Palantir with `params` whole in the page's own room: the most its
 * chain held (its part of the working set, `kernel-run.js` `COMPUTE_PART`),
 * the waypoints it made and its cells.
 */
const runInRoom = (page, params) => page.evaluate(async actionParams => {
  const { memoryReport, onMemoryChange } = await import('/assets/js/data/memory-budget.js');
  const { COMPUTE_PART } = await import('/assets/js/app/worker-pool/kernel-run.js');
  let most = 0;
  const stop = onMemoryChange(() => {
    most = Math.max(most, memoryReport().workingSet[COMPUTE_PART] ?? 0);
  });
  try {
    const { outcome } = await window._cellucidActions.dispatch('compute.palantir', actionParams);
    return { most, waypoints: outcome.waypoints, cells: outcome.cells };
  } finally {
    stop();
  }
}, params);

/**
 * Leave the page a room in which a Palantir run keeps its shortest paths
 * aside, from what a run holds: the price plans its second part at the most
 * waypoints a run can make and cannot know what the run will hold, which
 * plans that part at the waypoints its first part made. The room is what a
 * run in the page's own room held, its paths with it, less half the paths'
 * rows (one float32 a waypoint and a cell); the price there says the run
 * may keep them aside. Answers the price.
 */
async function leaveRoomThatSpills(page, params) {
  const held = await runInRoom(page, { ...params, key_added: 'held' });
  const room = held.most - Math.ceil((4 * held.waypoints * held.cells) / 2);
  const priced = await pricedInRoom(page, room, 'compute.palantir', params);
  expect(priced.words).toMatch(/\bmay keep up to [\d.]+ [KMG]?B aside in this browser's storage\b/);
  return priced;
}

/** What of a computation the page counts, and the runs queued: the reader's maps of mounted results are no run's. */
const computing = async page => {
  const { parts, queue } = await counted(page);
  return { parts: parts.filter(([part]) => !part.startsWith('computed maps')), queue };
};

test('a Palantir run whose shortest paths are kept aside: one stopped while it keeps them and one run whole leave no scratch in the browser\'s storage', async ({ page }) => {
  skipWithoutSample(test, 'he');
  test.setTimeout(240_000);
  const server = await serveDatasets();
  try {
    await openSessionSectionsOnLoad(page);
    await page.goto(`/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=he&acceptance=compute-long-day`, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 120_000 }).toBe(71_650);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    await waitForHistory(page);
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    await installRunScratch(page);
    expect(await page.evaluate(() => window.__runScratch())).toEqual([]);

    // Its own diffusion maps first, so each Palantir run below is Palantir's chain alone. The paths of this many cells
    // are several blocks: those of a small dataset are one, which the arena holds whatever the room.
    const params = { root: { field: 'cell_type', category: 'HSC_MPP', cell: null } };
    expect((await act(page, 'compute.palantir-diffmap', {})).refused).toBeUndefined();
    await leaveRoomThatSpills(page, params);
    const results = (await names(page)).length;

    // Stopped once the store keeps its paths aside: nothing lands, nothing is counted, no scratch is left.
    await startUntilScratch(page, 'compute.palantir', params);
    expect((await endRun(page, { stop: true })).ended).not.toBe('landed');
    await whenActionsDone(page);
    await expect.poll(() => page.evaluate(() => window.__runScratch())).toEqual([]);
    await expect.poll(() => computing(page), { timeout: 60_000 }).toEqual({ parts: [], queue: 0 });
    expect((await names(page)).length).toBe(results);

    // Run whole in the same room: it keeps its paths aside while it runs, lands, and leaves no scratch.
    await startUntilScratch(page, 'compute.palantir', params);
    const whole = await endRun(page, { stop: false });
    expect(whole.ended).toBe('landed');
    expect(whole.reached).toBeGreaterThan(0);
    expect(whole.arrays).toEqual(['obs/palantir_pseudotime', 'obs/palantir_entropy', 'obsm/palantir_fate_probabilities', 'uns/palantir_waypoints']);
    await whenActionsDone(page);
    await expect.poll(() => page.evaluate(() => window.__runScratch())).toEqual([]);
    await expect.poll(() => computing(page), { timeout: 60_000 }).toEqual({ parts: [], queue: 0 });
    expect((await names(page)).length).toBe(results + 1);
  } finally {
    await stopServing(server);
  }
});

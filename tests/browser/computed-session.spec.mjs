/**
 * Computed results travel in a session file, in the real page, between two
 * browsers (two contexts: the second keeps none of the first's results).
 * Clusters, a neighbor graph and a UMAP are computed here by the real
 * actions, on a file a person picked:
 *
 * - the Share dialog asks about intermediates only when the branches chosen
 *   hold one, What's inside names them by their methods on one line, and its
 *   choices decide what the file carries: the results a person asked for
 *   follow Results, a neighbor graph follows Intermediates;
 * - a file with every value opens in another browser with the clusters
 *   listed and the view colored by them as the sender left it, cell for
 *   cell, and nothing is computed there;
 * - a file with the results' values and the intermediates' recipes opens
 *   the same, and the graph is listed without being made;
 * - a file of recipes only opens with every result listed; the clusters the
 *   state shown colors by are computed again there, once, because their
 *   values are needed, with the sender's values, and nothing else is.
 *
 * A result computed on some of the cells and opened as its recipe is named
 * by the history and not made; the cells it was computed on are kept beside
 * what names it, so after a reload (the page and its reader anew, the same
 * browser) it is still made when its values are first needed.
 *
 * And an embedding a notebook pushed (`embedding.push`): nothing computes
 * it again, so it is in the file with its values even when the dialog says
 * Results are computed on open, and the other browser shows the values that
 * were pushed.
 *
 * And a MuData file a person picked: results computed from a modality's own
 * embedding (`rna:X_umap`, as the cells are shown it) are listed beside the
 * modality's own columns (`rna:leiden`), color a view, and travel the same
 * way to a browser that computed none of them; so do QC metrics of the
 * RNA's counts, a column of the modality (`rna:total_counts`), and PAGA by
 * the modality's own clusters, the modality's own as scanpy run on it
 * writes it (`mod['rna'].uns['paga']`).
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { workersKeepFiles } from './helpers/origin-storage.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { installComputed } from './helpers/computed.mjs';
import { sessionManifest } from './helpers/session-files.mjs';
import { clickLoadSession } from './helpers/session-buttons.mjs';
import { removeUnpacked, unpackedCorpus } from './helpers/formats-corpus.mjs';
import { lookAt } from './helpers/walk.mjs';

// A file a person picks (300 cells): the same file is opened in both browsers.
const FIXTURE = Object.freeze({ file: path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'data-mapping-full.h5ad'), name: 'data-mapping-full', cells: 300 });
const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=computed-session`;

function collectBrowserErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/** The page opened on the sample, then the file `dataset` picked (its path, its name, its cells), its history recording. */
async function openApp(page, dataset = FIXTURE) {
  await openSessionSectionsOnLoad(page);
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), dataset.file);
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(dataset.cells);
  await waitForHistory(page, { dataset: dataset.name });
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await installComputed(page);
}

const settled = async page => {
  await whenActionsDone(page);
  await waitForPageAtRest(page);
};
const categoricalOptions = page => page.locator('#categorical-field option').allTextContents();
const continuousOptions = page => page.locator('#continuous-field option').allTextContents();
const choice = (page, name, label) => page.locator(`[data-share-choice="${name}"]`).getByRole('button', { name: label, exact: true });

/** Share… with the dialog's choices changed by `choose`, then Save file: the file's bytes. */
async function saveFile(page, choose = async () => {}) {
  await page.locator('#history-share-btn').click();
  await expect(page.locator('#history-share-dialog')).toBeVisible();
  await choose();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#history-share-save').click();
  const bytes = await readFile(await (await downloadPromise).path());
  await expect(page.locator('#history-share-dialog')).toBeHidden();
  return bytes;
}

/** The elements a file names, by role: whether it carries the values of each (`final`, `intermediate` → booleans). */
async function carried(bytes) {
  const { computed } = await sessionManifest(bytes);
  const out = { final: [], intermediate: [] };
  for (const result of computed.results) for (const element of result.elements) out[element.role].push(element.arrays !== null);
  return { final: [...new Set(out.final)], intermediate: [...new Set(out.intermediate)], results: computed.results.length };
}

/** Dispatch an action in the page; its outcome. */
const act = (page, type, params = {}) => page.evaluate(async ([actionType, actionParams]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  return (await getActions().dispatch(actionType, actionParams)).outcome;
}, [type, params]);

/** Count, from now on, the results this page computes (a result finished with how it was made). */
const countComputations = page => page.evaluate(() => {
  const { adapter } = window.computedSpec;
  window.computedFinished = 0;
  const finish = adapter.computedFinish.bind(adapter);
  adapter.computedFinish = (write, said) => {
    if (said?.made !== undefined) window.computedFinished += 1;
    return finish(write, said);
  };
});

/** What the page shows of the clusters and of every result: each cell's cluster by original position, and each result's state. */
async function shownOf(page) {
  const clusters = await page.evaluate(() => {
    const state = window._cellucidState;
    const field = state.getActiveField();
    const out = [];
    for (let cell = 0; cell < field.codes.length; cell++) out[state.cellIdentity.originalAt(cell)] = field.categories[field.codes[cell]];
    return { key: field.key, clusters: out };
  });
  const { results } = await act(page, 'compute.list');
  return {
    ...clusters,
    states: Object.fromEntries(results.map(result => [result.method, result.state])),
    finished: await page.evaluate(() => window.computedFinished),
    presented: await page.evaluate(() => window.computedSpec.presented()),
  };
}

/**
 * Another browser: the same dataset opened where nothing was computed, then
 * the file loaded. Returns what that page shows.
 */
async function openedElsewhere(browser, bytes, name, key, dataset = FIXTURE) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = collectBrowserErrors(page);
  await openApp(page, dataset);
  expect(await categoricalOptions(page)).not.toContain(key);
  await countComputations(page);
  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await chooserPromise).setFiles({ name, mimeType: 'application/octet-stream', buffer: bytes });
  // The state the sender left: colored by the computed clusters.
  await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null)).toBe(key);
  await settled(page);
  await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
  // The coloring's values are in (read from the file's arrays, or computed again here).
  await page.waitForFunction(() => window._cellucidState.getActiveField()?.codes?.length === window._cellucidState.pointCount);
  await settled(page);
  const shown = await shownOf(page);
  const listed = await categoricalOptions(page);
  const numbers = await continuousOptions(page);
  await closeContextWithApplicationRetirement(context);
  return { ...shown, listed, numbers, errors };
}

/** What's inside, opened: its Intermediates line, held to one line and pictured (`walk.mjs`). */
async function intermediatesInside(page, testInfo, name) {
  const inside = page.locator('#history-share-inside');
  if (await inside.isHidden()) await page.locator('#history-share-inside-btn').click();
  await expect(inside).toBeVisible();
  await lookAt(page, testInfo, name, {
    subject: '#history-share-dialog', part: '#history-share-inside', box: '#history-share-dialog',
    oneLine: '#history-share-inside tr[data-row="Intermediates"] > td',
  });
  return inside.locator('tr[data-row="Intermediates"] > td').textContent();
}

test('what Compute made travels in a session file: with its values nothing is computed in the other browser; as its recipe it is listed and computed again when first needed', async ({ page, browser }, testInfo) => {
  test.setTimeout(300_000);
  const errors = collectBrowserErrors(page);
  await openApp(page);

  // Clusters from the file's own graph: a result a person asked for, and nothing computed on the way.
  const leiden = await act(page, 'compute.leiden', { graph: 'connectivities' });
  const key = leiden.arrays.find(array => array.slot === 'obs').key;
  await page.locator('#history-share-btn').click();
  await expect(page.locator('#history-share-dialog')).toBeVisible();
  await expect(page.locator('#history-share-intermediates-row')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('#history-share-dialog')).toBeHidden();

  // A neighbor graph and a UMAP from it, and the view colored by the clusters.
  const neighbors = await act(page, 'compute.neighbors', { use_rep: 'X_scVI' });
  await act(page, 'compute.umap', { graph: neighbors.arrays.find(array => array.slot === 'obsp' && array.key.includes('connectivities')).key, maxiter: 30 });
  await page.locator('#categorical-field').selectOption({ label: key });
  await settled(page);
  await countComputations(page);
  const here = await shownOf(page);
  expect(here.key).toBe(key);
  expect(here.states).toEqual({ leiden: 'ready', neighbors: 'ready', umap: 'ready' });

  // As the dialog opens: the results with their values, the graph as its recipe.
  const withResults = await saveFile(page, async () => {
    await expect(page.locator('#history-share-intermediates-row')).toBeVisible();
    await expect(choice(page, 'intermediates', 'Compute on open')).toHaveAttribute('aria-pressed', 'true');
    expect(await intermediatesInside(page, testInfo, 'share-intermediates-recipe')).toBe('1 (neighbors), computed again when first needed');
    await choice(page, 'intermediates', 'Include').click();
    expect(await intermediatesInside(page, testInfo, 'share-intermediates-values')).toBe('1 (neighbors), with their values');
    await choice(page, 'intermediates', 'Compute on open').click();
  });
  // A file says its intermediates only when they are included.
  expect((await sessionManifest(withResults)).scope).toMatchObject({ content: 'history', results: 'include' });
  expect((await sessionManifest(withResults)).scope).not.toHaveProperty('intermediates');
  expect(await carried(withResults)).toEqual({ final: [true], intermediate: [false], results: 3 });

  // Intermediates included: every value.
  const withAll = await saveFile(page, () => choice(page, 'intermediates', 'Include').click());
  expect((await sessionManifest(withAll)).scope).toMatchObject({ results: 'include', intermediates: 'include' });
  expect(await carried(withAll)).toEqual({ final: [true], intermediate: [true], results: 3 });
  expect(withAll.length).toBeGreaterThan(withResults.length);

  // Results computed on open: recipes only.
  const recipes = await saveFile(page, () => choice(page, 'results', 'Compute on open').click());
  expect((await sessionManifest(recipes)).scope).toMatchObject({ results: 'recompute' });
  expect(await carried(recipes)).toEqual({ final: [false], intermediate: [false], results: 3 });
  expect(recipes.length).toBeLessThan(withResults.length);
  // Nothing was computed for a save.
  expect((await shownOf(page)).finished).toBe(0);
  expect(errors).toEqual([]);

  // Every value in the file: shown at once in a browser that computed none of it, cell for cell, and nothing is computed.
  const all = await openedElsewhere(browser, withAll, 'with-everything.cellucid-session', key);
  expect(all.listed).toContain(key);
  expect(all.clusters).toEqual(here.clusters);
  expect(all.presented).toEqual(here.presented);
  expect(all.states).toEqual({ leiden: 'ready', neighbors: 'ready', umap: 'ready' });
  expect(all.finished).toBe(0);
  expect(all.errors).toEqual([]);

  // The results' values and the graph's recipe: the graph is listed, and not made while nothing reads it.
  const results = await openedElsewhere(browser, withResults, 'with-results.cellucid-session', key);
  expect(results.clusters).toEqual(here.clusters);
  expect(results.presented).toEqual(here.presented);
  expect(results.states).toEqual({ leiden: 'ready', neighbors: 'not-made', umap: 'ready' });
  expect(results.finished).toBe(0);
  expect(results.errors).toEqual([]);

  // Recipes only: every result is listed; the clusters the state is colored by are computed again, once, with the
  // sender's values, and nothing else is.
  const recipeOnly = await openedElsewhere(browser, recipes, 'recipes.cellucid-session', key);
  expect(recipeOnly.listed).toContain(key);
  expect(recipeOnly.clusters).toEqual(here.clusters);
  expect(recipeOnly.presented).toEqual(here.presented);
  expect(recipeOnly.states).toEqual({ leiden: 'ready', neighbors: 'not-made', umap: 'not-made' });
  expect(recipeOnly.finished).toBe(1);
  expect(recipeOnly.errors).toEqual([]);
});

test('an embedding a notebook pushed is in the file with its values whatever the dialog says, and the other browser holds what was pushed', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  await openApp(page);
  const pushed = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const n = window._cellucidState.cellIdentity.nOriginal;
    const values = Float32Array.from({ length: n * 2 }, (_, i) => Math.fround(i & 1 ? Math.sin((i >> 1) / 9) * 4 : Math.cos((i >> 1) / 9) * 4));
    const { outcome } = await getActions().dispatch('embedding.push', { key: 'X_pushed', n_obs: n, cells: null, dimensions: 2, values });
    return { id: outcome.result, values: Array.from(values) };
  });
  await settled(page);
  const bytes = await saveFile(page, () => choice(page, 'results', 'Compute on open').click());
  expect((await sessionManifest(bytes)).scope).toMatchObject({ results: 'recompute' });
  expect(await carried(bytes)).toEqual({ final: [true], intermediate: [], results: 1 });
  expect(errors).toEqual([]);

  const context = await browser.newContext();
  const other = await context.newPage();
  const otherErrors = collectBrowserErrors(other);
  await openApp(other);
  const chooserPromise = other.waitForEvent('filechooser');
  await clickLoadSession(other);
  await (await chooserPromise).setFiles({ name: 'pushed.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
  await expect.poll(() => other.evaluate(() => window._cellucidComputed.value().results.map(result => result.id))).toEqual([pushed.id]);
  await settled(other);
  const held = await other.evaluate(async id => {
    const read = await window.computedSpec.adapter.computedRead(id, { slot: 'obsm', key: 'X_pushed', modality: null });
    return { made: window._cellucidComputed.statusOf(id).made, presented: await window.computedSpec.presented(), values: Array.from(read.parts.values) };
  }, pushed.id);
  expect(held.made).toBe(true);
  expect(held.presented).toEqual(['obsm/X_pushed']);
  expect(held.values).toEqual(pushed.values);
  expect(otherErrors).toEqual([]);
  await closeContextWithApplicationRetirement(context);
});

test('on a MuData a person picked, results computed from a modality\'s own embedding are listed beside the modality\'s columns, color a view, and travel in a session to a browser that computed none of them, PAGA by the modality\'s clusters the modality\'s own', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const made = [];
  try {
    const dataset = { file: await unpackedCorpus('mudata', 'mudata-0.4.1', 'citeseq-subset.h5mu', made), name: 'citeseq-subset', cells: 44 };
    const errors = collectBrowserErrors(page);
    await openApp(page, dataset);
    // The modality's own columns and embedding, as the cells are shown them.
    expect(await categoricalOptions(page)).toContain('rna:leiden');
    // A graph from the RNA's own UMAP, named as the cells are shown it, and clusters and a UMAP from that graph.
    const neighbors = await act(page, 'compute.neighbors', { use_rep: 'rna:X_umap', n_neighbors: 10 });
    const graph = neighbors.arrays.find(array => array.slot === 'obsp' && array.key.includes('connectivities')).key;
    const leiden = await act(page, 'compute.leiden', { graph });
    const key = leiden.arrays.find(array => array.slot === 'obs').key;
    await act(page, 'compute.umap', { graph, maxiter: 30 });
    // PAGA by the modality's own clusters: the modality's, by its own column, as scanpy run on it writes it.
    const paga = await act(page, 'compute.paga', { groups: 'rna:leiden', graph });
    expect(paga.arrays).toEqual([{ slot: 'uns', key: 'paga', modality: 'rna' }, { slot: 'uns', key: 'leiden_sizes', modality: 'rna' }]);
    await settled(page);
    // QC metrics of the mapped modality's counts: a column of the RNA's own, shown on the cells under its name, colors a view.
    const qc = await act(page, 'compute.qc-metrics', {});
    const totals = qc.arrays.find(array => array.slot === 'obs' && /^total_counts(_\d+)?$/.test(array.key));
    expect(totals.modality).toBe('rna');
    const totalsShown = `rna:${totals.key}`;
    await settled(page);
    await expect.poll(() => continuousOptions(page)).toContain(totalsShown);
    await page.locator('#continuous-field').selectOption({ label: totalsShown });
    await settled(page);
    await page.waitForFunction(name => {
      const field = window._cellucidState.getActiveField();
      return field?.key === name && field.values?.length === window._cellucidState.pointCount;
    }, totalsShown);
    // Listed beside the modality's own clusters, each under its own name.
    await expect.poll(() => categoricalOptions(page)).toEqual(expect.arrayContaining(['rna:leiden', key]));
    await page.locator('#categorical-field').selectOption({ label: key });
    await settled(page);
    await countComputations(page);
    const here = await shownOf(page);
    expect(here.key).toBe(key);
    expect(here.states).toEqual({ leiden: 'ready', neighbors: 'ready', umap: 'ready', paga: 'ready', 'qc-metrics': 'ready' });
    expect(here.clusters.filter(cluster => cluster !== undefined && cluster !== null)).toHaveLength(dataset.cells);

    // Every value in the file: shown at once in a browser that computed none of it, cell for cell.
    const withAll = await saveFile(page, () => choice(page, 'intermediates', 'Include').click());
    expect(await carried(withAll)).toEqual({ final: [true], intermediate: [true], results: 5 });
    expect(errors).toEqual([]);
    const all = await openedElsewhere(browser, withAll, 'mudata.cellucid-session', key, dataset);
    expect(all.listed).toEqual(expect.arrayContaining(['rna:leiden', key]));
    expect(all.numbers).toContain(totalsShown);
    expect(all.clusters).toEqual(here.clusters);
    expect(all.presented).toEqual(here.presented);
    expect(all.states).toEqual({ leiden: 'ready', neighbors: 'ready', umap: 'ready', paga: 'ready', 'qc-metrics': 'ready' });
    expect(all.finished).toBe(0);
    expect(all.errors).toEqual([]);
  } finally {
    await removeUnpacked(made);
  }
});

test.describe('in a window whose storage lasts', () => {
  // A reload finds what the browser keeps: its storage is an ordinary window's (`helpers/test.mjs` `persistentStorage`).
  test.use({ persistentStorage: true });

  test('clusters computed on some of the cells and opened as their recipe are still made after a reload: their cells are kept for as long as the history that names them', async ({ page, browser }) => {
    test.setTimeout(300_000);
    // The sender: clusters of two cell types alone, shown, then the view colored by something else and saved as recipes.
    const senderContext = await browser.newContext();
    const sender = await senderContext.newPage();
    const senderErrors = collectBrowserErrors(sender);
    await openApp(sender);
    const types = await sender.evaluate(() => window._cellucidState.getFields().find(field => field.key === 'cell_type').categories.slice(0, 2));
    const some = await act(sender, 'compute.leiden', { graph: 'connectivities', cells: { field: 'cell_type', categories: types }, key_added: 'two_types' });
    expect(some.cells).toBeLessThan(300);
    await sender.locator('#categorical-field').selectOption({ label: 'two_types' });
    await settled(sender);
    await countComputations(sender);
    const there = await shownOf(sender);
    expect(there.key).toBe('two_types');
    await sender.locator('#categorical-field').selectOption({ label: 'cell_type' });
    await settled(sender);
    const recipes = await saveFile(sender, () => choice(sender, 'results', 'Compute on open').click());
    expect(await carried(recipes)).toEqual({ final: [false], intermediate: [], results: 1 });
    expect(senderErrors).toEqual([]);
    await closeContextWithApplicationRetirement(senderContext);

    // This browser: the same file picked, the session opened. The result is listed and not made.
    const errors = collectBrowserErrors(page);
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    await countComputations(page);
    const chooserPromise = page.waitForEvent('filechooser');
    await clickLoadSession(page);
    await (await chooserPromise).setFiles({ name: 'recipes.cellucid-session', mimeType: 'application/octet-stream', buffer: recipes });
    await expect.poll(() => categoricalOptions(page), { timeout: 60_000 }).toContain('two_types');
    await settled(page);
    expect((await act(page, 'compute.list')).results.map(result => [result.method, result.state])).toEqual([['leiden', 'not-made']]);
    // The cells it was computed on are kept beside the reference to it, and none are held in the page's memory for it.
    const scopesKept = () => page.evaluate(async () => {
      const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
      const catalog = keptCatalog();
      const scopes = [];
      for (const fileKey of new Set((await catalog.holders()).map(holder => holder.fileKey))) scopes.push(...await catalog.scopes(fileKey));
      return scopes;
    });
    await expect.poll(scopesKept, { timeout: 60_000 }).toHaveLength(1);
    await page.evaluate(() => window._cellucidHistories.flush());

    // A reload: the page and its reader anew. The file picked again and its history continued, naming the result.
    await openApp(page);
    // The offer of the file picked, once the sample's own (the dataset the page opened on) has given way to it.
    const offer = page.locator('.notification:not(.notification-exit)').filter({ hasText: 'Continue where you left off?' });
    await expect(offer).toHaveCount(1, { timeout: 60_000 });
    await offer.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect.poll(() => categoricalOptions(page), { timeout: 60_000 }).toContain('two_types');
    await settled(page);
    await countComputations(page);
    expect((await act(page, 'compute.list')).results.map(result => [result.method, result.state])).toEqual([['leiden', 'not-made']]);
    expect(await scopesKept()).toHaveLength(1);
    // Its values are needed now: it is made, once, on the cells the sender computed it on, with the sender's values.
    await page.locator('#categorical-field').selectOption({ label: 'two_types' });
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    await page.waitForFunction(() => window._cellucidState.getActiveField()?.key === 'two_types' && window._cellucidState.getActiveField()?.codes?.length === window._cellucidState.pointCount);
    await settled(page);
    const here = await shownOf(page);
    expect(here.states).toEqual({ leiden: 'ready' });
    expect(here.clusters).toEqual(there.clusters);
    expect(here.finished).toBe(1);
    expect(errors).toEqual([]);
  });
});

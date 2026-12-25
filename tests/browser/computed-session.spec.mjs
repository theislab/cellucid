/**
 * Computed results travel in a session file, in the real page, between two
 * browsers (two contexts: the second keeps none of the first's results).
 * Clusters, a neighbor graph and a UMAP are computed here by the real
 * actions, on a file a person picked:
 *
 * - the Save dialog asks about intermediates only when the branches chosen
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
 * A session whose clusters come out different here (other code computed
 * them for the sender) opens as the sender left it, colored by the values
 * computed here, and the Computed list says that they changed; so does the
 * work continued after a reload in a browser that no longer keeps them. What
 * the session says of the sender's clusters (a filter, a color, a name) is
 * left out, in one sentence; what is said of the clusters computed here is
 * there when the work is continued, unless they come out different again.
 *
 * And an embedding a notebook pushed (`embedding.push`): nothing computes
 * it again, so it is in the file with its values even when the dialog says
 * Results are computed on open, and the other browser shows the values that
 * were pushed.
 *
 * Clusters refined a second time take the place of the refinement they read,
 * which nothing shows after: a file of recipes, and the work continued after
 * a reload in a browser that no longer keeps any value, both have them as
 * they were, the first refinement computed before the second, and a name
 * given to a cluster stays.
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
import { expectStarted } from './helpers/start.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { keptCollected, workersKeepFiles } from './helpers/origin-storage.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { waitForHistory, whenHistoryKept } from './helpers/state-history.mjs';
import { installComputed } from './helpers/computed.mjs';
import { sessionManifest } from './helpers/session-files.mjs';
import { clickLoadSession, whenSessionWhole } from './helpers/session-buttons.mjs';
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
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  // What is computed before this browser's storage has answered is kept in memory, for this visit alone; a window
  // that keeps nothing (Playwright's ephemeral WebKit contexts) has nothing to wait for.
  if (await workersKeepFiles(page)) await keptCollected(page);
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

/** Save… with the dialog's choices changed by `choose`, then Save file: the file's bytes. */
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

/** From now on this page's code gives each cell the cluster after the one it gives it, as another version of a method might. */
const computeOtherClusters = page => page.evaluate(() => {
  const { adapter } = window.computedSpec;
  const put = adapter.computedPut.bind(adapter);
  adapter.computedPut = (write, element, options) => {
    if (element.slot !== 'obs') return put(write, element, options);
    const [first, ...rest] = element.column.categories;
    return put(write, { ...element, column: { ...element.column, categories: [...rest, first] } }, options);
  };
});

/** Hide a cluster, color one, name one and highlight one. */
async function sayOfClusters(page, key) {
  const field = { source: 'obs', key };
  await act(page, 'highlight.category', { field, categories: ['1'] });
  await act(page, 'filter.category.visibility', { field, categories: ['0'], visible: false });
  await act(page, 'color.category', { field, category: '1', color: '#123456' });
  await act(page, 'category.rename', { field, category: '1', name: 'Mine' });
}

/** What the state says of categories: the fields filtered and colored, the names given, the highlight groups with their cells. */
const saidOf = page => page.evaluate(async () => {
  const { getStateDomains } = await import('/assets/js/app/actions/index.js');
  const value = id => getStateDomains().owner(id).capture();
  return {
    filters: value('filters').views[0].map(entry => [entry.field.key, entry.hidden]),
    colors: value('colors').views[0].map(entry => [entry.field.key, entry.colors]),
    names: value('field-overlays').renamedCategories.map(({ field, category, name }) => [field, category, name]),
    groups: value('highlights').pages.flatMap(each => each.groups).map(group => ({ label: group.label, category: group.category ?? null, cells: [...group.cells] })),
  };
});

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

/** What's inside, opened: its Intermediates line says `says`, held to one line and pictured (`walk.mjs`). */
async function intermediatesInside(page, testInfo, name, says) {
  const inside = page.locator('#history-share-inside');
  if (await inside.isHidden()) await page.locator('#history-share-inside-btn').click();
  await expect(inside).toBeVisible();
  await expect(inside.locator('dt', { hasText: /^Intermediates$/ }).locator('+ dd')).toHaveText(says);
  await lookAt(page, testInfo, name, {
    subject: '#history-share-dialog', part: '#history-share-inside', box: '#history-share-dialog',
    // The sixth of its facts.
    oneLine: '#history-share-inside dd:nth-of-type(6)',
  });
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
    await intermediatesInside(page, testInfo, 'share-intermediates-recipe', '1 (neighbors), computed again when first needed');
    await choice(page, 'intermediates', 'Include').click();
    await intermediatesInside(page, testInfo, 'share-intermediates-values', '1 (neighbors), with their values');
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

  /**
   * The page anew, the file picked again, and every value it kept, of `kept` results, gone from this browser (no page
   * shows them). Answers the press of Continue.
   */
  async function continued(page, kept) {
    await whenHistoryKept(page);
    await openApp(page);
    expect(await page.evaluate(async () => {
      const { listComputedResults, removeComputedResults } = await import('/assets/js/data/kept/computed-results.js');
      return removeComputedResults((await listComputedResults()).map(result => result.id));
    })).toEqual({ removed: kept, held: 0 });
    await countComputations(page);
    const offer = page.locator('.notification:not(.notification-exit)').filter({ hasText: 'Continue where you left off?' });
    await expect(offer).toHaveCount(1, { timeout: 60_000 });
    return () => offer.getByRole('button', { name: 'Continue', exact: true }).click();
  }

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
    await whenHistoryKept(page);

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

  test('clusters that come out different when they are computed again color the view of the session that names them, and of the work continued after a reload, and are listed as changed; what was said of the ones before is left out in one sentence', async ({ page, browser }) => {
    test.setTimeout(300_000);
    // The sender, whose code gives each cell the cluster after the one this page's gives it; the view is colored by them.
    const senderContext = await browser.newContext();
    const sender = await senderContext.newPage();
    const senderErrors = collectBrowserErrors(sender);
    await openApp(sender);
    await computeOtherClusters(sender);
    const { arrays } = await act(sender, 'compute.leiden', { graph: 'connectivities' });
    const { key } = arrays.find(array => array.slot === 'obs');
    await sender.locator('#categorical-field').selectOption({ label: key });
    await settled(sender);
    await countComputations(sender);
    const there = await shownOf(sender);
    const names = await sender.evaluate(() => [...window._cellucidState.getActiveField().categories]);
    await sayOfClusters(sender, key);
    const said = await saidOf(sender);
    expect([said.filters, said.names, said.groups.map(group => group.category)]).toEqual([[[key, ['0']]], [[key, '1', 'Mine']], ['Mine']]);
    const recipes = await saveFile(sender, () => choice(sender, 'results', 'Compute on open').click());
    expect(senderErrors).toEqual([]);
    await closeContextWithApplicationRetirement(senderContext);

    const errors = collectBrowserErrors(page);
    /** The view colored by the clusters computed here, once, and the list saying that they are not the sender's. */
    const opened = async () => {
      await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null), { timeout: 60_000 }).toBe(key);
      await page.waitForFunction(() => window._cellucidState.getActiveField()?.codes?.length === window._cellucidState.pointCount);
      await settled(page);
      const here = await shownOf(page);
      expect(here.clusters).toEqual(there.clusters.map(name => names.at(names.indexOf(name) - 1)));
      expect(here.states).toEqual({ leiden: 'values-changed' });
      expect(here.finished).toBe(1);
    };
    const leftOut = page.locator('.notification:not(.notification-exit)').filter({ hasText: `The filter, colors and names on "${key}" are left out: its clusters came out different here.` });
    /** Nothing said of the clusters; the highlight of one keeps its cells and its label. */
    const nothingSaid = groups => ({ filters: [], colors: [], names: [], groups: groups.map(group => ({ ...group, category: null })) });
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    await countComputations(page);
    const chooserPromise = page.waitForEvent('filechooser');
    await clickLoadSession(page);
    await (await chooserPromise).setFiles({ name: 'recipes.cellucid-session', mimeType: 'application/octet-stream', buffer: recipes });
    await opened();
    await expect(leftOut).toHaveCount(1);
    expect(await saidOf(page)).toEqual(nothingSaid(said.groups));

    // Said of the clusters here, then a reload, and the values leave this browser (no page shows them): the work
    // continued has them computed once more, and what was said of them is there.
    await sayOfClusters(page, key);
    const mine = await saidOf(page);
    expect([mine.filters, mine.names]).toEqual([said.filters, said.names]);
    const goOn = await continued(page, 1);
    await goOn();
    // The clusters have their name back before the filter and the highlight are: all is read once the session is whole.
    await whenSessionWhole(page);
    await settled(page);
    expect(await saidOf(page)).toEqual(mine);
    expect(await page.evaluate(() => window.computedFinished)).toBe(1);
    await expect(leftOut).toHaveCount(0);

    // Continued where they come out different again: left out, in the same words.
    const goOnElsewhere = await continued(page, 1);
    await computeOtherClusters(page);
    await goOnElsewhere();
    await expect(leftOut).toHaveCount(1, { timeout: 60_000 });
    await settled(page);
    expect(await saidOf(page)).toEqual(nothingSaid(mine.groups));
    expect(errors).toEqual([]);
  });

  test('clusters refined twice are as they were in a session of recipes, and in the work continued after a reload that finds no value kept: the refinement they replaced is computed before them, and the name given to one stays', async ({ page, browser }) => {
    test.setTimeout(300_000);
    // The sender: clusters, one of them refined, a part of it refined again under the same name, and a cluster named.
    const senderContext = await browser.newContext();
    const sender = await senderContext.newPage();
    const senderErrors = collectBrowserErrors(sender);
    await openApp(sender);
    await act(sender, 'compute.leiden', { graph: 'connectivities' });
    const refine = (field, category) => act(sender, 'compute.leiden', { graph: 'connectivities', restrict_to: { field, categories: [category] }, resolution: 2 });
    const first = await refine('leiden', '0');
    const second = await refine('leiden_R', '0,0');
    expect(second.arrays).toEqual(first.arrays);
    await sender.locator('#categorical-field').selectOption({ label: 'leiden_R' });
    await settled(sender);
    await act(sender, 'category.rename', { field: { source: 'obs', key: 'leiden_R' }, category: '1', name: 'Mine' });
    await countComputations(sender);
    const there = await shownOf(sender);
    expect(there.clusters).toContain('0,0,0');
    expect(there.clusters).toContain('Mine');
    // Nothing shows the first refinement: the second has its name.
    expect((await act(sender, 'compute.list')).results.map(result => result.result).sort()).toEqual(['obs/leiden', 'obs/leiden_R']);
    const recipes = await saveFile(sender, () => choice(sender, 'results', 'Compute on open').click());
    // The file names the refinement replaced too, which a step of its history made.
    expect(await carried(recipes)).toEqual({ final: [false], intermediate: [], results: 3 });
    expect(senderErrors).toEqual([]);
    await closeContextWithApplicationRetirement(senderContext);

    const errors = collectBrowserErrors(page);
    /** The view colored by them, made here, cell for cell the sender's with the name given, once the session is whole: until then none of its results is kept. */
    const opened = async () => {
      await whenSessionWhole(page);
      await page.waitForFunction(() => window._cellucidState.getActiveField()?.codes?.length === window._cellucidState.pointCount);
      await settled(page);
      expect(await page.evaluate(() => window._cellucidState.getActiveField().key)).toBe('leiden_R');
      expect((await shownOf(page)).clusters).toEqual(there.clusters);
      expect((await act(page, 'compute.list')).results.map(({ result, state }) => [result, state])).toContainEqual(['obs/leiden_R', 'ready']);
    };
    await openApp(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    await countComputations(page);
    const chooserPromise = page.waitForEvent('filechooser');
    await clickLoadSession(page);
    await (await chooserPromise).setFiles({ name: 'refined.cellucid-session', mimeType: 'application/octet-stream', buffer: recipes });
    await opened();

    // The clusters, the refinement replaced and the one shown: each computed here, and gone with the rest.
    const goOn = await continued(page, 3);
    await goOn();
    await opened();
    expect(errors).toEqual([]);
  });
});

/**
 * Reference mapping (`compute.ingest`, scanpy's `tl.ingest`) as a person
 * and an agent use it, in each engine: the cells of the dataset open mapped
 * onto a reference read beside it by a reader of its own.
 *
 * - Pancreas split in two as its numbers of scanpy's were measured on
 *   (`helpers/dataset-halves.mjs`; the reference stores scanpy's principal
 *   components): the query half mapped onto the reference half named by its
 *   link carries labels as accurate as scanpy's vote over the exact nearest
 *   reference cells (`tests/fixtures/compute/ingest-reference/`); Undo takes
 *   the mapping back and Redo brings the same bytes; an agent's link this
 *   tab has not seen is asked about first, each time it is allowed once
 *   (declined, the host hears nothing); a run stopped while the reference
 *   opens (an agent's by the turn's Stop, the person's by its row's Cancel:
 *   the run is in the queue while its reference opens) leaves no reader of
 *   it open (a host of the
 *   spec's own holds the reads: a page's routes see no worker's request in
 *   Firefox); a local file as the reference, kept with its handle
 *   in Chromium and picked in the form in Firefox and Safari (kept for the
 *   tab); the steps replayed on another dataset map it too; a session of
 *   recipes opened where the reference can no longer be reached lists the
 *   mapping as not made and says why.
 * - Pancreas mapped onto its own sample, two labelings carried by Several…
 *   in the form: each written with its confidence, each the labels a run
 *   carrying it alone gives.
 * - PBMCs mapped onto the Pancreas sample by its name: PCA computed on the
 *   reference first (no sample stores loadings), and kept for it under the
 *   version the catalog names, so a mapping onto it in a later visit computes
 *   nothing first; the form then says how many of the components' genes the
 *   cells hold (a mouse reference: not every one).
 * - A reference written by anndata 0.12 as Zarr v3 (the corpus's scanpy-like
 *   store, its record arrays with no endian): read, and a dataset mapped onto
 *   itself is placed on its own reference cells, each its own nearest.
 *
 * What a saved session, Save AnnData, anndata, cellucid-python and
 * cellucid-r do with a mapping is the first-class row's
 * (`compute-first-class-reference.spec.mjs`); its time at full size is
 * `compute-scale.spec.mjs`'s.
 */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { act, look } from './helpers/compute-rows.mjs';
import { anotherPage, openSession, settled } from './helpers/compute-first-class-walks.mjs';
import { RECIPES, shared } from './helpers/history-share.mjs';
import { HALVES_SKIP, PANCREAS_INGEST, labelAccuracy, writeHalves } from './helpers/dataset-halves.mjs';
import { SAMPLES, serveDatasets, skipWithoutSample, stopServing } from './helpers/datasets-host.mjs';
import { categoriesOf } from './helpers/drawing-gestures.mjs';
import { waitForDatasetReady, waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { zipEntryData } from './helpers/anndata-zarr-zip.mjs';
import { writeServedFixture } from './helpers/served-fixture.mjs';
import { sampleUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { PERMISSIONS_STORAGE_KEY } from '../../assets/js/app/agent/presence/permissions.js';
import { KERNEL_RUNS_STORAGE_KEY } from '../../assets/js/app/worker-pool/kernel-run.js';
import { chooseFiles } from './helpers/file-input.mjs';
import { listenForBrowsers } from './helpers/free-port.mjs';
import { openRow } from './helpers/compute-workflow.mjs';
import { answerPickers, pickWithFileItem } from './helpers/local-file-pickers.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The cells of the PBMC sample (10x Genomics' 10k). */
const PBMC_CELLS = 11_769;

/** What the mapping is asked to carry and where to place the cells: the reference's cell types and its UMAP. */
const CARRY = Object.freeze({ labels: ['cell_type'], embedding: 'X_umap' });

/** Dispatch an action as the page's person (`meta` empty) or an agent in a turn: `{outcome}`, or `{refused: {code, kind, message}}`. */
const dispatch = (page, type, params, meta = {}) => page.evaluate(async ([actionType, actionParams, actionMeta]) => {
  try {
    return { outcome: (await window._cellucidActions.dispatch(actionType, actionParams, actionMeta)).outcome };
  } catch (error) {
    return { refused: { code: error.code ?? null, kind: error.kind ?? null, message: error.message } };
  }
}, [type, params, meta]);
const asAgent = (page, type, params) => dispatch(page, type, params, { origin: 'agent', agent: 'Claude', turn: 't1' });

/** How many PCAs the page has computed (`kernelRuns`, as it keeps them): each solves its one eigenproblem, a projection none. */
const pcasMade = page => page.evaluate(key => Object.entries(JSON.parse(localStorage.getItem(key) ?? 'null')?.runs ?? {})
  .filter(([phase]) => phase.startsWith('pca-krylov.eigen@')).reduce((sum, [, runs]) => sum + runs.length, 0), KERNEL_RUNS_STORAGE_KEY);

/** The dataset at `url` opened by its link, every one of its `cells`, at rest. */
async function openLink(page, url, cells) {
  await page.goto(`/?data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
  await waitForDatasetReady(page, cells, { timeout: 120_000 });
  await whenActionsDone(page);
  await waitForPageAtRest(page, { timeout: 120_000 });
}

/**
 * The reference half served by a host of this spec's own, which counts what it
 * is asked and, while `holding`, answers nothing until let go: a worker's
 * requests are seen and held in every engine (a page's routes see none of a
 * worker's in Firefox).
 */
async function referenceHost(file) {
  const bytes = readFileSync(file);
  const waiting = [];
  const host = { requests: 0, holding: false };
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const answer = (request, response) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = range === null ? 0 : Number(range[1]);
    const end = range === null || range[2] === '' ? bytes.length - 1 : Math.min(bytes.length - 1, Number(range[2]));
    response.writeHead(range === null ? 200 : 206, { ...headers, 'Content-Length': end - start + 1, ...(range === null ? {} : { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` }) });
    response.end(request.method === 'HEAD' ? undefined : bytes.subarray(start, end + 1));
  };
  const server = http.createServer((request, response) => {
    if (request.method === 'OPTIONS') {
      response.writeHead(204, headers).end();
      return;
    }
    host.requests += 1;
    if (host.holding) waiting.push(() => answer(request, response));
    else answer(request, response);
  });
  const port = await listenForBrowsers(server);
  return Object.assign(host, {
    url: `http://127.0.0.1:${port}/${path.basename(file)}`,
    held: () => waiting.length,
    release() {
      host.holding = false;
      for (const go of waiting.splice(0)) go();
    },
    async close() {
      host.release();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  });
}

/** The mapping's results as the Computed list has them, by the key of the labels each carried. */
const mappings = page => page.evaluate(() => window._cellucidComputed.value().results.filter(result => result.method === 'ingest')
  .map(result => ({ id: result.id, labels: result.recipe.keys['labels.0'], digests: Object.fromEntries(result.elements.map(element => [`${element.slot}/${element.key}`, element.digest])) })));

/** The key of the labels a mapping's outcome wrote. */
const labelsOf = outcome => outcome.arrays.find(array => array.slot === 'obs' && !array.key.endsWith('_confidence')).key;

/** Whether the page holds a reference open now (`app/compute/reference.js`), by the name it was asked by. */
const referenceOpen = (page, reference) => page.evaluate(async name => {
  const lease = await window._cellucidCompute.references.peek({ reference: name, type: 'compute.ingest' });
  lease?.release();
  return lease !== null;
}, reference);

test.describe('Pancreas split in two', () => {
  skipWithoutSample(test, 'pancreas');
  test.skip(HALVES_SKIP !== false, String(HALVES_SKIP));
  let halves = null;
  test.beforeAll(() => { halves = writeHalves('pancreas', { split: 'hash', name: 'ingest-pancreas', basis: true }); });
  test.afterAll(() => halves?.remove());

  test('the query half mapped onto the reference half named by its link carries scanpy\'s labels; Undo takes the mapping back and Redo brings the same bytes', async ({ page }) => {
    test.setTimeout(240_000);
    await openLink(page, halves.query.url, halves.query.cells);
    // scanpy's centring, by name.
    const outcome = await act(page, 'compute.ingest', { reference: halves.reference.url, ...CARRY, center: 'query' });
    expect(outcome.refused).toBeUndefined();
    expect(outcome).toMatchObject({ cells: halves.query.cells, references: halves.reference.cells, shared: PANCREAS_INGEST.genes.length, exact: true });
    // The components the reference stores are read, not computed.
    expect(outcome.resolved).toMatchObject({ origin: 'stored', basis: 'PCs', center: 'query' });
    // The labels: scanpy's vote over the exact nearest reference cells of its own projection, cell for cell.
    expect(await labelAccuracy(page, 'cell_type', labelsOf(outcome))).toBeCloseTo(PANCREAS_INGEST.exact.accuracy, 6);
    await settled(page);
    const made = await mappings(page);
    expect(made).toHaveLength(1);

    await act(page, 'history.undo');
    await settled(page);
    expect(await mappings(page), 'undone: the mapping is gone').toEqual([]);
    await act(page, 'history.redo');
    await settled(page);
    expect(await mappings(page), 'redone: the same mapping, the same bytes').toEqual(made);
  });

  test('an agent\'s link this tab has not seen is asked about first: declined, the reference\'s host hears nothing; allowed, the cells are mapped', async ({ page }) => {
    test.setTimeout(240_000);
    const host = await referenceHost(halves.reference.file);
    try {
      // How long a mapping takes is the computer's: on a slow one it is asked about as heavy work too, before its link.
      await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({ kinds: { heavy: 'allow' } })), PERMISSIONS_STORAGE_KEY);
      await openLink(page, halves.query.url, halves.query.cells);
      const card = page.locator('#agent-presence .agent-confirm');
      const declining = asAgent(page, 'compute.ingest', { reference: host.url, ...CARRY });
      await expect(card).toHaveAttribute('data-asking', 'unseen-link');
      await expect(card).toHaveAttribute('data-action', 'compute.ingest');
      await card.locator('.agent-confirm-deny').click();
      expect((await declining).refused).toMatchObject({ code: 'action-declined' });
      expect(host.requests, 'the reference\'s host hears nothing').toBe(0);
      expect(await mappings(page)).toEqual([]);

      const allowing = asAgent(page, 'compute.ingest', { reference: host.url, ...CARRY });
      await expect(card).toHaveAttribute('data-asking', 'unseen-link');
      await card.locator('.agent-confirm-allow').click();
      // Then what any agent's run of it asks: what it downloads of the reference into this browser.
      await expect(card.locator('.agent-confirm-why')).toContainText(/downloads about .* of the reference/);
      await card.locator('.agent-confirm-allow').click();
      const { outcome } = await allowing;
      expect(outcome).toMatchObject({ cells: halves.query.cells, references: halves.reference.cells });
      expect(host.requests, 'the reference is read once allowed').toBeGreaterThan(0);
      // Allowed once: the next mapping onto it is asked about it again.
      const again = asAgent(page, 'compute.ingest', { reference: host.url, ...CARRY, n_neighbors: 10, if_exists: 'keep' });
      await expect(card).toHaveAttribute('data-asking', 'unseen-link');
      await card.locator('.agent-confirm-deny').click();
      expect((await again).refused).toMatchObject({ code: 'action-declined' });
    } finally {
      await host.close();
    }
  });

  test('a mapping stopped while its reference opens, an agent\'s by the turn\'s Stop and the person\'s by its row\'s Cancel, leaves no reader of it open, and the next opens it again', async ({ page }) => {
    test.setTimeout(240_000);
    const host = await referenceHost(halves.reference.file);
    try {
      await openLink(page, halves.query.url, halves.query.cells);
      // The reference's reads are held: its opening is under way, and stays so until they are let go.
      host.holding = true;
      const card = page.locator('#agent-presence .agent-confirm');
      const running = asAgent(page, 'compute.ingest', { reference: host.url, ...CARRY });
      await expect(card).toHaveAttribute('data-asking', 'unseen-link');
      await card.locator('.agent-confirm-allow').click();
      await expect.poll(() => host.held(), 'the reference is being opened').toBeGreaterThan(0);
      // The person stops what the agent's turn runs.
      await page.locator('#agent-presence .agent-activity-stop').click();
      expect((await running).refused, 'the mapping is stopped').toBeTruthy();
      host.release();
      await settled(page);
      expect(await referenceOpen(page, host.url), 'no reader of the reference is open').toBe(false);
      expect(await mappings(page)).toEqual([]);
      // The person's own run takes its place in the queue as its reference opens: its row's Cancel stops the opening.
      host.holding = true;
      const row = await openRow(page, 'cell-types');
      const stopped = page.evaluate(async ([type, params]) => {
        try {
          await window._cellucidActions.dispatch(type, params);
          return 'ran';
        } catch (error) {
          return error?.name === 'AbortError' ? 'stopped' : String(error?.message ?? error);
        }
      }, ['compute.ingest', { reference: host.url, ...CARRY }]);
      await expect.poll(() => host.held(), 'the reference is being opened').toBeGreaterThan(0);
      await row.locator('.compute-cancel').click();
      expect(await stopped, 'the person\'s mapping is stopped').toBe('stopped');
      host.release();
      await settled(page);
      expect(await referenceOpen(page, host.url), 'no reader of the reference is open').toBe(false);
      expect(await mappings(page)).toEqual([]);
      // The person's own run opens it again; once it ends, the page keeps it open for a next mapping, until let go.
      const outcome = await act(page, 'compute.ingest', { reference: host.url, ...CARRY });
      expect(outcome).toMatchObject({ cells: halves.query.cells, references: halves.reference.cells });
      await settled(page);
      expect(await referenceOpen(page, host.url), 'the page keeps the reference the run mapped onto').toBe(true);
      await page.evaluate(() => window._cellucidCompute.references.letGo());
      expect(await referenceOpen(page, host.url), 'let go, no reader of it is open').toBe(false);
    } finally {
      await host.close();
    }
  });

  test('a file of this computer as the reference: read through the handle kept where the browser gives one, else picked in the form and kept for the tab', async ({ page, browserName }) => {
    test.setTimeout(240_000);
    const reference = { name: 'reference.h5ad', url: halves.reference.url };
    if (browserName === 'chromium') {
      // Open… › File…: the file is kept in My datasets with its handle.
      await answerPickers(page, reference);
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expectStarted(page);
      await pickWithFileItem(page);
    } else {
      // No handle: My datasets lists the file, which the browser reads only once it is picked again.
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expectStarted(page);
      await openCollapsedPanels(page);
      await chooseFiles(page.locator('#user-data-file-input'), { name: reference.name, mimeType: 'application/octet-stream', buffer: readFileSync(halves.reference.file) });
    }
    await waitForDatasetReady(page, halves.reference.cells, { timeout: 120_000 });
    const named = await page.evaluate(async () => {
      const { listMyDatasets } = await import('/assets/js/app/library/my-datasets.js');
      return (await listMyDatasets()).find(entry => entry.source.kind === 'file')?.name ?? null;
    });
    expect(named, 'My datasets lists the file').not.toBeNull();
    // The query opened next in the same tab, by its link.
    expect((await act(page, 'dataset.open', { name: halves.query.url })).refused).toBeUndefined();
    await waitForDatasetReady(page, halves.query.cells, { timeout: 120_000 });
    await whenActionsDone(page);
    await waitForPageAtRest(page, { timeout: 120_000 });
    const row = await openRow(page, 'cell-types');
    await row.getByRole('combobox', { name: 'Method', exact: true }).selectOption('ingest');
    const name = row.getByRole('textbox', { name: 'Reference' });
    const status = row.locator('.reference-field .status-line');
    await name.fill(named);
    await name.press('Tab');
    if (browserName !== 'chromium') {
      // The browser reads a file of this computer once it is picked: the form offers Pick…, and keeps it for the tab.
      await expect(row.locator('.reference-pick')).toBeVisible({ timeout: 60_000 });
      await chooseFiles(row.locator('.reference-field input[type=file]'), { name: reference.name, mimeType: 'application/octet-stream', buffer: readFileSync(halves.reference.file) });
    }
    // Chromium reads it through the handle kept, with the leave this tab was given: nothing to pick.
    await expect(status).toHaveText(new RegExp(`${halves.reference.cells.toLocaleString('en-US')} cells`), { timeout: 60_000 });
    await expect(row.locator('.reference-pick')).toBeHidden();
    await row.locator('.compute-run').click();
    await expect.poll(async () => (await mappings(page)).length, { timeout: 120_000 }).toBe(1);
    await settled(page);
    const [mapped] = await mappings(page);
    expect(await labelAccuracy(page, 'cell_type', mapped.labels)).toBeCloseTo(PANCREAS_INGEST.exact.accuracy, 6);
  });

  test('the steps replayed on another dataset map its cells onto the reference too', async ({ page }) => {
    test.setTimeout(240_000);
    await openLink(page, halves.query.url, halves.query.cells);
    await act(page, 'compute.ingest', { reference: halves.reference.url, ...CARRY });
    await settled(page);
    const plan = await act(page, 'history.save', { content: 'steps', name: 'Mapped onto the reference' });
    // The other half's twin: the reference half's own cells, opened as the dataset, mapped onto it.
    await openLink(page, halves.reference.url, halves.reference.cells);
    const replayed = await act(page, 'history.replay', { saved: plan.saved });
    expect(replayed.report.filter(entry => !['applied', 'unchanged'].includes(entry.outcome)).map(entry => `${entry.label}: ${entry.outcome} (${entry.reason})`), 'every step replays').toEqual([]);
    await settled(page);
    const [mapped] = await mappings(page);
    // Every cell of this dataset is given a label of the reference.
    const { codes } = await categoriesOf(page, mapped.labels);
    expect(codes).toHaveLength(halves.reference.cells);
    expect(codes.filter(code => code < 0)).toEqual([]);
  });
});

test.describe('a reference that can no longer be reached', () => {
  skipWithoutSample(test, 'pancreas');
  test.skip(HALVES_SKIP !== false, String(HALVES_SKIP));

  test('a session of recipes opened where its reference is gone lists the mapping as not made, saying why', async ({ page, browser }) => {
    test.setTimeout(240_000);
    const halves = writeHalves('pancreas', { split: 'hash', name: 'ingest-pancreas-gone' });
    const contexts = [];
    try {
      await openLink(page, halves.query.url, halves.query.cells);
      await act(page, 'compute.ingest', { reference: halves.reference.url, ...CARRY });
      await settled(page);
      const bytes = await shared(page, RECIPES);
      const results = (await act(page, 'compute.list')).results.map(result => result.result);
      halves.removeReference();
      const other = await anotherPage(browser, contexts);
      await openLink(other, halves.query.url, halves.query.cells);
      await openSession(other, bytes, results, 'the session of recipes');
      const [row] = (await act(other, 'compute.list')).results;
      expect(row.state).toBe('not-made');
      // Make says why it cannot make it: its reference cannot be opened.
      const made = await dispatch(other, 'compute.make', { result: row.result });
      expect(made.refused, 'Make cannot read the reference').toMatchObject({ kind: 'NOT_FOUND' });
      expect(made.refused.message).toContain('was not found');
      expect((await act(other, 'compute.list')).results[0].state).toBe('not-made');
    } finally {
      for (const context of contexts) await closeContextWithApplicationRetirement(context);
      halves.remove();
    }
  });
});

test.describe('Pancreas mapped onto its sample, two labelings carried', () => {
  skipWithoutSample(test, 'pancreas');

  test('a person carries two labelings by Several… in one run: each written under its key with its confidence, each the labels a run carrying it alone gives', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const server = await serveDatasets({ held: [SAMPLES.pancreas] });
    try {
      await page.goto(`/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=pancreas`, { waitUntil: 'domcontentloaded' });
      await expectStarted(page);
      await waitForDatasetReady(page, 3_696, { timeout: 120_000 });
      await whenActionsDone(page);
      const row = await openRow(page, 'cell-types');
      await row.getByRole('combobox', { name: 'Method', exact: true }).selectOption('ingest');
      const name = row.getByRole('textbox', { name: 'Reference' });
      await name.fill('pancreas');
      await name.press('Tab');
      // A sample opens as soon as it is named, and Labels carried lists its labelings.
      await expect(row.locator('.reference-field .status-line')).toHaveText(/3,696 cells/, { timeout: 60_000 });
      const carried = row.getByRole('combobox', { name: 'Labels carried', exact: true });
      await expect(carried.locator('option', { hasText: 'clusters_coarse' })).toHaveCount(1);
      await carried.selectOption({ label: 'Several…' });
      const toggles = row.getByRole('group', { name: 'Labels carried' });
      // The field Automatic reads (the reference's clusters) is the first on; its coarse level is pressed beside it.
      await expect(toggles.getByRole('button', { name: 'clusters', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await toggles.getByRole('button', { name: 'clusters_coarse', exact: true }).click();
      await expect(toggles.getByRole('button', { name: 'clusters_coarse', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await look(page, testInfo, 'ingest-two-labelings', 'cell-types');
      await row.locator('.compute-run').click();
      await expect.poll(async () => (await mappings(page)).length, { timeout: 180_000 }).toBe(1);
      await settled(page);
      const [both] = await page.evaluate(() => window._cellucidComputed.value().results.filter(result => result.method === 'ingest')
        .map(result => ({ keys: result.recipe.keys, labels: result.recipe.params.labels })));
      expect(both.labels, 'the recipe names both, in the order turned on').toEqual(['clusters', 'clusters_coarse']);
      for (const at of ['0', '1']) expect(both.keys[`confidence.${at}`], 'each confidence beside its labels').toBe(`${both.keys[`labels.${at}`]}_confidence`);
      // Each labeling as a run carrying it alone labels the cells: one search, a vote each.
      for (const [at, labeling] of [['0', 'clusters'], ['1', 'clusters_coarse']]) {
        const { outcome: alone, refused } = await dispatch(page, 'compute.ingest', { reference: 'pancreas', labels: [labeling], if_exists: 'keep' });
        expect(refused).toBeUndefined();
        const [several, own] = [await categoriesOf(page, both.keys[`labels.${at}`]), await categoriesOf(page, labelsOf(alone))];
        expect(several.categories, `${labeling}: its categories`).toEqual(own.categories);
        expect(several.codes, `${labeling}: each cell's label`).toEqual(own.codes);
        await settled(page);
      }
    } finally {
      await stopServing(server);
    }
  });
});

test.describe('PBMCs mapped onto the Pancreas sample by its name', () => {
  skipWithoutSample(test, 'pbmc10k');
  skipWithoutSample(test, 'pancreas');
  // The later visit finds the PCA where a browser keeps it: WebKit's ephemeral test contexts keep nothing (`helpers/test.mjs` `persistentStorage`).
  test.use({ persistentStorage: true });

  test('PCA is computed on the reference first and kept for it: in a later visit nothing is computed first, and the form says how many of its component genes the cells hold', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const server = await serveDatasets({ held: [SAMPLES.pbmc10k, SAMPLES.pancreas] });
    /** The PBMCs open, and the reference named in the form: its row, once the form says what the run costs. */
    const named = async () => {
      await page.goto(`/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=pbmc10k`, { waitUntil: 'domcontentloaded' });
      await expectStarted(page);
      await waitForDatasetReady(page, PBMC_CELLS, { timeout: 120_000 });
      await whenActionsDone(page);
      const row = await openRow(page, 'cell-types');
      await row.getByRole('combobox', { name: 'Method', exact: true }).selectOption('ingest');
      const name = row.getByRole('textbox', { name: 'Reference' });
      await name.fill('pancreas');
      await name.press('Tab');
      await expect(row.locator('.reference-field .status-line')).toHaveText(/3,696 cells/, { timeout: 60_000 });
      return row;
    };
    try {
      const row = await named();
      // The sample stores no components' loadings: which genes they are of is known once the run made them.
      await expect(row.locator('.compute-status')).toHaveAttribute('data-cells', String(PBMC_CELLS), { timeout: 60_000 });
      await row.locator('.compute-run').click();
      await expect.poll(async () => (await mappings(page)).length, { timeout: 120_000 }).toBe(1);
      expect(await pcasMade(page), 'PCA computed on the reference first').toBe(1);
      await settled(page);
      // A later visit holds no reference: the sample is known by the version its catalog names, under which the gene
      // selection and PCA made on it were kept. The form reads its genes there: the 2,982 of the sample's 3,753 in at
      // least 20 cells, of which the PBMCs' file names 2,627 once, the others no human gene's name, one it has since
      // changed, or one it gives to two genes (IGF2, PINX1, PRSS50, RGS5).
      const again = await named();
      const said = again.locator('.compute-status');
      await expect(said).toHaveText(/^2,627\/2,982 genes · /, { timeout: 60_000 });
      await again.getByRole('button', { name: 'About a run of cell types' }).click();
      const about = page.getByRole('dialog', { name: 'About a run of cell types' });
      await expect(about).toContainText('Component genes held2,627 of 2,982');
      await look(page, testInfo, 'ingest-genes-held', 'cell-types', { with: '.info-tooltip:not([hidden])' });
      await page.keyboard.press('Escape');
      await expect(about).toBeHidden();
      const { outcome, refused } = await dispatch(page, 'compute.ingest', { reference: 'pancreas', weigh: 'membership' });
      expect(refused).toBeUndefined();
      expect(outcome).toMatchObject({ cells: PBMC_CELLS, references: 3_696, basis_genes: 2_982, shared: 2_627, left_out: 355, named_twice: 4 });
      expect(await pcasMade(page), 'nothing computed first in a later visit').toBe(1);
    } finally {
      await stopServing(server);
    }
  });
});

test.describe('a reference anndata 0.12 wrote as Zarr v3', () => {
  const corpus = path.join(HERE, '../fixtures/anndata/anndata-0.12.19-zarr-3.1.4.zip');
  let served = null;
  test.beforeAll(() => {
    const archive = readFileSync(corpus);
    const { offset, length } = zipEntryData(archive, 'scanpy_like.v3.zarr.zip');
    served = writeServedFixture('ingest-zarr3', { 'scanpy-like.zarr.zip': inflateRawSync(archive.subarray(offset, offset + length)) });
  });
  test.afterAll(() => served?.remove());

  test('its scanpy-like store, record arrays and all, is read as the reference: a dataset mapped onto itself lands on its own cells', async ({ page }) => {
    test.setTimeout(240_000);
    const url = sampleUrl(`${new URL(served.root).pathname}scanpy-like.zarr.zip`);
    await openLink(page, url, 80);
    const { outcome, refused } = await dispatch(page, 'compute.ingest', { reference: url, ...CARRY, n_neighbors: 1 });
    expect(refused).toBeUndefined();
    expect(outcome).toMatchObject({ cells: 80, references: 80, left_out: 0, unplaced: 0, exact: true });
    expect(outcome.resolved).toMatchObject({ origin: 'stored' });
    // Each cell is its own nearest reference cell, so the one vote it takes is for its own label.
    expect(await labelAccuracy(page, 'cell_type', labelsOf(outcome))).toBe(1);
  });
});

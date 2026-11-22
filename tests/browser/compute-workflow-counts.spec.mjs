/**
 * Workflow 1, from counts to annotated clusters, walked as a person walks it
 * on a 10x Cell Ranger `.h5` that holds counts and nothing else; one spec,
 * the dataset a parameter:
 *
 * - the synthetic counts (`tests/fixtures/compute/synthetic-counts.h5`, 3,000
 *   cells with planted types, markers and low-quality cells;
 *   `scripts/generate-counts-fixtures.py`), picked from this computer, held to
 *   what was planted and to the reference chain run on it
 *   (`synthetic-counts.truth.json`);
 * - the PBMC sample (10x Genomics' PBMC 10k, catalog id `pbmc10k`, served
 *   from the datasets checkout at `CELLUCID_DATASETS_ROOT` as a host serves
 *   it, from memory), opened from the sample catalog, held to the reference
 *   chain run on the same file (`tests/fixtures/compute/pbmc10k-reference.json`;
 *   `scripts/generate-pbmc-reference.py`).
 *
 * The walk: the file opens to the empty view; Prepare › QC metrics, then QC
 * flags, from the Prepare row; the flagged cells hidden; Gene selection
 * (Automatic: the deviance) and PCA on the visible cells; PCA's diagnostic
 * expanded and its CSV downloaded; Neighbors and embeddings › UMAP, which
 * becomes the first view; Clustering › Leiden; the expression values
 * normalized and log1p; Marker genes on the clusters;
 * the clusters holding each population renamed after it; the session and
 * the AnnData copy saved.
 *
 * What each step must give, every bar taken from the reference, none made
 * up here:
 *
 * - the flagged cells: on the synthetic file every low-quality cell the
 *   reference's MAD rule flags is flagged; on both the flagged set's Jaccard
 *   index with the reference's is at least 0.95 (sets, not counts);
 * - the selected genes (PBMC): at least 0.99 of the reference's 4,000;
 * - Leiden's adjusted Rand index against the reference labeling (the planted
 *   types; the PBMC's Louvain labeling) at least the reference's mean less
 *   twice its spread over seeds;
 * - for each population, the Leiden cluster holding most of its cells has
 *   one of its markers among its first 20 marker genes, with every cell of
 *   the run in the test (no gene sample);
 * - the copy holds every element the walk made.
 *
 * A second test of each dataset holds each computed step to within a factor
 * of 2 of its price, from Run to its result landed, on the machine's own
 * cores. It compares times, so it declares `BROWSER_ALONE_TAG` and runs only
 * in `CELLUCID_BROWSER_SET=alone` (`scripts/test-suites.mjs`), with the
 * load beside its numbers: no CI job runs it.
 *
 * Where a Python with scanpy is named (`CELLUCID_PYTHON`, the viewer specs'
 * rule, `helpers/viewer-interpreters.mjs`): scanpy reads the copy and builds
 * a neighbor graph from its `X_pca`; ARPACK on the genes the app selected
 * finds the subspace the app's loadings span (overlap at least 0.9999); and
 * cellucid-python applies the saved session to `sc.read_10x_h5` of the same
 * file, which then holds every value the copy holds. Where an Rscript is
 * named too (`CELLUCID_RSCRIPT`, whose library has cellucid, SeuratObject and
 * Matrix), cellucid-r applies the session to a Seurat object of the same
 * counts, and writes the same values as Python (`VariableFeatures()` the
 * selected genes, the reduction `pca`). The CI job of the viewer specs names
 * both.
 *
 * With `CELLUCID_WALK_DIR` set, each state `look` holds is also a picture
 * there (`helpers/walk.mjs`): the walk a first-time user takes.
 */
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, DEPLOYED_APP_ORIGIN } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { act, look } from './helpers/compute-rows.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { copyElements, saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { outsideChangeSteps } from './helpers/session-files.mjs';
import { DATASETS, serveDatasets } from './helpers/datasets-host.mjs';
import { viewerInterpreter } from './helpers/viewer-interpreters.mjs';
import { adjustedRand } from '../helpers/cluster-quality.mjs';
import { runChild } from '../helpers/sync-child.mjs';
import { PYTHON_ROOT } from '../helpers/anndata-copy-python.mjs';
import { BROWSER_ALONE_TAG } from '../../scripts/test-suites.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, '..', 'fixtures', 'compute');
const SYNTHETIC_FILE = path.join(FIXTURES, 'synthetic-counts.h5');
const PBMC_FILE = path.join(DATASETS, 'pbmc10k_v3_filtered_feature_bc_matrix.h5');
/** The PBMC's name in the sample catalog, which a raw `.h5` that names itself nowhere opens under. */
const PBMC_NAME = '10k PBMCs, healthy donor (10x Genomics)';
const PYTHON = viewerInterpreter('CELLUCID_PYTHON');
const RSCRIPT = viewerInterpreter('CELLUCID_RSCRIPT');

/**
 * The walk's agreement with the reference chain run on the same file: the flagged cells' Jaccard index with the
 * reference's, the share of the reference's selected genes, and the subspace PCA's loadings span against ARPACK's
 * on the app's genes (developer doc 40, "The Prepare methods", References and fixtures).
 */
const FLAGGED_JACCARD = 0.95;
const GENES_SHARED = 0.99;
const SUBSPACE = 0.9999;
const MARKER_TOP = 20;
/** A step's time and its price are within this factor of each other (the gate's rule for a price). */
const PRICE_FACTOR = 2;

/** The machine's load averages over 1, 5 and 15 minutes, said beside a time. */
const loadNow = () => os.loadavg().map(load => Number(load.toFixed(1)));

/** Original positions as a set. */
const setOf = positions => new Set(positions);
const jaccard = (a, b) => {
  let both = 0;
  for (const each of a) if (b.has(each)) both++;
  return both / (a.size + b.size - both);
};

/**
 * What the synthetic file's truth and its reference chain say, in original positions (the file's rows): the
 * cells the reference flags, the low-quality ones among them, the planted type of each cell (-1: a near-empty
 * droplet), the ARI bar over the reference's chains, and each type's planted markers.
 */
function syntheticReference() {
  const truth = JSON.parse(readFileSync(path.join(FIXTURES, 'synthetic-counts.truth.json'), 'utf8'));
  const position = new Map(truth.barcodes.map((barcode, at) => [barcode, at]));
  const positions = barcodes => barcodes.map(barcode => position.get(barcode));
  const flagged = setOf(positions([...truth.reference.outlier, ...truth.reference.mtOutlier]));
  const lowQuality = setOf([...positions(truth.dying), ...positions(truth.nearEmpty)].filter(at => flagged.has(at)));
  const chains = Object.values(truth.reference.chains);
  return {
    cells: truth.shape[0],
    flagged,
    mustFlag: lowQuality,
    genes: null,
    labels: Int32Array.from(truth.typeCodes),
    labelsAbout: 'the planted types',
    ariBar: Math.min(...chains.map(chain => chain.ariMean - 2 * chain.ariSpread)),
    populations: truth.typeNames.map((name, code) => ({
      name,
      markers: truth.markers[name].map(marker => marker.gene),
      members: setOf(truth.typeCodes.flatMap((type, at) => (type === code && !flagged.has(at) ? [at] : []))),
    })),
  };
}

/** The same of the PBMC from its reference chain: the labels are those of the cells no reference flag marks. */
function pbmcReference() {
  const reference = JSON.parse(readFileSync(path.join(FIXTURES, 'pbmc10k-reference.json'), 'utf8'));
  const flagged = setOf([...reference.flags.outlier, ...reference.flags.mtOutlier]);
  const labels = new Int32Array(reference.file.cells).fill(-1);
  let at = 0;
  for (let cell = 0; cell < labels.length; cell++) if (!flagged.has(cell)) labels[cell] = reference.clusters.labels[at++];
  return {
    cells: reference.file.cells,
    flagged,
    mustFlag: new Set(),
    genes: setOf(reference.genes.positions),
    labels,
    labelsAbout: 'the reference\'s Louvain labeling',
    ariBar: reference.clusters.ariMean - 2 * reference.clusters.ariSpread,
    populations: reference.populations.map(population => ({
      name: population.name,
      markers: population.markers,
      members: setOf(Array.from(labels, (label, cell) => (population.clusters.includes(label) ? cell : -1)).filter(cell => cell >= 0)),
    })),
  };
}

/** Pick the synthetic file from this computer, as a person picks a file. */
async function pickSynthetic(page) {
  await openSessionSectionsOnLoad(page);
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=compute-workflow-counts`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), SYNTHETIC_FILE);
  await expect(page.locator('#dataset-name')).toHaveText('synthetic-counts', { timeout: 120_000 });
  return { file: SYNTHETIC_FILE, close: async () => {} };
}

/**
 * Open the PBMC sample from the datasets checkout's catalog, served as a host serves it, from memory: the walk's
 * times then follow the product, not whether this machine's file cache still holds the file.
 */
async function openPbmc(page) {
  const server = await serveDatasets({ held: [path.basename(PBMC_FILE)] });
  await openSessionSectionsOnLoad(page);
  const catalog = `http://127.0.0.1:${server.address().port}/`;
  await page.goto(`${DEPLOYED_APP_ORIGIN}/?sampleCatalog=${encodeURIComponent(catalog)}&dataset=pbmc10k`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText(PBMC_NAME, { timeout: 120_000 });
  await openCollapsedPanels(page);
  return { file: PBMC_FILE, close: () => new Promise(resolve => server.close(resolve)) };
}

const WORKFLOWS = [
  { name: 'the synthetic counts', id: 'synthetic', open: pickSynthetic, reference: syntheticReference, present: true, minutes: 12 },
  { name: 'the PBMC sample', id: 'pbmc10k', open: openPbmc, reference: pbmcReference, present: existsSync(PBMC_FILE), minutes: 30 },
];

/**
 * The walk's computed steps, each run from its family's row: the method and the cells it runs on, the action priced,
 * and the result whose landing ends it. Gene selection and the steps after it run on the cells no QC flag marks.
 */
const STEP = {
  qcMetrics: { family: 'prepare', method: 'qc-metrics', type: 'compute.qc-metrics', lands: 'obs/total_counts', picture: 'qc-metrics' },
  qcFlags: { family: 'prepare', method: 'qc-flags', type: 'compute.qc-flags', lands: 'obs/outlier', picture: 'qc-flags' },
  geneSelection: { family: 'prepare', method: 'highly-variable-genes', cells: 'visible', type: 'compute.highly-variable-genes', lands: 'var/highly_variable', picture: 'gene-selection' },
  pca: { family: 'prepare', method: 'pca', cells: 'visible', type: 'compute.pca', lands: 'obsm/X_pca', picture: 'pca' },
  umap: { family: 'neighbors', method: 'umap', cells: 'visible', type: 'compute.umap', lands: 'obsm/X_umap', picture: 'umap' },
  leiden: { family: 'clustering', cells: 'visible', type: 'compute.leiden', lands: 'obs/leiden', picture: 'leiden' },
};

/** The QC flags' two columns. */
const FLAG_KEYS = ['outlier', 'mt_outlier'];

const idle = page => page.evaluate(() => window._cellucidCompute.queue.whenIdle());

/** The results the page computed, by name, with their states. */
const resultsOf = page => page.evaluate(() => Object.fromEntries(window._cellucidCompute.results().map(row => [row.result, row.state])));

/**
 * Run a method from its family's row as a person does: the row opened, the method and the cells chosen, the
 * price of that run taken (what its status line says), Run, and the wait until `lands` is a ready result. It
 * answers the price and the time from the press of Run to the landing, both read in the page (a frame apart at
 * most).
 */
async function runFromRow(page, testInfo, { family, method = null, cells = 'all', type, lands, picture }) {
  const panel = page.locator('#page-analysis-section');
  const header = panel.locator(`#analysis-header-${family}`);
  await header.scrollIntoViewIfNeeded();
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
  const region = panel.locator(`#analysis-panel-${family}`);
  if (method !== null) await region.getByRole('combobox', { name: 'Method' }).selectOption(method);
  await region.getByRole('combobox', { name: 'Cells', exact: true }).selectOption(cells);
  const run = region.locator('.compute-run');
  await expect(run).toBeEnabled();
  await expect(region.locator('.compute-status')).toHaveText(/(about|time)/);
  await look(page, testInfo, `${picture}-priced`, family);
  const price = await page.evaluate(([actionType, params]) => window._cellucidCompute.priceRun(actionType, params), [type, { cells }]);
  await run.evaluate((button, result) => {
    const timed = { pressed: null, landed: null };
    window.__workflowRun = timed;
    button.addEventListener('click', () => {
      timed.pressed = performance.now();
      const watch = () => {
        if (window._cellucidCompute.results().some(row => row.result === result && row.state === 'ready')) timed.landed = performance.now();
        else requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    }, { once: true, capture: true });
  }, lands);
  await run.click();
  await page.waitForFunction(() => window.__workflowRun.landed !== null, null, { timeout: 600_000, polling: 250 });
  const ms = await page.evaluate(() => window.__workflowRun.landed - window.__workflowRun.pressed);
  await idle(page);
  await whenActionsDone(page);
  return { step: picture, priceMs: price.ms, ms: Math.round(ms) };
}

/** Each open cell's value of each field, by original position: `cells.values`, every cell of the file asked. */
async function valuesByCell(page, cells, keys) {
  const read = await act(page, 'cells.values', { cells: Array.from({ length: cells }, (_, at) => at), fields: keys.map(key => ({ source: 'obs', key })) });
  expect(read.not_open, 'every cell of the file is open').toEqual([]);
  return Object.fromEntries(read.columns.map(column => [column.field.key, new Map(read.cells.map((cell, at) => [cell, column.values[at]]))]));
}

/** The category of a flag column's flagged cells, as its legend and `cells.values` name a boolean. */
const FLAGGED = 'true';

/** Step 1: the file opens to the empty view, counts and no embedding, every cell open. */
async function expectEmptyView(page, reference) {
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready', { timeout: 240_000 });
  await expect(page.locator('#dataset-info')).not.toHaveAttribute('data-state', 'loading', { timeout: 240_000 });
  await waitForHistory(page);
  await whenActionsDone(page);
  if (await page.evaluate(() => window._cellucidState.pointCount) !== reference.cells) await act(page, 'cells.open', { mode: 'all' });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 240_000 }).toBe(reference.cells);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await expect(page.locator('#empty-view')).toBeVisible();
  expect(await page.evaluate(() => window._cellucidViewer.hasLayout('live'))).toBe(false);
}

/** The cells either QC flag marks hidden, so the view in focus shows the cells the rest of the walk is computed on. */
async function hideFlagged(page) {
  for (const key of FLAG_KEYS) {
    expect((await act(page, 'filter.category.visibility', { field: { source: 'obs', key }, categories: [FLAGGED], visible: false })).refused).toBeUndefined();
  }
  await whenActionsDone(page);
}

/** A flag column's categories are its two booleans. */
async function expectFlagCategories(page, key) {
  const { categories } = await act(page, 'field.categories', { field: { source: 'obs', key } });
  const labels = categories.map(category => category.label);
  expect(labels.every(label => label === FLAGGED || label === 'false'), `${key}'s categories ${labels.join(', ')}`).toBe(true);
}

/** The cells of a column that hold `value`. */
const cellsOf = (column, value) => new Set([...column].filter(([, held]) => held === value).map(([cell]) => cell));

for (const workflow of WORKFLOWS) {
  test(`workflow 1 on ${workflow.name}: from counts with no embedding to clusters named after their markers, saved, read by scanpy and applied by the packages`, async ({ page, browserName }, testInfo) => {
    test.skip(!workflow.present, `the datasets checkout has no PBMC sample at ${PBMC_FILE}`);
    test.setTimeout(workflow.minutes * 60_000);
    const reference = workflow.reference();
    const opened = await workflow.open(page);
    /** What the walk measured against the reference, said in the run's log and its annotations. */
    const measured = {};
    try {
      // 1. The file opens to the empty view: counts, no embedding, every cell open.
      await expectEmptyView(page, reference);

      // 2. QC metrics, then QC flags, from the Prepare row.
      await runFromRow(page, testInfo, STEP.qcMetrics);
      await runFromRow(page, testInfo, STEP.qcFlags);
      const flags = await valuesByCell(page, reference.cells, FLAG_KEYS);
      for (const key of FLAG_KEYS) await expectFlagCategories(page, key);
      const flagged = new Set([...cellsOf(flags.outlier, FLAGGED), ...cellsOf(flags.mt_outlier, FLAGGED)]);
      const missed = [...reference.mustFlag].filter(cell => !flagged.has(cell));
      expect(missed, 'every low-quality cell the reference flags is flagged').toEqual([]);
      const flaggedJaccard = jaccard(flagged, reference.flagged);
      Object.assign(measured, { flagged: flagged.size, referenceFlagged: reference.flagged.size, flaggedJaccard });
      expect(flaggedJaccard, `the flagged cells against the reference's (${flagged.size} and ${reference.flagged.size})`).toBeGreaterThanOrEqual(FLAGGED_JACCARD);

      // The flagged cells hidden.
      await hideFlagged(page);
      const shown = (await act(page, 'field.categories', { field: { source: 'obs', key: 'outlier' } })).categories.reduce((sum, category) => sum + category.visible, 0);
      expect(shown, 'the cells no flag marks are the visible ones').toBe(reference.cells - flagged.size);

      // 3. Gene selection (Automatic: the deviance), then PCA, on the visible cells.
      await runFromRow(page, testInfo, STEP.geneSelection);
      const selection = await act(page, 'compute.result', { result: 'var/highly_variable', top: 100_000 });
      const selectedNames = new Set(selection.genes.names);
      if (reference.genes !== null) {
        const names = await page.evaluate(() => window._cellucidState.varData.fields.map(field => field.key));
        const referenceNames = new Set([...reference.genes].map(position => names[position]));
        const shared = [...selectedNames].filter(name => referenceNames.has(name)).length;
        measured.genesShared = shared / referenceNames.size;
        expect(shared / referenceNames.size, `the selected genes against the reference's ${referenceNames.size}`).toBeGreaterThanOrEqual(GENES_SHARED);
      }
      await runFromRow(page, testInfo, STEP.pca);

      // PCA's diagnostic in the Computed list: drawn, expanded, its CSV the numbers compute.result answers.
      const computed = page.locator('#analysis-panel-computed');
      await page.locator('#analysis-header-computed').click();
      const pca = computed.locator('.compute-result', { hasText: 'obsm/X_pca' });
      await pca.locator('.compute-result-header').click();
      await expect(pca.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
      await look(page, testInfo, 'pca-diagnostic', 'computed', { at: '.compute-result[data-result="obsm/X_pca"]' });
      await pca.getByRole('button', { name: /expand/i }).click();
      const modal = page.locator('.analysis-modal');
      await expect(modal.locator('.js-plotly-plot')).toHaveCount(1);
      await look(page, testInfo, 'pca-diagnostic-expanded', 'computed', { with: '.analysis-modal' });
      const [csv] = await Promise.all([page.waitForEvent('download'), modal.getByRole('button', { name: 'CSV' }).click()]);
      const csvRows = (await readFile(await csv.path(), 'utf8')).trim().split('\n');
      const answered = await act(page, 'compute.result', { result: 'obsm/X_pca', top: 1000 });
      const table = answered.tables[0];
      expect(csvRows).toEqual([table.columns.join(','), ...table.rows.map(row => row.join(','))]);
      await page.keyboard.press('Escape');
      await expect(modal).toBeHidden();

      // 4. A UMAP from the Neighbors and embeddings row: the first embedding is the view.
      await runFromRow(page, testInfo, STEP.umap);
      await expect.poll(() => page.evaluate(() => window._cellucidViewer.hasLayout('live'))).toBe(true);
      await expect(page.locator('#empty-view')).toBeHidden();

      // 5. Leiden clusters, the Clustering row's one method: their agreement with the reference labeling.
      await runFromRow(page, testInfo, STEP.leiden);
      const { leiden } = await valuesByCell(page, reference.cells, ['leiden']);
      const clustered = [...leiden].filter(([cell, label]) => label !== null && reference.labels[cell] >= 0);
      const ari = adjustedRand(clustered.map(([cell]) => reference.labels[cell]), clustered.map(([, label]) => label));
      Object.assign(measured, { ari, ariBar: reference.ariBar, clusters: new Set(clustered.map(([, label]) => label)).size });
      expect(ari, `Leiden against ${reference.labelsAbout}`).toBeGreaterThanOrEqual(reference.ariBar);

      // 6. Marker genes on the clusters, on the values Best Practices takes them on: Expression values normalized to
      // 10,000 and log1p (the Prepare methods read the counts and their recipes' target, so their results stay
      // current), every cell of the run in the test.
      expect((await act(page, 'expression.transform.set', { normalize: true, log1p: true })).refused).toBeUndefined();
      await whenActionsDone(page);
      const panel = page.locator('#page-analysis-section');
      await panel.locator('#analysis-header-genesPanel').click();
      const markersPanel = panel.locator('#analysis-panel-genesPanel');
      await markersPanel.getByRole('combobox', { name: 'Group by', exact: true }).selectOption('leiden');
      const topGenes = markersPanel.getByLabel('Top genes per group', { exact: true });
      await markersPanel.getByRole('button', { name: 'More options' }).click();
      const ranking = markersPanel.getByRole('button', { name: 'Ranking', exact: true });
      if (await ranking.getAttribute('aria-expanded') !== 'true') await ranking.click();
      await topGenes.fill(String(MARKER_TOP));
      await topGenes.press('Tab');
      const runMarkers = markersPanel.getByRole('button', { name: 'Run marker genes' });
      await expect(runMarkers).toBeEnabled();
      await runMarkers.click();
      await expect(markersPanel.locator('.analysis-result-header')).toBeVisible({ timeout: 600_000 });
      await whenActionsDone(page);
      await look(page, testInfo, 'marker-genes', 'genesPanel');
      const markers = await act(page, 'analysis.result', { analysis: 'markers', top: MARKER_TOP });
      expect(markers.refused).toBeUndefined();
      const read = markers.computed_on.genes_read_for;
      expect(read === null || read.cells === read.of, `the genes were read for every cell of the run (${JSON.stringify(read)})`).toBe(true);
      const [groupAt, geneAt] = ['group', 'gene'].map(name => markers.columns.indexOf(name));
      expect([groupAt, geneAt].every(at => at >= 0), `the marker table's columns ${markers.columns.join(', ')}`).toBe(true);
      const topOf = new Map();
      for (const row of markers.rows) {
        const [group, gene] = [String(row[groupAt]), String(row[geneAt])];
        if (!topOf.has(group)) topOf.set(group, []);
        topOf.get(group).push(gene);
      }

      // For each population the cluster that holds most of its cells has one of its markers in its top genes.
      const renames = new Map();
      for (const population of reference.populations) {
        const held = new Map();
        for (const cell of population.members) {
          const label = leiden.get(cell);
          if (label !== null && label !== undefined) held.set(label, (held.get(label) ?? 0) + 1);
        }
        const [cluster] = [...held].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0];
        const top = topOf.get(String(cluster)) ?? [];
        expect(top.some(gene => population.markers.includes(gene)), `${population.name}: cluster ${cluster}'s first ${MARKER_TOP} genes ${top.join(', ')} hold one of ${population.markers.join(', ')}`).toBe(true);
        if (!renames.has(String(cluster))) renames.set(String(cluster), population.name);
      }

      // 7. Annotation: those clusters renamed after their populations.
      for (const [cluster, name] of renames) {
        expect((await act(page, 'category.rename', { field: { source: 'obs', key: 'leiden' }, category: cluster, name })).refused).toBeUndefined();
      }
      await whenActionsDone(page);
      await waitForPageAtRest(page);
      const computedHeader = page.locator('#analysis-header-computed');
      if (await computedHeader.getAttribute('aria-expanded') !== 'true') await computedHeader.click();
      await look(page, testInfo, 'annotated', 'computed');

      // Every result is as current as when it landed: nothing after it changed what it was computed from.
      expect(Object.entries(await resultsOf(page)).filter(([, state]) => state !== 'ready'), 'every computed result is ready').toEqual([]);

      testInfo.annotations.push({ type: 'measured', description: JSON.stringify(measured) });
      console.log(`[compute-workflow-counts] ${workflow.id} ${browserName} measured: ${JSON.stringify(measured)}`);

      // 8. The session (every value, intermediates included) and the AnnData copy, saved.
      await page.locator('#state-section').evaluate(section => { section.open = true; });
      const share = page.locator('#history-share-btn');
      await expect(share).toBeEnabled();
      const download = page.waitForEvent('download');
      await share.click();
      await expect(page.locator('#history-share-dialog')).toBeVisible();
      await page.locator('[data-share-choice="intermediates"]').getByRole('button', { name: 'Include' }).click();
      await page.locator('#history-share-save').click();
      const sessionPath = testInfo.outputPath(`${workflow.id}.cellucid-session`);
      const sessionBytes = await readFile(await (await download).path());
      await writeFile(sessionPath, sessionBytes);
      // The walk changed nothing behind the history's back: every step it saved is one an action made.
      expect(await outsideChangeSteps(sessionBytes), 'the saved history holds no change made outside it').toEqual([]);
      const copy = await saveAnnDataCopy(page, browserName);
      const ELEMENTS = [
        ...['total_counts', 'n_genes_by_counts', 'pct_counts_mt', 'pct_counts_in_top_20_genes', 'outlier', 'mt_outlier', 'leiden'].map(key => ({ slot: 'obs', key })),
        { slot: 'var', key: 'highly_variable' }, { slot: 'var', key: 'binomial_deviance' },
        { slot: 'obsm', key: 'X_pca' }, { slot: 'obsm', key: 'X_umap' }, { slot: 'varm', key: 'PCs' }, { slot: 'uns', key: 'pca' },
        { slot: 'obsp', key: 'connectivities' }, { slot: 'obsp', key: 'distances' },
      ];
      const held = await copyElements(page, copy, ELEMENTS);
      expect(ELEMENTS.filter((_, at) => held[at] === null).map(element => `${element.slot}/${element.key}`), 'every element the walk made is in the copy').toEqual([]);

      // 9. Python and R, where they are named.
      if (PYTHON === null) {
        testInfo.annotations.push({ type: 'not run', description: 'scanpy\'s reading of the copy and the packages\' applies: CELLUCID_PYTHON names no Python' });
        return;
      }
      const copyPath = testInfo.outputPath(`${workflow.id}.zarr.zip`);
      await writeFile(copyPath, copy);
      const folder = testInfo.outputPath(`${workflow.id}-applied`);
      const python = runPython({ copy: copyPath, session: sessionPath, file: opened.file, out: folder, forR: RSCRIPT !== null });
      testInfo.annotations.push({ type: 'python', description: JSON.stringify({ subspace: python.subspace, neighbors: python.neighbors, rows: python.rows }) });
      console.log(`[compute-workflow-counts] ${workflow.id} ${browserName} python: ${JSON.stringify({ subspace: python.subspace, neighbors: python.neighbors, rows: python.rows, mismatched: python.mismatched, ms: python.ms })}`);
      expect(python.mismatched, 'cellucid-python\'s apply writes every value the copy holds').toEqual([]);
      expect(python.neighbors.cells).toBe(reference.cells - flagged.size);
      expect(python.subspace, 'the app\'s loadings against ARPACK on the genes it selected').toBeGreaterThanOrEqual(SUBSPACE);
      if (RSCRIPT === null) {
        testInfo.annotations.push({ type: 'not run', description: 'cellucid-r\'s apply: CELLUCID_RSCRIPT names no Rscript' });
      } else {
        const r = runR({ session: sessionPath, out: folder });
        console.log(`[compute-workflow-counts] ${workflow.id} ${browserName} r: ${JSON.stringify({ differ: r.differ, ms: r.ms })}`);
        expect(r.differ, 'cellucid-r\'s apply writes the values cellucid-python writes').toEqual([]);
        expect(r.variableFeatures, 'VariableFeatures() are the selected genes').toBe(python.selected);
      }
      await rm(folder, { recursive: true, force: true });
    } finally {
      await opened.close();
    }
  });
}

test.describe('the walk against its price', () => {
  // The machine's own cores, as a person's browser has them: each step runs on the workers they give and is priced
  // on them (the suite's device holds a hosted runner's four cores).
  test.use({ device: { hardwareConcurrency: os.cpus().length } });

  for (const workflow of WORKFLOWS) {
    test(`workflow 1 on ${workflow.name}: each computed step lands within twice its price, timed from Run`, { tag: BROWSER_ALONE_TAG }, async ({ page, browserName }, testInfo) => {
      test.skip(!workflow.present, `the datasets checkout has no PBMC sample at ${PBMC_FILE}`);
      test.setTimeout(workflow.minutes * 60_000);
      const reference = workflow.reference();
      const loadBefore = loadNow();
      const opened = await workflow.open(page);
      try {
        await expectEmptyView(page, reference);
        const steps = [await runFromRow(page, testInfo, STEP.qcMetrics), await runFromRow(page, testInfo, STEP.qcFlags)];
        await hideFlagged(page);
        for (const step of [STEP.geneSelection, STEP.pca, STEP.umap, STEP.leiden]) steps.push(await runFromRow(page, testInfo, step));
        const timed = `${steps.map(step => `${step.step} priced ${step.priceMs.toFixed(0)} ms, took ${step.ms} ms`).join('; ')}; `
          + `load ${loadBefore.join(' ')} before, ${loadNow().join(' ')} after, on ${os.cpus().length} cores`;
        testInfo.annotations.push({ type: 'steps', description: timed });
        console.log(`[compute-workflow-counts] ${workflow.id} ${browserName}: ${timed}`);
        // Each step is held, so one mispriced step does not hide another.
        for (const step of steps) {
          expect.soft(step.ms / step.priceMs, `${step.step}: took ${step.ms} ms, priced ${step.priceMs.toFixed(0)} ms`).toBeLessThanOrEqual(PRICE_FACTOR);
          expect.soft(step.priceMs / step.ms, `${step.step}: priced ${step.priceMs.toFixed(0)} ms, took ${step.ms} ms`).toBeLessThanOrEqual(PRICE_FACTOR);
        }
      } finally {
        await opened.close();
      }
    });
  }
});

/**
 * Python's side (scanpy, cellucid-python from its checkout): the copy read and its neighbor graph built from
 * `X_pca`; ARPACK on the genes the copy marks; the session applied to `sc.read_10x_h5` of the file and every
 * element compared with the copy's; each applied element written to `out` for R to be compared with, and the
 * counts in a form R reads.
 */
function runPython(input) {
  const sources = `import sys; sys.path.insert(0, ${JSON.stringify(path.join(PYTHON_ROOT, 'src'))})\n`;
  const started = performance.now();
  const run = runChild(PYTHON, ['-I', '-W', 'ignore', '-c', sources + PYTHON_SIDE], {
    input: JSON.stringify(input), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  expect(run.status, `${run.stderr}\n${run.stdout}`).toBe(0);
  return { ...JSON.parse(run.stdout.trim().split('\n').at(-1)), ms: Math.round(performance.now() - started) };
}

/** R's side: the counts as a Seurat object, the session applied, each element written as Python wrote it. */
function runR(input) {
  const started = performance.now();
  const run = runChild(RSCRIPT, ['-e', R_SIDE, input.session, input.out], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  expect(run.status, `${run.stderr}\n${run.stdout}`).toBe(0);
  const answer = JSON.parse(run.stdout.trim().split('\n').at(-1));
  const differ = [];
  for (const name of answer.written) {
    const ours = readFileSync(path.join(input.out, `r-${name}`));
    const theirs = readFileSync(path.join(input.out, `py-${name}`));
    if (!ours.equals(theirs)) differ.push(name);
  }
  return { differ, variableFeatures: answer.variableFeatures, ms: Math.round(performance.now() - started) };
}

const PYTHON_SIDE = String.raw`
import json, os, sys
import numpy as np, scipy.sparse as sp
import anndata, scanpy as sc, zarr
import cellucid

case = json.load(sys.stdin)
os.makedirs(case["out"], exist_ok=True)
copy = anndata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))

# scanpy builds a neighbor graph from the copy's PCA, on the cells it was computed on. Exact neighbours: above
# 4,096 cells scanpy would take pynndescent's, whose graph scipy 1.16 hands back as an array scanpy cannot read.
on = np.isfinite(np.asarray(copy.obsm["X_pca"])).all(axis=1)
run = copy[on].copy()
sc.pp.neighbors(run, use_rep="X_pca", transformer="sklearn")
neighbors = {"cells": int(run.n_obs), "edges": int(run.obsp["connectivities"].nnz)}

# ARPACK on the genes the app selected, the values as the app makes them: each cell's factor float32(target /
# total) over every gene, then float32(log1p(count * factor)), centred, not scaled.
counts = sc.read_10x_h5(case["file"])
selected = np.asarray(copy.var["highly_variable"], dtype=bool)
target = float(copy.uns["pca"]["params"].get("target_sum", 1e4)) if "params" in copy.uns["pca"] else 1e4
x = sp.csr_matrix(counts.X, dtype=np.float64)[on]
totals = np.asarray(x.sum(axis=1)).ravel()
factors = np.zeros_like(totals, dtype=np.float32)
factors[totals > 0] = (target / totals[totals > 0]).astype(np.float32)
x = x.multiply(factors.astype(np.float64)[:, None]).tocsr()
x.data = np.log1p(x.data).astype(np.float32).astype(np.float64)
values = anndata.AnnData(x[:, selected].toarray())
k = int(np.asarray(copy.obsm["X_pca"]).shape[1])
sc.pp.pca(values, n_comps=k, svd_solver="arpack", random_state=0)
ours = np.asarray(copy.varm["PCs"], dtype=np.float64)[selected]
theirs = np.asarray(values.varm["PCs"], dtype=np.float64)
subspace = float(np.square(theirs.T @ ours).sum() / k)

# The session applied to the same file as scanpy reads it: each element the same as in the copy.
picked = sc.read_10x_h5(case["file"])
report = cellucid.read_session(case["session"]).apply(picked, dry_run=False)
rows = sorted({row.status for row in report.plan.rows if row.kind == "computed"})
ELEMENTS = {
    "obs": ["total_counts", "n_genes_by_counts", "pct_counts_mt", "pct_counts_in_top_20_genes", "outlier", "mt_outlier", "leiden"],
    "var": ["highly_variable", "binomial_deviance"],
    "obsm": ["X_pca", "X_umap"],
    "varm": ["PCs"],
}
def column(frame, key):
    series = frame[key]
    if hasattr(series, "cat"):
        return np.asarray(series.astype(object).where(series.notna(), None).tolist(), dtype=object)
    return np.asarray(series)
def same(a, b):
    if a.dtype == object or b.dtype == object:
        return a.shape == b.shape and [str(v) for v in a.ravel()] == [str(v) for v in b.ravel()]
    return a.dtype == b.dtype and a.shape == b.shape and np.array_equal(a, b, equal_nan=a.dtype.kind == "f")
mismatched, written = [], []
for slot, keys in ELEMENTS.items():
    for key in keys:
        if slot in ("obs", "var"):
            a, b = column(getattr(picked, slot), key), column(getattr(copy, slot), key)
        else:
            a, b = np.asarray(getattr(picked, slot)[key]), np.asarray(getattr(copy, slot)[key])
        if not same(a, b):
            mismatched.append(f"{slot}/{key}")
        # Written as R writes it: text for labels and flags, float64 for numbers; loadings on the selected genes,
        # the rows a Seurat reduction holds.
        if slot == "varm":
            a = a[selected]
        name = f"{slot}-{key}"
        with open(os.path.join(case["out"], f"py-{name}"), "wb") as out:
            if a.dtype == object or a.dtype == bool:
                out.write("\n".join("" if v is None else str(v) for v in a.ravel()).encode())
            else:
                out.write(np.ascontiguousarray(a, dtype="<f8").tobytes())
        written.append(name)

# The counts for R: genes x cells, column-compressed (each cell's genes), as int32 with the names beside them.
if case["forR"]:
    by_cell = sp.csr_matrix(counts.X)
    by_cell.sort_indices()
    by_cell.indptr.astype("<i4").tofile(os.path.join(case["out"], "counts-p"))
    by_cell.indices.astype("<i4").tofile(os.path.join(case["out"], "counts-i"))
    by_cell.data.astype("<i4").tofile(os.path.join(case["out"], "counts-x"))
    json.dump({"cells": counts.obs_names.tolist(), "genes": counts.var_names.tolist()}, open(os.path.join(case["out"], "counts-names.json"), "w"))

print(json.dumps({"neighbors": neighbors, "subspace": subspace, "rows": rows, "mismatched": mismatched,
                  "written": written, "selected": int(selected.sum())}))
`;

const R_SIDE = String.raw`
args <- commandArgs(trailingOnly = TRUE)
session <- args[[1]]; out <- args[[2]]
suppressMessages({library(cellucid); library(SeuratObject); library(Matrix)})
names <- jsonlite::fromJSON(file.path(out, "counts-names.json"))
p <- readBin(file.path(out, "counts-p"), "integer", length(names$cells) + 1L, 4L, endian = "little")
i <- readBin(file.path(out, "counts-i"), "integer", p[[length(p)]], 4L, endian = "little")
x <- readBin(file.path(out, "counts-x"), "integer", p[[length(p)]], 4L, endian = "little")
counts <- new("dgCMatrix", i = i, p = p, x = as.double(x), Dim = c(length(names$genes), length(names$cells)),
              Dimnames = list(make.unique(names$genes), names$cells))
object <- suppressWarnings(CreateSeuratObject(counts = counts))
object <- cellucid_apply_session(object, session, dry_run = FALSE)
write_numbers <- function(values, name) writeBin(as.double(values), file.path(out, paste0("r-", name)), endian = "little")
write_text <- function(values, name) writeBin(charToRaw(paste(ifelse(is.na(values), "", as.character(values)), collapse = "\n")), file.path(out, paste0("r-", name)))
meta <- object[[]]
written <- character()
for (key in c("total_counts", "n_genes_by_counts", "pct_counts_mt", "pct_counts_in_top_20_genes", "outlier", "mt_outlier", "leiden")) {
  name <- paste0("obs-", key)
  values <- meta[[key]]
  if (is.factor(values) || is.character(values) || is.logical(values)) write_text(if (is.logical(values)) ifelse(values, "True", "False") else values, name) else write_numbers(values, name)
  written <- c(written, name)
}
features <- object[[DefaultAssay(object)]][[]]
write_text(ifelse(features$highly_variable, "True", "False"), "var-highly_variable"); written <- c(written, "var-highly_variable")
write_numbers(features$binomial_deviance, "var-binomial_deviance"); written <- c(written, "var-binomial_deviance")
write_numbers(t(Embeddings(object, "pca")), "obsm-X_pca"); written <- c(written, "obsm-X_pca")
write_numbers(t(Embeddings(object, "umap")), "obsm-X_umap"); written <- c(written, "obsm-X_umap")
loadings <- Loadings(object, "pca")
write_numbers(t(loadings[rownames(object)[rownames(object) %in% rownames(loadings)], , drop = FALSE]), "varm-PCs"); written <- c(written, "varm-PCs")
cat(jsonlite::toJSON(list(written = written, variableFeatures = length(VariableFeatures(object))), auto_unbox = TRUE), "\n")
`;

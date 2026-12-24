/**
 * An analysis's "Expression matrix" and a result gene that colors the cells.
 *
 * The fixture has X (four genes), layers['counts'] (X times eight: counts) and
 * raw with its own genes (X's four and EXTRA). raw holds more genes than X, so the file
 * opens on raw, as Scanpy reads genes (the mapped matrix). Marker genes run
 * on X test X's four genes; Differential expression on the counts layer
 * reports its means, normalized and log1p; Dot plot on X names EXTRA, which X lacks, as not
 * found. Nothing shown changes: the gene list keeps raw's genes. The same file
 * opened from disk lists the same matrices and reads the same values.
 *
 * Clicking a gene of a marker or DE result colors the cells by it through the
 * sidebar's gene selector, whose search box then names it; a gene the shown
 * list lacks is said in a notification and colors nothing.
 *
 * Differential expression with Replicates set to the sample field is a
 * pseudobulk fit of the counts, though raw is mapped: the form says so before
 * the run, the result after it. On the mapped matrix, chosen, it is limma's
 * moderated t across the samples' means (its numbers are pinned to edgeR/limma in
 * `tests/analysis-pseudobulk-limma.test.mjs`). The file's patients each gave
 * two of the samples: the result's line says so, and a press there tests the
 * patients.
 *
 * Values set to log1p in Data mapping leave the analysis open and its result
 * out of date; Run undoes that log1p.
 */
import { expect, test } from './helpers/test.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { waitForDatasetReady, whenStartupCodeLoaded } from './helpers/dataset-ready.mjs';
import { openDataMapping } from './helpers/panels.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';

const DATASET = 'analysis-expression-matrix';
const ROOT = appUrl('/tests/browser/fixtures/generated-analysis-expression-matrix/');
const CELLS = 240;
const GENES = ['CD3E', 'MS4A1', 'LYZ', 'NKG7'];
const RAW_GENES = ['CD3E', 'MS4A1', 'LYZ', 'NKG7', 'EXTRA'];
const GROUPS = ['T', 'B', 'Mono'];

const SAMPLES = ['s1', 's2', 's3', 's4'];
const PATIENTS = ['p1', 'p2'];
const groupOf = cell => cell % 3;
const sampleOf = cell => Math.floor(cell / (CELLS / SAMPLES.length));
// 11 does not divide a sample's cells, so the samples differ: a test across samples alike in every gene is refused.
const xValue = (cell, gene) => (gene === groupOf(cell) ? 1 + (cell % 11) / 8 : (cell % 7 === 0 ? 0.5 : 0));
const count = (cell, gene) => 8 * xValue(cell, gene);
// Counts scaled and not logged: its values show that they are neither whole counts nor a log1p.
const rawValue = (cell, gene) => 0.7 * (gene === 4 ? (groupOf(cell) === 2 ? 3 + (cell % 4) : 0) : 2 * xValue(cell, gene) + 1);

function fixture() {
  const X = new Float32Array(CELLS * GENES.length);
  const counts = new Float32Array(CELLS * GENES.length);
  const rawX = new Float32Array(CELLS * RAW_GENES.length);
  for (let cell = 0; cell < CELLS; cell++) {
    for (let gene = 0; gene < GENES.length; gene++) {
      X[cell * GENES.length + gene] = xValue(cell, gene);
      counts[cell * GENES.length + gene] = count(cell, gene);
    }
    for (let gene = 0; gene < RAW_GENES.length; gene++) rawX[cell * RAW_GENES.length + gene] = rawValue(cell, gene);
  }
  return anndataZarrZip({
    cells: CELLS,
    genes: [...GENES],
    X,
    layers: { counts },
    raw: { genes: [...RAW_GENES], X: rawX },
    obs: {
      cluster: { categories: [...GROUPS], codes: Int8Array.from({ length: CELLS }, (_, cell) => groupOf(cell)) },
      sample: { categories: SAMPLES, codes: Int8Array.from({ length: CELLS }, (_, cell) => sampleOf(cell)) },
      patient: { categories: PATIENTS, codes: Int8Array.from({ length: CELLS }, (_, cell) => Math.floor(sampleOf(cell) / 2)) },
    },
    obsm: {
      X_umap: {
        data: Float32Array.from({ length: CELLS * 2 }, (_, index) => Math.sin(index * 0.37) * 4),
        columns: 2,
      },
    },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Expression matrix fixture' } },
  });
}

async function serve(page, bytes) {
  const file = `${DATASET}.zarr.zip`;
  const catalog = JSON.stringify({ schema: 2, default: DATASET, datasets: [{ id: DATASET, path: file }] });
  const prefix = new URL(ROOT).pathname;
  await page.route(`${ROOT}**`, async route => {
    const relative = new URL(route.request().url()).pathname.slice(prefix.length);
    if (relative === 'datasets.json') {
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: catalog });
      return;
    }
    if (relative !== file) {
      await route.fulfill({ status: 404, body: `Unexpected fixture request: ${relative}\n` });
      return;
    }
    await fulfillFile(route, bytes);
  });
}

function observeProductErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function openFromLink(page, bytes) {
  await serve(page, bytes);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  // Its genes are named through the data layer: once they are read.
  await waitForDatasetReady(page, CELLS);
  await whenStartupCodeLoaded(page);
}

async function openPanel(page, modeId) {
  await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
  const header = page.locator(`#analysis-header-${modeId}`);
  await header.scrollIntoViewIfNeeded();
  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  const panel = page.locator(`#analysis-panel-${modeId}`);
  await expect(panel).toBeVisible();
  // A panel that fills in asynchronously is `aria-busy` until it settles;
  // every header below it moves when it does.
  await expect(panel).not.toHaveAttribute('aria-busy', 'true');
  return panel;
}

/**
 * What the shown result's facts in the Expand view say of `label`
 * (the matrix a run read, its method: what the result's one line leaves out).
 */
async function tableRow(page, panel, label) {
  await panel.getByRole('button', { name: /Expand/ }).click();
  const modal = page.locator('.analysis-modal.open');
  const value = modal.locator('.fact-list dt', { hasText: new RegExp(`^${label}$`) }).locator('+ dd');
  await expect(value).toHaveCount(1);
  // The values keep half of the list (less the gap) beside its longest label, so each can be read.
  expect(await value.evaluate(cell => cell.getBoundingClientRect().width / cell.parentElement.getBoundingClientRect().width)).toBeGreaterThan(0.45);
  const text = await value.textContent();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  return text;
}

/** Set an analysis's options as its form would, then press Run. */
async function run(page, panel, modeId, options, runLabel) {
  await page.evaluate(({ modeId, options }) => {
    const ui = window._comparisonModule.getUI(modeId);
    ui.setOptions(options);
  }, { modeId, options });
  await runForItsResult(panel, runLabel);
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const cellsOf = group => Array.from({ length: CELLS }, (_, cell) => cell).filter(cell => groupOf(cell) === group);

// One opening from the link. A later run names the mapped matrix itself, since an earlier step
// chose another; the same file is chosen from disk last, which replaces the dataset shown.
test('a file with several matrices: each analysis reads the one chosen for it, samples as replicates, a result gene colors the cells, and the same file from disk reads the same', async ({ page, browserName }) => {
  const errors = observeProductErrors(page);
  const bytes = fixture();
  await openFromLink(page, bytes);

  await test.step('marker genes, DE and dot plot read the matrix chosen for them; nothing shown changes', async () => {
    const matrices = await page.evaluate(() => window._comparisonModule.dataLayer.getExpressionMatrices());
    expect(matrices).toEqual({
      choices: [
        // The mapped matrix named as the file names it (`expressionMatrixName`),
        // and by its own value as well (`aliases`: `raw` picks the same choice).
        { value: 'mapped', label: 'Mapped (raw.X)', counts: false, corrected: false, aliases: ['raw'] },
        { value: 'X', label: 'X', counts: false, corrected: false },
        { value: 'layer:counts', label: "layers['counts'] · counts", counts: true, corrected: false },
      ],
      automatic: { counts: { value: 'layer:counts', name: "layers['counts']" }, mapped: { value: 'mapped', name: 'raw.X' } },
      reason: null,
    });

    // Marker genes on X: X's own four genes, without EXTRA.
    const markers = await openPanel(page, 'genesPanel');
    await markers.locator('.analysis-more-options > .disclosure-header').click();
    await markers.locator('.analysis-options-group > .disclosure-header-row > .disclosure-header', { hasText: 'Test' }).click();
    const select = markers.getByLabel('Expression matrix', { exact: true });
    await expect(select.locator('option')).toHaveText(['Mapped (raw.X)', 'X', "layers['counts'] · counts"]);
    await select.selectOption('X');
    await run(page, markers, 'genesPanel', { groupBy: 'cluster' }, 'Run marker genes');
    const markerRun = await page.evaluate(() => {
      const { stats, metadata } = window._comparisonModule.getUI('genesPanel')._lastResult;
      return { genes: stats.genes, matrix: metadata.matrix, label: metadata.matrixLabel };
    });
    expect(markerRun).toEqual({ genes: GENES, matrix: 'X', label: 'X' });
    expect(await tableRow(page, markers, 'Expression matrix')).toBe('X');

    // DE on the counts layer: its means are the layer's, each cell to 10,000 and log1p.
    const de = await openPanel(page, 'differential');
    await run(page, de, 'differential', {
      compare: 'categories',
      field: 'cluster',
      categoriesA: { mode: 'subset', ids: ['T'] },
      categoriesB: { mode: 'subset', ids: ['B'] },
      matrix: 'layer:counts',
    }, 'Run differential expression');
    const deRun = await page.evaluate(() => {
      const { full } = window._comparisonModule.getUI('differential')._lastResult;
      const row = full.results.find(entry => entry.gene === 'CD3E');
      return { matrix: full.summary.matrix, label: full.summary.matrixLabel, meanA: row.meanA, meanB: row.meanB, genes: full.results.length };
    });
    expect(deRun.matrix).toBe('layer:counts');
    expect(deRun.label).toBe("layers['counts'] · counts");
    expect(deRun.genes).toBe(GENES.length);
    const tested = cell => Math.log1p((1e4 * count(cell, 0)) / GENES.reduce((sum, _, gene) => sum + count(cell, gene), 0));
    expect(deRun.meanA).toBeCloseTo(mean(cellsOf(0).map(tested)), 4);
    expect(deRun.meanB).toBeCloseTo(mean(cellsOf(1).map(tested)), 4);
    // Its cells are of both patients in either group: said behind the (i), no warning, with the test of the patients.
    await expect(resultLine(de)).toHaveAttribute('data-tone', 'muted');
    const said = await resultFacts(page, de);
    expect(said.facts['Cells as replicates']).toBe('The cells of T are of 2 donors, those of B of 2 (patient), 2 of them in both. Cells of one donor are alike, so counting each cell makes the p-values too small. Replicates set to patient, paired, compares the donors.');
    await expect(said.tip.getByRole('button', { name: 'Use patient, paired' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Dot plot on X: CD3E is found there; EXTRA, which only raw has, is named.
    await page.evaluate(() => window._comparisonModule.openAnalysis('dotplot', {
      options: { groupBy: 'cluster', matrix: 'X', geneSets: [{ name: 'Set 1', genes: ['EXTRA', 'CD3E', 'NOPE'] }] }
    }));
    const dot = page.locator('#analysis-panel-dotplot');
    await dot.getByRole('button', { name: 'Run dot plot' }).click();
    await expect.poll(() => page.evaluate(() => window._comparisonModule.getUI('dotplot')._lastResult?.summary?.genes ?? null))
      .toEqual(['CD3E']);
    const dotRun = await page.evaluate(() => {
      const { summary } = window._comparisonModule.getUI('dotplot')._lastResult;
      return { unmatched: summary.unmatched, matrix: summary.blocks[0].matrix, groups: summary.groups, sum: [...summary.sum] };
    });
    expect(dotRun.unmatched).toEqual(['EXTRA', 'NOPE']);
    expect(dotRun.matrix).toBe('X');
    const tIndex = dotRun.groups.indexOf('T');
    expect(dotRun.sum[tIndex]).toBeCloseTo(cellsOf(0).reduce((sum, cell) => sum + xValue(cell, 0), 0), 3);

    // What is shown is untouched: the gene list is still raw's.
    const shown = await page.evaluate(() => ({
      genes: window._comparisonModule.dataLayer.getAvailableVariables('gene_expression').map(gene => gene.key),
      expression: window._comparisonModule.state.getDataMapping().expression,
    }));
    expect(shown).toEqual({ genes: RAW_GENES, expression: 'raw' });
    expect(errors).toEqual([]);
  });

  await test.step('differential expression with a sample field tests the samples, not the cells: on the counts, or on the matrix chosen', async () => {
    const de = await openPanel(page, 'differential');
    // Raw is mapped and the counts are in a layer: left to Automatic, the form says a test of cells reads the one and a
    // test of samples the other, and so does its result.
    await page.evaluate(() => {
      const ui = window._comparisonModule.getUI('differential');
      ui.setOptions({ matrix: 'auto' });
    });
    await de.locator('.analysis-more-options > .disclosure-header').click();
    await de.locator('.analysis-options-group > .disclosure-header-row > .disclosure-header', { hasText: 'Test' }).click();
    const matrix = de.getByLabel('Expression matrix', { exact: true });
    await expect(matrix.locator('option:checked')).toHaveText('Automatic: raw.X');
    await de.getByLabel('Replicates', { exact: true }).selectOption('sample');
    await expect(matrix.locator('option:checked')).toHaveText("Automatic: layers['counts']");
    await expect(de.locator('.analysis-values-line')).toHaveText('Values: counts, summed by sample');
    await runForItsResult(de, 'Run differential expression');
    expect(await page.evaluate(() => {
      const { matrix: read, matrixLabel, replicates } = window._comparisonModule.getUI('differential')._lastResult.full.summary;
      return { read, matrixLabel, counts: replicates.model.counts, samples: replicates.samples };
    })).toEqual({ read: 'layer:counts', matrixLabel: "layers['counts'] · counts", counts: true, samples: [4, 4] });
    expect(await tableRow(page, de, 'Expression matrix')).toBe("layers['counts'] · counts");

    await run(page, de, 'differential', {
      compare: 'categories',
      field: 'cluster',
      categoriesA: { mode: 'subset', ids: ['T'] },
      categoriesB: { mode: 'subset', ids: ['B'] },
      matrix: 'mapped',
      replicates: 'sample',
    }, 'Run differential expression');
    const result = await page.evaluate(() => {
      const { full } = window._comparisonModule.getUI('differential')._lastResult;
      const row = full.results.find(entry => entry.gene === 'CD3E');
      return { method: full.summary.method, replicates: full.summary.replicates, row: { meanA: row.meanA, meanB: row.meanB, nA: row.nA, nB: row.nB, score: row.score, pValue: row.pValue } };
    });
    expect(result.method).toBe('pseudobulk');
    // Every sample holds 20 cells of each side: none under the minimum, every
    // gene measured in every sample.
    expect(result.replicates).toMatchObject({
      field: 'sample',
      samples: [4, 4],
      cellsLeftOut: 0,
      minCellsPerSample: 10,
      smallSamples: [0, 0],
      cellsInSmallSamples: 0,
      genesWithUnmeasuredSamples: 0,
    });
    expect(result.replicates).toMatchObject({ paired: false, adjusted: [], model: { samples: 8 } });
    // The mapped matrix is raw.
    const unitMeans = group => SAMPLES.map((_, sample) => mean(cellsOf(group).filter(cell => sampleOf(cell) === sample).map(cell => rawValue(cell, 0))));
    const a = unitMeans(0);
    const b = unitMeans(1);
    expect(result.row.nA).toBe(4);
    expect(result.row.nB).toBe(4);
    // Not counts, so values as stored: each side's mean of the samples' means.
    expect(result.replicates.model.counts).toBe(false);
    expect(result.row.meanA).toBeCloseTo(mean(a), 5);
    expect(result.row.meanB).toBeCloseTo(mean(b), 5);
    expect(Math.sign(result.row.score)).toBe(Math.sign(mean(a) - mean(b)));
    expect(result.row.pValue).toBeGreaterThanOrEqual(0);
    expect(result.row.pValue).toBeLessThanOrEqual(1);
    expect(await tableRow(page, de, 'Method')).toMatch(/^Pseudobulk limma/);

    // Two samples of a patient were counted as two patients: the line is amber, and its (i) tests the patients.
    await expect(resultLine(de)).toHaveAttribute('data-tone', 'warning');
    const said = await resultFacts(page, de);
    expect(said.facts['Samples of one donor']).toBe('The 4 samples (sample) are of 2 donors (patient): s1 and s2 are all of p1. Cells of one donor are alike, so counting each of its samples makes the p-values too small. Replicates should be patient.');
    await runForItsResult(de, 'Run differential expression', { press: () => said.tip.getByRole('button', { name: 'Use patient, paired' }).click() });
    await expect(said.tip).toBeHidden();
    await expect(resultLine(de)).toHaveAttribute('data-tone', 'muted');
    expect(await page.evaluate(() => {
      const ui = window._comparisonModule.getUI('differential');
      const { field, paired, sharedDonors, samples } = ui._lastResult.full.summary.replicates;
      return { field, paired, sharedDonors, samples, options: [ui._options.replicates, ui._options.paired] };
    })).toEqual({ field: 'patient', paired: true, sharedDonors: null, samples: [2, 2], options: ['patient', true] });
    expect(errors).toEqual([]);
  });

  await test.step('a result gene colors the cells, and the sidebar gene search names it', async () => {
    const markers = await openPanel(page, 'genesPanel');
    await run(page, markers, 'genesPanel', { groupBy: 'cluster', matrix: 'mapped' }, 'Run marker genes');
    await markers.locator('.analysis-result-controls').getByText('List', { exact: true }).click();
    const gene = markers.locator('.marker-ranked-genes .analysis-gene-link').first();
    await expect(gene).toBeVisible();
    // By keys the list is one stop of Tab: a group's genes, then on from the list; the arrows go from group to group.
    const groups = markers.locator('.marker-ranked-row:has(button)');
    const stops = () => groups.evaluateAll(rows => rows.map(row => [...row.querySelectorAll('button')].every(button => button.tabIndex === 0)));
    await gene.focus();
    expect(await stops()).toEqual([true, ...Array(await groups.count() - 1).fill(false)]);
    await page.keyboard.press('End');
    await expect(groups.last().locator('button').first()).toBeFocused();
    expect((await stops()).at(-1)).toBe(true);
    await groups.last().locator('button').last().focus();
    await page.keyboard.press(tabKey(browserName));
    expect(await page.evaluate(() => document.activeElement.closest('.marker-ranked-preview') === null)).toBe(true);
    const name = await gene.textContent();
    await gene.click();
    await expect(page.locator('#gene-expression-search')).toHaveValue(name);
    await expect.poll(() => page.evaluate(() => {
      const state = window._comparisonModule.state;
      return state.activeFieldSource === 'var' ? state.varData.fields[state.activeVarFieldIndex].key : null;
    })).toBe(name);

    // A gene the shown list lacks colors nothing and says so.
    await page.evaluate(() => window._comparisonModule.colorByGene('NOPE'));
    await expect(page.locator('#gene-expression-search')).toHaveValue(name);
    expect(errors).toEqual([]);
  });

  await test.step('the mapped matrix\'s Values set to log1p keep the analysis and its result, out of date; Run undoes that log1p', async () => {
    const markers = page.locator('#analysis-panel-genesPanel');
    const change = () => page.evaluate(() => {
      const { stats, metadata } = window._comparisonModule.getUI('genesPanel')._lastResult;
      const group = stats.groups.findIndex(({ groupName }) => groupName === 'Mono');
      return { change: metadata.foldChange, extra: stats.log2FoldChangeByGroup[group][stats.genes.indexOf('EXTRA')] };
    });
    const [inside, outside] = [cellsOf(2), [...cellsOf(0), ...cellsOf(1)]].map(cells => mean(cells.map(cell => rawValue(cell, 4))));
    const stored = await change();
    expect(stored.change).toEqual({ mode: 'stored', base: null, by: 'values' });
    expect(stored.extra).toBeCloseTo(Math.log2((inside + 0.01) / (outside + 0.01)), 4);
    await expect(markers.locator('.analysis-values-line')).toHaveText('Values: as stored');

    await openDataMapping(page);
    await page.locator('[data-mapping-section="genes"] > .disclosure-header-row > .disclosure-header').click();
    await expect(page.locator('#data-mapping-log1p option:checked')).toHaveText('Automatic: as stored');
    await page.locator('#data-mapping-log1p').selectOption({ label: 'log1p (base 2)' });
    await expect(page.locator('.data-mapping-status')).toHaveText('Apply puts results that read these out of date.');
    await page.locator('#data-mapping-apply').click();
    await expect(page.locator('.data-mapping-status')).toHaveAttribute('data-reason', 'applied');

    // The analysis is as it was, its result with it.
    await expect(resultLine(markers)).toHaveText('Out of date');
    expect((await change()).change).toEqual(stored.change);
    await expect(markers.locator('.analysis-values-line')).toHaveText('Values: log1p');
    await runForItsResult(markers, 'Run marker genes');
    const undone = await change();
    expect(undone.change).toEqual({ mode: 'log1p', base: 2, by: 'set' });
    expect(undone.extra).toBeCloseTo(Math.log2((2 ** inside - 1 + 1e-9) / (2 ** outside - 1 + 1e-9)), 3);
    expect(errors).toEqual([]);
  });

  await test.step('a file opened from disk lists the same matrices and reads the same X values', async () => {
    const linked = await page.evaluate(() => window._cellucidState.getDatasetGeneration());
    await chooseFiles(page.locator('#user-data-file-input'), { name: 'local-matrices.zarr.zip', mimeType: 'application/zip', buffer: bytes });
    // The file from disk is the dataset shown now, its genes read.
    await expect.poll(() => page.evaluate(() => window._cellucidState.getDatasetGeneration())).toBeGreaterThan(linked);
    await waitForDatasetReady(page, CELLS);
    await expect.poll(() => page.evaluate(() => window._comparisonModule?.state?.getDataMapping?.()?.expression ?? null)).toBe('raw');
    await expect.poll(() => page.evaluate(() => window._comparisonModule.dataLayer.getExpressionMatrices().choices.map(choice => choice.value)))
      .toEqual(['mapped', 'X', 'layer:counts']);
    // A matrix other than the mapped one, read from the source on its own axis.
    const cd3e = await page.evaluate(async () => {
      const layer = window._comparisonModule.dataLayer;
      const keys = await layer.getGeneKeys('X');
      const { values } = await layer.readGeneColumn('CD3E', { matrix: 'X' });
      return { keys, length: values.length, indices: [...values.indices], values: [...values.values] };
    });
    const expected = Array.from({ length: CELLS }, (_, cell) => cell).filter(cell => xValue(cell, 0) !== 0);
    expect(cd3e.keys).toEqual(GENES);
    expect(cd3e.length).toBe(CELLS);
    expect(cd3e.indices).toEqual(expected);
    expect(cd3e.values).toEqual(expected.map(cell => xValue(cell, 0)));
    expect(errors).toEqual([]);
  });
});

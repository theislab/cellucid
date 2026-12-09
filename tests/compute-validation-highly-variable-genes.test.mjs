/**
 * `highly-variable-genes` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/highly-variable-genes.js`, its programs
 * `numerics/programs/hvg-pass.js` and `hvg-select.js`), on the seeded matrix
 * of `fixtures/compute/prepare-reference.json` and on the synthetic Cell
 * Ranger file (`scripts/generate-prepare-fixtures.py`), by the bars of the
 * methods' decision record:
 *
 * - seurat and cell_ranger against a transcription from the counts
 *   (scanpy's binning and normalisation on the values Cellucid's Expression
 *   values make): means and dispersions within 1e-10, the normalised
 *   dispersions within a float32 rounding; against scanpy after its own
 *   normalisation, the means within 1e-6 and the selection's Jaccard 0.99;
 * - seurat_v3 against dloess's direct fit: the normalised variances within
 *   1e-9; against scanpy's interpolated fit, within 1e-2 for 99% of the
 *   genes and the selection's Jaccard 0.98;
 * - Pearson residuals against scanpy within 1e-8 (one batch, and batches
 *   with a clip given), against a dense transcription with each batch
 *   clipped at its own cells within 1e-10;
 * - the deviance against its closed form within 1e-12 and against twice the
 *   saturated less the null log-likelihood within 1e-10;
 * - every selection the one the flavour's order gives on the reference's
 *   statistics, exactly n genes, ties to the gene first in the file, but
 *   for genes whose statistic lies within the bar of the cut;
 * - stored by cells or by genes, the same bytes; its keys, record, summary,
 *   notes; its refusal of values that are not counts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { HIGHLY_VARIABLE_GENES_KERNEL } from '../assets/js/app/compute/kernels/highly-variable-genes.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { keysAt, outputsOf } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { nonFiniteSentence } from '../assets/js/app/compute/methods/shared.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { matrixPassMajors, streamFree, streamMatrix } from '../assets/js/data/anndata/reader/matrix-pass.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { HVG_FLAVOR_IDS, flavorRow } from '../assets/js/numerics/programs/hvg-flavors.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { cutOf, passMatrixOf, streamReader, wireOf } from './helpers/matrix-pass.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/compute/prepare-reference.json', import.meta.url), 'utf8'));
const TRUTH = JSON.parse(readFileSync(new URL('./fixtures/compute/synthetic-counts.truth.json', import.meta.url), 'utf8'));
const MATRIX_DATA = FIXTURE.qc;
const REFERENCE = FIXTURE.hvg;
const HVG = methodOf('highly-variable-genes');
const [CELLS, GENES] = MATRIX_DATA.shape;
const MATRIX = inMemoryMatrix({ format: 'csr', shape: MATRIX_DATA.shape, indptr: MATRIX_DATA.indptr, indices: MATRIX_DATA.indices, data: MATRIX_DATA.data });
const BATCHES = 4;

/** The rows `rows` of a matrix held here, as a matrix of their own. */
function rowsOf(matrix, rows) {
  const { indptr, indices, values } = matrix.byRows;
  const ptr = [0];
  const kept = [];
  const data = [];
  for (const row of rows) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      kept.push(indices[e]);
      data.push(values[e]);
    }
    ptr.push(kept.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows.length, matrix.genes], indptr: ptr, indices: kept, data });
}

/**
 * The method run in one thread on `matrix` read `orientation`, every cell one batch or the batches `codes`: its
 * columns by key, its record and its summary, or what ended it.
 */
function hvgRun(options, { matrix = MATRIX, orientation = BY_CELLS, codes = null, holdsCounts = true } = {}) {
  const asked = { ...HVG.options.defaults(), min_cells: 0, n_top_genes: REFERENCE.top, ...options, batch_key: codes === null ? null : 'sample' };
  const shape = {
    cells: matrix.rows, target_sum: 1e4, totals: { source: 'summed' }, log1p: null, labelings: { batches: codes === null ? null : { categories: BATCHES } },
    expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts, varAxis: 'var' },
  };
  const resolved = HVG.kernel.resolve(asked, shape);
  const keys = keysAt(HVG, { params: { ...asked, ...resolved.params } }).written;
  const [made] = computeInline([{
    method: HVG, resolved, shape, keys,
    inputs: { matrix: { key: null, columns: null, slot: 'X' }, batches: { key: codes === null ? null : 'sample', columns: null } },
    arrays: { matrix: { matrix, orientation }, batches: { codes: codes ?? new Int32Array(0) } },
  }]);
  if (made.ended !== null) return { ended: made.ended, resolved };
  const columns = Object.fromEntries(made.elements.filter(element => element.column !== undefined).map(element => [element.key, element.column.values]));
  const record = made.elements.find(element => element.slot === 'uns').value;
  return { columns, record, summary: made.summary, resolved, keys, elements: made.elements };
}

const valueOf = value => (value === null ? NaN : value);

/** The largest relative distance between two lists of numbers, a missing value equal only to another. */
function relative(ours, theirs) {
  let most = 0;
  for (let i = 0; i < theirs.length; i++) {
    const a = ours[i];
    const b = valueOf(theirs[i]);
    if (Number.isNaN(a) && Number.isNaN(b)) continue;
    if (a === b) continue;
    most = Math.max(most, Math.abs(a - b) / Math.abs(b));
  }
  return most;
}

/** The genes a flag column marks. */
const marked = flags => [...flags].flatMap((flag, gene) => (flag ? [gene] : []));

function jaccard(a, b) {
  const left = new Set(a);
  const right = new Set(b);
  let both = 0;
  for (const gene of left) if (right.has(gene)) both++;
  return both / (left.size + right.size - both);
}

/**
 * The selection the flavour's rule makes of statistics held here: the genes by `key` (`descending` or not, no number
 * last), ties to the smaller gene, the first `n` that are candidates. With the genes within `bar` of the cut, which a
 * statistic within its bar may move across it.
 */
function selectionBy(values, { n = REFERENCE.top, descending = true, candidate = () => true, bar }) {
  const order = values.map((value, gene) => gene).filter(gene => candidate(gene) && !Number.isNaN(valueOf(values[gene])));
  order.sort((a, b) => (descending ? valueOf(values[b]) - valueOf(values[a]) : valueOf(values[a]) - valueOf(values[b])) || a - b);
  const taken = order.slice(0, n);
  const cut = valueOf(values[taken.at(-1)]);
  const near = order.filter(gene => Math.abs(valueOf(values[gene]) - cut) <= bar * Math.abs(cut));
  return { taken: taken.sort((a, b) => a - b), near: new Set(near) };
}

/** The selection is the expected one but for genes near the cut. */
function assertSelection(flags, expected, what) {
  const ours = new Set(marked(flags));
  const differ = [...new Set([...ours, ...expected.taken])].filter(gene => ours.has(gene) !== expected.taken.includes(gene));
  assert.deepEqual(differ.filter(gene => !expected.near.has(gene)), [], `${what}: genes selected otherwise than the rule on the reference, away from the cut`);
  assert.equal(ours.size, expected.taken.length, `${what}: exactly the genes asked`);
}

test('seurat and cell_ranger against a transcription from the counts, and against scanpy after its own normalisation', () => {
  for (const [flavor, transcribed, scanpy] of [['seurat', REFERENCE.seurat, REFERENCE.scanpy.seurat], ['cell_ranger', REFERENCE.cellRanger, REFERENCE.scanpy.cellRanger]]) {
    const { columns, record, summary } = hvgRun({ flavor });
    assert.ok(relative(columns.means, transcribed.means) <= 1e-10, `${flavor}: means`);
    assert.ok(relative(columns.dispersions, transcribed.dispersions) <= 1e-10, `${flavor}: dispersions`);
    assert.ok(relative(columns.dispersions_norm, transcribed.dispersionsNorm.map(value => Math.fround(valueOf(value)))) <= 2 ** -23, `${flavor}: normalised dispersions within a float32 rounding`);
    assert.equal(columns.dispersions_norm.constructor, Float32Array);
    assertSelection(columns.highly_variable, selectionBy(transcribed.dispersionsNorm, { bar: 1e-9 }), flavor);
    assert.ok(relative(columns.means, scanpy.means) <= 1e-6, `${flavor}: means against scanpy's`);
    assert.ok(jaccard(marked(columns.highly_variable), scanpy.highly_variable) >= 0.99, `${flavor}: scanpy's selection`);
    assert.deepEqual(record, { flavor });
    assert.equal(summary.selected, REFERENCE.top);
  }
});

test('seurat with batches: each batch over its own expressed genes, the batches averaged, the batches a gene is selected in', () => {
  const { columns, summary } = hvgRun({ flavor: 'seurat' }, { codes: Int32Array.from(REFERENCE.batches) });
  const averaged = part => Array.from({ length: GENES }, (_, gene) => {
    const values = REFERENCE.seuratBatches.map(batch => batch[part][gene]).filter(value => value !== null);
    return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
  });
  assert.ok(relative(columns.means, averaged('means')) <= 1e-10, 'means');
  assert.ok(relative(columns.dispersions, averaged('dispersions')) <= 1e-10, 'dispersions');
  // An average of z-scores near 0 cancels: held to an absolute bar of the batches' own.
  averaged('dispersionsNorm').forEach((value, gene) => assert.ok(Math.abs(columns.dispersions_norm[gene] - valueOf(value)) <= 1e-6 * Math.max(1, Math.abs(valueOf(value))), `gene ${gene}`));
  const scanpy = REFERENCE.scanpy.seuratBatches;
  assert.ok(relative(columns.means, scanpy.means) <= 1e-6, 'means against scanpy\'s');
  assert.ok(jaccard(marked(columns.highly_variable), scanpy.highly_variable) >= 0.99, 'scanpy\'s selection');
  assert.equal(columns.highly_variable_nbatches.constructor, Int32Array);
  assert.ok(marked(columns.highly_variable_intersection).every(gene => columns.highly_variable_nbatches[gene] === BATCHES));
  assert.deepEqual([summary.batches, summary.batches_left_out, summary.cells_no_batch], [BATCHES, 0, 0]);
});

test('seurat_v3 against dloess\'s direct fit, and against scanpy\'s interpolated one', () => {
  const { columns, summary } = hvgRun({ flavor: 'seurat_v3' });
  assert.ok(relative(columns.variances_norm, REFERENCE.v3.variancesNorm) <= 1e-9, 'normalised variances');
  assert.deepEqual([...columns.means], REFERENCE.moments.means, 'the counts\' means, exactly');
  assert.deepEqual([...columns.variances], REFERENCE.moments.variances, 'the counts\' variances, exactly');
  assert.equal(summary.clipped, REFERENCE.v3.clipped, 'the genes read twice');
  const scanpy = REFERENCE.scanpy.v3;
  const close = columns.variances_norm.filter((value, gene) => Math.abs(value - scanpy.variances_norm[gene]) <= 1e-2 * Math.abs(scanpy.variances_norm[gene])).length;
  assert.ok(close >= 0.99 * GENES, `${close} of ${GENES} genes within 1e-2 of scanpy's interpolated fit`);
  assert.ok(jaccard(marked(columns.highly_variable), scanpy.highly_variable) >= 0.98, 'scanpy\'s selection');
  assertSelection(columns.highly_variable, selectionBy(REFERENCE.v3.variancesNorm, { bar: 1e-9 }), 'seurat_v3');
  // The rank is each gene's place among the genes asked; the others have none.
  const ranked = [...columns.highly_variable_rank].filter(value => !Number.isNaN(value));
  assert.deepEqual(ranked.sort((a, b) => a - b), Array.from({ length: REFERENCE.top }, (_, place) => place));
});

test('seurat_v3 with batches: each batch fitted, a batch of few cells too (where dloess stops), the median rank', () => {
  const { columns, summary } = hvgRun({ flavor: 'seurat_v3' }, { codes: Int32Array.from(REFERENCE.batches) });
  assert.equal(REFERENCE.v3Batches[3], null, 'dloess stops on the batch of 12 cells');
  assert.equal(summary.batches, BATCHES);
  assert.ok(columns.variances_norm.every(Number.isFinite));
  assert.ok(columns.highly_variable_nbatches.every(count => count >= 0 && count <= BATCHES));
  assert.equal(marked(columns.highly_variable).length, REFERENCE.top);
  // Where every batch is fitted as dloess fits it, the batch's own variances agree.
  const fitted = REFERENCE.v3Batches.slice(0, 3);
  for (const [b, batch] of fitted.entries()) {
    const rows = REFERENCE.batches.flatMap((code, cell) => (code === b ? [cell] : []));
    const alone = hvgRun({ flavor: 'seurat_v3' }, { matrix: rowsOf(MATRIX, rows) });
    assert.ok(relative(alone.columns.variances_norm, batch.variancesNorm) <= 1e-9, `batch ${b} alone`);
  }
});

test('Pearson residuals against scanpy, and each batch clipped at its own cells against a dense transcription', () => {
  const counted = rowsOf(MATRIX, REFERENCE.counted);
  const one = hvgRun({ flavor: 'pearson_residuals' }, { matrix: counted });
  const scanpy = REFERENCE.scanpy.pearson;
  assert.ok(relative(one.columns.residual_variances, scanpy.residual_variances) <= 1e-8, 'scanpy\'s residual variances');
  assertSelection(one.columns.highly_variable, selectionBy(scanpy.residual_variances, { bar: 1e-8 }), 'scanpy\'s selection');
  assert.deepEqual(one.record, { flavor: 'pearson_residuals', computed_on: 'adata.X' });

  const every = hvgRun({ flavor: 'pearson_residuals' });
  assert.ok(relative(every.columns.residual_variances, REFERENCE.residualVariances) <= 1e-10, 'a cell with no counts has residual 0');
  const codes = Int32Array.from(REFERENCE.batches);
  const mean = batches => Array.from({ length: GENES }, (_, gene) => batches.reduce((sum, batch) => sum + batch[gene], 0) / batches.length);
  const own = hvgRun({ flavor: 'pearson_residuals' }, { codes });
  assert.ok(relative(own.columns.residual_variances, mean(REFERENCE.residualBatches)) <= 1e-10, 'each batch at its own √n');
  const clipped = hvgRun({ flavor: 'pearson_residuals', clip: REFERENCE.givenClip }, { matrix: counted, codes: Int32Array.from(REFERENCE.counted, cell => codes[cell]) });
  const scanpyBatches = REFERENCE.scanpy.pearsonBatchesClipped;
  assert.ok(relative(clipped.columns.residual_variances, scanpyBatches.residual_variances) <= 1e-8, 'scanpy\'s, batches with a clip given');
  assert.deepEqual([...clipped.columns.highly_variable_nbatches], scanpyBatches.highly_variable_nbatches, 'the batches each gene is among the asked in');
  assert.ok(one.summary.distinct_totals > 0 && one.summary.distinct_totals <= counted.rows);
});

test('the deviance against its closed form and against the binomial log-likelihoods, summed over batches', () => {
  const { columns, record, summary } = hvgRun({ flavor: 'deviance' });
  assert.ok(relative(columns.binomial_deviance, REFERENCE.devianceClosed) <= 1e-12, 'the closed form');
  assert.ok(relative(columns.binomial_deviance, REFERENCE.devianceLikelihood) <= 1e-10, 'twice the saturated less the null log-likelihood');
  assertSelection(columns.highly_variable, selectionBy(REFERENCE.devianceClosed, { bar: 1e-12 }), 'deviance');
  assert.deepEqual(record, { flavor: 'deviance' });
  assert.deepEqual(Object.keys(columns).sort(), ['binomial_deviance', 'highly_variable']);
  assert.equal(summary.tied, 0);
  const batched = hvgRun({ flavor: 'deviance' }, { codes: Int32Array.from(REFERENCE.batches) });
  const summed = Array.from({ length: GENES }, (_, gene) => REFERENCE.devianceBatches.reduce((sum, batch) => sum + batch[gene], 0));
  assert.ok(relative(batched.columns.binomial_deviance, summed) <= 1e-12, 'the batches\' deviances summed');
});

test('every flavour: stored by cells or by genes, the same bytes; the candidate floor masks the selection only; no batch of two cells selects no gene', () => {
  const codes = Int32Array.from(REFERENCE.batches);
  for (const flavor of HVG_FLAVOR_IDS) {
    for (const batched of [false, true]) {
      const byCells = hvgRun({ flavor, min_cells: 20 }, { codes: batched ? codes : null });
      const byGenes = hvgRun({ flavor, min_cells: 20 }, { codes: batched ? codes : null, orientation: BY_GENES });
      for (const key of Object.keys(byCells.columns)) assert.deepEqual(byGenes.columns[key], byCells.columns[key], `${flavor}${batched ? ' in batches' : ''}: ${key}`);
      const open = hvgRun({ flavor, min_cells: 0 }, { codes: batched ? codes : null });
      for (const key of Object.keys(byCells.columns).filter(name => name !== 'highly_variable')) assert.deepEqual(open.columns[key], byCells.columns[key], `${flavor}: ${key} does not follow the floor`);
      const cells = Array.from({ length: GENES }, (_, gene) => MATRIX.byGenes.indptr[gene + 1] - MATRIX.byGenes.indptr[gene]);
      assert.ok(marked(byCells.columns.highly_variable).every(gene => cells[gene] >= 20), `${flavor}: a selected gene is in 20 cells`);
      assert.equal(byCells.summary.candidates, cells.filter(count => count >= 20).length);
    }
    // A variance needs two cells: a scope of one cell, or batches of one cell each, leave every batch out, and no
    // gene has the flavour's statistic, so none is a candidate and none is selected, by a number or by cut-offs.
    const { statistic, cutoffs } = flavorRow(flavor);
    for (const [what, run] of [
      ['one cell in scope', options => hvgRun({ flavor, ...options }, { matrix: rowsOf(MATRIX, [0]) })],
      ['four batches of one cell', options => hvgRun({ flavor, ...options }, { matrix: rowsOf(MATRIX, [0, 1, 2, 3]), codes: Int32Array.from([0, 1, 2, 3]) })],
    ]) {
      for (const options of cutoffs ? [{}, { n_top_genes: null }] : [{}]) {
        const { columns, summary } = run(options);
        const said = `${flavor}, ${what}${options.n_top_genes === null ? ', by cut-offs' : ''}`;
        assert.deepEqual(marked(columns.highly_variable), [], `${said}: no gene selected`);
        assert.ok(columns[statistic].every(Number.isNaN), `${said}: no gene has a ${statistic}`);
        assert.deepEqual([summary.selected, summary.candidates, summary.tied, summary.batches], [0, 0, 0, 0], `${said}: nothing selected, no candidate, no tie, no batch used`);
        assert.equal(summary.batches_left_out, what === 'one cell in scope' ? 1 : 4, `${said}: the batches left out are counted`);
        assert.ok(HVG.notes(summary).length > 0, `${said}: a note says why`);
      }
    }
  }
});

test('gene selection on the synthetic Cell Ranger file: the deviance of its counts, seurat_v3 against scanpy and its planted markers', async t => {
  const source = { file: new File([readFileSync(new URL('./fixtures/compute/synthetic-counts.h5', import.meta.url))], 'synthetic-counts.h5') };
  const opened = await openDatasetStore({ source }, { decodedChunkCacheBytes: 1 << 26 });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
  t.after(() => reader.close());
  const majors = await matrixPassMajors(reader, 'X', { genes: null });
  const cut = cutOf(majors, 2 ** 21);
  const wire = wireOf(cut, 1);
  const read = streamReader(wire, (id, upTo) => streamFree(id, upTo));
  await streamMatrix(reader, 'X', { genes: null, plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post: piece => read.post({ event: 'partial', ...piece }) });
  const { rows, genes } = cut.integers;
  const held = passMatrixOf(read.blocks, { orientation: cut.integers.orientation, rows, genes });
  const matrix = inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr: held.indptr, indices: held.indices, data: held.data });
  const { index } = await reader.readVarNames('X', null);
  const reference = FIXTURE.synthetic.hvg;
  const deviance = hvgRun({ flavor: 'deviance', n_top_genes: reference.top, min_cells: 20 }, { matrix });
  assert.ok(relative(deviance.columns.binomial_deviance, reference.deviance) <= 1e-12, 'the deviance of every gene');
  const cells = Array.from({ length: genes }, (_, gene) => matrix.byGenes.indptr[gene + 1] - matrix.byGenes.indptr[gene]);
  assertSelection(deviance.columns.highly_variable, selectionBy(reference.deviance, { n: reference.top, candidate: gene => cells[gene] >= 20, bar: 1e-12 }), 'the deviance on the synthetic file');
  const markers = Object.values(TRUTH.markers).flat().map(marker => marker.gene);
  const v3 = hvgRun({ flavor: 'seurat_v3', n_top_genes: reference.top, min_cells: 0 }, { matrix });
  const close = v3.columns.variances_norm.filter((value, gene) => Math.abs(value - reference.v3VariancesNorm[gene]) <= 1e-2 * Math.abs(reference.v3VariancesNorm[gene])).length;
  assert.ok(close >= 0.99 * genes, `${close} of ${genes} genes within 1e-2 of scanpy's`);
  assert.ok(jaccard(marked(v3.columns.highly_variable), reference.v3Selected) >= 0.98, 'scanpy\'s seurat_v3 selection');
  const selected = new Set(marked(v3.columns.highly_variable).map(gene => index[gene]));
  assert.deepEqual(markers.filter(name => !selected.has(name)), [], 'seurat_v3 selects every planted marker');
  const zero = index.indexOf(TRUTH.zeroGene);
  assert.equal(deviance.columns.binomial_deviance[zero], 0, 'a gene with no count has no deviance');
  assert.equal(deviance.columns.highly_variable[zero], 0);
});

test('its recipe: the flavour Automatic takes, the options a flavour reads, the target of normalised values, cut-offs', () => {
  const defaults = HVG.options.defaults();
  const shape = (holdsCounts, extra = {}) => ({ cells: 10, target_sum: 1e4, totals: { source: 'summed' }, log1p: null, expression: { genes: 300, holdsCounts }, ...extra });
  assert.deepEqual(HVG.kernel.resolve(defaults, shape(true)).params, { flavor: 'deviance', n_top_genes: 4000, min_cells: 20, batch_key: null, totals: { source: 'summed' } });
  assert.deepEqual(HVG.kernel.resolve(defaults, shape(false)).params, { flavor: 'seurat', n_top_genes: 4000, min_cells: 20, batch_key: null, n_bins: 20 });
  assert.deepEqual(HVG.kernel.resolve(defaults, shape(false, { log1p: { base: 2 } })).params.log_base, 2, 'a matrix marked log1p is read back');
  // cell_ranger bins by percentiles: its recipe holds no number of bins, so another number of bins is the same recipe.
  for (const n_bins of [20, 7]) {
    assert.deepEqual(HVG.kernel.resolve({ ...defaults, flavor: 'cell_ranger', n_bins }, shape(true, { totals: { source: 'stored', key: 'n_counts' } })).params,
      { flavor: 'cell_ranger', n_top_genes: 4000, min_cells: 20, batch_key: null, target_sum: 1e4, totals: { source: 'stored', key: 'n_counts' } });
  }
  assert.equal(HVG.options.isVisible('n_bins', { ...defaults, flavor: 'cell_ranger' }), false, 'the form shows cell_ranger no number of bins');
  const cutoffs = HVG.kernel.resolve({ ...defaults, n_top_genes: null }, shape(true)).params;
  assert.deepEqual(cutoffs, { flavor: 'seurat', n_top_genes: null, min_cells: 20, batch_key: null, n_bins: 20, min_mean: 0.0125, max_mean: 3, min_disp: 0.5, max_disp: null, target_sum: 1e4, totals: { source: 'summed' } }, 'Automatic by cut-offs is scanpy\'s seurat');
  assert.equal(HVG.kernel.resolve({ ...defaults, flavor: 'pearson_residuals', n_top_genes: null }, shape(true)).params.n_top_genes, 4000, 'a flavour that only ranks takes the usual number');
  // A flavour that models counts refuses a matrix of none, by its code (the words are the method's).
  for (const flavor of ['deviance', 'pearson_residuals', 'seurat_v3']) {
    assert.throws(() => HVG.kernel.resolve({ ...defaults, flavor }, shape(false)), error => error instanceof KernelRefusal && error.code === 'needs-counts' && error.facts.flavor === flavor);
  }
  assert.deepEqual(HIGHLY_VARIABLE_GENES_KERNEL.programs.map(program => program.id), ['matrix-totals', 'hvg-pass', 'hvg-select']);
  assert.deepEqual(HVG.kernel.marked({ params: { n_top_genes: null } }, { expression: { genes: 300 } }), { highly_variable: 300 });
  assert.deepEqual(HVG.kernel.marked({ params: { n_top_genes: 4000 } }, { expression: { genes: 300 } }), { highly_variable: 300 });
});

test('seurat by cut-offs: the genes strictly within them, every column the same as by a number', () => {
  const byCutoffs = hvgRun({ flavor: 'seurat', n_top_genes: null });
  const { means, dispersions_norm: norm } = byCutoffs.columns;
  const within = Array.from({ length: GENES }, (_, gene) => {
    const disp = Number.isNaN(norm[gene]) ? 0 : norm[gene];
    return means[gene] > 0.0125 && means[gene] < 3 && disp > 0.5;
  });
  assert.deepEqual(marked(byCutoffs.columns.highly_variable), marked(within));
  assert.equal(byCutoffs.summary.asked, 0);
  assert.deepEqual(byCutoffs.columns.means, hvgRun({ flavor: 'seurat' }).columns.means);
});

test('its keys as one set, its record, its summary and notes, a values that is not a count refused', () => {
  const params = { ...HVG.options.defaults(), flavor: 'pearson_residuals', batch_key: 'sample', n_top_genes: 10 };
  assert.deepEqual(keysAt(HVG, { params }).written, {
    highly_variable: 'highly_variable', means: 'means', variances: 'variances', residual_variances: 'residual_variances', highly_variable_rank: 'highly_variable_rank',
    nbatches: 'highly_variable_nbatches', intersection: 'highly_variable_intersection', record: 'hvg',
  });
  assert.ok(Object.values(keysAt(HVG, { params, number: 2 }).written).every(key => key.endsWith('_2')), 'a stored highly_variable numbers every key of the set');
  assert.deepEqual(outputsOf(HVG, { ...params, flavor: 'seurat_v3' }).map(output => output.role), ['highly_variable', 'means', 'variances', 'variances_norm', 'highly_variable_rank', 'nbatches', 'record']);
  const { columns, summary } = hvgRun({ flavor: 'deviance', n_top_genes: 500, min_cells: 20 });
  assert.ok(summary.selected < summary.asked && summary.selected === summary.candidates);
  assert.match(HVG.notes(summary).join(' '), /fewer than the 500 asked/);
  assert.equal(marked(columns.highly_variable).length, summary.candidates);
  // A matrix read as counts that holds a value that is not one ends the run with the count of them.
  const fractional = inMemoryMatrix({ format: 'csr', shape: MATRIX_DATA.shape, indptr: MATRIX_DATA.indptr, indices: MATRIX_DATA.indices, data: MATRIX_DATA.data.map((count, at) => (at % 97 === 0 ? count + 0.5 : count)) });
  const ended = hvgRun({ flavor: 'deviance' }, { matrix: fractional });
  assert.equal(ended.ended.nonInteger, Math.ceil(MATRIX_DATA.data.length / 97));
  // Read as stored, a matrix that is not counts is selected from as it is.
  const stored = hvgRun({ flavor: 'seurat' }, { matrix: fractional, holdsCounts: false });
  assert.equal(stored.summary.counts, false);
  assert.match(HVG.notes(stored.summary).join(' '), /not counts/);
  assert.equal(stored.summary.non_finite, 0);
  // Read as stored, a value that is not finite is left out of its gene's numbers, counted, and said as QC metrics says it.
  const holes = inMemoryMatrix({
    format: 'csr', shape: MATRIX_DATA.shape, indptr: MATRIX_DATA.indptr, indices: MATRIX_DATA.indices,
    data: MATRIX_DATA.data.map((count, at) => (at === 3 ? NaN : at === 11 ? Infinity : count + 0.5)),
  });
  const gene = MATRIX_DATA.indices[3];
  for (const flavor of HVG_FLAVOR_IDS.filter(id => !flavorRow(id).needsCounts)) {
    const missing = hvgRun({ flavor }, { matrix: holes, holdsCounts: false });
    assert.equal(missing.ended, undefined, `${flavor}: the result lands`);
    assert.equal(missing.summary.non_finite, 2, `${flavor}: both values counted`);
    assert.ok(HVG.notes(missing.summary).includes(nonFiniteSentence(missing.summary.non_finite)), `${flavor}: said as QC metrics says it`);
    assert.ok(Number.isFinite(missing.columns.means[gene]), `${flavor}: the gene of a missing value keeps a mean of the others`);
  }
  const qc = methodOf('qc-metrics');
  assert.ok(qc.notes({ ...Object.fromEntries(qc.summary.map(entry => [entry.key, 0])), non_finite: 2 }).includes(nonFiniteSentence(2)), 'QC metrics says it with the same sentence');
});

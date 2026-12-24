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
 * - on the log-normalised values of the same counts, stored: seurat reads
 *   them back whatever the file says of them and cell_ranger reads them as
 *   they are, both as scanpy does, within the bars above; a value no log1p
 *   gives refuses seurat, where scanpy fails;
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
 * - Least cells of a gene: scanpy's `filter_genes` before the call for
 *   every flavour, the run the same bits as the run on the genes kept alone
 *   and, against scanpy run that way (the method's lines) or the closed form
 *   of the genes kept, within the bars above; with every cell one batch the
 *   rank of a flavour that ranks marks exactly the genes selected;
 * - stored by cells or by genes, the same bytes; its keys, record, summary,
 *   notes; its refusal of values that are not counts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { HIGHLY_VARIABLE_GENES_KERNEL } from '../assets/js/app/compute/kernels/highly-variable-genes.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { keysAt, outputsOf, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { nonFiniteSentence } from '../assets/js/app/compute/methods/shared.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { matrixPassMajors, streamFree, streamMatrix } from '../assets/js/data/anndata/reader/matrix-pass.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { cellFactor, transformValue } from '../assets/js/numerics/expression-values.js';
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

/** The values of the seeded matrix as scanpy's `normalize_total(target_sum=1e4)` and `log1p` store them, over `scale` (the log of another base). */
const loggedValues = (scale = 1) => MATRIX_DATA.indptr.slice(1).flatMap((end, row) => {
  const counts = MATRIX_DATA.data.slice(MATRIX_DATA.indptr[row], end);
  const factor = cellFactor(counts.reduce((sum, count) => sum + count, 0), 1e4);
  return counts.map(count => Math.fround(transformValue(count, factor, true) / scale));
});
/** A matrix of other values at the entries of the seeded one. */
const withValues = data => inMemoryMatrix({ format: 'csr', shape: MATRIX_DATA.shape, indptr: MATRIX_DATA.indptr, indices: MATRIX_DATA.indices, data });
const LOGGED = withValues(loggedValues());

/** The genes `genes` of a matrix held here, in that order, as a matrix of their own (stored by genes). */
function genesOf(matrix, genes) {
  const { indptr, indices, values } = matrix.byGenes;
  const ptr = [0];
  const rows = [];
  const data = [];
  for (const gene of genes) {
    for (let e = indptr[gene]; e < indptr[gene + 1]; e++) {
      rows.push(indices[e]);
      data.push(values[e]);
    }
    ptr.push(rows.length);
  }
  return inMemoryMatrix({ format: 'csc', shape: [matrix.rows, genes.length], indptr: ptr, indices: rows, data });
}

/** The cells each gene of a matrix held here has a value in. */
const cellsOfGenes = matrix => Array.from({ length: matrix.genes }, (_, gene) => matrix.byGenes.indptr[gene + 1] - matrix.byGenes.indptr[gene]);

/** The columns that count (the flag, the batches that select a gene): a gene with none holds 0, the others no number. */
const COUNTED_COLUMNS = new Set(['highly_variable', 'highly_variable_nbatches', 'highly_variable_intersection']);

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
function hvgRun(options, { matrix = MATRIX, orientation = BY_CELLS, codes = null, holdsCounts = true, log1p = null } = {}) {
  const asked = { ...HVG.options.defaults(), min_cells: 0, n_top_genes: REFERENCE.top, ...options, batch_key: codes === null ? null : 'sample' };
  const shape = {
    cells: matrix.rows, target_sum: 1e4, totals: { source: 'summed' }, log1p, labelings: { batches: codes === null ? null : { categories: BATCHES } },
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

test('on log-normalised values stored, seurat reads them back through expm1 whether or not anything says they are log1p, and cell_ranger reads them as they are, both as scanpy; a value no log1p gives refuses seurat', () => {
  for (const [flavor, scanpy] of [['seurat', REFERENCE.scanpy.seurat], ['cell_ranger', REFERENCE.scanpy.cellRanger]]) {
    const { columns, summary } = hvgRun({ flavor }, { matrix: LOGGED, holdsCounts: false });
    assert.ok(relative(columns.means, scanpy.means) <= 1e-6, `${flavor}: means against scanpy's`);
    assert.ok(jaccard(marked(columns.highly_variable), scanpy.highly_variable) >= 0.99, `${flavor}: scanpy's selection`);
    assert.equal(summary.counts, false);
  }
  // The data mapping's mark changes nothing but the base; without one the values are natural logarithms, as scanpy's.
  const unmarked = hvgRun({ flavor: 'seurat' }, { matrix: LOGGED, holdsCounts: false });
  const natural = hvgRun({ flavor: 'seurat' }, { matrix: LOGGED, holdsCounts: false, log1p: { base: null } });
  assert.deepEqual([natural.resolved, natural.columns, natural.summary], [unmarked.resolved, unmarked.columns, unmarked.summary]);
  const binary = hvgRun({ flavor: 'seurat' }, { matrix: withValues(loggedValues(Math.LN2)), holdsCounts: false, log1p: { base: 2 } });
  assert.ok(relative(binary.columns.means, unmarked.columns.means) <= 1e-6, 'read back by its base');
  assert.deepEqual(marked(binary.columns.highly_variable), marked(unmarked.columns.highly_variable));

  // A value below 0 is read back as scanpy reads it, and counted: no log1p of a count is.
  const below = hvgRun({ flavor: 'seurat' }, { matrix: withValues(loggedValues().map((value, at) => (at % 50 === 0 ? -value : value))), holdsCounts: false });
  assert.equal(unmarked.summary.negative, 0);
  assert.equal(below.summary.negative, Math.ceil(MATRIX_DATA.data.length / 50));
  assert.notDeepEqual(HVG.notes(below.summary), HVG.notes(unmarked.summary), 'the note says so');
  assert.equal(hvgRun({ flavor: 'cell_ranger' }, { matrix: LOGGED, holdsCounts: false }).summary.negative, undefined, 'read as stored, nothing is read back');

  // Past the largest float32 read back, a value was no log1p (scanpy's bins fail on its infinity); 88 is within it.
  const raised = largest => withValues(loggedValues().map((value, at) => (at === 5 || at === 90 ? largest : value)));
  assert.equal(hvgRun({ flavor: 'seurat' }, { matrix: raised(88), holdsCounts: false }).summary.selected, REFERENCE.top);
  for (const orientation of [BY_CELLS, BY_GENES]) {
    assert.throws(() => hvgRun({ flavor: 'seurat' }, { matrix: raised(89), holdsCounts: false, orientation }),
      error => error instanceof KernelRefusal && error.code === 'log1p-overflow' && error.facts.genes === 2);
  }
  // Only of a gene the selection reads: one in fewer cells than the least, or a cell of no batch, refuses nothing.
  const [one, other] = [5, 90].map(at => MATRIX_DATA.indices[at]);
  const cellsOf = gene => MATRIX_DATA.indices.reduce((cells, each) => cells + (each === gene ? 1 : 0), 0);
  const least = Math.max(cellsOf(one), cellsOf(other));
  const asked = min_cells => hvgRun({ flavor: 'seurat', min_cells, n_top_genes: 5 }, { matrix: raised(89), holdsCounts: false });
  assert.equal(asked(least + 1).summary.selected, 5);
  assert.throws(() => asked(least), { code: 'log1p-overflow' });
  const cellOf = at => MATRIX_DATA.indptr.findLastIndex(from => from <= at);
  const batched = none => hvgRun({ flavor: 'seurat', n_top_genes: 5 }, { matrix: raised(89), holdsCounts: false, codes: Int32Array.from(REFERENCE.batches, (code, cell) => (none.includes(cell) ? -1 : code)) });
  assert.throws(() => batched([cellOf(5)]), error => error.code === 'log1p-overflow' && error.facts.genes === 1);
  assert.equal(batched([cellOf(5), cellOf(90)]).summary.selected, 5);
  assert.equal(hvgRun({ flavor: 'cell_ranger' }, { matrix: raised(89), holdsCounts: false }).summary.selected, REFERENCE.top, 'cell_ranger reads any value');
});

test('values normalized and not logged give seurat the genes of the same values logged, whatever the total they are normalized to, and the run says it read them as stored', () => {
  for (const total of [1e4, 2000, 1000, 500]) {
    const normalized = MATRIX_DATA.indptr.slice(1).flatMap((end, row) => {
      const counts = MATRIX_DATA.data.slice(MATRIX_DATA.indptr[row], end);
      const factor = cellFactor(counts.reduce((sum, count) => sum + count, 0), total);
      return counts.map(count => Math.fround(count * factor));
    });
    const asStored = hvgRun({ flavor: 'seurat' }, { matrix: withValues(normalized), holdsCounts: false, log1p: false });
    const logged = hvgRun({ flavor: 'seurat' }, { matrix: withValues(normalized.map(value => Math.fround(Math.log1p(value)))), holdsCounts: false, log1p: { base: null } });
    assert.deepEqual(marked(asStored.columns.highly_variable), marked(logged.columns.highly_variable), `normalized to ${total}`);
    assert.ok(relative(asStored.columns.means, logged.columns.means) <= 1e-6, `normalized to ${total}: the means of log1p values, as scanpy writes them`);
    if (total === 1e4) assert.ok(jaccard(marked(asStored.columns.highly_variable), REFERENCE.scanpy.seurat.highly_variable) >= 0.99, 'scanpy\'s selection on the values logged');
    // What was done is in the step's sentence, and the lines that give the same genes in scanpy log the values first.
    const said = run => HVG.sentence(run.resolved.params, run.summary);
    assert.match(said(asStored), /not logged/);
    assert.doesNotMatch(said(logged), /not logged/);
    const lines = run => HVG.code(run.resolved.params).split('\n');
    assert.deepEqual(lines(asStored), ['sc.pp.log1p(adata)', ...lines(logged)]);
    assert.equal(asStored.summary.negative, undefined, 'nothing is read back');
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

test('every flavour: stored by cells or by genes, the same bytes; Least cells of a gene leaves genes out before the numbers, and a rank marks the genes selected; no batch of two cells is refused', () => {
  const codes = Int32Array.from(REFERENCE.batches);
  const cells = cellsOfGenes(MATRIX);
  const kept = cells.flatMap((count, gene) => (count >= 20 ? [gene] : []));
  assert.ok(kept.length < GENES && kept.length > REFERENCE.top, 'the floor leaves genes out, and keeps more than are asked');
  const [keptMatrix, keptLogged] = [genesOf(MATRIX, kept), genesOf(LOGGED, kept)];
  for (const flavor of HVG_FLAVOR_IDS) {
    for (const batched of [false, true]) {
      const said = `${flavor}${batched ? ' in batches' : ''}`;
      const byCells = hvgRun({ flavor, min_cells: 20 }, { codes: batched ? codes : null });
      const byGenes = hvgRun({ flavor, min_cells: 20 }, { codes: batched ? codes : null, orientation: BY_GENES });
      for (const key of Object.keys(byCells.columns)) assert.deepEqual(byGenes.columns[key], byCells.columns[key], `${said}: ${key}`);
      assert.ok(marked(byCells.columns.highly_variable).every(gene => cells[gene] >= 20), `${said}: a selected gene is in 20 cells`);
      assert.equal(byCells.summary.candidates, kept.length);
      // scanpy's filter_genes before its call: each gene kept has the bits of the run on the genes kept alone (its bins,
      // its fit, its share of the cells' totals, its places among them), and a gene left out has no statistic and is in
      // no batch's selection. seurat and cell_ranger read log-normalised values stored here: normalised from the counts,
      // the genes alone would sum other totals.
      const { needsCounts: holdsCounts } = flavorRow(flavor);
      const floored = hvgRun({ flavor, min_cells: 20 }, { matrix: holdsCounts ? MATRIX : LOGGED, codes: batched ? codes : null, holdsCounts });
      const alone = hvgRun({ flavor, min_cells: 0 }, { matrix: holdsCounts ? keptMatrix : keptLogged, codes: batched ? codes : null, holdsCounts });
      assert.deepEqual({ ...floored.summary, genes: kept.length }, alone.summary, `${said}: the summary of the genes kept alone, but for the genes read`);
      for (const [key, values] of Object.entries(floored.columns)) {
        assert.deepEqual(kept.map(gene => values[gene]), [...alone.columns[key]], `${said}: ${key} of the genes kept, as of them alone`);
        const none = COUNTED_COLUMNS.has(key) ? 0 : NaN;
        assert.ok(cells.every((count, gene) => count >= 20 || Object.is(values[gene], none)), `${said}: ${key} of a gene left out is ${none}`);
      }
      // With every cell one batch, a rank is the gene's place among the genes kept: it marks exactly the genes selected,
      // 0 to the number asked, whatever the floor leaves out.
      if (batched || !('highly_variable_rank' in floored.columns)) continue;
      const first = cells[hvgRun({ flavor, min_cells: 0 }).columns.highly_variable_rank.indexOf(0)];
      for (const least of [20, first + 1]) {
        const { columns, summary } = hvgRun({ flavor, min_cells: least });
        const { highly_variable_rank: rank } = columns;
        const ranked = [...rank].flatMap((place, gene) => (Number.isNaN(place) ? [] : [gene]));
        assert.deepEqual(ranked, marked(columns.highly_variable), `${said}, in ${least} cells: the rank marks the genes selected`);
        assert.deepEqual(ranked.map(gene => rank[gene]).sort((a, b) => a - b), Array.from({ length: REFERENCE.top }, (_, place) => place), `${said}, in ${least} cells: the places`);
        assert.ok(summary.candidates > REFERENCE.top && summary.candidates < GENES, `${said}, in ${least} cells: genes are left out, and more than are asked kept`);
      }
    }
    // A variance needs two cells: a scope of one cell, or batches of one cell each, leave every batch out, and no
    // gene has the flavour's statistic, so none is a candidate, by a number or by cut-offs.
    const { cutoffs } = flavorRow(flavor);
    for (const [what, run] of [
      ['one cell in scope', options => hvgRun({ flavor, ...options }, { matrix: rowsOf(MATRIX, [0]) })],
      ['four batches of one cell', options => hvgRun({ flavor, ...options }, { matrix: rowsOf(MATRIX, [0, 1, 2, 3]), codes: Int32Array.from([0, 1, 2, 3]) })],
    ]) {
      for (const options of cutoffs ? [{}, { n_top_genes: null }] : [{}]) {
        assert.throws(() => run(options), error => error instanceof KernelRefusal && error.code === 'no-candidate' && error.facts.batches === 0 && refusalSentence(HVG, error).length > 0,
          `${flavor}, ${what}${options.n_top_genes === null ? ', by cut-offs' : ''}`);
      }
    }
  }
});

test('Least cells of a gene: seurat and cell_ranger binned over the genes kept, the deviance of the genes kept alone, and every scanpy flavour against scanpy after its filter_genes', () => {
  const { minCells } = REFERENCE;
  const cells = cellsOfGenes(MATRIX);
  const kept = cells.flatMap((count, gene) => (count >= minCells ? [gene] : []));
  const at = genes => values => genes.map(gene => values[gene]);
  for (const [flavor, transcribed] of [['seurat', REFERENCE.seuratFiltered], ['cell_ranger', REFERENCE.cellRangerFiltered]]) {
    const { columns } = hvgRun({ flavor, min_cells: minCells });
    const ofKept = at(kept);
    assert.ok(relative(ofKept(columns.means), ofKept(transcribed.means)) <= 1e-10, `${flavor}: means`);
    assert.ok(relative(ofKept(columns.dispersions), ofKept(transcribed.dispersions)) <= 1e-10, `${flavor}: dispersions`);
    assert.ok(relative(ofKept(columns.dispersions_norm), ofKept(transcribed.dispersionsNorm).map(value => Math.fround(valueOf(value)))) <= 2 ** -23, `${flavor}: normalised among the genes kept, within a float32 rounding`);
    assertSelection(columns.highly_variable, selectionBy(transcribed.dispersionsNorm, { candidate: gene => cells[gene] >= minCells, bar: 1e-9 }), `${flavor} over the genes kept`);
  }
  const codes = Int32Array.from(REFERENCE.batches);
  // The deviance reads each cell's total over the genes kept, as scry does on them; over batches they are summed.
  for (const [what, batches, reference] of [
    ['the deviance', null, REFERENCE.devianceFiltered],
    ['the deviance in batches', codes, kept.map((_, place) => REFERENCE.devianceBatchesFiltered.reduce((sum, batch) => sum + batch[place], 0))],
  ]) {
    const { columns } = hvgRun({ flavor: 'deviance', min_cells: minCells }, { codes: batches });
    assert.ok(relative(at(kept)(columns.binomial_deviance), reference) <= 1e-12, `${what}: the closed form of the genes kept`);
    const ofGenes = Array.from({ length: GENES }, () => null);
    kept.forEach((gene, place) => { ofGenes[gene] = reference[place]; });
    assertSelection(columns.highly_variable, selectionBy(ofGenes, { bar: 1e-12 }), `${what} over the genes kept`);
  }
  const { sampled, counted } = REFERENCE;
  const samples = rowsOf(MATRIX, sampled);
  const withCounts = rowsOf(MATRIX, counted);
  for (const [what, flavor, scanpy, matrix, batches, options] of [
    ['seurat_v3', 'seurat_v3', REFERENCE.scanpy.v3Filtered, MATRIX, null],
    ['seurat_v3 in the samples\' batches', 'seurat_v3', REFERENCE.scanpy.v3BatchesFiltered, samples, Int32Array.from(sampled, cell => codes[cell])],
    ['seurat in batches', 'seurat', REFERENCE.scanpy.seuratBatchesFiltered, MATRIX, codes],
    ['cell_ranger', 'cell_ranger', REFERENCE.scanpy.cellRangerFiltered, MATRIX, null],
    ['Pearson residuals', 'pearson_residuals', REFERENCE.scanpy.pearsonFiltered, withCounts, null],
    ['Pearson residuals in batches, a clip given', 'pearson_residuals', REFERENCE.scanpy.pearsonBatchesFiltered, withCounts, Int32Array.from(counted, cell => codes[cell]), { clip: REFERENCE.givenClip }],
  ]) {
    const { columns } = hvgRun({ flavor, min_cells: minCells, ...options }, { matrix, codes: batches });
    // The genes scanpy kept are the ones in enough cells; one left out has no statistic, as the lines put the columns
    // back, and is not selected.
    assert.deepEqual(cellsOfGenes(matrix).flatMap((count, gene) => (count >= minCells ? [gene] : [])), scanpy.kept, `${what}: the genes kept`);
    const left = new Set(scanpy.kept);
    for (const [key, values] of Object.entries(columns)) {
      const none = COUNTED_COLUMNS.has(key) ? 0 : NaN;
      assert.ok(values.every((value, gene) => left.has(gene) || Object.is(value, none)), `${what}: ${key} of a gene left out is ${none}`);
    }
    const ofKept = at(scanpy.kept);
    assert.ok(relative(ofKept(columns.means), scanpy.means) <= 1e-6, `${what}: means against scanpy's`);
    const selected = scanpy.highly_variable.map(place => scanpy.kept[place]);
    if (flavor === 'seurat_v3') {
      const ours = ofKept(columns.variances_norm);
      const close = ours.filter((value, i) => Math.abs(value - scanpy.variances_norm[i]) <= 1e-2 * Math.abs(scanpy.variances_norm[i])).length;
      assert.ok(close >= 0.99 * ours.length, `${what}: ${close} of ${ours.length} genes within 1e-2 of scanpy's interpolated fit`);
      // The direct fit and scanpy's interpolated one order genes at the cut apart: every gene, but those within 1e-3 of
      // the cut of scanpy's own normalised variances; in batches (ordered by the median place), one gene of the 50.
      if (batches === null) {
        const spread = Array.from({ length: GENES }, () => null);
        scanpy.kept.forEach((gene, i) => { spread[gene] = scanpy.variances_norm[i]; });
        assertSelection(columns.highly_variable, selectionBy(spread, { bar: 1e-3 }), `${what}: scanpy's selection`);
      } else {
        assert.ok(jaccard(marked(columns.highly_variable), selected) >= 49 / 51, `${what}: scanpy's selection, but for one gene at the cut`);
      }
    } else {
      assert.deepEqual(marked(columns.highly_variable), selected.sort((x, y) => x - y), `${what}: scanpy's selection`);
    }
    if (flavor === 'pearson_residuals') {
      assert.ok(relative(ofKept(columns.residual_variances), scanpy.residual_variances) <= 1e-8, `${what}: scanpy's residual variances of the genes kept`);
      // The rank is the median of the gene's places in the batches it is among the asked in; genes tied within a batch
      // hold their places in file order. scanpy's argsort is not a stable one, so its places of those are in no stated
      // order: every other gene has scanpy's rank.
      const ranks = ofKept(columns.highly_variable_rank);
      const theirs = scanpy.highly_variable_rank.map(valueOf);
      const each = batches === null ? [scanpy.residual_variances] : REFERENCE.residualBatchesFiltered;
      const places = each.map(values => {
        const place = [];
        values.map((_, i) => i).sort((x, y) => values[y] - values[x] || x - y).forEach((i, at) => { place[i] = at; });
        return place;
      });
      assert.deepEqual(ranks, ranks.map((_, i) => {
        const asked = places.map(place => place[i]).filter(place => place < REFERENCE.top).sort((x, y) => x - y);
        return asked.length === 0 ? NaN : (asked[(asked.length - 1) >> 1] + asked[asked.length >> 1]) / 2;
      }), `${what}: the median of the places in the batches`);
      const tied = ranks.map((_, i) => each.some(values => values.filter(value => value === values[i]).length > 1));
      const compared = ranks.flatMap((rank, i) => (tied[i] ? [] : [[i, rank, theirs[i]]]));
      assert.ok(compared.filter(([, rank]) => !Number.isNaN(rank)).length >= REFERENCE.top, `${what}: as many genes ranked and tied with none as are asked`);
      for (const [i, rank, their] of compared) assert.ok(Object.is(rank, their), `${what}: gene ${scanpy.kept[i]} ranks ${rank}, scanpy's ${their}`);
      if (batches !== null) assert.deepEqual(ofKept(columns.highly_variable_nbatches), scanpy.highly_variable_nbatches, `${what}: the batches each gene is among the asked in`);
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
  const deviance = hvgRun({ flavor: 'deviance', n_top_genes: reference.top, min_cells: REFERENCE.minCells }, { matrix });
  const kept = cellsOfGenes(matrix).flatMap((cells, gene) => (cells >= REFERENCE.minCells ? [gene] : []));
  const ofKept = Array.from({ length: genes }, () => null);
  kept.forEach((gene, place) => { ofKept[gene] = reference.deviance[place]; });
  assert.equal(reference.deviance.length, kept.length, 'the reference is of the genes in enough cells');
  assert.ok(relative(deviance.columns.binomial_deviance, ofKept) <= 1e-12, 'the deviance of the genes in enough cells, none of the others');
  assertSelection(deviance.columns.highly_variable, selectionBy(ofKept, { n: reference.top, bar: 1e-12 }), 'the deviance on the synthetic file');
  const markers = Object.values(TRUTH.markers).flat().map(marker => marker.gene);
  const v3 = hvgRun({ flavor: 'seurat_v3', n_top_genes: reference.top, min_cells: 0 }, { matrix });
  const close = v3.columns.variances_norm.filter((value, gene) => Math.abs(value - reference.v3VariancesNorm[gene]) <= 1e-2 * Math.abs(reference.v3VariancesNorm[gene])).length;
  assert.ok(close >= 0.99 * genes, `${close} of ${genes} genes within 1e-2 of scanpy's`);
  assert.ok(jaccard(marked(v3.columns.highly_variable), reference.v3Selected) >= 0.98, 'scanpy\'s seurat_v3 selection');
  const selected = new Set(marked(v3.columns.highly_variable).map(gene => index[gene]));
  assert.deepEqual(markers.filter(name => !selected.has(name)), [], 'seurat_v3 selects every planted marker');
  const zero = index.indexOf(TRUTH.zeroGene);
  assert.equal(hvgRun({ flavor: 'deviance', min_cells: 0 }, { matrix }).columns.binomial_deviance[zero], 0, 'let in, a gene with no count has the deviance 0');
  assert.equal(deviance.columns.highly_variable[zero], 0);
});

test('its recipe: the flavour Automatic takes, the options a flavour reads, the target of normalised values, cut-offs', () => {
  const defaults = HVG.options.defaults();
  const shape = (holdsCounts, extra = {}) => ({ cells: 10, target_sum: 1e4, totals: { source: 'summed' }, log1p: null, expression: { genes: 300, holdsCounts }, ...extra });
  assert.deepEqual(HVG.kernel.resolve(defaults, shape(true)).params, { flavor: 'deviance', n_top_genes: 4000, min_cells: 20, batch_key: null, totals: { source: 'kept' } }, 'the deviance is of each cell\'s total over the genes kept');
  assert.deepEqual(HVG.kernel.resolve(defaults, shape(false)).params, { flavor: 'seurat', n_top_genes: 4000, min_cells: 20, batch_key: null, n_bins: 20, log_base: null }, 'values that are not counts are read back as natural log1p');
  assert.equal(HVG.kernel.resolve(defaults, shape(false, { log1p: { base: 2 } })).params.log_base, 2, 'or by the base the matrix\'s log1p is of');
  assert.equal(Object.hasOwn(HVG.kernel.resolve(defaults, shape(false, { log1p: false })).params, 'log_base'), false, 'and as stored where they are known not to be log1p');
  assert.equal(Object.hasOwn(HVG.kernel.resolve({ ...defaults, flavor: 'cell_ranger' }, shape(false, { log1p: { base: 2 } })).params, 'log_base'), false, 'cell_ranger reads them as stored');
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
  const fractional = withValues(MATRIX_DATA.data.map((count, at) => (at % 97 === 0 ? count + 0.5 : count)));
  const ended = hvgRun({ flavor: 'deviance' }, { matrix: fractional });
  assert.equal(ended.ended.nonInteger, Math.ceil(MATRIX_DATA.data.length / 97));
  // Read as stored, a matrix that is not counts is selected from as it is.
  const stored = hvgRun({ flavor: 'cell_ranger' }, { matrix: fractional, holdsCounts: false });
  assert.equal(stored.summary.counts, false);
  assert.match(HVG.notes(stored.summary).join(' '), /not counts/);
  assert.equal(stored.summary.non_finite, 0);
  // Of values read as no counts, one that is not finite is left out of its gene's numbers, counted, and said as QC
  // metrics says it.
  const holes = withValues(loggedValues().map((value, at) => (at === 3 ? NaN : at === 11 ? Infinity : at === 19 ? -Infinity : value)));
  const gene = MATRIX_DATA.indices[3];
  for (const flavor of HVG_FLAVOR_IDS.filter(id => !flavorRow(id).needsCounts)) {
    const missing = hvgRun({ flavor }, { matrix: holes, holdsCounts: false });
    assert.equal(missing.ended, undefined, `${flavor}: the result lands`);
    assert.equal(missing.summary.non_finite, 3, `${flavor}: each counted`);
    assert.equal(missing.summary.counts, false);
    assert.ok(HVG.notes(missing.summary).includes(nonFiniteSentence(missing.summary.non_finite)), `${flavor}: said as QC metrics says it`);
    assert.ok(Number.isFinite(missing.columns.means[gene]), `${flavor}: the gene of a missing value keeps a mean of the others`);
  }
  const qc = methodOf('qc-metrics');
  assert.ok(qc.notes({ ...Object.fromEntries(qc.summary.map(entry => [entry.key, 0])), non_finite: 2 }).includes(nonFiniteSentence(2)), 'QC metrics says it with the same sentence');
});

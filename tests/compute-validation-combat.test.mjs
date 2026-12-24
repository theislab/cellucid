/**
 * ComBat (`assets/js/app/compute/kernels/combat.js`), run as the page runs
 * its chain (`helpers/compute-inline.mjs`), held to:
 *
 * - **the definition**, computed here from dense values (Johnson, Li and
 *   Rabinovic 2007, as scanpy's `pp.combat` writes it): each gene's lines,
 *   and the principal components of the corrected matrix as the eigenpairs
 *   of its covariance; by cells and by genes, units in either order, in the
 *   same bytes; cells of no total left out;
 * - **scanpy** (`scripts/generate-integration-reference.py`): every line of
 *   every gene and the passes of each batch, on the synthetic counts with no
 *   field kept, one and two, with a batch of two cells, and on Pancreas; and
 *   the leading components, by the bars PCA is held to
 *   (`helpers/components.mjs`). A gene that never varies takes no part, where
 *   in scanpy one ends every batch's iteration;
 * - **what it writes and says**: the elements, their columns and record, the
 *   lines rebuilding the corrected values, its numbers and notes;
 * - **what it refuses**, each with its sentence, and what it reads as counts
 *   that is not.
 *
 * Bytes across gangs and transports are the determinism comparison's
 * (`numerics-programs.test.mjs`, the programs' examples).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { COMBAT } from '../assets/js/app/compute/methods/combat.js';
import { keysAt } from '../assets/js/app/compute/methods/define-method.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { blocksOf, exampleCounts, inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { COMBAT_LINES } from '../assets/js/numerics/programs/combat-lines.js';
import { COMBAT_MOMENTS } from '../assets/js/numerics/programs/combat-moments.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { assertClose, assertMeets, bitsOf, denseValues, exactComponents, measured, plantedCounts, rowTotals, wholeMatrixOf } from './helpers/components.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { skipAbsentDataset } from './helpers/dataset-folder.mjs';
import { INTEGRATION_REFERENCE, integrationArray } from './helpers/integration-reference.mjs';

/** The categories of a field, by its codes. */
const categoriesOf = (stem, codes) => Array.from({ length: codes.reduce((most, code) => Math.max(most, code), -1) + 1 }, (_, code) => `${stem}${code}`);

/** What a sizing makes, its steps run together. */
function drained(steps) {
  let step;
  do step = steps.next(); while (step.done !== true);
  return step.value;
}

/** A method's options resolved and its codes read, as a plan hands them to the chain. */
function planned(options, { cells, genes, positions, batch, kept = {}, totals, holdsCounts = true }) {
  const covariates = Object.keys(kept);
  const asked = { ...COMBAT.options.defaults(), batch_key: 'batch', covariates: covariates.length === 0 ? null : covariates, ...options };
  const shape = {
    cells, genesSelected: positions?.length ?? genes, target_sum: 1e4, totals: totals === undefined ? { source: 'summed' } : { source: 'stored', key: 'total_counts' },
    expression: { genes, selected: genes, entries: cells * genes, orientation: 'cells', holdsCounts, varAxis: 'var' },
  };
  const names = { batch: categoriesOf('b', batch), covariates: covariates.map(field => categoriesOf(field, kept[field])) };
  const sized = drained(COMBAT.kernel.sizedBy.sizes(shape, { batch, covariates: covariates.map(field => kept[field]) }, names));
  return { asked, resolved: COMBAT.kernel.resolve(asked, shape), shape: { ...shape, sized } };
}

/** The method on a matrix held here. */
function methodRun(options, { matrix, orientation = BY_CELLS, order = 'forward', ...given }) {
  const { asked, resolved, shape } = planned(options, { cells: matrix.rows, genes: matrix.genes, ...given });
  const keys = keysAt(COMBAT, { params: { ...asked, ...resolved.params } }).written;
  const labeling = key => ({ key, columns: null });
  const inputs = {
    matrix: labeling(null), mask: labeling(given.positions === undefined ? null : 'highly_variable'), batch: labeling('batch'),
    ...Object.fromEntries((asked.covariates ?? []).map((field, f) => [`covariates.${f}`, labeling(field)])),
  };
  const arrays = {
    matrix: { matrix, orientation, ...(given.totals === undefined ? {} : { totals: given.totals }) },
    mask: given.positions === undefined ? {} : { positions: given.positions },
  };
  const [made] = computeInline([{ method: COMBAT, resolved, shape, keys, inputs, arrays }], { order });
  return { made, resolved, shape, keys };
}

// ---------------------------------------------------------------------------
// The definition
// ---------------------------------------------------------------------------

/** The least squares of `design` (rows of columns) on `y`, by its normal equations with partial pivoting. */
function leastSquares(design, y) {
  const K = design[0].length;
  const M = Array.from({ length: K }, (_, a) => Array.from({ length: K + 1 }, (__, b) => design.reduce((sum, row, i) => sum + row[a] * (b < K ? row[b] : y[i]), 0)));
  for (let c = 0; c < K; c++) {
    const pivot = M.slice(c).reduce((best, row, r) => (Math.abs(row[c]) > Math.abs(M[best][c]) ? c + r : best), c);
    [M[c], M[pivot]] = [M[pivot], M[c]];
    for (let r = 0; r < K; r++) if (r !== c) for (let b = K; b >= c; b--) M[r][b] -= (M[r][c] / M[c][c]) * M[c][b];
  }
  return M.map((row, c) => row[K] / row[c]);
}

const meanOf = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const varianceOf = (values, less) => values.reduce((sum, value) => sum + (value - meanOf(values)) ** 2, 0) / (values.length - less);

/**
 * ComBat's corrected values of dense ones (`cells × G`), a column a gene, by the definition: the genes that vary
 * standardised by one fit of the batches and the kept fields, each batch's means and variances of them shrunk to
 * priors over the genes, and taken out. `fields`: each kept field's codes, no column of which the others make.
 */
function combatByDefinition(dense, cells, G, batch, fields) {
  const B = Math.max(...batch) + 1;
  const levels = fields.map(codes => [...new Set(codes)].sort((a, b) => a - b).slice(1));
  const design = Array.from({ length: cells }, (_, i) => [
    ...Array.from({ length: B }, (__, b) => (batch[i] === b ? 1 : 0)), ...fields.flatMap((codes, f) => levels[f].map(level => (codes[i] === level ? 1 : 0))),
  ]);
  const size = Array.from({ length: B }, (_, b) => batch.filter(code => code === b).length);
  const corrected = dense.slice();
  const genes = [];
  for (let g = 0; g < G; g++) {
    const y = Array.from({ length: cells }, (_, i) => dense[i * G + g]);
    const beta = leastSquares(design, y);
    const fit = design.map(row => row.reduce((sum, value, k) => sum + value * beta[k], 0));
    const pooled = Math.sqrt(meanOf(y.map((value, i) => (value - fit[i]) ** 2)));
    if (pooled < 1e-9) continue;
    const grand = size.reduce((sum, n, b) => sum + (n / cells) * beta[b], 0);
    const expected = design.map(row => grand + row.slice(B).reduce((sum, value, k) => sum + value * beta[B + k], 0));
    genes.push({ g, pooled, expected, z: y.map((value, i) => (value - expected[i]) / pooled) });
  }
  const passes = [];
  for (let b = 0; b < B; b++) {
    const of = Array.from({ length: cells }, (_, i) => i).filter(i => batch[i] === b);
    const z = genes.map(gene => of.map(i => gene.z[i]));
    const gammaHat = z.map(meanOf);
    const deltaHat = z.map(values => varianceOf(values, 1));
    const [bar, t2, m, s2] = [meanOf(gammaHat), varianceOf(gammaHat, 0), meanOf(deltaHat), varianceOf(deltaHat, 1)];
    const a = (2 * s2 + m * m) / s2;
    const scale = (m * s2 + m ** 3) / s2;
    let gamma = gammaHat;
    let delta = deltaHat;
    for (let pass = 1, change = 1; change > 1e-4; pass++) {
      const nextGamma = gammaHat.map((value, at) => (t2 * of.length * value + delta[at] * bar) / (t2 * of.length + delta[at]));
      const nextDelta = z.map((values, at) => (0.5 * values.reduce((sum, value) => sum + (value - nextGamma[at]) ** 2, 0) + scale) / (of.length / 2 + a - 1));
      change = Math.max(...nextGamma.map((value, at) => Math.abs(value - gamma[at]) / gamma[at]), ...nextDelta.map((value, at) => Math.abs(value - delta[at]) / delta[at]));
      [gamma, delta, passes[b]] = [nextGamma, nextDelta, pass];
    }
    genes.forEach(({ g, pooled, expected }, at) => of.forEach((i, j) => { corrected[i * G + g] = ((z[at][j] - gamma[at]) / Math.sqrt(delta[at])) * pooled + expected[i]; }));
  }
  return { corrected, passes, varying: genes.map(({ g }) => g) };
}

/** The cells' fields of a planted matrix: three batches in unequal shares of its three groups of cells, and fields to keep. */
function plantedFields(cells) {
  const rng = makeStream(21);
  const group = Int32Array.from({ length: cells }, (_, cell) => cell % 3);
  return {
    batch: group.map(kind => (rng.unit() < [0.6, 0.3, 0.2][kind] ? 0 : rng.unit() < 0.6 ? 1 : 2)),
    group,
    // Each value within one of the groups': what the groups say it says too.
    fine: group.map(kind => 2 * kind + rng.below(2)),
    condition: Int32Array.from({ length: cells }, () => rng.below(2)),
  };
}

const GENES = Int32Array.from({ length: 26 }, (_, at) => at + (at >= 17 ? 6 : 0));

for (const [name, options, { kept = [], alone = kept, stored = false }] of [
  ['no field kept, the totals summed', {}, {}],
  ['a field kept, the totals stored', {}, { kept: ['group'], stored: true }],
  ['two fields kept, one of which says what the other does', {}, { kept: ['group', 'fine', 'condition'], alone: ['fine', 'condition'] }],
  ['values as stored', { values: 'stored' }, { kept: ['condition'] }],
]) {
  test(`combat: ${name}: the lines and the components are those of the matrix corrected by the definition, by cells and by genes and in either order in the same bytes`, () => {
    const matrix = plantedCounts(7);
    const G = GENES.length;
    const fields = plantedFields(matrix.rows);
    const totals = rowTotals(matrix);
    const given = { matrix, positions: GENES, batch: fields.batch, kept: Object.fromEntries(kept.map(field => [field, fields[field]])), ...(stored ? { totals } : {}) };
    // As many components as the block spans every gene with: they are the covariance's eigenpairs.
    const runs = [[BY_CELLS, 'forward'], [BY_GENES, 'reverse']].map(([orientation, order]) => methodRun({ n_comps: 20, ...options }, { ...given, orientation, order }));
    const [{ made, resolved }] = runs;
    assert.equal(resolved.params.block, G);
    for (const [at, element] of made.elements.entries()) {
      const other = runs[1].made.elements[at];
      for (const values of [each => each.array?.values, each => each.frame?.values, each => each.value?.variance, each => each.value?.mean]) {
        if (values(element) !== undefined) assert.ok(bitsOf(values(element)).equals(bitsOf(values(other))), `${element.key}, by cells and by genes`);
      }
    }
    const { dense } = denseValues(matrix, { values: resolved.params.values, targetSum: 1e4 }, totals, GENES);
    const defined = combatByDefinition(dense, matrix.rows, G, Array.from(fields.batch), alone.map(field => Array.from(fields[field])));
    assert.equal(defined.varying.length, G);
    assert.deepEqual(Array.from(made.read.passes), defined.passes);
    const { sized } = runs[0].shape;
    const C = sized.strata.length;
    const lined = dense.map((value, at) => {
      const line = (at % G) * C + sized.stratumOf[Math.floor(at / G)];
      return made.read.scale[line] * value + made.read.shift[line];
    });
    assertClose(lined, defined.corrected, 1e-12, 'the corrected values');
    const k = 6;
    const exact = exactComponents(defined.corrected, matrix.rows, G, k);
    const leading = (values, rows) => Float64Array.from({ length: rows * k }, (_, at) => values[Math.floor(at / k) * 20 + at % k]);
    assertClose(made.read.variance.subarray(0, k), exact.variance, 1e-10, 'the variances');
    assertClose(leading(made.read.loadings, G), exact.loadings, 1e-8, 'the loadings, signs included');
    assertClose(leading(made.elements[0].array.values, matrix.rows), exact.scores, 1e-6, 'the scores');
    assertClose(made.read.means, exact.mean, 1e-12, 'each corrected gene\'s mean');
  });
}

test('combat: a cell of no total is left out of the fit and has no components', () => {
  const matrix = plantedCounts(7);
  const { batch } = plantedFields(matrix.rows);
  const totals = rowTotals(matrix);
  const without = [4, 90];
  const known = Int32Array.from({ length: matrix.rows }, (_, row) => row).filter(row => !without.includes(row));
  const { indptr, indices, values } = matrix.byRows;
  const rows = Array.from(known, row => [indices.slice(indptr[row], indptr[row + 1]), values.slice(indptr[row], indptr[row + 1])]);
  const fewer = inMemoryMatrix({
    format: 'csr', shape: [known.length, matrix.genes], indptr: rows.reduce((ends, [row]) => [...ends, ends.at(-1) + row.length], [0]),
    indices: rows.flatMap(([row]) => Array.from(row)), data: rows.flatMap(([, row]) => Array.from(row)),
  });
  const missing = totals.map((total, row) => (without.includes(row) ? NaN : total));
  const { made } = methodRun({ n_comps: 8 }, { matrix, batch, totals: missing });
  const of = methodRun({ n_comps: 8 }, { matrix: fewer, batch: Int32Array.from(known, row => batch[row]), totals: Float64Array.from(known, row => totals[row]) });
  assertClose(made.read.scale, of.made.read.scale, 1e-13, 'the scales');
  assertClose(made.read.variance, of.made.read.variance, 1e-11, 'the variances');
  assert.equal(made.summary.left_out, 2);
  for (const row of without) assert.ok(made.elements[0].array.values.subarray(row * 8, (row + 1) * 8).every(Number.isNaN), `cell ${row} has no components`);
});

// ---------------------------------------------------------------------------
// scanpy
// ---------------------------------------------------------------------------

const REFERENCE = INTEGRATION_REFERENCE.combat;
/** The cases whose components are compared: they follow from the lines, which every case is held to. */
const COMPONENTS_OF = new Set(['covariates', 'pancreas']);

/** The lines alone, by the first steps of the method's chain (module overview of `kernels/combat.js`). */
function linesRun(given) {
  const { matrix, positions, totals } = given;
  const { resolved, shape } = planned({}, { cells: matrix.rows, genes: matrix.genes, ...given });
  const { steps, given: handed } = COMBAT.kernel.chain(resolved, shape);
  const of = program => steps.findIndex(step => step.program === program);
  const [moments, lines] = [of(COMBAT_MOMENTS), of(COMBAT_LINES)];
  const handedTo = step => Object.fromEntries(handed.filter(each => each.step === step).map(each => [each.input, each.values ?? each.ofCells]));
  const made = runInline(COMBAT_MOMENTS, { params: steps[moments].params, inputs: { X: blocksOf(matrix, { genes: positions }), scopeRow: new Uint32Array(0), totals, ...handedTo(moments) } });
  const { mean, square, cells } = made.outputs;
  return { read: runInline(COMBAT_LINES, { params: steps[lines].params, inputs: { mean, square, cells, ...handedTo(lines) } }).outputs, shape };
}

for (const reference of REFERENCE.cases) {
  const compared = COMPONENTS_OF.has(reference.name);
  test(`combat against scanpy's, ${reference.name}: every line of every gene and the passes of each batch${compared ? ', and the leading components' : ''}`, async t => {
    if (reference.set === 'pancreas' && skipAbsentDataset(t, 'pancreas.zarr')) return;
    const set = REFERENCE.sets[reference.set];
    const matrix = await wholeMatrixOf(reference.set);
    assert.deepEqual([matrix.rows, matrix.genes], [set.cells, set.vars]);
    const codes = Object.fromEntries([reference.batch, ...reference.covariates].map(field => [field, integrationArray(set.codes[field])]));
    const totals = rowTotals(matrix);
    // scanpy corrects the genes that vary within the cells, which the reference selects.
    const given = {
      matrix, totals, positions: Int32Array.from(set.genes), batch: codes[reference.batch], kept: Object.fromEntries(reference.covariates.map(field => [field, codes[field]])),
    };
    const run = compared ? methodRun({}, given) : null;
    const { read, shape } = run === null ? linesRun(given) : { read: run.made.read, shape: run.shape };
    assert.deepEqual(Array.from(read.passes), reference.passes);
    const { stratumOf, strata } = shape.sized;
    const C = strata.length;
    const G = set.genes.length;
    const B = reference.batchCells.length;
    const [scale, shift] = [integrationArray(reference.scale), integrationArray(reference.shift)];
    const combinations = shift.length / (G * B);
    // Each stratum's place in scanpy's: its batch, and its combination of the fields kept.
    const placeOf = new Int32Array(C).fill(-1);
    stratumOf.forEach((stratum, cell) => {
      placeOf[stratum] = codes[reference.batch][cell] * combinations + reference.covariates.reduce((at, field) => at * set.levels[field] + codes[field][cell], 0);
    });
    const firstOf = Array.from({ length: C }, (_, stratum) => stratumOf.indexOf(stratum));
    const { dense } = denseValues(matrix, { values: 'log1p', targetSum: REFERENCE.targetSum }, totals, given.positions);
    let [scales, shifts, single] = [0, 0, 0];
    for (let gene = 0; gene < G; gene++) {
      for (let stratum = 0; stratum < C; stratum++) {
        const theirs = scale[gene * B + Math.floor(placeOf[stratum] / combinations)];
        const line = gene * C + stratum;
        // A gene of one value in a batch tells no slope: scanpy's shift is then what it corrects that value to.
        const told = !Number.isNaN(theirs);
        if (told) scales = Math.max(scales, Math.abs(read.scale[line] / theirs - 1));
        else single++;
        const ours = told ? read.shift[line] : read.scale[line] * dense[firstOf[stratum] * G + gene] + read.shift[line];
        shifts = Math.max(shifts, Math.abs(ours - shift[gene * B * combinations + placeOf[stratum]]));
      }
    }
    t.diagnostic(`scale within ${scales.toExponential(1)} of itself, shift within ${shifts.toExponential(1)}; ${single} lines of one value in a batch`);
    assert.ok(scales <= 1e-10, `a scale is ${scales} of itself from scanpy's`);
    assert.ok(shifts <= 1e-10, `a shift is ${shifts} from scanpy's`);
    if (run === null) return;
    // scanpy's components are the leading ones of the method's own number.
    assertMeets(t, measured({ loadings: read.loadings, scores: run.made.elements[0].array.values, variance: read.variance, ratio: read.ratio }, {
      ...REFERENCE, ...reference, pcs: integrationArray(reference.pcs), knn: integrationArray(reference.knn),
    }, { genes: G, cells: set.cells, k: run.resolved.params.n_comps }));
  });
}

test('combat: a gene that never varies changes no other gene\'s line and is left as it is, where one ends scanpy\'s iteration after its first pass; one of one value a batch is brought to one value', async () => {
  const { constantGenes } = REFERENCE;
  assert.ok(constantGenes.passes.every(passes => passes === 1), 'scanpy stops every batch at its first pass');
  const matrix = plantedCounts(7);
  const { batch } = plantedFields(matrix.rows);
  // Gene 40 holds no entry; gene 41 a value of its batch.
  const { indptr, indices, values } = matrix.byRows;
  const wider = inMemoryMatrix({
    format: 'csr', shape: [matrix.rows, 42], indptr: indptr.map((end, row) => end + row),
    indices: Array.from({ length: matrix.rows }, (_, row) => [...indices.subarray(indptr[row], indptr[row + 1]), 41]).flat(),
    data: Array.from({ length: matrix.rows }, (_, row) => [...values.subarray(indptr[row], indptr[row + 1]), 2 + batch[row]]).flat(),
  });
  const plain = methodRun({ n_comps: 5, values: 'stored' }, { matrix, batch });
  const { made } = methodRun({ n_comps: 5, values: 'stored' }, { matrix: wider, batch });
  const C = 3;
  assert.ok(bitsOf(made.read.scale.slice(0, 40 * C)).equals(bitsOf(plain.made.read.scale.slice())), 'the other genes\' scales, bit for bit');
  assert.deepEqual(made.read.passes, plain.made.read.passes);
  assert.deepEqual([...made.read.scale.subarray(40 * C), ...made.read.shift.subarray(40 * C, 41 * C)], [1, 1, 1, 1, 1, 1, 0, 0, 0]);
  const brought = Array.from({ length: C }, (_, b) => 2 + b + made.read.shift[41 * C + b]);
  for (const value of brought) assert.ok(Math.abs(value - meanOf(Array.from(batch, code => 2 + code))) <= 1e-12, 'the batches\' mean');
  assert.equal(made.summary.unvarying, 2);
  assert.ok(COMBAT.notes(made.summary).some(note => note.startsWith('2 genes never vary within the batches')));
});

// ---------------------------------------------------------------------------
// What it writes and says
// ---------------------------------------------------------------------------

test('combat: the elements are the components as PCA keeps them and two tables of the genes whose lines rebuild the corrected values, NaN for a gene not read', () => {
  const matrix = plantedCounts(7);
  const fields = plantedFields(matrix.rows);
  const { made, shape, keys } = methodRun({ n_comps: 6 }, { matrix, positions: GENES, batch: fields.batch, kept: { group: fields.group } });
  assert.deepEqual(keys, { latent: 'X_pca_combat', loadings: 'PCs_combat', record: 'pca_combat', scale: 'combat_scale', shift: 'combat_shift' });
  const params = COMBAT.options.defaults();
  assert.deepEqual(keysAt(COMBAT, { params, number: 2 }).written, { latent: 'pca_combat_2', loadings: 'pca_combat_2', record: 'pca_combat_2', scale: 'pca_combat_2_scale', shift: 'pca_combat_2_shift' });
  const [latent, loadings, record, scale, shift] = made.elements;
  assert.deepEqual([latent.slot, latent.array.shape, loadings.slot, loadings.array.shape], ['obsm', [matrix.rows, 6], 'varm', [matrix.genes, 6]]);
  assert.deepEqual([scale.slot, scale.frame.shape, scale.frame.columns], ['varm', [matrix.genes, 3], ['b0', 'b1', 'b2']]);
  assert.deepEqual([shift.slot, shift.frame.shape], ['varm', [matrix.genes, 9]]);
  assert.deepEqual(record.value.combat.strata.slice(0, 4), ['b0 & group0', 'b0 & group1', 'b0 & group2', 'b1 & group0']);
  assert.deepEqual([record.value.combat.batch_key, record.value.combat.covariates, record.value.combat.batches], ['batch', ['group'], ['b0', 'b1', 'b2']]);
  assert.deepEqual(record.value.params, { zero_center: true, use_highly_variable: true, mask_var: 'highly_variable' });
  // The table's line of a gene in a cell's batch and group is the chain's, rounded to float32 once.
  const C = shape.sized.strata.length;
  const place = new Map(Array.from(GENES, (gene, g) => [gene, g]));
  for (let gene = 0; gene < matrix.genes; gene++) {
    for (let stratum = 0; stratum < C; stratum++) {
      const at = place.has(gene) ? place.get(gene) * C + stratum : -1;
      assert.ok(Object.is(shift.frame.values[gene * C + stratum], at < 0 ? NaN : Math.fround(made.read.shift[at])));
      assert.ok(Object.is(scale.frame.values[gene * 3 + Math.floor(stratum / 3)], at < 0 ? NaN : Math.fround(made.read.scale[at])));
    }
  }
  assert.equal(made.summary.batches, 3);
  assert.equal(made.summary.iterations, Math.max(...made.read.passes));
  assert.equal(COMBAT.describe({}, made.summary), 'ComBat: 3 batches');
  assert.equal(COMBAT.notes(made.summary)[0], 'The corrected values are not kept: colors, tests and plots read the expression as it was.');
});

test('combat: values read as counts that are not counts, or as stored that are not finite, end it with what was read and nothing made', () => {
  const batch = Int32Array.from({ length: 120 }, (_, row) => row % 2);
  const notCounts = exampleCounts(makeStream(9), { rows: 120, genes: 16, density: 0.4, values: { 4: 2.5, 30: -1 } });
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { made } = methodRun({ values: 'log1p' }, { matrix: notCounts, orientation, batch });
    assert.equal(made.elements, undefined);
    assert.deepEqual(made.ended, { asCounts: true, nonFinite: 0, negative: 1, nonInteger: 1, rounded: 0 });
  }
  const broken = exampleCounts(makeStream(9), { rows: 120, genes: 16, density: 0.4, values: { 7: Infinity } });
  assert.deepEqual(methodRun({ values: 'stored' }, { matrix: broken, batch }).made.ended, { asCounts: false, nonFinite: 1, negative: 0, nonInteger: 0, rounded: 0 });
});

// ---------------------------------------------------------------------------
// What it refuses
// ---------------------------------------------------------------------------

/** The sentence a run on these fields is refused with, and its code; its chain is laid out as a price lays it out. */
function refusal({ options = {}, ...given }) {
  const cells = given.batch.length;
  let caught = null;
  assert.throws(() => {
    const { resolved, shape } = planned(options, { cells, genes: 40, ...given });
    COMBAT.kernel.chain(resolved, shape);
  }, error => {
    caught = error;
    return error instanceof KernelRefusal;
  });
  return [caught.code, plainSentence(COMBAT.refusals[caught.code](caught.facts))];
}

test('combat: a batch field or a field kept it cannot correct with is refused before a cell is read, and says what to do', () => {
  const batch = Int32Array.of(0, 0, 0, 1, 1, 1, 2, 2, 2);
  assert.deepEqual(refusal({ batch: batch.map((code, cell) => (cell < 2 ? -1 : code)) })[0], 'cells-without-batch');
  assert.deepEqual(refusal({ batch: batch.map(() => 1) })[0], 'one-batch');
  assert.deepEqual(refusal({ batch: Int32Array.of(0, 0, 0, 1, 1, 1, 1, 1, 2) })[0], 'batch-too-small');
  assert.deepEqual(refusal({ batch, options: { batch_key: null } }), ['needs-batch', 'ComBat needs a batch field: name one in Batch field.']);
  assert.deepEqual(refusal({ batch, kept: { batch } }), ['batch-kept', '"batch" is the batch field, whose differences are what is taken out: leave it out of Keep differences between.']);
  assert.deepEqual(refusal({ batch, kept: { type: Int32Array.of(0, 1, 0, 1, 0, 1, 0, 1, -1) } }), ['cells-without-covariate',
    '1 cell has no value in "type", whose differences are to be kept: leave it out (Cells, the categories of "type"), or leave the field out of Keep differences between.']);
  // Each batch of one condition; and one that shares its condition with no other batch, while the two others share theirs.
  for (const condition of [batch, Int32Array.of(0, 1, 0, 1, 0, 1, 2, 2, 2)]) {
    assert.deepEqual(refusal({ batch, kept: { condition } }), ['covariate-follows-batches',
      '"condition" follows the batches of "batch": some batches share no value of it with the others, so the difference to keep cannot be told apart from the one to take out. Leave it out of Keep differences between, or choose another batch field.']);
  }
  // Neither alone follows the batches; the two together do: the first field parts batch 2 from the rest but for the value they
  // share, which the second parts them by.
  const four = Int32Array.of(0, 0, 1, 1, 2, 2, 3, 3);
  const [a, b] = [Int32Array.of(0, 0, 0, 0, 0, 1, 1, 1), Int32Array.of(0, 1, 0, 1, 2, 1, 2, 2)];
  const [code, sentence] = refusal({ batch: four, kept: { donor: a, site: b } });
  assert.equal(code, 'covariate-follows-batches');
  assert.match(sentence, /^"donor" and "site" together follow the batches of "batch"/);
  // Batches tied to each other through a third are told apart.
  const { shape } = planned({}, { cells: 9, genes: 40, batch, kept: { type: Int32Array.of(0, 0, 1, 1, 1, 2, 2, 2, 2) } });
  assert.deepEqual([shape.sized.follow, shape.sized.columns, shape.sized.strata.length], [null, 5, 5]);
});

test('combat: what only the values say it cannot correct is refused by the run, and says what to do', () => {
  const matrix = plantedCounts(7, { rows: 60, genes: 12 });
  const batch = Int32Array.from({ length: 60 }, (_, row) => row % 3);
  const refused = given => {
    let caught = null;
    assert.throws(() => methodRun({ values: 'log1p', n_comps: 3 }, { matrix, batch, ...given }), error => {
      caught = error;
      return error instanceof KernelRefusal;
    });
    return [caught.code, plainSentence(COMBAT.refusals[caught.code](caught.facts))];
  };
  const totals = rowTotals(matrix);
  assert.deepEqual(refused({ totals: totals.map((total, row) => (row % 3 === 2 && row > 2 ? NaN : total)) }), ['batches-without-totals',
    'Once the cells with no counts are left out, 41 cells remain and a batch has fewer than two of them, or no longer shares a value of the fields kept with the others: choose cells that have counts (Cells), or another batch field.']);
  const { indptr, indices, values } = matrix.byRows;
  const one = { indptr: [0], indices: [], data: [] };
  for (let row = 0; row < 60; row++) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      if (indices[e] !== 1) continue;
      one.indices.push(1);
      one.data.push(values[e]);
    }
    one.indptr.push(one.indices.length);
  }
  const [code, sentence] = refused({ matrix: inMemoryMatrix({ format: 'csr', shape: [60, 12], ...one }), totals });
  assert.equal(code, 'genes-that-vary');
  assert.match(sentence, /^Of the 12 genes read, only one varies within the batches/);
  // A batch of copies of one cell: what the fit leaves of it is the solve's rounding, no spread to make a prior of.
  const copies = { indptr: [0], indices: [], data: [] };
  for (let row = 0; row < 60; row++) {
    const from = row % 3 === 2 ? 2 : row;
    copies.indices.push(...indices.subarray(indptr[from], indptr[from + 1]));
    copies.data.push(...values.subarray(indptr[from], indptr[from + 1]));
    copies.indptr.push(copies.indices.length);
  }
  const ofCopies = inMemoryMatrix({ format: 'csr', shape: [60, 12], ...copies });
  assert.deepEqual(refused({ matrix: ofCopies, totals: rowTotals(ofCopies) }), ['batch-that-never-varies',
    'In a batch of 20 cells every gene read has the same spread, so there is nothing to learn its correction from: leave that batch out (Cells), or choose another batch field or gene selection.']);
});

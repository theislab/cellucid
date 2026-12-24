/**
 * `condition-enrichment` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/condition-enrichment.js`: Milo's
 * neighbourhoods, their counts by unit, the test and Milo's spatial FDR,
 * each cell's change), run whole through its chain, against miloR 2.8.1 run
 * as a black box (`fixtures/compute/milo-reference/`,
 * `scripts/generate-milo-reference.R`):
 *
 * - **The refinement, every cell drawn.** He's subset, its own neighbors:
 *   with every cell drawn, which cells are drawn in which order changes
 *   nothing, so the index cells are the refinement's alone; they are the
 *   index cells of miloR's refined sampling of every cell, cell for cell.
 * - **A real design, the same neighbourhoods.** He's subset (every 14th
 *   cell, its scvi latent), the stage of development by sample. Its own
 *   neighbors made first (Milo's 30 other cells, an exact search at this
 *   size, so the graph is miloR's), then its counts, test, spatial FDR and
 *   spread on miloR's own first sampling's neighbourhoods: its log fold
 *   changes, p-values, spatial FDR and calls are miloR's quasi-likelihood
 *   test's (edgeR's arithmetic's bars).
 * - **A real design, its own samplings.** The method whole: its samplings
 *   as alike each other, and miloR's, as miloR's own samplings are.
 * - **A planted design.** Four groups in eight samples, the first three
 *   times as many in the test samples: five samplings' median recovery of it
 *   at least miloR's least.
 * - **Donors of both conditions.** The planted cells given donors, six of
 *   them of both conditions and two of one: on miloR's neighbourhoods, the
 *   units' designs are R's `model.matrix`, column for column, and the test
 *   on them miloR's: a donor of both conditions as two samples, paired
 *   within donors, paired with a batch, and with a batch and a number a
 *   donor has none of.
 * - **Its rules**: the units and their design (the columns of the fields
 *   adjusted for, the cells of a third condition left out), the keys and the record, what it
 *   says of the samples in both conditions and of what it left out, and the
 *   refusals, in the method's words.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { CONDITION_ENRICHMENT_KERNEL, designOfUnits, rowsOfUnits } from '../assets/js/app/compute/kernels/condition-enrichment.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { ABUNDANCE_TEST } from '../assets/js/numerics/programs/abundance-test.js';
import { NEIGHBORHOODS } from '../assets/js/numerics/programs/neighborhoods.js';
import { NHOOD_COUNTS } from '../assets/js/numerics/programs/nhood-counts.js';
import { NHOOD_SPREAD } from '../assets/js/numerics/programs/nhood-spread.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { GROUPS, loadFieldsOf, openComputePage, readElement, stepsOf } from './helpers/compute-page.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
import { array, categorical, dense } from './helpers/anndata-store.mjs';

const METHOD = methodOf('condition-enrichment');
const DEFAULTS = METHOD.options.defaults();
const FOLDER = new URL('./fixtures/compute/milo-reference/', import.meta.url);
const REFERENCE = JSON.parse(readFileSync(new URL('reference.json', FOLDER), 'utf8'));
const NO = value => (value === null ? NaN : value);

/** A dataset of the fixture: its latent (float32, a row a cell), its cells' samples and what the fixture says beside. */
function datasetOf(name) {
  const cells = JSON.parse(readFileSync(new URL(`${name}-cells.json`, FOLDER), 'utf8'));
  const bytes = readFileSync(new URL(`${name}-latent.f32`, FOLDER));
  const latent = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return { ...cells, latent, sample: Int32Array.from(cells.sample), ...(cells.donor === undefined ? {} : { donor: Int32Array.from(cells.donor) }) };
}
const HE = datasetOf('he');
const PLANTED = datasetOf('planted');

/** A generator's value once every step of it ran. */
function finished(steps) {
  let step;
  do step = steps.next(); while (step.done !== true);
  return step.value;
}

/** The condition of each cell by its sample's side: 0 the reference, 1 the test. */
const conditionOf = (sample, side) => Int32Array.from(sample, s => side[s]);

/** Names for the codes of a field, where the fixture gives none; null for numbers and for no field. */
const namesOf = codes => (!(codes instanceof Int32Array) ? null : Array.from({ length: Math.max(...codes) + 1 }, (_, code) => `v${code}`));

/** What the kernel is sized by of the fields' codes: the units, each cell's among them. */
const sizedBy = (read, names = { samples: namesOf(read.samples), covariates: read.covariates.map(namesOf) }) => finished(
  CONDITION_ENRICHMENT_KERNEL.sizedBy.sizes({ categories: { codes: [0, 1] } }, read, names));

/**
 * The method run whole on a dataset as a run makes it: its own neighbors
 * first (the options it sets them with), their rows and distances linked to
 * it, the condition `[reference, test]` of the codes `condition`, its
 * samples (null: none) and the fields adjusted for, by name (`{codes,
 * categories}`, or `{codes}` of numbers), read by its sizing.
 */
function enrichmentOn(data, condition, { samples = data.sample, names = data.samples, covariates = {}, options = {} } = {}) {
  const { cells, width, latent } = data;
  const params = {
    ...DEFAULTS, condition: { field: 'stage', reference: 'reference', test: 'test' }, sample_key: samples === null ? false : 'sample',
    covariates: Object.keys(covariates).length === 0 ? null : Object.keys(covariates), ...options,
  };
  const sets = METHOD.inputs.find(input => input.role === 'graph').makes.sets(params, cells);
  const neighbors = resolvedMethod('neighbors', sets, { cells, width });
  const shape = { cells, width, entriesMost: null, distances: true, categories: { field: 'stage', categories: ['reference', 'test'], codes: [0, 1], cells: [0, 0], all: ['reference', 'test'] } };
  const sized = { ...shape, sized: sizedBy({ condition, samples, covariates: Object.values(covariates).map(({ codes }) => codes) }, { samples: samples === null ? null : names, covariates: Object.values(covariates).map(({ categories = null }) => categories) }) };
  const entry = resolvedMethod('condition-enrichment', params, sized, {
    feeds: { graph: { method: 0, output: 'connectivities' }, distances: { method: 0, output: 'distances' } }, graph: neighbors.keys.connectivities,
  });
  const arrays = { rep: { values: latent } };
  const [own, made] = computeInline([{ ...neighbors, arrays }, { ...entry, arrays }]);
  return { made, graph: elementOf(own, 'obsp', neighbors.keys.connectivities).sparse, distances: elementOf(own, 'obsp', neighbors.keys.distances).sparse };
}

/**
 * The test on the neighbourhoods given (index cells, their kth distances,
 * the graph's rows) of the units the fields' codes say and their design, as
 * the method's chain hands them: its outputs, the units, the design and
 * its rows, a row a unit.
 */
function testedOn({ graph, index, kth }, read, paired) {
  const nhoods = Int32Array.of(index.length);
  const { groupOf, units } = sizedBy(read);
  const groups = units.side.length;
  const counted = runInline(NHOOD_COUNTS, { params: { groups }, inputs: { indptr: graph.indptr, indices: graph.indices, index, nhoods, groupOf } });
  const { design } = designOfUnits(units, paired, fieldsNamed(read));
  const rows = rowsOfUnits(design, units);
  const { outputs } = runInline(ABUNDANCE_TEST, {
    params: { mode: 'test', groups, columns: design.columns },
    inputs: { counts: counted.outputs.counts, nhoods, kth, totals: counted.outputs.totals, design: rows },
  });
  return { outputs, units, design, rows };
}

/** The fields adjusted for as a recipe names them, `f0`, `f1`: categories, or numbers. */
const fieldsNamed = read => read.covariates.map((values, f) => ({ name: `f${f}`, categories: namesOf(values) }));

/** Each index cell's kth distance: the largest of its row of the distances, as the program measures it. */
const kthOf = (distances, index) => Float32Array.from(index, cell => Math.max(0, ...distances.data.subarray(distances.indptr[cell], distances.indptr[cell + 1])));

/** The method run on He's subset by stage, as miloR's reference runs it: made once, read by the tests that need it. */
let heRun = null;
const heByStage = () => (heRun ??= enrichmentOn(HE, conditionOf(HE.sample, REFERENCE.real.side)));

function pearson(x, y) {
  let k = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i]) && Number.isFinite(y[i])) { k++; sx += x[i]; sy += y[i]; }
  const mx = sx / k;
  const my = sy / k;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i]) && Number.isFinite(y[i])) { xx += (x[i] - mx) ** 2; yy += (y[i] - my) ** 2; xy += (x[i] - mx) * (y[i] - my); }
  return xy / Math.sqrt(xx * yy);
}
function ranks(values) {
  const order = Array.from(values.keys()).filter(i => Number.isFinite(values[i])).sort((a, b) => values[a] - values[b]);
  const r = new Float64Array(values.length).fill(NaN);
  for (let at = 0; at < order.length;) {
    let end = at;
    while (end < order.length && values[order[end]] === values[order[at]]) end++;
    for (let j = at; j < end; j++) r[order[j]] = (at + end + 1) / 2;
    at = end;
  }
  return r;
}
const spearman = (x, y) => pearson(ranks(x), ranks(y));
function jaccard(a, b) {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 1 && b[i] === 1) both++;
    if (a[i] === 1 || b[i] === 1) either++;
  }
  return either === 0 ? 1 : both / either;
}
function aucOf(scores, truth) {
  const cells = Array.from(scores.keys()).filter(i => Number.isFinite(scores[i])).sort((a, b) => scores[a] - scores[b]);
  let rankSum = 0;
  let positives = 0;
  for (let at = 0; at < cells.length;) {
    let end = at;
    while (end < cells.length && scores[cells[end]] === scores[cells[at]]) end++;
    for (let j = at; j < end; j++) if (truth[cells[j]] === 1) { rankSum += (at + 1 + end) / 2; positives++; }
    at = end;
  }
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * (cells.length - positives));
}
/** A run's cells called significant: 1, else 0 (a cell in no tested neighbourhood is no call). */
const calls = element => Uint8Array.from(element.column.values, (value, cell) => (element.column.mask?.[cell] === 1 ? 0 : value));

test('condition-enrichment is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, CONDITION_ENRICHMENT_KERNEL);
});

test('condition enrichment\'s refinement on its own neighbors, every cell drawn: miloR\'s index cells, cell for cell', () => {
  const { distances } = heByStage();
  const { outputs } = runInline(NEIGHBORHOODS, {
    params: { d: HE.width, prop: 1, seed: 0 },
    inputs: { latent: HE.latent, distancesIndptr: distances.indptr, distancesIndices: distances.indices, distancesData: distances.data },
  });
  assert.deepEqual(Array.from(outputs.index.subarray(0, outputs.nhoods[0])), REFERENCE.real.index_every_cell);
});

test('condition enrichment on a real design and miloR\'s own neighbourhoods: miloR\'s quasi-likelihood test\'s numbers', t => {
  const side = REFERENCE.real.side;
  const { graph, distances } = heByStage();
  // miloR's first sampling's neighbourhoods on this run's graph (an exact search: miloR's graph).
  const index = Int32Array.from(REFERENCE.real.index);
  const m = index.length;
  const kth = kthOf(distances, index);
  const { logFC, pValue, spatialFdr } = testedOn({ graph, index, kth }, { condition: conditionOf(HE.sample, side), samples: HE.sample, covariates: [] }, false).outputs;
  // miloR's quasi-likelihood test on the same neighbourhoods: its numbers, to the bars of edgeR's arithmetic on a one-way
  // design (`numerics-edger-ql.test.mjs`): logFC 1e-9 absolute, p and spatial FDR 1e-6 relative (limma's root of the
  // robust prior's degrees of freedom), every neighbourhood called as miloR calls it.
  const milo = { logFC: REFERENCE.real.logFC.map(NO), PValue: REFERENCE.real.PValue.map(NO), SpatialFDR: REFERENCE.real.SpatialFDR.map(NO) };
  const alpha = REFERENCE.alpha;
  for (let h = 0; h < m; h++) {
    const [ours, theirs] = [logFC[h], milo.logFC[h]];
    assert.equal(Number.isFinite(ours), Number.isFinite(theirs), `neighbourhood ${h}: tested on both or neither`);
    if (!Number.isFinite(ours)) continue;
    assert.ok(Math.abs(ours - theirs) <= 1e-9, `neighbourhood ${h}: logFC ${ours} against miloR's ${theirs}`);
    assert.ok(Math.abs(pValue[h] - milo.PValue[h]) <= 1e-6 * milo.PValue[h], `neighbourhood ${h}: p ${pValue[h]} against miloR's ${milo.PValue[h]}`);
    assert.ok(Math.abs(spatialFdr[h] - milo.SpatialFDR[h]) <= 1e-6 * milo.SpatialFDR[h], `neighbourhood ${h}: spatial FDR ${spatialFdr[h]} against miloR's ${milo.SpatialFDR[h]}`);
    assert.equal(spatialFdr[h] < alpha, milo.SpatialFDR[h] < alpha, `neighbourhood ${h}: called as miloR calls it`);
  }
  const said = {
    logFC: pearson(logFC, milo.logFC),
    PValue: spearman(pValue, milo.PValue),
    significant: jaccard(Uint8Array.from(spatialFdr, q => (q < alpha ? 1 : 0)), Uint8Array.from(milo.SpatialFDR, q => (q < alpha ? 1 : 0))),
  };
  t.diagnostic(`against miloR on its neighbourhoods: logFC r ${said.logFC.toFixed(4)}, p Spearman ${said.PValue.toFixed(4)}, significant Jaccard ${said.significant.toFixed(4)}`);
});

test('condition enrichment on a real design, its own samplings: as alike each other, and miloR\'s, as miloR\'s samplings are alike', t => {
  const side = REFERENCE.real.side;
  const milo = Float64Array.from(REFERENCE.real.cells.logfc, NO);
  const miloCalled = Uint8Array.from(REFERENCE.real.cells.significant, value => (value === 1 ? 1 : 0));
  // The test is miloR's and so is the refinement (above); what is left is which cells each method draws. Cellucid's
  // samplings are then as alike as miloR's: the median of its own ten pairs, and of its five samplings against miloR's
  // first, each at least miloR's least-agreeing pair of its own samplings.
  const { milor_pairs: pairs } = REFERENCE.real;
  const runs = [0, 1, 2, 3, 4].map(seed => enrichmentOn(HE, conditionOf(HE.sample, side), { options: { random_state: seed } }).made);
  const logfcOf = run => elementOf(run, 'obs', 'stage_enrichment_logfc').column.values;
  const calledOf = run => calls(elementOf(run, 'obs', 'stage_enrichment_significant'));
  const each = runs.map(run => ({ logfc: pearson(logfcOf(run), milo), jaccard: jaccard(calledOf(run), miloCalled) }));
  const own = [];
  for (let a = 0; a < runs.length; a++) {
    for (let b = a + 1; b < runs.length; b++) own.push({ logfc: pearson(logfcOf(runs[a]), logfcOf(runs[b])), jaccard: jaccard(calledOf(runs[a]), calledOf(runs[b])) });
  }
  const least = (list, key) => Math.min(...list.map(one => one[key]));
  const bars = { logfc: Math.min(...pairs.logfc), jaccard: Math.min(...pairs.jaccard) };
  const median = (list, key) => {
    const sorted = list.map(one => one[key]).sort((a, b) => a - b);
    return sorted.length % 2 === 1 ? sorted[sorted.length >> 1] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  };
  const said = { logfc: median(each, 'logfc'), jaccard: median(each, 'jaccard'), ownLogfc: median(own, 'logfc'), ownJaccard: median(own, 'jaccard') };
  assert.ok(said.ownLogfc >= bars.logfc, `its own pairs' logFC: median r ${said.ownLogfc} under miloR's least ${bars.logfc}`);
  assert.ok(said.ownJaccard >= bars.jaccard, `its own pairs' calls: median Jaccard ${said.ownJaccard} under miloR's least ${bars.jaccard}`);
  assert.ok(said.logfc >= bars.logfc, `the cells' logFC against miloR's: median r ${said.logfc} under ${bars.logfc}`);
  assert.ok(said.jaccard >= bars.jaccard, `the cells called against miloR's: median Jaccard ${said.jaccard} under ${bars.jaccard}`);
  t.diagnostic(`cells' logFC r: its own pairs ${least(own, 'logfc').toFixed(4)}– (median ${said.ownLogfc.toFixed(4)}), against miloR's median ${said.logfc.toFixed(4)}; miloR's own ${bars.logfc.toFixed(4)}–`);
  t.diagnostic(`cells called, Jaccard: its own pairs ${least(own, 'jaccard').toFixed(4)}– (median ${said.ownJaccard.toFixed(4)}), against miloR's median ${said.jaccard.toFixed(4)}; miloR's own ${bars.jaccard.toFixed(4)}–`);
  const [made] = runs;
  const significant = calls(elementOf(made, 'obs', 'stage_enrichment_significant'));
  // What it answers: the neighbourhoods and their tests, the samples, the cells.
  const { summary } = made;
  assert.equal(summary.cells, HE.cells);
  assert.equal(summary.samples, HE.samples.length);
  assert.deepEqual([summary.test_samples, summary.reference_samples], [side.filter(x => x === 1).length, side.filter(x => x === 0).length]);
  assert.equal(summary.design_columns, 2);
  assert.ok(summary.nhoods > 300 && summary.tested === summary.nhoods, `${summary.nhoods} neighbourhoods, ${summary.tested} tested`);
  assert.equal(summary.cells_significant, significant.reduce((x, y) => x + y, 0));
  // The record: the neighbourhoods' numbers, the samples the design holds with their conditions, the index cells.
  const record = elementOf(made, 'uns', 'stage_enrichment').value;
  assert.deepEqual(record.samples, HE.samples);
  assert.deepEqual(record.sample_condition, side.map(s => (s === 1 ? 'test' : 'reference')));
  assert.deepEqual(record.params.design, ['intercept', 'stage']);
  for (const key of ['logFC', 'logCPM', 'F', 'PValue', 'SpatialFDR', 'size', 'kth_distance']) assert.equal(record[key].length, summary.nhoods, key);
  assert.equal(elementOf(made, 'uns', 'stage_enrichment_index').cells.length, summary.nhoods);
});

test('condition enrichment recovers a planted enrichment at least as well as miloR does, over five samplings', t => {
  const side = PLANTED.side;
  const measures = [0, 1, 2, 3, 4].map(seed => {
    const { made } = enrichmentOn(PLANTED, conditionOf(PLANTED.sample, side), { options: { random_state: seed } });
    const logfc = elementOf(made, 'obs', 'stage_enrichment_logfc').column.values;
    const called = calls(elementOf(made, 'obs', 'stage_enrichment_significant'));
    let hit = 0;
    let count = 0;
    for (let cell = 0; cell < PLANTED.cells; cell++) {
      if (called[cell] !== 1) continue;
      count++;
      hit += PLANTED.truth[cell];
    }
    return { auc: aucOf(logfc, PLANTED.truth), precision: hit / count, recall: hit / PLANTED.truth.reduce((x, y) => x + y, 0) };
  });
  const median = key => measures.map(each => each[key]).sort((a, b) => a - b)[2];
  for (const key of ['auc', 'precision', 'recall']) {
    const least = Math.min(...REFERENCE.planted.recovery[key]);
    assert.ok(median(key) >= least, `${key}: median ${median(key)} of five, under miloR's least ${least}`);
    t.diagnostic(`${key}: median ${median(key).toFixed(4)}, miloR's least ${least.toFixed(4)}`);
  }
});

/** The planted cells' fields by donor: the condition, the donor, the batch (`donor_batch`: by donor and condition) and the age of each cell. */
function byDonor({ batch = false, age = false } = {}) {
  const condition = conditionOf(PLANTED.sample, PLANTED.side);
  const covariates = batch ? [Int32Array.from(PLANTED.donor, (donor, cell) => (donor < 0 ? -1 : PLANTED.donor_batch[donor][condition[cell]]))] : [];
  if (age) covariates.push(Float64Array.from(PLANTED.donor, donor => (donor < 0 ? NaN : NO(PLANTED.donor_age[donor]))));
  return { condition, samples: PLANTED.donor, covariates };
}

test('condition enrichment on donors of both conditions and miloR\'s own neighbourhoods: its designs and its test\'s numbers, unpaired, paired, paired with a batch, and with a batch and a number a donor has none of', t => {
  const { graph, distances } = enrichmentOn(PLANTED, conditionOf(PLANTED.sample, PLANTED.side));
  const index = Int32Array.from(REFERENCE.donors.index);
  const kth = kthOf(distances, index);
  for (const [name, paired, fields, leftOut] of [
    ['unpaired', false, {}, 0], ['paired', true, {}, 2], ['paired_covariate', true, { batch: true }, 2], ['number', false, { batch: true, age: true }, 2],
  ]) {
    const milo = REFERENCE.donors[name];
    const { outputs, units, design, rows } = testedOn({ graph, index, kth }, byDonor(fields), paired);
    // The design is R's, row for row and column for column, on the donors it holds; every other unit's row is NaN.
    const held = Array.from(units.side.keys()).filter(unit => !Number.isNaN(rows[unit * design.columns]));
    assert.deepEqual(held.map(unit => ({ donor: PLANTED.donors[units.sample[unit]], condition: ['reference', 'test'][units.side[unit]] })), milo.units, name);
    // But a number is less its mean, which is the intercept's alone to take up.
    const age = milo.columns.indexOf('age');
    const mean = age < 0 ? 0 : milo.design.reduce((sum, row) => sum + row[age], 0) / milo.design.length;
    held.forEach((unit, at) => milo.design[at].forEach((value, column) => {
      const ours = rows[unit * design.columns + column];
      if (column === age) assert.ok(Math.abs(ours - (value - mean)) <= 1e-12, `${name}: ${ours} against ${value} less ${mean}`);
      else assert.equal(ours, value, name);
    }));
    assert.equal(design.columns, milo.columns.length, name);
    assert.equal(units.side.length - held.length, leftOut, `${name}: the donors of one condition, or of no age, left out`);
    // Of several columns the fits are Levenberg's, which stop near their maximum: the bar of such a design's log fold
    // change (`numerics-edger-ql.test.mjs`).
    const foldBar = design.columns > 2 ? 4e-4 : 1e-6;
    let worst = 0;
    let called = 0;
    index.forEach((_, h) => {
      const [ours, theirs] = [outputs.logFC[h], NO(milo.logFC[h])];
      assert.equal(Number.isFinite(ours), Number.isFinite(theirs), `${name}, neighbourhood ${h}: tested on both or neither`);
      if (!Number.isFinite(ours)) return;
      assert.ok(Math.abs(ours - theirs) <= foldBar, `${name}, neighbourhood ${h}: logFC ${ours} against miloR's ${theirs}`);
      const off = Math.abs(outputs.pValue[h] - milo.PValue[h]) / milo.PValue[h];
      worst = Math.max(worst, off, Math.abs(outputs.spatialFdr[h] - milo.SpatialFDR[h]) / milo.SpatialFDR[h]);
      if (milo.SpatialFDR[h] < REFERENCE.alpha) called++;
    });
    t.diagnostic(`${name}: ${called} of ${index.length} neighbourhoods significant, p and spatial FDR within ${worst.toExponential(1)} of miloR's`);
    assert.ok(worst <= 1e-6, `${name}: p and spatial FDR within ${worst} of miloR's`);
    assert.ok(called >= 10, `${name}: ${called} neighbourhoods significant, too few to hold a call to`);
    assert.deepEqual(Array.from(outputs.spatialFdr, q => q < REFERENCE.alpha), milo.SpatialFDR.map(q => NO(q) < REFERENCE.alpha), `${name}: called as miloR calls them`);
  }
});

test('condition enrichment on donors of both conditions, whole: paired within donors or two samples each, as its record, its summary, its notes and its sentence say', () => {
  const run = options => {
    const { condition, covariates } = byDonor(options);
    const named = covariates.map(codes => (codes instanceof Int32Array ? ['batch', { codes, categories: PLANTED.batches }] : ['age', { codes }]));
    return enrichmentOn(PLANTED, condition, { samples: PLANTED.donor, names: PLANTED.donors, covariates: Object.fromEntries(named), options: { paired: options.paired } }).made;
  };
  const params = { condition: { field: 'stage', reference: 'reference', test: 'test' }, sample_key: 'donor' };
  const paired = run({ paired: true, batch: true });
  const pairs = PLANTED.donors.slice(0, 6);
  const record = elementOf(paired, 'uns', 'stage_enrichment').value;
  assert.deepEqual(record.samples, pairs.flatMap(donor => [donor, donor]));
  assert.deepEqual(record.sample_condition, pairs.flatMap(() => ['reference', 'test']));
  assert.deepEqual(record.params.design, ['intercept', ...pairs.slice(1).map(donor => `sample:${donor}`), 'batch:b', 'stage']);
  assert.deepEqual([record.params.paired, record.params.covariates], [true, ['batch']]);
  assert.deepEqual([paired.summary.samples, paired.summary.samples_in_both, paired.summary.samples_left_out, paired.summary.samples_uncounted], [12, 6, 2, 0]);
  assert.match(METHOD.notes(paired.summary).join(' '), /6 samples with cells of both conditions; 2 others left out\./);
  assert.match(METHOD.sentence({ ...DEFAULTS, ...params, paired: true, covariates: ['batch'] }, paired.summary), / by donor, paired, adjusted for batch/);
  const apart = run({ paired: false, batch: false });
  assert.deepEqual([apart.summary.samples, apart.summary.test_samples, apart.summary.reference_samples, apart.summary.samples_in_both, apart.summary.samples_left_out], [14, 7, 7, 6, undefined]);
  assert.match(METHOD.notes(apart.summary).join(' '), /6 samples with cells of both conditions count as two each; Pair samples compares within them\./);
  assert.doesNotMatch(METHOD.sentence({ ...DEFAULTS, ...params }, apart.summary), /paired/);
  // A number is a column of its own by its field's name; the donor with none is left out, and what was adjusted for is said.
  const aged = run({ paired: false, batch: true, age: true });
  const { samples, params: said } = elementOf(aged, 'uns', 'stage_enrichment').value;
  assert.deepEqual([said.design, said.covariates, new Set(samples).size, samples.includes('d4')], [['intercept', 'batch:b', 'age', 'stage'], ['batch', 'age'], 7, false]);
  assert.deepEqual([aged.summary.adjusted_for, aged.summary.fields_left_out, aged.summary.samples_without_value], [['batch', 'age'], [], 2]);
  assert.match(METHOD.notes(aged.summary).join(' '), /2 samples with no value of one of batch and age left out\./);
  const agedParams = { ...DEFAULTS, ...params, covariates: ['batch', 'age'] };
  assert.match(METHOD.sentence(agedParams, aged.summary), /, adjusted for batch, age \(2 samples with no value of one of batch and age left out\)/);
  assert.match(METHOD.sentence(agedParams), /, adjusted for batch, age(?! \()/);
  // Paired, a donor's age says nothing the pairs do not: it is no column, the sentence does not claim it, and it is said.
  const pairedAged = run({ paired: true, age: true });
  assert.deepEqual([pairedAged.summary.adjusted_for, pairedAged.summary.fields_left_out, pairedAged.summary.samples_without_value, pairedAged.summary.samples_in_both], [[], ['age'], 2, 5]);
  assert.match(METHOD.notes(pairedAged.summary).join(' '), /age says nothing the pairs do not say already, and is left out\./);
  const pairedSentence = METHOD.sentence({ ...DEFAULTS, ...params, paired: true, covariates: ['age'] }, pairedAged.summary);
  assert.ok(!pairedSentence.includes('adjusted for') && pairedSentence.includes('(age says nothing the pairs do not say already, and is left out; 2 samples with no value of age left out)'), pairedSentence);
  // R's lines fit the same: rows of no value dropped, and only the fields in the model, which must be of full rank.
  const lines = METHOD.code({ ...DEFAULTS, ...params, paired: true, covariates: ['age'] }, {}, pairedAged.summary);
  assert.ok(lines.includes('complete.cases(design)') && !/~.*\bage\b/.test(lines), lines);
  // Samples of one condition each: nothing to say of pairs.
  assert.doesNotMatch(METHOD.notes(heByStage().made.summary).join(' '), /both conditions/);
  // What changed is said by the conditions' own names.
  const named = { ...DEFAULTS, ...params, condition: { field: 'sex', reference: 'F', test: 'M' } };
  const answered = (up, down) => METHOD.answer(named, { ...paired.summary, nhoods_up: up, nhoods_down: down });
  assert.match(answered(0, 0), /^No .*M against F/);
  assert.match(answered(1205, 2), /1,205 more M, 2 fewer/);
  // Without samples nothing is tested: it says which condition is over 0.
  assert.match(METHOD.answer(named, { nhoods: 20 }), /[Oo]ver 0 is more M\b/);
});

test('condition enrichment\'s units and design: a sample\'s cells of each condition, a third condition\'s in none; each field adjusted for by its values but the first, the condition last; no samples, the log-ratio', () => {
  // Samples 0 and 3 of both conditions, 1 of the reference, 2 of the test, 4 of a third condition; a cell of no sample.
  const read = {
    condition: Int32Array.of(0, 1, 0, 1, 1, 0, 2, 2, 1), samples: Int32Array.of(0, 0, 1, 2, 3, 3, 4, 0, -1), covariates: [Int32Array.of(2, 0, 0, 2, 2, 2, 5, 5, 0)],
  };
  const { groupOf, units } = sizedBy(read);
  assert.deepEqual(Array.from(groupOf), [0, 1, 2, 3, 5, 4, -1, -1, -1]);
  assert.deepEqual([units.sample, units.side, ...units.covariates.map(({ ofUnit }) => ofUnit)].map(each => Array.from(each)), [[0, 0, 1, 2, 3, 3], [0, 1, 0, 1, 0, 1], [2, 0, 0, 2, 2, 2]]);
  const field = [{ name: 'batch', categories: ['a', 'b', 'c'] }];
  const unpaired = designOfUnits(units, false, field).design;
  assert.deepEqual(unpaired.columnsOf, [{ term: null, code: null }, { term: 0, code: 2 }, { term: 1, code: 1 }]);
  assert.deepEqual(Array.from(rowsOfUnits(unpaired, units)), [1, 1, 0, 1, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 1]);
  const paired = designOfUnits(units, true, field).refusal;
  assert.deepEqual(paired, { code: 'saturated', units: 4, columns: 4 }, 'two pairs and a field that differs within one');
  // Paired, a value of a field that is a combination of the samples' columns has none of its own.
  const within = { sample: Int32Array.of(0, 0, 1, 1, 2, 2), side: Int8Array.of(0, 1, 0, 1, 0, 1), covariates: [{ ofUnit: Int32Array.of(0, 1, 0, 0, 2, 2), differsIn: -1 }] };
  assert.deepEqual(designOfUnits(within, true, field).design.columnsOf.map(({ term, code }) => [term, code]), [[null, null], [0, 1], [0, 2], [1, 1], [2, 1]]);
  // With no samples: each neighbourhood's log-ratio of the two conditions, no test, no flag, and the record says so.
  const { made } = enrichmentOn(PLANTED, conditionOf(PLANTED.sample, PLANTED.side), { samples: null });
  assert.deepEqual(made.elements.map(element => element.key), ['stage_enrichment_logfc', 'stage_enrichment', 'stage_enrichment_index']);
  const record = elementOf(made, 'uns', 'stage_enrichment').value;
  assert.equal(record.params.test_kind, 'log-ratio');
  assert.equal(record.samples, undefined);
  assert.ok(made.summary.reference_cells > 0 && made.summary.test_cells > 0);
  assert.equal(made.summary.tested, undefined);
});

test('condition enrichment: refused in its method\'s words, before anything is read and once its fields\' codes are', () => {
  const shape = { cells: 100, width: 4, distances: true };
  const asked = { ...DEFAULTS, condition: { field: 'stage', reference: 'a', test: 'b' }, sample_key: 'sample' };
  const refusedWith = (run, code) => {
    let refusal = null;
    try {
      run();
    } catch (error) {
      refusal = error;
    }
    assert.ok(refusal instanceof KernelRefusal, `refused, not ${String(refusal)}`);
    assert.equal(refusal.code, code);
    // As the person reads it: a name the sentence marks for an agent, quoted.
    return plainSentence(refusalSentence(METHOD, refusal));
  };
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, sample_key: null }, shape), 'needs-samples'), /choose the sample field, or No samples/);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.resolve(asked, { ...shape, distances: false }), 'no-distances'), /holds none beside it/);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, sample_key: 'stage' }, shape), 'same-field'), /"stage" is named twice/);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, sample_key: false, covariates: ['batch'] }, shape), 'covariates-no-samples'), /leave Adjust for to None/);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, covariates: ['batch', 'stage'] }, shape), 'same-field'), /"stage" is named twice/);
  const resolved = CONDITION_ENRICHMENT_KERNEL.resolve(asked, shape);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.chain(CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, condition: null }, shape), shape), 'needs-condition'), /choose the field, its reference and its test/);
  const placed = { ...shape, categories: { field: 'stage', categories: ['a', 'b'], codes: [0, 1], cells: [50, 50], all: ['a', 'b'] } };
  const sizedOf = read => ({ ...placed, sized: sizedBy(read) });
  const fits = (options, read) => {
    const resolved = CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, ...options }, shape);
    const sized = sizedOf(read);
    CONDITION_ENRICHMENT_KERNEL.chain(resolved, sized);
    const { adjusted_for, fields_left_out, samples_without_value } = CONDITION_ENRICHMENT_KERNEL.summary({ resolved, shape: sized, summaries: [{}, {}, {}, {}] });
    return { adjusted_for, fields_left_out, samples_without_value };
  };
  const cellsOf = codeOf => Int32Array.from({ length: 100 }, (_, cell) => codeOf(cell));
  const refusedOn = (options, read, code) => refusedWith(() => CONDITION_ENRICHMENT_KERNEL.chain(CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, ...options }, shape), sizedOf(read)), code);
  // One sample of both conditions (0), the others of one: no pairs to compare; and too few samples of a side.
  const onePair = { condition: cellsOf(cell => (cell % 6 === 0 ? (cell / 6) % 2 : cell % 2)), samples: cellsOf(cell => cell % 6), covariates: [] };
  assert.equal(refusedOn({ paired: true }, onePair, 'pairs-too-few'), 'Pairing compares samples with cells of both conditions, at least 2 of them, and these cells hold 1: leave Pair samples off, or name the field of the donors who gave both.');
  assert.match(refusedOn({}, { condition: cellsOf(cell => (cell % 3 === 0 ? 1 : 0)), samples: cellsOf(cell => cell % 3), covariates: [] }, 'samples-too-few'), /The test condition has 1 sample with cells here/);
  // A field that says nothing more, and samples with no value of one, are left out; of too few samples, those count.
  const both = { condition: cellsOf(cell => cell % 2), samples: cellsOf(cell => (cell >> 1) % 5) };
  assert.deepEqual(fits({ paired: true, covariates: ['sex'] }, { ...both, covariates: [Int32Array.from(both.samples, s => s % 2)] }), { adjusted_for: [], fields_left_out: ['sex'], samples_without_value: 0 });
  assert.deepEqual(fits({ covariates: ['age'] }, { ...both, covariates: [Float64Array.from(both.samples, s => (s === 2 ? NaN : 30 + s * s))] }), { adjusted_for: ['age'], fields_left_out: [], samples_without_value: 2 });
  const agesOfOne = Float64Array.from(both.samples, s => (s === 2 ? 30 : NaN));
  assert.match(refusedOn({ covariates: ['age'] }, { ...both, covariates: [agesOfOne] }, 'samples-too-few'), /has 1 sample with cells here.* 8 samples with no value of "age" are left out\.$/);
  assert.match(refusedOn({ paired: true, covariates: ['age'] }, { ...both, covariates: [agesOfOne] }, 'pairs-too-few'), /these cells hold 1: .* 8 samples with no value of "age" are left out\.$/);
  // Of two values in one sample's cells of a condition, no value.
  assert.match(refusedOn({ covariates: ['batch'] }, { ...both, covariates: [cellsOf(cell => cell % 7)] }, 'sample-two-values'), /The cells of "v0 · a" hold several values of "batch"/);
  // As many columns as samples: two pairs and a batch that differs within one.
  const twoPairs = { condition: both.condition, samples: cellsOf(cell => (cell >> 1) % 2) };
  assert.match(refusedOn({ paired: true, covariates: ['batch'] }, { ...twoPairs, covariates: [cellsOf(cell => (cell % 4 === 1 ? 1 : 0))] }, 'design-saturated'), /4 samples for the 4 columns of the model/);
  // Fields that decide the condition: the test cannot tell them apart, and says which to take out; a second that repeats the first says nothing.
  const samples = cellsOf(cell => cell % 6);
  const condition = Int32Array.from(samples, s => s % 2);
  assert.match(refusedOn({ covariates: ['batch'] }, { condition, samples, covariates: [condition] }, 'design-confounded'), /Every sample of "b" is "v1" in "batch", so what "batch" does looks the same as what "stage" does: take "batch" out of Adjust for\.$/);
  const thirds = Int32Array.from(samples, s => s % 3);
  assert.match(refusedOn({ covariates: ['site', 'batch'] }, { condition, samples, covariates: [thirds, condition] }, 'design-confounded'), /take "batch" out of Adjust for\.$/);
  assert.deepEqual(fits({ covariates: ['site', 'city'] }, { condition, samples, covariates: [thirds, thirds] }), { adjusted_for: ['site'], fields_left_out: ['city'], samples_without_value: 0 });
  assert.match(refusedOn({ paired: true, covariates: ['batch'] }, { ...both, covariates: [both.condition] }, 'design-confounded'), /take "batch" out of Adjust for/);
  assert.match(refusedOn({ covariates: ['batch'] }, { condition, samples, covariates: [cellsOf(cell => cell % 5)] }, 'sample-two-values'), /The cells of "v0" hold several values of "batch"/);
  // No samples and no cell of a side.
  const ratio = CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, sample_key: false }, shape);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.chain(ratio, sizedOf({ condition: new Int32Array(100), samples: null, covariates: [] })), 'side-empty'), /No cell of "b" \("stage"\)/);
});

test('condition enrichment on a page: the fields\' codes read before anything is made (too few pairs refused there), then its own neighbors made first; donors of both conditions paired, named as their field names them, and no samples the log-ratio', async t => {
  const page = await openComputePage(t, { dataset: { labels: true } });
  const { n } = page;
  const give = (key, categories, codeOf) => {
    const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === key);
    Object.assign(field, { categories, codes: Uint8Array.from({ length: n }, (_, cell) => codeOf(cell)), loaded: true });
  };
  // The planted groups are every fourth cell: conditions and donors by fours lie across them, in every neighborhood.
  give('cell_type', [...GROUPS], cell => Math.floor(cell / 4) % 2);
  const condition = { field: 'cell_type', reference: GROUPS[0], test: GROUPS[1] };
  // Each `leiden` sample holds one of the two conditions: no pair, refused from the codes, by its kernel's code, before the
  // neighbors it needs first are made, and its price says so too.
  give('leiden', ['0', '1'], cell => Math.floor(cell / 4) % 2);
  const asked = { condition, sample_key: 'leiden', paired: true };
  const noPairs = error => error.cause?.code === 'pairs-too-few' && error.cause.facts.pairs === 0;
  await assert.rejects(page.compute.priceRun('compute.condition-enrichment', asked), noPairs);
  await assert.rejects(page.act('compute.condition-enrichment', asked), noPairs);
  await page.compute.queue.whenIdle();
  assert.deepEqual(page.computed.value().results.map(result => result.method), [], 'nothing made for the run refused');
  // Three donors of both conditions and one of the reference.
  const donors = ['d1', 'd2', 'd3', 'd4'];
  give('leiden', donors, cell => Math.floor(cell / 8) % (Math.floor(cell / 4) % 2 === 1 ? 3 : 4));
  const pairs = await page.act('compute.condition-enrichment', { ...asked, prop: 1 });
  await page.compute.queue.whenIdle();
  const { value } = (await readElement(page, pairs.result, 'uns', 'cell_type_enrichment')).literals;
  assert.equal(value.params.paired, true);
  assert.deepEqual(value.params.design, ['intercept', 'leiden:d2', 'leiden:d3', 'cell_type']);
  assert.deepEqual(value.samples, ['d1', 'd1', 'd2', 'd2', 'd3', 'd3']);
  // No samples: the log-ratio, on the neighbors made before; the keys, the record.
  const outcome = await page.act('compute.condition-enrichment', { condition, sample_key: false });
  await page.compute.queue.whenIdle();
  assert.equal(stepsOf(page.history).at(-1)[2], 'compute.condition-enrichment');
  assert.deepEqual(outcome.arrays, [
    { slot: 'obs', key: 'cell_type_enrichment_logfc' }, { slot: 'uns', key: 'cell_type_enrichment' }, { slot: 'uns', key: 'cell_type_enrichment_index' },
  ]);
  const record = await readElement(page, outcome.result, 'uns', 'cell_type_enrichment');
  assert.equal(record.literals.value.params.test_kind, 'log-ratio');
  const logfc = (await readElement(page, outcome.result, 'obs', 'cell_type_enrichment_logfc')).parts.values;
  assert.equal(logfc.length, n);
  assert.ok(Array.from(logfc).some(Number.isFinite), 'a change for the cells in a neighbourhood');
});

test('condition enrichment and neighborhood change say of their samples what every test of samples does: several of one donor before Run and among its notes, the donors named or adjusted for nothing', async t => {
  const n = 480;
  const by = (codeOf, categories) => categorical(Int8Array.from({ length: n }, (_, cell) => codeOf(Math.floor(cell / 4))), categories);
  const named = (stem, count) => Array.from({ length: count }, (_, at) => `${stem}${at}`);
  const page = await openComputePage(t, {
    dataset: {
      n, obsm: { spatial: dense(Float32Array.from({ length: 2 * n }, (_, i) => (i % 2 === 0 ? (i >> 1) % 24 : Math.floor((i >> 1) / 24))), [n, 2]) }, obs: {
        stage: by(run => run % 2, ['early', 'late']),
        // Eight biopsies of a stage each, two from each donor.
        biopsy: by(run => run % 8, named('B', 8)),
        donor_id: by(run => Math.floor((run % 8) / 4) * 2 + (run % 2), named('D', 4)),
        // One place, and an age that one biopsy has none of.
        place: by(() => 0, ['here']),
        age: array(Float32Array.from({ length: n }, (_, cell) => [31, 45, 38, 52, 60, NaN, 29, 41][Math.floor(cell / 4) % 8]), { dtype: '<f4' }),
      },
    },
  });
  loadFieldsOf(t, page);
  const condition = { field: 'stage', reference: 'early', test: 'late' };
  const said = params => page.compute.fieldsCaution('compute.condition-enrichment', { condition, ...params });
  const several = await said({ sample_key: 'biopsy' });
  assert.deepEqual([several.line, several.tone], ['Samples of one donor', 'warning']);
  assert.match(several.sentence, /^The 8 samples \(biopsy\) are of 4 donors \(donor_id\): B0 and B2 are all of D0\. .* Sample field should be donor_id\.$/);
  const { notes } = await page.act('compute.condition-enrichment', { condition, sample_key: 'biopsy', prop: 1 });
  assert.ok(notes.includes(several.sentence), notes.join(' | '));
  // Fields the page calls otherwise, as a person reads them.
  const rename = (key, name) => page.state.renameField('obs', page.state.obsData.fields.findIndex(field => field.key === key), name);
  rename('biopsy', 'Piece');
  rename('donor_id', 'Person');
  const { sentence } = await said({ sample_key: 'biopsy' });
  assert.ok(sentence.startsWith('The 8 samples (Piece) are of 4 donors (Person): ') && sentence.endsWith(' Sample field should be Person.'), sentence);
  rename('Piece', 'biopsy');
  rename('Person', 'donor_id');
  assert.equal(await said({ sample_key: 'donor_id' }), null);
  assert.equal(await said({ sample_key: 'biopsy', covariates: ['donor_id'] }), null);
  assert.equal(await said({ sample_key: false }), null);
  // The other test of samples: which types lie side by side more in a condition.
  const beside = sample_key => page.compute.fieldsCaution('compute.neighborhood-change', { condition, groupby: 'cell_type', sample_key });
  assert.equal((await beside('biopsy')).sentence, several.sentence);
  assert.equal(await beside('donor_id'), null);

  // A number adjusted for beside a field that says nothing: the run says what is in the model and what it left out.
  const aged = await page.act('compute.condition-enrichment', { condition, sample_key: 'biopsy', covariates: ['place', 'age'], prop: 1 });
  assert.deepEqual([aged.adjusted_for, aged.fields_left_out, aged.samples_without_value, aged.samples, aged.labelings], [['age'], ['place'], 1, 7, ['biopsy', 'place']]);
  const told = ['place says nothing the rest of the model does not say already, and is left out', '1 sample with no value of one of age and place left out'];
  for (const words of told) assert.ok(aged.notes.includes(`${words}.`), aged.notes.join(' | '));
  assert.ok(stepsOf(page.history).at(-1)[3].includes(`, adjusted for age (${told.join('; ')})`), stepsOf(page.history).at(-1)[3]);
});

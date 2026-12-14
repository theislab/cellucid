/**
 * `condition-enrichment` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/condition-enrichment.js`: Milo's
 * neighbourhoods, their counts by sample, the test and Milo's spatial FDR,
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
 * - **Its rules**: the design of the samples (a covariate's columns, the
 *   samples of a third condition left out), the keys and the record, and
 *   the refusals, in the method's words.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { CONDITION_ENRICHMENT_KERNEL, designOf } from '../assets/js/app/compute/kernels/condition-enrichment.js';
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
import { GROUPS, openComputePage, readElement, stepsOf } from './helpers/compute-page.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';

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
  return { ...cells, latent, sample: Int32Array.from(cells.sample) };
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

/**
 * The method run whole on a dataset as a run makes it: its own neighbors
 * first (the options it sets them with), their rows and distances linked to
 * it, the condition `[reference, test]` of the codes `condition`, its
 * samples' codes handed over (null: no samples).
 */
function enrichmentOn(data, condition, { samples = data.sample, covariate = null, options = {} } = {}) {
  const { cells, width, latent } = data;
  const params = {
    ...DEFAULTS, condition: { field: 'stage', categories: ['reference', 'test'] }, sample_key: samples === null ? false : 'sample', covariate: covariate === null ? null : 'batch', ...options,
  };
  const sets = METHOD.inputs.find(input => input.role === 'graph').makes.sets(params, cells);
  const neighbors = resolvedMethod('neighbors', sets, { cells, width });
  const shape = { cells, width, entriesMost: null, distances: true, categories: { field: 'stage', categories: ['reference', 'test'], codes: [0, 1], cells: [0, 0], all: ['reference', 'test'] } };
  const sized = { ...shape, sized: finished(CONDITION_ENRICHMENT_KERNEL.sizedBy.sizes(shape, { condition, samples, covariate })) };
  const entry = resolvedMethod('condition-enrichment', params, sized, {
    feeds: { graph: { method: 0, output: 'connectivities' }, distances: { method: 0, output: 'distances' } }, graph: neighbors.keys.connectivities,
  });
  const arrays = { rep: { values: latent } };
  const [own, made] = computeInline([
    { ...neighbors, arrays },
    { ...entry, arrays: { ...arrays, ...(samples === null ? {} : { samples: { codes: samples } }) }, answers: samples === null ? {} : { samples: { codes: { categories: data.samples } } } },
  ]);
  return { made, graph: elementOf(own, 'obsp', neighbors.keys.connectivities).sparse, distances: elementOf(own, 'obsp', neighbors.keys.distances).sparse };
}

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
  // miloR's first sampling's neighbourhoods on this run's graph (an exact search: miloR's graph), each one's kth
  // distance the largest of its index's row of the distances, as the program measures it.
  const index = Int32Array.from(REFERENCE.real.index);
  const m = index.length;
  const kth = Float32Array.from(index, cell => Math.max(0, ...distances.data.subarray(distances.indptr[cell], distances.indptr[cell + 1])));
  const nhoods = Int32Array.of(m);
  const S = HE.samples.length;
  const counted = runInline(NHOOD_COUNTS, { params: { groups: S }, inputs: { indptr: graph.indptr, indices: graph.indices, index, nhoods, groupOf: HE.sample } });
  const { design, columns } = designOf(Int8Array.from(side), null);
  const fit = runInline(ABUNDANCE_TEST, { params: { mode: 'test', groups: S, columns, coefficient: columns - 1 }, inputs: { counts: counted.outputs.counts, nhoods, kth, totals: counted.outputs.totals, design } });
  const { logFC, pValue, spatialFdr } = fit.outputs;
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

test('condition enrichment\'s design: a covariate\'s values but the first, the condition last, a sample of another condition left out; no samples, the log-ratio', () => {
  const { design, columns, levels } = designOf(Int8Array.of(0, 1, -1, 1, 0), Int32Array.of(2, 0, 5, 2, 0));
  assert.equal(columns, 3);
  assert.deepEqual(levels, [0, 2]);
  assert.deepEqual(Array.from(design), [1, 1, 0, 1, 0, 1, NaN, NaN, NaN, 1, 1, 1, 1, 0, 0]);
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
  const asked = { ...DEFAULTS, condition: { field: 'stage', categories: ['a', 'b'] }, sample_key: 'sample' };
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
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, condition: { field: 'stage', categories: ['a', 'b', 'c'] } }, shape), 'two-conditions'), /3 categories are named/);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.resolve(asked, { ...shape, distances: false }), 'no-distances'), /holds none beside it/);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, sample_key: 'stage' }, shape), 'same-field'), /"stage" is named twice/);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, sample_key: false, covariate: 'batch' }, shape), 'covariate-no-samples'), /The covariate "batch" is of samples/);
  const resolved = CONDITION_ENRICHMENT_KERNEL.resolve(asked, shape);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.chain(CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, condition: null }, shape), shape), 'needs-condition'), /choose the field and its two categories/);
  const placed = { ...shape, categories: { field: 'stage', categories: ['a', 'b'], codes: [0, 1], cells: [50, 50], all: ['a', 'b'] } };
  const sizedOf = read => ({ ...placed, sized: finished(CONDITION_ENRICHMENT_KERNEL.sizedBy.sizes(placed, read)) });
  // A sample of two conditions, its cells read; named by its place among the field's categories (a plan reads codes).
  const mixed = sizedOf({ condition: Int32Array.from({ length: 100 }, (_, cell) => cell % 2), samples: Int32Array.from({ length: 100 }, (_, cell) => cell % 4 === 1 ? 0 : cell % 3), covariate: null });
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.chain(resolved, mixed), 'sample-two-conditions'), /holds cells of two categories of "stage"/);
  // A covariate that decides the condition: the test cannot tell them apart.
  const samples = Int32Array.from({ length: 100 }, (_, cell) => cell % 6);
  const condition = Int32Array.from(samples, s => s % 2);
  const confounded = sizedOf({ condition, samples, covariate: Int32Array.from(samples, s => s % 2) });
  const withCovariate = CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, covariate: 'batch' }, shape);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.chain(withCovariate, confounded), 'design-confounded'), /decides the condition of "stage"/);
  const twoValues = sizedOf({ condition, samples, covariate: Int32Array.from({ length: 100 }, (_, cell) => cell % 5) });
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.chain(withCovariate, twoValues), 'sample-two-covariates'), /two values of "batch"/);
  // No samples and no cell of a side.
  const ratio = CONDITION_ENRICHMENT_KERNEL.resolve({ ...asked, sample_key: false }, shape);
  assert.match(refusedWith(() => CONDITION_ENRICHMENT_KERNEL.chain(ratio, sizedOf({ condition: new Int32Array(100), samples: null, covariate: null })), 'side-empty'), /No cell of "b" \("stage"\)/);
});

test('condition enrichment on a page: the condition\'s codes read before anything is made (a sample of two conditions refused there, by its place), then its own neighbors made first, no samples landing the log-ratio', async t => {
  const page = await openComputePage(t, { dataset: { labels: true } });
  const { n } = page;
  for (const [key, categories, codeOf] of [['cell_type', [...GROUPS], cell => cell % GROUPS.length], ['leiden', ['0', '1'], cell => cell % 2]]) {
    const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === key);
    Object.assign(field, { categories, codes: Int8Array.from({ length: n }, (_, cell) => codeOf(cell)), loaded: true });
  }
  const condition = { field: 'cell_type', categories: [GROUPS[0], GROUPS[1]] };
  // Each `leiden` sample holds two categories of cell_type (0 and 2, or 1 and 3): refused from the codes, by its kernel's code,
  // before the neighbors it needs first are made, and its price says so too.
  const asked = { condition, sample_key: 'leiden' };
  const twoConditions = error => error.cause?.code === 'sample-two-conditions' && error.cause.facts.field === 'cell_type' && error.cause.facts.samplesField === 'leiden';
  await assert.rejects(page.compute.priceRun('compute.condition-enrichment', asked), twoConditions);
  await assert.rejects(page.act('compute.condition-enrichment', asked), twoConditions);
  await page.compute.queue.whenIdle();
  assert.deepEqual(page.computed.value().results.map(result => result.method), [], 'nothing made for the run refused');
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
